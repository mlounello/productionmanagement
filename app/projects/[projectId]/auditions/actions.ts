"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { parseEasternDateTime } from "@/lib/production-time";
import { requireUser } from "@/lib/auth";
import { optionalMusicFields, standardAuditionFields, standardAuditionSections } from "@/lib/auditions";
import { beginAssignmentOnboarding } from "@/lib/role-acceptance";
import { syncAssignmentToPlaybill } from "@/lib/playbill-sync";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { sendAuditionAccessInvite } from "@/lib/audition-access-invites";
import { readGoogleCalendarEvents, testGoogleCalendarAccess } from "@/lib/google-calendar-apps-script";
import { removeRetiredAuditionCalendarEvents, syncAuditionCalendarSlots, syncAuditionSubmissionCalendar, syncSingleGroupCallbackCalendar } from "@/lib/audition-calendar-sync";
import { acceptsProjectOperations } from "@/lib/project-lifecycle-server";
import { scheduleAuditionConfirmation } from "@/lib/audition-confirmation";
import { auditionMaterialsUrl } from "@/lib/audition-confirmation-model";
import { deliverAuditionRescheduleNotice, recordAuditionRescheduleNoticeFailure } from "@/lib/audition-reschedule-notification";

const uuid = z.string().uuid();
const fieldSchema = z.object({
  id: z.string().uuid().optional(),
  section_key: z.string().trim().min(1).max(80),
  field_key: z.string().trim().min(1).max(100).regex(/^[a-z0-9_]+$/),
  label: z.string().trim().min(1).max(500),
  field_type: z.enum(["short_text", "long_text", "email", "phone", "single_choice", "multiple_choice", "yes_no", "acknowledgement", "file", "role_selector", "slot_selector"]),
  required: z.boolean(),
  options: z.array(z.string().trim().max(300)).max(100),
  help_text: z.string().trim().max(2000),
  placeholder: z.string().trim().max(300),
  sensitivity: z.enum(["standard", "sensitive"]),
  profile_field: z.string().trim().max(80),
  export_group: z.string().trim().min(1).max(80),
  sort_order: z.number().int(),
  conditional_logic:z.object({field_key:z.string().max(100).optional(),value:z.string().max(300).optional()}).optional().default({}),
  settings:z.object({booking_category:z.string().max(80).optional(),same_day_as:z.string().max(100).optional(),dependency_filter:z.enum(["same_day","mapped_sessions"]).optional(),session_map:z.record(z.string().uuid(),z.array(z.string().uuid()).max(50)).optional()}).optional().default({})
});
const sectionSchema = z.object({
  id: z.string().uuid().optional(),
  section_key: z.string().trim().min(1).max(80).regex(/^[a-z0-9_]+$/),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(4000),
  section_type: z.string().trim().min(1).max(80),
  sort_order: z.number().int()
});

function path(projectId: string, message?: string, error?: boolean) {
  const base = `/projects/${projectId}/auditions`;
  if (!message) return base;
  return `${base}?${error ? "error" : "success"}=${encodeURIComponent(message)}`;
}

function schedulePath(projectId: string, message?: string, error?: boolean) {
  return `${path(projectId, message, error)}#schedule`;
}

function auditionDate(value: string, invalidPath: string) {
  const instant = parseEasternDateTime(value);
  if (!instant) redirect(invalidPath);
  return instant;
}

function optionalAuditionDate(data: FormData, name: string, invalidPath: string) {
  const value = String(data.get(name) ?? "").trim();
  return value ? auditionDate(value, invalidPath).toISOString() : null;
}

async function context(projectId: string) {
  const user = await requireUser();
  const parsed = uuid.parse(projectId);
  const supabase = await createSupabaseServerClient();
  const { data: allowed } = await supabase.rpc("can_manage_auditions", { target_project_id: parsed });
  if (!allowed) throw new Error("You do not have permission to manage auditions for this project.");
  return { projectId: parsed, supabase, user };
}

async function linkedSessionId(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>, projectId: string, raw: FormDataEntryValue | null, sourceSessionId?: string) {
  const value = String(raw ?? "").trim();
  if (!value) return null;
  const id = uuid.parse(value);
  if (sourceSessionId && id === sourceSessionId) redirect(schedulePath(projectId,"An audition block cannot automatically reserve itself.",true));
  const { data } = await supabase.from("audition_sessions").select("id, session_type, audition_slots(id)").eq("id", id).eq("project_id", projectId).is("archived_at",null).maybeSingle();
  if (!data) redirect(schedulePath(projectId,"The linked audition block was not found in this project.",true));
  if (["appointments", "callback"].includes(data.session_type)) redirect(schedulePath(projectId,"The automatically reserved block must be a single group call, workshop, or walk-in block.",true));
  if ((data.audition_slots?.length ?? 0) !== 1) redirect(schedulePath(projectId,"The automatically reserved block must contain exactly one slot.",true));
  return id;
}

async function reviewContext(projectId: string) {
  const user = await requireUser();
  const parsed = uuid.parse(projectId);
  const supabase = await createSupabaseServerClient();
  const { data: allowed } = await supabase.rpc("can_review_auditions", { target_project_id: parsed });
  if (!allowed) throw new Error("You do not have permission to review auditions for this project.");
  return { projectId: parsed, supabase, user };
}

async function projectManagerContext(projectId:string){
  const user=await requireUser();
  const parsed=uuid.parse(projectId);
  const supabase=await createSupabaseServerClient();
  const [{data:projectAllowed},{data:appAllowed}]=await Promise.all([
    supabase.rpc("has_project_role",{target_project_id:parsed,allowed_roles:["project_manager","producer"]}),
    supabase.rpc("has_app_role",{allowed_roles:["admin","producer"]})
  ]);
  if(!projectAllowed&&!appAllowed)throw new Error("Only a project manager or producer can add project staff.");
  return {projectId:parsed,supabase,user};
}

function calendarPath(projectId:string,message?:string,error?:boolean){return `${path(projectId,message,error)}#calendar-sync`;}

export async function saveAuditionConfirmationSettingsAction(formData: FormData) {
  const { projectId, supabase } = await context(String(formData.get("projectId") ?? ""));
  const back = (message: string, error = false) => `${path(projectId, message, error)}#confirmation-email`;
  const confirmationEnabled = formData.get("confirmationEnabled") === "on";
  const materialsEnabled = formData.get("materialsEnabled") === "on";
  const raw = String(formData.get("materialsUrl") ?? "").trim();
  const url = auditionMaterialsUrl(raw);
  if ((raw || materialsEnabled) && !url) redirect(back("Enter a valid HTTPS link to the practice materials.", true));
  const update = supabase.from("project_google_calendar_settings").update({
    audition_confirmation_enabled: confirmationEnabled,
    audition_materials_enabled: materialsEnabled,
    audition_materials_url: url,
  }).eq("project_id", projectId);
  const { data, error } = await (confirmationEnabled ? update.eq("enabled", true) : update).select("project_id").maybeSingle();
  if (error) redirect(back("Could not save audition email settings. Check that the database migration has been applied.", true));
  if (!data) redirect(back("Save and enable Google Calendar invitations before turning on automatic confirmations.", true));
  redirect(back("Audition confirmation settings saved. Existing registrations will not be emailed."));
}

