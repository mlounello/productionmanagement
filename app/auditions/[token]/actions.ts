"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { applyProfileEnrichment, getVerifiedProfile } from "@/lib/profile-intake";
import { syncAuditionCalendarSlots, syncAuditionSubmissionCalendar } from "@/lib/audition-calendar-sync";
import { scheduleAuditionConfirmation } from "@/lib/audition-confirmation";
import { getApplicantAudition } from "@/lib/applicant-audition";
import { AUDITION_OTHER_DETAILS, AUDITION_OTHER_MAX_LENGTH, auditionOtherDetail, auditionOtherInputName, isAuditionOtherField, isAuditionOtherOption } from "@/lib/audition-other-choice";
import { parseConflictResponses, parseOneOffConflicts, type ConflictCalendarSnapshot, type ConflictWindowSnapshot } from "@/lib/rehearsal-conflicts";

const uuid = z.string().uuid();

export type AuditionSubmissionResult =
  | { ok: true; accessToken: string; warning?: string }
  | { ok: false; error: string };

export async function submitAuditionAction(formData: FormData): Promise<AuditionSubmissionResult> {
  const parsedToken = uuid.safeParse(formData.get("formToken"));
  if (!parsedToken.success) return { ok: false, error: "This audition form link is invalid." };
  const token = parsedToken.data;
  const admin = createSupabaseAdminClient();
  const access = String(formData.get("editAccess") ?? "");
  const edit = access ? await getApplicantAudition(token, access) : null;
  if (access && (!edit?.active || !edit.open)) return { ok: false, error: "This audition registration is closed for edits." };
  if (edit && (formData.get("submissionRevision") !== edit.updated_at || formData.get("formRevision") !== edit.form.updated_at)) {
    return { ok: false, error: "Your audition or the form changed while this page was open. Reopen the edit link and try again." };
  }
  let fields: Array<{ field_key: string; field_type: string; required: boolean; options?: string[]; settings?:{booking_category?:string;same_day_as?:string;dependency_filter?:"same_day"|"mapped_sessions";session_map?:Record<string,string[]>};conditional_logic?:{field_key?:string;value?:string} }> = [];
  let pendingUploadKeys = new Set<string>();
  try {
    if (edit) {
      const { data, error } = await admin.from("audition_form_fields").select("field_key,field_type,required,options,settings,conditional_logic").eq("form_id", edit.form.id);
      if (error) throw error;
      fields = data ?? [];
    } else {
      fields = JSON.parse(String(formData.get("fieldDefinitions") ?? "[]"));
    }
    pendingUploadKeys = new Set((JSON.parse(String(formData.get("pendingUploadKeys") ?? "[]")) as unknown[]).map(String));
  } catch {
    return { ok: false, error: "The audition form could not be read. Please refresh the page and try again." };
  }
  const answers: Record<string, unknown> = {};
  const bookings:Record<string,string>={};
  const savedBookings = new Map(edit?.audition_submission_slots.filter((booking) => !booking.field_key.endsWith("__auto")).map((booking) => [booking.field_key, booking.slot_id]));
  const savedFiles = new Set(edit?.audition_files.map((file) => file.field_key));
  for (const field of fields) {
    if (field.field_type === "file") continue;
    const values = formData.getAll(field.field_key).map(String).filter(Boolean);
    if(field.field_type==="slot_selector"){const selected=(edit&&!edit.form.allow_reschedule?savedBookings.get(field.field_key):values[0])??"";if(selected){const parsed=uuid.safeParse(selected);if(!parsed.success)return {ok:false,error:"One of the selected audition times is invalid. Please refresh and choose it again."};bookings[field.field_key]=parsed.data;}if(edit||selected)answers[field.field_key]=selected;continue;}
    const value = field.field_type === "multiple_choice" || field.field_type === "role_selector" ? [...new Set(values)] : field.field_type === "email" && field.field_key === "email" && edit ? edit.applicant_email : (values[0] ?? "");
    if (edit) {
      const options = field.field_type === "yes_no" ? ["Yes", "No"] : field.options ?? [];
      if (["yes_no", "single_choice", "multiple_choice", "acknowledgement"].includes(field.field_type) && values.some((item) => !options.includes(item))) return { ok: false, error: "An answer choice is no longer available. Reopen the edit form and try again." };
      if (values.some((item) => item.length > (field.field_type === "long_text" ? 6000 : 1000))) return { ok: false, error: "One of your answers is too long." };
      if (field.field_type === "role_selector" && values.some((item) => !uuid.safeParse(item).success)) return { ok: false, error: "One of the selected roles is invalid." };
    }
    answers[field.field_key] = value;
  }
  const applies=(field:typeof fields[number])=>{const condition=field.conditional_logic;if(!condition?.field_key||!condition.value)return true;const source=answers[condition.field_key];return Array.isArray(source)?source.includes(condition.value):source===condition.value;};
  for(const field of fields){const dependency=field.settings?.same_day_as;if(field.field_type==="slot_selector"&&bookings[field.field_key]&&dependency&&!bookings[dependency])return {ok:false,error:"Choose the linked audition block before selecting the dependent audition time."};}
  if (edit) {
    for (const [key, slot] of savedBookings) if (!fields.some((field) => field.field_type === "slot_selector" && field.field_key === key)) bookings[key] = slot;
    for (const field of fields) if (field.field_type === "slot_selector" && edit.form.allow_reschedule && !applies(field)) { delete bookings[field.field_key]; answers[field.field_key] = ""; }
  }
  for(const field of fields){if(!field.required||!applies(field))continue;const value=field.field_type==="file"?(pendingUploadKeys.has(field.field_key)||savedFiles.has(field.field_key)):field.field_type==="slot_selector"?bookings[field.field_key]:answers[field.field_key];if(!value||(Array.isArray(value)&&!value.length))return {ok:false,error:"Please complete all required questions and audition bookings."};}
  const { data: form, error: formError } = await admin.from("audition_forms").select("id, project_id").eq("public_token", token).maybeSingle();
  if(formError){console.error("Audition form verification failed",{token,error:formError.message});return {ok:false,error:"We could not verify this audition form. No submission was created. Please contact production staff."};}
  if (!form) return {ok:false,error:"Audition form is unavailable."};
  const otherKeys = [...new Set(fields.map((field) => field.field_key))]
    .filter((key) => auditionOtherDetail(answers[key], formData.get(auditionOtherInputName(key))));
  if (edit) {
    const saved = edit.answers[AUDITION_OTHER_DETAILS];
    answers[AUDITION_OTHER_DETAILS] = saved && typeof saved === "object"
      ? Object.fromEntries(Object.entries(saved).filter(([key]) => !fields.some((field) => field.field_key === key))) : {};
  }
  if (otherKeys.length) {
    const { data: definitions, error } = await admin.from("audition_form_fields")
      .select("field_key, field_type, options").eq("form_id", form.id).in("field_key", otherKeys);
    if (error) return { ok: false, error: "Could not verify the Other answers. Please try submitting again." };
    const details: Array<[string, string]> = [];
    for (const field of definitions ?? []) {
      if (!isAuditionOtherField(field.field_type, field.options)) continue;
      const answer = answers[field.field_key];
      const choices = Array.isArray(answer) ? answer : [answer];
      if (!field.options.some((option: unknown) => isAuditionOtherOption(option) && choices.includes(option))) continue;
      const detail = auditionOtherDetail(answer, formData.get(auditionOtherInputName(field.field_key)));
      if (detail.length > AUDITION_OTHER_MAX_LENGTH) {
        return { ok: false, error: `Please keep each Other answer to ${AUDITION_OTHER_MAX_LENGTH} characters or fewer.` };
      }
      if (detail) details.push([field.field_key, detail]);
    }
    if (details.length) answers[AUDITION_OTHER_DETAILS] = { ...(answers[AUDITION_OTHER_DETAILS] as Record<string, string> | undefined), ...Object.fromEntries(details) };
  }
  const[{data:rawWindows,error:windowError},{data:rawCalendar,error:calendarError}]=await Promise.all([
    admin.from("project_conflict_windows").select("id,label,recurrence_type,day_of_week,event_date,starts_at,ends_at,call_type,max_call_minutes,collect_preferences,applies_to,required,instructions,schedule_category,location,include_in_audition").eq("project_id",form.project_id).eq("active",true).eq("include_in_audition",true).in("applies_to",["cast","all"]).order("sort_order").order("event_date").order("starts_at"),
    admin.from("project_conflict_calendars").select("starts_on,ends_on,excluded_dates").eq("project_id",form.project_id).maybeSingle()
  ]);
  if(windowError||calendarError)return{ok:false,error:"The production schedule could not be verified. No submission was created; please try again."};
  const conflictWindows=(rawWindows??[]) as ConflictWindowSnapshot[],conflictCalendar=(rawCalendar??null) as ConflictCalendarSnapshot;
  let conflictResponses,oneOffConflicts;
  try{conflictResponses=parseConflictResponses(String(formData.get("auditionConflictResponses")??"[]"),conflictWindows,true);oneOffConflicts=parseOneOffConflicts(String(formData.get("auditionOneOffConflicts")??"[]"),conflictWindows,conflictCalendar);}
  catch(conflictError){return{ok:false,error:conflictError instanceof Error?conflictError.message:"Review your production schedule conflicts."};}
  if (!edit || conflictWindows.length) answers.production_schedule_conflicts={windows_snapshot:conflictWindows,calendar_snapshot:conflictCalendar,responses:conflictResponses,one_off_conflicts:oneOffConflicts};
  if (edit) {
    const roleIds = [...new Set(fields.filter((field) => field.field_type === "role_selector").flatMap((field) => answers[field.field_key] as string[]))];
    if (roleIds.length) {
      const { data, error } = await admin.from("project_roles").select("id").eq("project_id", edit.project_id).in("id", roleIds);
      if (error || data?.length !== roleIds.length) return { ok: false, error: "A selected role is no longer available. Reopen the edit form and try again." };
    }
    const { data, error } = await admin.rpc("edit_applicant_audition", {
      form_token: token, access_token: access, expected_form_revision: edit.form.updated_at,
      expected_submission_revision: edit.updated_at, answer_patch: answers, booking_payload: bookings,
    });
    if (error || !data) {
      if (error && ["P0001","23505"].includes(error.code)) return { ok: false, error: error.code === "23505" ? "Those times include a duplicate or conflicting booking. Choose another time." : error.message };
      console.error("Applicant audition update failed", { submissionId: edit.id, code: error?.code });
      return { ok: false, error: "We couldn’t save your changes. Your existing registration is unchanged. Please try again." };
    }
    const changed = data as { booking_changed: boolean; old_slots: string[]; new_slots: string[] };
    let warning = "";
    if (changed.booking_changed) {
      try {
        const calendar = await syncAuditionCalendarSlots(edit.project_id, [...changed.old_slots, ...changed.new_slots]);
        if (calendar.warnings.length) warning = "Your new times were saved, but the calendar invitation needs attention. Production staff can retry it.";
        if (calendar.status === "synced") scheduleAuditionConfirmation(edit.id);
      } catch {
        warning = "Your new times were saved, but the calendar invitation could not be updated yet. Production staff can retry it.";
      }
    }
    return { ok: true, accessToken: access, warning };
  }
  const submittedEmail = String(answers.email ?? "").trim().toLowerCase();
  const { data: existingBefore } = submittedEmail ? await admin.from("people").select("id").ilike("email", submittedEmail).limit(1).maybeSingle() : { data: null };
  const verified = await getVerifiedProfile(String(formData.get("profileSession") ?? ""), "audition", String(form.id));
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("submit_public_audition_v2", { form_token: token, answer_payload: answers, booking_payload:bookings });
  if (error || !data) {
    if (error?.code === "23505" && error.message.includes("active audition submission already exists")) {
      return { ok: false, error: "An audition form has already been submitted with this email address. Contact production staff if you need to correct or replace it." };
    }
    if (error?.code === "P0001" && error.message === "Audition form is unavailable.") {
      return { ok: false, error: "This audition form is no longer accepting signups. Your audition was not booked. Contact the production team for help." };
    }
    return {ok:false,error:error?.message ?? "Could not submit audition form."};
  }
  const result = data as { submission_id: string; access_token: string };
  const { data: submission } = await admin.from("audition_submissions").select("person_id").eq("id", result.submission_id).maybeSingle();
  let personId = String(submission?.person_id ?? "");
  if (verified && personId && verified.id !== personId) {
    personId = verified.id;
    await admin.from("audition_submissions").update({ person_id: verified.id, duplicate_status: "resolved", duplicate_candidates: [] }).eq("id", result.submission_id);
  }
  if (personId && (verified || !existingBefore)) {
    try {
      const roleIds = Array.isArray(answers.role_interests) ? answers.role_interests.map(String) : [];
      const { data: interestRoles } = roleIds.length ? await admin.from("project_roles").select("name").in("id", roleIds) : { data: [] };
      await applyProfileEnrichment({ personId, sourceType: "audition", sourceId: result.submission_id, values: {
        full_name: String(answers.full_name ?? ""), preferred_name: String(answers.preferred_name ?? ""), email: submittedEmail,
        phone: String(answers.phone ?? ""), pronouns: String(answers.pronouns ?? ""), affiliation: answers.graduation_year ? `Siena ${String(answers.graduation_year)}` : "",
        performance_interests: (interestRoles ?? []).map((row) => String(row.name)), technical_interests: Array.isArray(answers.production_interests) ? answers.production_interests.map(String) : [],
        vocal_range: String(answers.vocal_range ?? ""), instruments: String(answers.instruments ?? ""), special_skills: String(answers.special_skills ?? ""),
        performance_experience: String(answers.performance_experience ?? ""), dance_styles: Array.isArray(answers.dance_styles) ? answers.dance_styles.map(String) : [], dance_experience: String(answers.dance_movement ?? "")
      }});
    } catch (profileError) {
      console.error("Audition profile enrichment failed", { submissionId: result.submission_id, error: profileError instanceof Error ? profileError.message : "Unknown error" });
    }
  }
  if(personId&&conflictWindows.length){const saved=await admin.from("rehearsal_conflict_responses").upsert({project_id:form.project_id,person_id:personId,source_type:"audition_submission",source_id:result.submission_id,windows_snapshot:conflictWindows,responses:conflictResponses,one_off_conflicts:oneOffConflicts,general_notes:String(answers.conflicts??""),submitted_at:new Date().toISOString(),updated_at:new Date().toISOString()},{onConflict:"source_type,source_id"});if(saved.error)console.error("Audition schedule conflicts were retained in answers but could not be indexed",{submissionId:result.submission_id,error:saved.error.message});}
  let calendarWarning="";
  try{const calendar=await syncAuditionSubmissionCalendar(result.submission_id);calendarWarning=calendar.warnings.join(" ");if(calendar.status==="synced")scheduleAuditionConfirmation(result.submission_id);}catch(error){calendarWarning=error instanceof Error?error.message:"Google Calendar invitations could not be created.";}
  return {ok:true,accessToken:result.access_token,...(calendarWarning?{warning:"Your audition was saved, but the calendar invitation could not be sent yet. Production staff can retry it for you."}:{})};
}