export async function saveAuditionCalendarSettingsAction(formData:FormData){
  const projectId=uuid.parse(formData.get("projectId"));const {supabase,user}=await context(projectId);
  const calendarId=z.string().trim().min(1).max(320).parse(formData.get("calendarId"));
  const additionalGuestEmails=Array.from(new Set(String(formData.get("additionalGuestEmails")??"").split(/[\s,;]+/).map((value)=>value.trim().toLowerCase()).filter(Boolean)));
  if(additionalGuestEmails.some((email)=>!z.string().email().safeParse(email).success))redirect(calendarPath(projectId,"Every additional calendar guest must be a valid email address.",true));
  const {error}=await supabase.from("project_google_calendar_settings").upsert({project_id:projectId,enabled:formData.get("enabled")==="on",calendar_id:calendarId,invite_directorial_team:formData.get("inviteDirectorialTeam")==="on",additional_guest_emails:additionalGuestEmails,audition_guests_can_see_guests:formData.get("auditionGuestsCanSeeGuests")==="on",updated_at:new Date().toISOString(),updated_by:user.id},{onConflict:"project_id"});
  if(error)redirect(calendarPath(projectId,error.message,true));redirect(calendarPath(projectId,"Google Calendar settings saved. Sync current bookings to apply guest-list visibility to existing invitations."));
}

export async function testAuditionCalendarAction(formData:FormData){
  const projectId=uuid.parse(formData.get("projectId"));const {supabase}=await context(projectId);const {data:settings}=await supabase.from("project_google_calendar_settings").select("calendar_id").eq("project_id",projectId).maybeSingle();if(!settings)redirect(calendarPath(projectId,"Save the calendar settings before testing the connection.",true));
  const admin=createSupabaseAdminClient();
  let calendarName=settings.calendar_id;
  let bridgeVersion=1;
  try{const result=await testGoogleCalendarAccess(settings.calendar_id);calendarName=String(result.calendarName??settings.calendar_id);bridgeVersion=Number(result.bridgeVersion??1);const bridgeWarning=bridgeVersion<2?"The calendar is connected, but the Apps Script bridge must be republished with the current repository code before safe retries and individual resync are enabled.":"";const {error:updateError}=await admin.from("project_google_calendar_settings").update({last_tested_at:new Date().toISOString(),last_error:bridgeWarning,bridge_version:bridgeVersion}).eq("project_id",projectId);if(updateError)throw new Error(`The calendar connected, but Production Management could not save the bridge version: ${updateError.message}`);}catch(error){const message=error instanceof Error?error.message:"Calendar connection failed.";await admin.from("project_google_calendar_settings").update({last_tested_at:new Date().toISOString(),last_error:message,bridge_version:1}).eq("project_id",projectId);redirect(calendarPath(projectId,message,true));}
  redirect(calendarPath(projectId,bridgeVersion>=3?`Connected to ${calendarName} using bridge version ${bridgeVersion}. Safe resync and Calendar change review are enabled.`:bridgeVersion>=2?`Connected to ${calendarName} using bridge version ${bridgeVersion}. Safe calendar retries and individual resync are enabled; republish the current script to add change review.`:`Connected to ${calendarName} using bridge version ${bridgeVersion}, but the Apps Script bridge needs to be republished.`));
}

export async function syncExistingAuditionCalendarAction(formData:FormData){
  const projectId=uuid.parse(formData.get("projectId"));const {supabase}=await context(projectId);const [{data:slots},{data:settings}]=await Promise.all([supabase.from("audition_slots").select("id,audition_sessions!inner(project_id)").eq("audition_sessions.project_id",projectId),supabase.from("project_google_calendar_settings").select("bridge_version").eq("project_id",projectId).maybeSingle()]);
  if(Number(settings?.bridge_version??1)<2)redirect(calendarPath(projectId,"Republish and test the current Apps Script bridge before resynchronizing. This prevents duplicate Google events when Google returns an incomplete response.",true));
  let result:Awaited<ReturnType<typeof syncAuditionCalendarSlots>>;
  try{result=await syncAuditionCalendarSlots(projectId,(slots??[]).map((slot)=>String(slot.id)));}catch(error){redirect(calendarPath(projectId,error instanceof Error?error.message:"Calendar sync failed.",true));}
  if(result.status==="skipped")redirect(calendarPath(projectId,"Turn on calendar invitations and save the project settings before synchronizing.",true));
  redirect(calendarPath(projectId,result.warnings.length?`Calendar sync finished with warnings: ${result.warnings.join(" ")}`:"All current audition bookings were synchronized."));
}

export async function syncGroupCallbackInvitationsAction(formData: FormData) {
  const projectId = uuid.parse(formData.get("projectId"));
  await context(projectId);
  const back = (kind: "success" | "error", message: string) =>
    `/projects/${projectId}/auditions/control?${new URLSearchParams({ step: "invitations", [kind]: message })}#callback-sessions`;
  if (!await acceptsProjectOperations(projectId)) {
    redirect(back("error", "Calendar invitations are paused for this production."));
  }
  let result: Awaited<ReturnType<typeof syncSingleGroupCallbackCalendar>>;
  try {
    result = await syncSingleGroupCallbackCalendar(projectId);
  } catch {
    redirect(back("error", "Callback calendar sync failed. Try syncing again."));
  }
  if (!result || result.status === "skipped") {
    redirect(back("error", "Sync requires calendar invitations to be enabled and one published group callback accepting responses."));
  }
  if (result.status !== "synced" || result.warnings.length) {
    redirect(back("error", `Callback calendar sync needs attention. ${result.warnings.join(" ")}`));
  }
  redirect(back("success", "Group callback calendar invitations synced. Applicant responses are unchanged."));
}

export async function syncAuditionApplicantCalendarAction(formData:FormData){
  const projectId=uuid.parse(formData.get("projectId"));const submissionId=uuid.parse(formData.get("submissionId"));const {supabase}=await context(projectId);
  const [{data:submission},{data:settings}]=await Promise.all([supabase.from("audition_submissions").select("id").eq("id",submissionId).eq("project_id",projectId).is("cancelled_at",null).maybeSingle(),supabase.from("project_google_calendar_settings").select("enabled,bridge_version").eq("project_id",projectId).maybeSingle()]);
  if(!submission)redirect(`${path(projectId,"The active audition submission was not found.",true)}#review`);
  if(!settings?.enabled)redirect(`${path(projectId,"Turn on calendar invitations before resynchronizing this applicant.",true)}#review`);
  if(Number(settings.bridge_version??1)<2)redirect(`${path(projectId,"Republish and test the current Apps Script bridge before resynchronizing. This prevents duplicate Google events.",true)}#review`);
  let result:Awaited<ReturnType<typeof syncAuditionSubmissionCalendar>>;
  try{result=await syncAuditionSubmissionCalendar(submissionId,{rediscoverVisibleEvents:true});}catch(error){redirect(`${path(projectId,error instanceof Error?error.message:"Calendar sync failed.",true)}#review`);}
  if(result.status==="skipped")redirect(`${path(projectId,"Calendar synchronization is not enabled for this project.",true)}#review`);
  if (result.status === "synced") scheduleAuditionConfirmation(submissionId);
  const message=result.status==="synced"?"This applicant's visible calendar invitations were repaired and fully synchronized.":result.status==="partial"?`Some invitations synchronized, but another still needs attention: ${result.warnings.join(" ")}`:`Calendar synchronization failed: ${result.warnings.join(" ")}`;
  redirect(`${path(projectId,message,result.status!=="synced")}#review`);
}

export async function checkAuditionCalendarChangesAction(formData:FormData){
  const projectId=uuid.parse(formData.get("projectId"));const {supabase}=await context(projectId);const admin=createSupabaseAdminClient();
  const {data:settings}=await supabase.from("project_google_calendar_settings").select("enabled,calendar_id,bridge_version").eq("project_id",projectId).maybeSingle();
  if(!settings?.enabled)redirect(calendarPath(projectId,"Turn on and save Google Calendar invitations before checking for changes.",true));
  if(Number(settings.bridge_version??1)<3)redirect(calendarPath(projectId,"Republish and test Calendar Bridge v3 before checking for Calendar changes.",true));
  let detected=0;let repaired=0;
  try{
    const {data:slots,error:slotError}=await admin.from("audition_slots").select("id,starts_at,ends_at,google_calendar_event_id,audition_sessions!inner(project_id,archived_at)").eq("audition_sessions.project_id",projectId).is("audition_sessions.archived_at",null).not("google_calendar_event_id","is",null);
    if(slotError)throw new Error(slotError.message);
    const requested=(slots??[]).filter((slot)=>slot.google_calendar_event_id).map((slot)=>({slotId:String(slot.id),eventId:String(slot.google_calendar_event_id)}));
    const calendarEvents=[] as Awaited<ReturnType<typeof readGoogleCalendarEvents>>;
    for(let index=0;index<requested.length;index+=200)calendarEvents.push(...await readGoogleCalendarEvents(settings.calendar_id,requested.slice(index,index+200)));
    const calendarEventBySlot=new Map(calendarEvents.map((event)=>[event.slotId,event]));
    const missingSlotIds=requested.filter((item)=>calendarEventBySlot.get(item.slotId)?.found!==true).map((item)=>item.slotId);
    if(missingSlotIds.length){
      const repair=await syncAuditionCalendarSlots(projectId,missingSlotIds);
      if(repair.status==="failed"||repair.status==="partial")throw new Error(`Missing Calendar events were detected, but could not all be restored. ${repair.warnings.join(" ")}`.trim());
      if(repair.status==="skipped")throw new Error("Missing Calendar events were detected, but calendar synchronization is disabled.");
      repaired=missingSlotIds.length;
    }
    await admin.from("audition_calendar_change_reviews").update({status:"stale",reviewed_at:new Date().toISOString(),error_message:"A newer Calendar check replaced this pending difference."}).eq("project_id",projectId).eq("status","pending");
    for(const event of calendarEvents){if(!event.found||!event.startsAt||!event.endsAt)continue;const slot=(slots??[]).find((candidate)=>String(candidate.id)===event.slotId);if(!slot)continue;const currentEnd=slot.ends_at??slot.starts_at;if(Math.abs(new Date(slot.starts_at).getTime()-new Date(event.startsAt).getTime())<1000&&Math.abs(new Date(currentEnd).getTime()-new Date(event.endsAt).getTime())<1000)continue;const {error}=await admin.from("audition_calendar_change_reviews").upsert({project_id:projectId,slot_id:slot.id,google_calendar_event_id:event.eventId,current_starts_at:slot.starts_at,current_ends_at:currentEnd,proposed_starts_at:event.startsAt,proposed_ends_at:event.endsAt,google_updated_at:event.updatedAt??null,status:"pending",detected_at:new Date().toISOString(),reviewed_at:null,reviewed_by:null,error_message:""},{onConflict:"slot_id,proposed_starts_at,proposed_ends_at"});if(error)throw new Error(error.message);detected+=1;}
    await admin.from("project_google_calendar_settings").update({last_change_check_at:new Date().toISOString(),last_change_check_error:"",bridge_version:3}).eq("project_id",projectId);
  }catch(error){const message=error instanceof Error?error.message:"Calendar changes could not be checked.";await admin.from("project_google_calendar_settings").update({last_change_check_at:new Date().toISOString(),last_change_check_error:message}).eq("project_id",projectId);redirect(calendarPath(projectId,message,true));}
  const messages=[];if(repaired)messages.push(`${repaired} missing Calendar event${repaired===1?" was":"s were"} restored from Production Management.`);messages.push(detected?`${detected} Calendar change${detected===1?"":"s"} found. Review each one below.`:"No unreviewed Calendar time changes were found.");
  redirect(calendarPath(projectId,messages.join(" ")));
}

export async function reviewAuditionCalendarChangeAction(formData:FormData){
  const projectId=uuid.parse(formData.get("projectId"));const changeId=uuid.parse(formData.get("changeId"));const decision=z.enum(["approve","deny"]).parse(formData.get("decision"));const {supabase,user}=await context(projectId);const admin=createSupabaseAdminClient();
  const {data:change}=await supabase.from("audition_calendar_change_reviews").select("id,slot_id,status").eq("id",changeId).eq("project_id",projectId).eq("status","pending").maybeSingle();
  if(!change)redirect(calendarPath(projectId,"That pending Calendar change is no longer available.",true));
  let slotIds=[String(change.slot_id)];
  if(decision==="approve"){
    const {data,error}=await supabase.rpc("approve_audition_calendar_change",{target_project_id:projectId,target_change_id:changeId});
    if(error)redirect(calendarPath(projectId,error.message,true));
    const result=data as {source_slot_id?:string;destination_slot_id?:string;submission_ids?:string[]};slotIds=[String(result.source_slot_id??change.slot_id),...(result.destination_slot_id?[String(result.destination_slot_id)]:[])];
    if(result.submission_ids?.length){const {data:bookings}=await admin.from("audition_submission_slots").select("slot_id").in("submission_id",result.submission_ids);slotIds.push(...(bookings??[]).map((booking)=>String(booking.slot_id)));}
  }else{
    const {error}=await supabase.from("audition_calendar_change_reviews").update({status:"denied",reviewed_at:new Date().toISOString(),reviewed_by:user.id,error_message:""}).eq("id",changeId).eq("status","pending");if(error)redirect(calendarPath(projectId,error.message,true));
  }
  let warning="";try{const sync=await syncAuditionCalendarSlots(projectId,slotIds);warning=sync.warnings.join(" ");}catch(error){warning=error instanceof Error?error.message:"Calendar could not be synchronized.";}
  redirect(calendarPath(projectId,warning?`The change was ${decision==="approve"?"approved":"denied"}, but Calendar synchronization needs attention: ${warning}`:decision==="approve"?"Calendar change approved. Applicant bookings and availability are updated.":"Calendar change denied. The Production Management time was restored in Calendar.",Boolean(warning)));
}