export async function manageAuditionBookingAction(formData: FormData) {
  const token = uuid.parse(formData.get("formToken"));
  const access = uuid.parse(formData.get("accessToken"));
  const action = z.enum(["cancel", "reschedule"]).parse(formData.get("requestedAction"));
  const slotRaw = String(formData.get("slotId") ?? "");
  const supabase = await createSupabaseServerClient();
  const admin=createSupabaseAdminClient();
  const before = await getApplicantAudition(token, access);
  if (!before?.active || !before.open) redirect(`/auditions/${token}/confirmation?access=${access}&error=Registration+is+closed+for+changes.`);
  const oldSlotIds=((before?.audition_submission_slots??[]) as Array<{slot_id:string}>).map((row)=>row.slot_id);
  const { error } = await supabase.rpc("manage_public_audition_submission", { access_token: access, requested_action: action, selected_slot_id: slotRaw ? uuid.parse(slotRaw) : null });
  if (error) redirect(`/auditions/${token}/confirmation?access=${access}&error=${encodeURIComponent(error.message)}`);
  let warning="";
  if(before){const {data:after}=await admin.from("audition_submissions").select("audition_submission_slots(slot_id)").eq("id",before.id).maybeSingle();const newSlotIds=((after?.audition_submission_slots??[]) as Array<{slot_id:string}>).map((row)=>row.slot_id);try{const result=await syncAuditionCalendarSlots(String(before.project_id),[...oldSlotIds,...newSlotIds]);warning=result.warnings.join(" ");await admin.from("audition_submissions").update({google_calendar_sync_status:result.status,google_calendar_sync_error:warning,google_calendar_synced_at:new Date().toISOString()}).eq("id",before.id);}catch(syncError){warning=syncError instanceof Error?syncError.message:"Calendar update failed.";}}
  const params=new URLSearchParams({access,success:action === "cancel" ? "Audition registration cancelled." : "Audition time updated."});if(warning)params.set("warning","Your booking was updated, but the calendar invitation could not be updated yet. Production staff can retry it for you.");redirect(`/auditions/${token}/confirmation?${params}`);
}