export async function createAuditionFormAction(formData: FormData) {
  const projectId = uuid.parse(formData.get("projectId"));
  const { supabase } = await context(projectId);
  const title = z.string().trim().min(1).max(200).parse(formData.get("title"));
  const includeMusic = formData.get("includeMusic") === "on";
  const { data: form, error } = await supabase.from("audition_forms").insert({
    project_id: projectId,
    title,
    description: "Complete each section as thoroughly as you are able. New and returning performers are welcome.",
    settings: {}
  }).select("id").single();
  if (error || !form) redirect(path(projectId, error?.message ?? "Could not create form.", true));
  const { error: sectionError } = await supabase.from("audition_form_sections").insert(
    standardAuditionSections.map((section) => ({ ...section, form_id: form.id }))
  );
  if (sectionError) redirect(path(projectId, sectionError.message, true));
  const fields = includeMusic ? [...standardAuditionFields, ...optionalMusicFields] : standardAuditionFields;
  const { error: fieldError } = await supabase.from("audition_form_fields").insert(
    fields.map((field) => ({ ...field, form_id: form.id }))
  );
  if (fieldError) redirect(path(projectId, fieldError.message, true));
  redirect(path(projectId, "Audition form created from the editable Siena template."));
}

export async function deleteAuditionFormAction(formData:FormData){
  const projectId=uuid.parse(formData.get("projectId"));
  const formId=uuid.parse(formData.get("formId"));
  const {supabase}=await context(projectId);
  const [{data:form,error:formError},{count,error:countError}]=await Promise.all([
    supabase.from("audition_forms").select("id,status,title").eq("id",formId).eq("project_id",projectId).maybeSingle(),
    supabase.from("audition_submissions").select("id",{count:"exact",head:true}).eq("form_id",formId)
  ]);
  if(formError||!form)redirect(path(projectId,formError?.message??"Audition form not found.",true));
  if(countError)redirect(path(projectId,countError.message,true));
  if(form.status==="published")redirect(path(projectId,"Archive this published form instead of deleting it.",true));
  if((count??0)>0)redirect(path(projectId,"This form has submissions and cannot be deleted. Archive it to preserve applicant records.",true));
  const {error}=await supabase.from("audition_forms").delete().eq("id",formId).eq("project_id",projectId);
  if(error)redirect(path(projectId,error.message,true));
  redirect(path(projectId,`${form.title} was deleted.`));
}

export async function saveAuditionFormBuilderAction(_previous: { error: string } | null, formData: FormData) {
  const projectId = uuid.parse(formData.get("projectId"));
  const formId = uuid.parse(formData.get("formId"));
  const { supabase } = await context(projectId);
  const revision = z.string().datetime({ offset: true }).safeParse(formData.get("revision"));
  if (!revision.success) return { error: "Could not verify this draft version. Open the form in another tab before replacing unsaved edits." };
  let sections: unknown;
  let fields: unknown;
  try {
    sections = JSON.parse(String(formData.get("sectionsJson") ?? "[]"));
    fields = JSON.parse(String(formData.get("fieldsJson") ?? "[]"));
  } catch {
    return { error: "Could not read this draft. Your edits are still on this page." };
  }
  const validSections = z.array(sectionSchema).min(1, "Add at least one section.").safeParse(sections);
  const validFields = z.array(fieldSchema).safeParse(fields);
  if (!validSections.success || !validFields.success) {
    const issue = !validSections.success ? validSections.error.issues[0] : !validFields.success ? validFields.error.issues[0] : null;
    return { error: `Check the form before saving: ${issue?.path.join(" → ") || "form"} — ${issue?.message ?? "Invalid value."}` };
  }
  const { error } = await supabase.rpc("save_audition_form_definition", {
    target_project_id: projectId, target_form_id: formId, expected_revision: revision.data,
    section_rows: validSections.data, field_rows: validFields.data
  });
  if (error) return { error: error.code === "P0001" ? error.message : "The draft could not be saved. Your edits are still on this page." };
  revalidatePath(path(projectId));
  redirect(path(projectId, "Form sections and questions saved."));
}

export async function updateAuditionFormAction(formData: FormData) {
  const projectId = uuid.parse(formData.get("projectId"));
  const formId = uuid.parse(formData.get("formId"));
  const { supabase } = await context(projectId);
  const status = z.enum(["draft", "published", "archived"]).parse(formData.get("status"));
  const title = z.string().trim().min(1).max(200).parse(formData.get("title"));
  const description = z.string().trim().max(5000).parse(formData.get("description"));
  const closesAtInput = String(formData.get("closesAt") ?? "").trim();
  const closesAt = parseEasternDateTime(closesAtInput);
  if (closesAtInput && !closesAt) redirect(path(projectId, "Enter a valid registration deadline in Eastern time.", true));
  const revision = z.string().datetime({ offset: true }).safeParse(formData.get("revision"));
  if (!revision.success) redirect(path(projectId, "Reload the form before changing its status.", true));
  const { data, error } = await supabase.from("audition_forms").update({
    title,
    description,
    status,
    published_at: status === "published" ? new Date().toISOString() : null,
    closes_at: closesAt?.toISOString() ?? null,
    allow_reschedule: formData.get("allowReschedule") === "on",
    allow_cancel: formData.get("allowCancel") === "on"
  }).eq("id", formId).eq("project_id", projectId).eq("updated_at", revision.data).select("id").maybeSingle();
  if (error) redirect(path(projectId, error.message, true));
  if (!data) redirect(path(projectId, "The form changed since you opened it. Review the latest version before changing its status.", true));
  redirect(path(projectId, `Form saved as ${status}.`));
}

export async function regenerateAuditionStaffPreviewLinkAction(formData: FormData) {
  const projectId = uuid.parse(formData.get("projectId"));
  const formId = uuid.parse(formData.get("formId"));
  const { supabase } = await context(projectId);
  const { error } = await supabase
    .from("audition_forms")
    .update({ staff_preview_token: randomUUID() })
    .eq("id", formId)
    .eq("project_id", projectId);
  if (error) redirect(path(projectId, error.message, true));
  revalidatePath(path(projectId));
  redirect(path(projectId, "A new staff preview link was created. The previous link no longer works."));
}

export async function duplicateAuditionFormVersionAction(formData: FormData) {
  const projectId = uuid.parse(formData.get("projectId"));
  const formId = uuid.parse(formData.get("formId"));
  const { supabase } = await context(projectId);
  const { error } = await supabase.rpc("copy_audition_form_version", { target_project_id: projectId, target_form_id: formId });
  if (error) redirect(path(projectId, error.code === "P0001" ? error.message : "Could not duplicate the form.", true));
  redirect(path(projectId, "Editable draft version created."));
}

export async function createAuditionSessionAction(formData: FormData) {
  const projectId = uuid.parse(formData.get("projectId"));
  const { supabase } = await context(projectId);
  const title = z.string().trim().min(1).max(200).parse(formData.get("title"));
  const location = z.string().trim().max(200).parse(formData.get("location"));
  const interval = z.coerce.number().int().min(1).max(240).parse(formData.get("intervalMinutes"));
  const sessionType = z.enum(["appointments", "group_call", "workshop", "walk_in", "callback"]).parse(formData.get("sessionType"));
  const inDirector=formData.get("directorWorkflow")==="yes";
  const saveBack=(message:string,error=false)=>inDirector
    ? `/projects/${projectId}/auditions/control?${new URLSearchParams({step:"invitations",[error?"error":"success"]:message})}`
    : schedulePath(projectId,message,error);
  const invalidTime = saveBack("Choose a valid date and time in Eastern time.", true);
  const startsAt = auditionDate(String(formData.get("startsAt") ?? ""), invalidTime);
  const endsAt = auditionDate(String(formData.get("endsAt") ?? ""), invalidTime);
  if(inDirector&&sessionType!=="callback")redirect(saveBack("This step only schedules callbacks.",true));
  const individualCallbacks = inDirector && formData.get("callbackFormat") === "individual";
  // The existing storage schema requires a positive capacity. Group callbacks use invitations as their limit.
  const capacity = sessionType === "callback" ? 1 : z.coerce.number().int().min(1).max(500).parse(formData.get("capacity"));
  if(sessionType==="appointments"&&capacity>1&&formData.get("allowMultipleAppointmentBookings")!=="on")redirect(schedulePath(projectId,"Generated appointments allow one applicant per time by default. Confirm that this block intentionally allows multiple people at the same appointment before saving a higher capacity.",true));
  const requestedBookingMode = z.enum(["self_book", "staff_assigned", "walk_in"]).parse(formData.get("bookingMode"));
  const bookingMode=requestedBookingMode;
  const bookingCategory=z.string().trim().min(1).max(80).regex(/^[a-z0-9_]+$/).parse(String(formData.get("bookingCategory")??"general").toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,""));
  const autoAssignSessionId=await linkedSessionId(supabase,projectId,formData.get("autoAssignSessionId"));
  if (!(endsAt > startsAt)) redirect(saveBack("Session end must be after its start.", true));
  if(inDirector&&startsAt.getTime()<=Date.now())redirect(saveBack("Choose a future callback date and time.",true));
  if(individualCallbacks&&Math.ceil((endsAt.getTime()-startsAt.getTime())/(interval*60_000))>500)redirect(saveBack("Choose a longer appointment interval or a shorter callback session.",true));
  const { data: session, error } = await supabase.from("audition_sessions").insert({
    project_id: projectId, title, location, starts_at: startsAt.toISOString(), ends_at: endsAt.toISOString(), booking_category:bookingCategory,auto_assign_session_id:autoAssignSessionId,
    interval_minutes: interval, slots_per_interval: capacity, capacity, session_type: sessionType, booking_mode: bookingMode,
    instructions: String(formData.get("instructions") ?? ""), is_published: formData.get("isPublished") === "on"
    ,booking_opens_at: optionalAuditionDate(formData, "bookingOpensAt", invalidTime)
    ,booking_closes_at: optionalAuditionDate(formData, "bookingClosesAt", invalidTime)
    ,reschedule_deadline: optionalAuditionDate(formData, "rescheduleDeadline", invalidTime)
    ,cancel_deadline: optionalAuditionDate(formData, "cancelDeadline", invalidTime)
  }).select("id").single();
  if (error || !session) redirect(saveBack(error?.message ?? "Could not create session.", true));
  const rows: Array<Record<string, unknown>> = [];
  if (sessionType === "appointments" || individualCallbacks) {
    for (let cursor = startsAt.getTime(); cursor < endsAt.getTime(); cursor += interval * 60_000) {
      const slotEnd = Math.min(cursor + interval * 60_000, endsAt.getTime());
      rows.push({ session_id: session.id, starts_at: new Date(cursor).toISOString(), ends_at: new Date(slotEnd).toISOString(), capacity, slot_type: capacity === 1 ? "individual" : "group", self_bookable: bookingMode === "self_book" });
    }
  } else {
    rows.push({ session_id: session.id, starts_at: startsAt.toISOString(), ends_at: endsAt.toISOString(), capacity, slot_type: sessionType, self_bookable: bookingMode === "self_book" });
  }
  const { error: slotsError } = await supabase.from("audition_slots").insert(rows);
  if (slotsError) {
    if(inDirector)await supabase.from("audition_sessions").delete().eq("id",session.id).eq("project_id",projectId);
    redirect(saveBack(slotsError.message,true));
  }
  redirect(saveBack(`${rows.length} ${inDirector?"callback":"audition"} slot${rows.length === 1 ? "" : "s"} created.`));
}

export async function updateAuditionSessionAction(formData:FormData){
  const projectId=uuid.parse(formData.get("projectId"));const sessionId=uuid.parse(formData.get("sessionId"));const {supabase}=await context(projectId);
  const title=z.string().trim().min(1).max(200).parse(formData.get("title"));const location=z.string().trim().max(200).parse(formData.get("location"));const invalidTime = schedulePath(projectId, "Choose a valid date and time in Eastern time.", true);
  const startsAt = auditionDate(String(formData.get("startsAt") ?? ""), invalidTime);
  const endsAt = auditionDate(String(formData.get("endsAt") ?? ""), invalidTime);
  if(!(endsAt>startsAt))redirect(schedulePath(projectId,"Session end must be after its start.",true));
  const interval = z.coerce.number().int().min(1).max(240).parse(formData.get("intervalMinutes"));
  const sessionType = z.enum(["appointments", "group_call", "workshop", "walk_in", "callback"]).parse(formData.get("sessionType"));
  const bookingMode = z.enum(["self_book", "staff_assigned", "walk_in"]).parse(formData.get("bookingMode"));
  const bookingCategory = z.string().trim().min(1).max(80).regex(/^[a-z0-9_]+$/)
    .parse(String(formData.get("bookingCategory") ?? "general").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""));
  const autoAssignSessionId=await linkedSessionId(supabase,projectId,formData.get("autoAssignSessionId"),sessionId);
  const {data:current,error:currentError}=await supabase.from("audition_sessions").select("id,starts_at,ends_at,interval_minutes,capacity,session_type,booking_mode,booking_category,audition_slots(slot_type)").eq("id",sessionId).eq("project_id",projectId).maybeSingle();if(currentError||!current)redirect(schedulePath(projectId,currentError?.message??"Audition block not found.",true));
  const individualCallbacks = sessionType === "callback" && current.session_type === "callback" &&
    (current.audition_slots ?? []).some((slot) => slot.slot_type === "individual");
  const capacity = sessionType === "callback"
    ? (current.session_type === "callback" && !individualCallbacks ? Number(current.capacity) : 1)
    : z.coerce.number().int().min(1).max(500).parse(formData.get("capacity"));
  if (sessionType === "appointments" && capacity > 1 && formData.get("allowMultipleAppointmentBookings") !== "on") {
    redirect(schedulePath(projectId, "Generated appointments allow one applicant per time by default. Confirm that this block intentionally allows multiple people at the same appointment before saving a higher capacity.", true));
  }
  if (individualCallbacks && Math.ceil((endsAt.getTime() - startsAt.getTime()) / (interval * 60_000)) > 500) {
    redirect(schedulePath(projectId, "Choose a longer appointment interval or a shorter callback session.", true));
  }
  const structuralChange=new Date(current.starts_at).getTime()!==startsAt.getTime()||new Date(current.ends_at).getTime()!==endsAt.getTime()||Number(current.interval_minutes)!==interval||Number(current.capacity)!==capacity||current.session_type!==sessionType||current.booking_mode!==bookingMode||current.booking_category!==bookingCategory;
  const dateValue = (name: string) => optionalAuditionDate(formData, name, invalidTime) ?? "";
  const update={title,location,starts_at:startsAt.toISOString(),ends_at:endsAt.toISOString(),booking_category:bookingCategory,auto_assign_session_id:autoAssignSessionId,interval_minutes:interval,capacity,session_type:sessionType,booking_mode:bookingMode,instructions:z.string().trim().max(4000).parse(formData.get("instructions")),is_published:formData.get("isPublished")==="on",booking_opens_at:dateValue("bookingOpensAt"),booking_closes_at:dateValue("bookingClosesAt"),reschedule_deadline:dateValue("rescheduleDeadline"),cancel_deadline:dateValue("cancelDeadline")};const rows:Array<Record<string,unknown>>=[];if(structuralChange){if(sessionType==="appointments" || individualCallbacks){for(let cursor=startsAt.getTime();cursor<endsAt.getTime();cursor+=interval*60_000){const slotEnd=Math.min(cursor+interval*60_000,endsAt.getTime());rows.push({starts_at:new Date(cursor).toISOString(),ends_at:new Date(slotEnd).toISOString(),capacity,slot_type:capacity===1?"individual":"group",self_bookable:bookingMode==="self_book"});}}else rows.push({starts_at:startsAt.toISOString(),ends_at:endsAt.toISOString(),capacity,slot_type:sessionType,self_bookable:bookingMode==="self_book"});}
  const {error:updateError}=await supabase.rpc("update_audition_session_block",{target_project_id:projectId,target_session_id:sessionId,session_payload:update,slot_payload:rows,rebuild_slots:structuralChange});if(updateError)redirect(schedulePath(projectId,updateError.message.includes("already has applicant bookings")?"This block already has applicant bookings. You can still edit its title, location, instructions, deadlines, and visibility, but its times, format, category, interval, booking mode, and capacity are locked to protect those bookings.":updateError.message,true));
  const {error:linkError}=await supabase.from("audition_sessions").update({auto_assign_session_id:autoAssignSessionId}).eq("id",sessionId).eq("project_id",projectId);if(linkError)redirect(schedulePath(projectId,linkError.message,true));
  let calendarWarning="";let calendarUpdated=false;const {data:sessionSlots}=await supabase.from("audition_slots").select("id").eq("session_id",sessionId);try{const result=await syncAuditionCalendarSlots(projectId,(sessionSlots??[]).map((slot)=>String(slot.id)));calendarWarning=result.warnings.join(" ");calendarUpdated=result.status==="synced";}catch(error){calendarWarning=error instanceof Error?error.message:"Calendar sync failed.";}
  redirect(schedulePath(projectId,calendarWarning?`Audition block saved, but calendar updates need attention: ${calendarWarning}`:structuralChange?"Audition block updated and its available slots were rebuilt.":calendarUpdated?"Audition block details and calendar invitations were updated.":"Audition block details updated."));
}

export async function retireAuditionBlockAction(formData:FormData) {
  const projectId=uuid.parse(formData.get("projectId"));
  const sessionId=uuid.parse(formData.get("sessionId"));
  const {supabase}=await context(projectId);
  const {error}=await supabase.rpc("retire_audition_block",{target_project:projectId,target_session:sessionId});
  if(error)redirect(schedulePath(projectId,error.message,true));
  let message:string;
  let needsAttention=false;
  try{
    const result=await removeRetiredAuditionCalendarEvents(projectId,{sessionId});
    needsAttention=result.warnings.length>0;
    message=needsAttention
      ? `The block is removed. Calendar cleanup needs attention: ${result.warnings.join(" ")} Retry cleanup under Removed blocks.`
      : result.removed ? "Audition block removed and its Google Calendar events cleared." : "Audition block removed. No linked Google Calendar events remain.";
  }catch{
    needsAttention=true;
    message="The block is removed. Google Calendar cleanup could not finish. Retry under Removed blocks.";
  }
  redirect(schedulePath(projectId,message,needsAttention));
}

export async function updateAuditionSubmissionAction(formData: FormData) {
  const projectId = uuid.parse(formData.get("projectId"));
  const submissionId = uuid.parse(formData.get("submissionId"));
  const { supabase } = await context(projectId);
  const invalidTime = path(projectId, "Choose a valid date and time in Eastern time.", true);
  const { error } = await supabase.from("audition_submissions").update({
    audition_status: z.enum(["registered", "checked_in", "auditioned", "no_show", "cancelled"]).parse(formData.get("auditionStatus")),
    private_notes: z.string().trim().max(10000).parse(formData.get("privateNotes")),
    scheduled_starts_at: optionalAuditionDate(formData, "scheduledStartsAt", invalidTime),
    scheduled_ends_at: optionalAuditionDate(formData, "scheduledEndsAt", invalidTime),
    schedule_notes: z.string().trim().max(2000).parse(formData.get("scheduleNotes")),
    checked_in_at: formData.get("auditionStatus") === "checked_in" ? new Date().toISOString() : null
  }).eq("id", submissionId).eq("project_id", projectId);
  if (error) redirect(path(projectId, error.message, true));
  redirect(path(projectId, "Applicant review updated."));
}

export async function staffMoveAuditionBookingAction(formData:FormData){
  const projectId=uuid.parse(formData.get("projectId"));
  const submissionId=uuid.parse(formData.get("submissionId"));
  const {supabase}=await context(projectId);
  const back=(message:string,error=false)=>`${path(projectId,message,error)}&applicant=${submissionId}#applicant-${submissionId}`;
  const field=z.string().min(1).max(100).regex(/^[a-z0-9_]+$/);
  const destinations=[...formData.entries()].filter(([name,value])=>name.startsWith("destination:")&&value);
  const moves=Object.fromEntries(destinations.flatMap(([name,value])=>{
    const key=field.safeParse(name.slice("destination:".length));
    if(!key.success)return [];
    const from=uuid.safeParse(formData.get(`current:${key.data}`)),to=uuid.safeParse(value);
    return from.success&&to.success?[[key.data,{from:from.data,to:to.data}]]:[];
  }));
  const reason=z.string().trim().max(1000).safeParse(String(formData.get("reason")??""));
  if(!destinations.length||Object.keys(moves).length!==destinations.length||!reason.success)redirect(back("Choose a valid new time for each change and keep the reason under 1,000 characters.",true));
  const notify=formData.get("notifyParticipant")==="on";
  const {data,error}=await supabase.rpc("reschedule_audition_registration",{
    target_project:projectId,target_submission:submissionId,requested_moves:moves,change_reason:reason.data,
    allow_over_capacity:formData.get("confirmCapacityOverride")==="on",notify_participant:notify,
  });
  if(error||!data)redirect(back(error?.message??"The audition could not be rescheduled.",true));
  const before=data.before as Array<{field_key:string;slot_id:string}>;
  const after=data.after as Array<{field_key:string;slot_id:string}>;
  const oldSlotIds=before.filter(b=>!after.some(a=>a.field_key===b.field_key&&a.slot_id===b.slot_id)).map(b=>b.slot_id);
  const newSlotIds=after.filter(a=>!before.some(b=>b.field_key===a.field_key&&b.slot_id===a.slot_id)).map(a=>a.slot_id);
  let calendar=""; let email="";
  let warning=false;
  await Promise.all([
    (async()=>{
      try{
        const result=await syncAuditionCalendarSlots(projectId,[...oldSlotIds,...newSlotIds]);
        if(result.warnings.length||result.status==="partial"||result.status==="failed"){warning=true;calendar="Calendar needs attention; use the calendar repair controls.";}
        else if(result.status==="synced") calendar="Google Calendar updated.";
      }catch{warning=true;calendar="Calendar needs attention; use the calendar repair controls.";}
    })(),
    (async()=>{
      if(!notify){email="No ProdMind email requested.";return;}
      try{
        const status=await deliverAuditionRescheduleNotice(projectId,submissionId,data.audit_id);
        email=status==="sent"?"Participant email sent.":status==="queued"||status==="processing"?"Participant email queued.":"Participant email needs attention; see reschedule history.";
        warning ||= !["sent","queued","processing"].includes(status);
      }catch{
        warning=true;email="Participant email could not be sent; see reschedule history to retry.";
        await recordAuditionRescheduleNoticeFailure(data.audit_id,submissionId).catch(()=>{});
      }
    })(),
  ]);
  redirect(back(["Audition rescheduled.",calendar,email].filter(Boolean).join(" "),warning));
}

export async function retryAuditionRescheduleNoticeAction(formData:FormData){
  const projectId=uuid.parse(formData.get("projectId"));
  const submissionId=uuid.parse(formData.get("submissionId"));
  const auditId=uuid.parse(formData.get("auditId"));
  await context(projectId);
  let status:string;
  try{status=await deliverAuditionRescheduleNotice(projectId,submissionId,auditId,true);}
  catch(error){redirect(`${path(projectId,error instanceof Error?error.message:"Notification could not be retried.",true)}&applicant=${submissionId}#applicant-${submissionId}`);}
  const pending=["queued","processing"].includes(status);
  redirect(`${path(projectId,status==="sent"?"Reschedule email sent.":pending?"Reschedule email queued.":"Delivery needs attention. Check the history and Siena Sent before retrying.",!pending&&status!=="sent")}&applicant=${submissionId}#applicant-${submissionId}`);
}

export async function saveAuditionReviewAction(formData: FormData) {
  const projectId = uuid.parse(formData.get("projectId"));
  const submissionId = uuid.parse(formData.get("submissionId"));
  const { supabase, user } = await reviewContext(projectId);
  const inDirector = formData.get("directorWorkflow")==="yes";
  const report = (message:string,error=false) => inDirector
    ? `/projects/${projectId}/auditions/control?${new URLSearchParams({ step: formData.get("reviewStage")==="callbacks"?"callbacks":"auditions", applicant:submissionId, [error?"error":"success"]:message })}`
    : path(projectId,message,error);
  const {data:applicant}=await supabase.from("audition_submissions").select("id").eq("project_id",projectId).eq("id",submissionId).is("cancelled_at",null).neq("status","cancelled").maybeSingle();
  if(!applicant) redirect(report("This active applicant could not be found.",true));
  const notes=z.string().trim().max(10000).parse(formData.get("reviewNotes"));
  const recommendation=z.enum(["","callback","consider","cast","not_cast","discuss"]).parse(formData.get("recommendation"));
  const callbackStage=inDirector && formData.get("reviewStage")==="callbacks";
  const { error } = await supabase.from("audition_reviews").upsert({
    submission_id: submissionId, reviewer_user_id: user.id,
    ...(callbackStage ? {callback_notes:notes,callback_recommendation:recommendation} : {notes,recommendation})
  }, { onConflict: "submission_id,reviewer_user_id" });
  if (error) redirect(report(error.message,true));
  revalidatePath(`/projects/${projectId}/auditions/control`);
  revalidatePath(`/projects/${projectId}/auditions`);
  redirect(report("Your review was saved for the directing team."));
}

export async function archiveAuditionApplicantAction(formData:FormData) {
  const projectId=uuid.parse(formData.get("projectId"));
  const submissionId=uuid.parse(formData.get("submissionId"));
  const {supabase}=await projectManagerContext(projectId);
  if(formData.get("confirmed")!=="yes")redirect(`${path(projectId,"Confirm that you want to remove this applicant from the active roster.",true)}#review`);
  const {data:slots,error}=await supabase.rpc("archive_audition_applicant",{target_project:projectId,target_submission:submissionId});
  if(error)redirect(`${path(projectId,error.message,true)}#review`);
  let warning=false;
  try {
    const result=await syncAuditionCalendarSlots(projectId,(slots??[]) as string[]);
    warning=result.status==="failed"||result.status==="partial";
  } catch { warning=true; }
  revalidatePath(`/projects/${projectId}/auditions/control`);
  revalidatePath(`/projects/${projectId}/auditions/callbacks`);
  redirect(`${path(projectId,warning?"Applicant archived and app bookings released. Google Calendar needs attention; run Sync all current bookings.":"Applicant removed from the active roster. The submission and review history were retained.",warning)}#review`);
}

export async function resolveAuditionDuplicateAction(formData: FormData) {
  const projectId = uuid.parse(formData.get("projectId"));
  const submissionId = uuid.parse(formData.get("submissionId"));
  const personId = uuid.parse(formData.get("personId"));
  const { supabase } = await context(projectId);
  const { error } = await supabase.from("audition_submissions").update({ person_id: personId, duplicate_status: "resolved" }).eq("id", submissionId).eq("project_id", projectId);
  if (error) redirect(path(projectId, error.message, true));
  redirect(path(projectId, "Submission linked to the selected durable person."));
}

export async function confirmAuditionPersonAction(formData: FormData) {
  const projectId = uuid.parse(formData.get("projectId"));
  const submissionId = uuid.parse(formData.get("submissionId"));
  const { supabase } = await context(projectId);
  const { error } = await supabase.from("audition_submissions").update({ duplicate_status: "confirmed_separate" }).eq("id", submissionId).eq("project_id", projectId);
  if (error) redirect(path(projectId, error.message, true));
  redirect(path(projectId, "New person confirmed as separate."));
}

export async function castAuditionSubmissionAction(formData: FormData) {
  const projectId = uuid.parse(formData.get("projectId"));
  const submissionId = uuid.parse(formData.get("submissionId"));
  const roleId = uuid.parse(formData.get("roleId"));
  const { supabase, user } = await context(projectId);
  const {data:role}=await supabase.rpc("get_user_role");
  if(role!=="owner")redirect(path(projectId,"Use the Director Workspace to prepare a casting offer for owner review.",true));
  const { data: submission } = await supabase.from("audition_submissions").select("person_id").eq("id", submissionId).eq("project_id", projectId).is("cancelled_at",null).neq("status","cancelled").single();
  if (!submission) redirect(path(projectId, "Submission not found.", true));
  const { data: assignment, error } = await supabase.from("role_assignments").upsert({ project_id: projectId, role_id: roleId, person_id: submission.person_id, status: "draft", assignment_kind: String(formData.get("assignmentKind") ?? "primary") }, { onConflict: "role_id,person_id" }).select("id").single();
  if (error) redirect(path(projectId, error.message, true));
  let googleWarning = "";
  let deferPlaybill = false;
  try {
    const result = await beginAssignmentOnboarding(projectId, String(assignment.id), user.id);
    googleWarning = result.warnings.join(" ");
    deferPlaybill = result.deferPlaybill;
  } catch (automationError) {
    googleWarning = automationError instanceof Error ? automationError.message : "Google Group automation could not run.";
  }
  if(!deferPlaybill){try{await syncAssignmentToPlaybill(projectId,String(assignment.id));}catch(syncError){googleWarning=[googleWarning,`Playbill: ${syncError instanceof Error?syncError.message:"sync failed"}`].filter(Boolean).join(" ");}}
  await supabase.from("audition_submissions").update({ casting_status: "cast" }).eq("id", submissionId);
  redirect(path(projectId, googleWarning ? `Applicant selected and linked to the project role. Onboarding needs attention: ${googleWarning}` : deferPlaybill ? "Applicant selected. Their role acceptance was sent; Playbill and production onboarding will begin after acceptance." : "Applicant selected and linked to the project role."));
}

export async function setAuditionReviewerAction(formData: FormData) {
  const projectId = uuid.parse(formData.get("projectId"));
  const userId = uuid.parse(formData.get("userId"));
  const reviewerRole = z.enum(["director", "production_manager", "intimacy_staff", "stage_manager"]).parse(formData.get("reviewerRole"));
  const { supabase, user } = await projectManagerContext(projectId);
  const { data: membership } = await supabase.from("project_memberships").select("id").eq("project_id", projectId).eq("user_id", userId).eq("active", true).limit(1).maybeSingle();
  if (!membership) redirect(path(projectId, "Reviewer must first be an active project member.", true));
  const { error } = await supabase.from("audition_reviewer_permissions").upsert({ project_id: projectId, user_id: userId, reviewer_role: reviewerRole, active: true }, { onConflict: "project_id,user_id,reviewer_role" });
  if (error) redirect(path(projectId, error.message, true));
  await notifyConnectedAuditionStaff(projectId, userId, reviewerRole, user.id);
}

async function notifyAuditionStaff(projectId: string, personId: string, reviewerRole: string, actorUserId: string, accessStatus: string) {
  let email: string;
  try {
    ({ email } = await sendAuditionAccessInvite({ projectId, personId, reviewerRole, actorUserId }));
  } catch (error) {
    console.error("[audition-staff-notification]", error instanceof Error ? error.name : "Delivery error");
    redirect(`${path(projectId, `${accessStatus} Email delivery could not be confirmed. Check your Sent folder or delivery queue before sending again.`, true)}#access`);
  }
  redirect(`${path(projectId, `${accessStatus} Audition access email sent to ${email}.`)}#access`);
}

async function notifyConnectedAuditionStaff(projectId: string, userId: string, reviewerRole: string, actorUserId: string) {
  const admin = createSupabaseAdminClient();
  const { data: person } = await admin.from("people").select("id").eq("auth_user_id", userId).limit(1).maybeSingle();
  if (!person) redirect(`${path(projectId, "Access is active, but no connected person profile was found for sending email. You can share the workspace link directly.", true)}#access`);
  await notifyAuditionStaff(projectId, person.id, reviewerRole, actorUserId, "Access is active.");
}

export async function resendAuditionStaffAccessAction(formData: FormData) {
  const projectId = uuid.parse(formData.get("projectId"));
  const permissionId = uuid.parse(formData.get("permissionId"));
  const { supabase, user } = await projectManagerContext(projectId);
  const { data: permission } = await supabase.from("audition_reviewer_permissions")
    .select("user_id,reviewer_role").eq("id", permissionId).eq("project_id", projectId).eq("active", true).maybeSingle();
  if (!permission) redirect(`${path(projectId, "That reviewer no longer has access to this project.", true)}#access`);
  await notifyConnectedAuditionStaff(projectId, permission.user_id, permission.reviewer_role, user.id);
}

export async function addAuditionProjectStaffAction(formData:FormData){
  const projectId=uuid.parse(formData.get("projectId"));
  const personId=uuid.parse(formData.get("personId"));
  const reviewerRole=z.enum(["director","production_manager","intimacy_staff"]).parse(formData.get("reviewerRole"));
  const {supabase,user}=await projectManagerContext(projectId);
  const {data:person,error:personError}=await supabase.from("people").select("id,auth_user_id,full_name,email").eq("id",personId).maybeSingle();
  if(personError||!person)redirect(path(projectId,personError?.message??"Staff profile not found.",true));
  if(!person.auth_user_id){
    if(!String(person.email??"").trim())redirect(path(projectId,"Add an email address to this person before sending audition access.",true));
    const {error:inviteError}=await supabase.from("audition_access_invites").upsert({
      project_id:projectId,person_id:person.id,reviewer_role:reviewerRole,invited_by:user.id,claimed_by:null,claimed_at:null,updated_at:new Date().toISOString()
    },{onConflict:"project_id,person_id,reviewer_role"});
    if(inviteError)redirect(path(projectId,inviteError.message,true));
    return await notifyAuditionStaff(projectId,person.id,reviewerRole,user.id,"Invitation saved; access activates when they open the private link.");
  }
  const projectRole=reviewerRole==="production_manager"?"project_manager":"staff";
  const {error:membershipError}=await supabase.from("project_memberships").upsert({project_id:projectId,user_id:person.auth_user_id,person_id:person.id,role:projectRole,title:reviewerRole.replace(/_/g," "),active:true},{onConflict:"project_id,user_id,role"});
  if(membershipError)redirect(path(projectId,membershipError.message,true));
  const {error:permissionError}=await supabase.from("audition_reviewer_permissions").upsert({project_id:projectId,user_id:person.auth_user_id,reviewer_role:reviewerRole,active:true},{onConflict:"project_id,user_id,reviewer_role"});
  if(permissionError)redirect(path(projectId,permissionError.message,true));
  await notifyAuditionStaff(projectId, person.id, reviewerRole, user.id, "Access is active.");
}

export async function removeAuditionReviewerAction(formData: FormData) {
  const projectId = uuid.parse(formData.get("projectId"));
  const permissionId = uuid.parse(formData.get("permissionId"));
  const { supabase } = await projectManagerContext(projectId);
  const { error } = await supabase.from("audition_reviewer_permissions").delete().eq("id", permissionId).eq("project_id", projectId);
  if (error) redirect(path(projectId, error.message, true));
  redirect(path(projectId, "Audition reviewer access removed."));
}
