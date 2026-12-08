import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { requestIntakeVerificationCodeAction, verifyIntakeCodeAction } from "@/app/intake/actions";
import { getVerifiedProfile } from "@/lib/profile-intake";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { hasProjectSchedule, ProjectScheduleDisplay, type ProjectSchedule } from "@/components/project-schedule-display";
import { AuditionSlotSelector } from "@/components/audition-slot-selector";
import { AuditionSubmissionForm } from "@/components/audition-submission-form";
import { AuditionOtherChoices } from "@/components/audition-other-choices";
import { auditionOtherDetail, AUDITION_OTHER_DETAILS, isAuditionOtherField } from "@/lib/audition-other-choice";
import { PrintButton } from "@/components/print-button";
import { auditionUploadSizeLabel } from "@/lib/audition-upload";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { ConflictResponseEditor } from "@/components/conflict-response-editor";
import type { ConflictCalendarSnapshot, ConflictWindowSnapshot, ConflictWindowAnswer, OneOffConflict } from "@/lib/rehearsal-conflicts";
import { getApplicantAudition } from "@/lib/applicant-audition";
import { auditionConfirmationPath } from "@/lib/audition-confirmation-model";
import { productionNotTakingResponses } from "@/lib/project-lifecycle";
import { acceptsProjectOperations } from "@/lib/project-lifecycle-server";
import { EASTERN_TIME_ZONE } from "@/lib/production-time";

export const dynamic = "force-dynamic";
export const metadata = { referrer: "no-referrer" as const };

type Field = { id: string; section_key: string; field_key: string; label: string; field_type: string; required: boolean; options: string[]; help_text: string; placeholder: string; sensitivity: string; sort_order: number; settings?:{booking_category?:string;same_day_as?:string;dependency_filter?:"same_day"|"mapped_sessions";session_map?:Record<string,string[]>};conditional_logic?:{field_key?:string;value?:string} };
type Section = { id: string; section_key: string; title: string; description: string; sort_order: number };
type Role = { id: string; name: string; role_group: string };
type Slot = { id: string; session_id: string; starts_at: string; ends_at: string | null; capacity: number; booked: number; label: string; slot_type: string; self_bookable?: boolean };
type Session = { id: string; title: string; location: string; instructions: string; booking_mode: string; booking_category:string; session_type: string; starts_at: string; ends_at: string | null };

const roleGroupOrder=["cast","directorial_team","creative_team","stage_management","production_team","administrative","front_of_house","music_band","crew","designer","department_head","staff","guest_artist"];
function roleGroupLabel(value:string){return value.replace(/_/g," ").replace(/\b\w/g,(letter)=>letter.toUpperCase());}
function fieldHelpText(field:Field){if(field.field_type!=="file")return field.help_text;const base=field.help_text.replace(/\s*maximum\s+\d+(?:\.\d+)?\s*mb\.?/ig,"").trim();return `${base}${base?" ":""}Maximum ${auditionUploadSizeLabel()}.`;}

function formatSlot(slot: Slot, session?: Pick<Session,"title"|"location">, current=false) {
  const start = new Date(slot.starts_at);
  const end = slot.ends_at ? new Date(slot.ends_at) : null;
  return `${session?.title ?? "Audition"} · ${start.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/New_York" })} · ${start.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })}${end ? `–${end.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })}` : ""}${session?.location ? ` · ${session.location}` : ""} ${current?"(your current booking)":`(${slot.capacity - Number(slot.booked)} open)`}`;
}

function formatSession(session: Session) {
  const start=new Date(session.starts_at);const end=session.ends_at?new Date(session.ends_at):null;
  return `${start.toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric",year:"numeric",timeZone:"America/New_York"})} · ${start.toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit",timeZone:"America/New_York"})}${end?`–${end.toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit",timeZone:"America/New_York"})}`:""}`;
}

export default async function PublicAuditionPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams?: Promise<{ error?: string; success?: string; notice?: string; challenge?: string; profile?: string; preview?:string; staffPreview?:string; edit?:string }> }) {
  const { token } = await params;
  const query = await searchParams;
  const supabase = await createSupabaseServerClient();
  const sharedStaffPreview=query?.staffPreview==="1";
  const preview=query?.preview==="1"||sharedStaffPreview;
  const edit = query?.edit && !preview ? await getApplicantAudition(token,query.edit) : null;
  if (query?.edit && !edit) notFound();
  if (query?.edit && edit && (!edit.open || !edit.active)) redirect(auditionConfirmationPath(token,query.edit));
  const { data, error } = sharedStaffPreview
    ? await supabase.rpc("get_shared_audition_form_preview", { preview_token: token })
    : preview
      ? await supabase.rpc("get_audition_form_preview",{form_token:token})
      : await supabase.rpc("get_public_audition_form", { form_token: token });
  if (error || !data) notFound();
  const payload = data as { form: { id: string; title: string; description: string; closes_at?: string | null }; project: { id:string; title: string }; schedule?: ProjectSchedule; sections: Section[]; fields: Field[]; roles: Role[]; slots: Slot[]; sessions: Session[] };
  if (!preview && !await acceptsProjectOperations(payload.project.id)) return <div className="page public-form-page"><section className="panel"><h1>Audition registration is closed</h1><p>{productionNotTakingResponses}</p></section></div>;
  const admin=createSupabaseAdminClient();
  const roleFields = payload.fields.filter((field) => field.field_type === "role_selector");
  const listedRoleIds = new Set(payload.roles.map((role) => role.id));
  const previousRoleIds = [...new Set(roleFields.flatMap((field) => {
    const answer = edit?.answers[field.field_key];
    return Array.isArray(answer) ? answer.filter((id): id is string => typeof id === "string" && /^[\da-f-]{36}$/i.test(id) && !listedRoleIds.has(id)) : [];
  }))].slice(0, 100);
  const roleIds = roleFields.length ? [...listedRoleIds] : [];
  // Use only the roles already authorized by the token-scoped form response.
  const [{ data: scheduleWindows }, { data: scheduleCalendar }, { data: roleDescriptions, error: roleDescriptionError }, {data: priorRoles}] = await Promise.all([
    admin.from("project_conflict_windows").select("id,label,recurrence_type,day_of_week,event_date,starts_at,ends_at,call_type,max_call_minutes,collect_preferences,applies_to,required,instructions,schedule_category,location,include_in_audition").eq("project_id",payload.project.id).eq("active",true).eq("include_in_audition",true).in("applies_to",["cast","all"]).order("sort_order").order("event_date").order("starts_at"),
    admin.from("project_conflict_calendars").select("starts_on,ends_on,excluded_dates").eq("project_id",payload.project.id).maybeSingle(),
    roleIds.length
      ? admin.from("project_roles").select("id, public_description").eq("project_id", payload.project.id).in("id", roleIds)
      : Promise.resolve({ data: [], error: null }),
    previousRoleIds.length
      ? admin.from("project_roles").select("id,name").eq("project_id",payload.project.id).in("id",previousRoleIds)
      : Promise.resolve({data: []}),
  ]);
  if (roleDescriptionError) console.error("Unable to load public role descriptions:", roleDescriptionError.code);
  const descriptionByRoleId = new Map((roleDescriptions ?? []).map((role) => [role.id, role.public_description]));
  const auditionConflictWindows=(scheduleWindows??[]) as ConflictWindowSnapshot[];const auditionConflictCalendar=(scheduleCalendar??null) as ConflictCalendarSnapshot;
  const profile = preview||edit?null:await getVerifiedProfile(query?.profile, "audition", payload.form.id);
  const profileValues: Record<string, unknown> = edit ? { ...edit.answers, email: edit.applicant_email } : profile ? {
    email: profile.email, full_name: profile.full_name, preferred_name: profile.preferred_name, pronouns: profile.pronouns, phone: profile.phone,
    graduation_year: profile.affiliation.replace(/^Siena\s+/i, ""), special_skills: profile.special_skills, performance_experience: profile.performance_experience,
    production_interests: profile.technical_interests, vocal_range: profile.vocal_range, instruments: profile.instruments, dance_styles: profile.dance_styles, dance_movement: profile.dance_experience
  } : {};
  const sessionById = new Map(payload.sessions.map((session) => [session.id, session]));
  const availableSlots = payload.slots.filter((slot) => Number(slot.booked) < slot.capacity && sessionById.get(slot.session_id)?.booking_mode === "self_book" && (!edit || (slot.self_bookable && Date.parse(slot.starts_at) > Date.now())));
  const callbackSessions=payload.sessions.filter((session)=>session.session_type==="callback");
  const savedConflicts = edit?.answers.production_schedule_conflicts as { responses?: ConflictWindowAnswer[]; one_off_conflicts?: OneOffConflict[] } | undefined;
  const otherDetails = edit?.answers[AUDITION_OTHER_DETAILS] as Record<string, unknown> | undefined;
  const conflictWindowIds = new Set(auditionConflictWindows.map((window) => window.id));
  const savedBookings = new Map((edit?.audition_submission_slots ?? []).map((booking) => [booking.field_key,booking as unknown as {
    slot_id: string; audition_slots: (Omit<Slot,"id"|"booked"> & { audition_sessions: Pick<Session,"title"|"location"> | null }) | null;
  }]));
  const renderField = (field: Field) => {
    const common = { name: field.field_key, required: field.required };
    const saved = profileValues[field.field_key];
    if (field.field_type === "long_text") return <textarea {...common} rows={5} placeholder={field.placeholder} defaultValue={typeof saved === "string" ? saved : ""} />;
    if (["short_text", "email", "phone"].includes(field.field_type)) return <input {...common} type={field.field_type === "email" ? "email" : field.field_type === "phone" ? "tel" : "text"} placeholder={field.placeholder} defaultValue={typeof saved === "string" ? saved : ""} readOnly={Boolean(profile || edit) && field.field_key === "email"} />;
    if (field.field_type === "file") {
      const savedFile = edit?.audition_files.find((file) => file.field_key === field.field_key);
      return <>{savedFile ? <small>On file: {savedFile.file_name}. Leave blank to keep it.</small> : null}<input {...common} required={field.required && !savedFile} type="file" accept={field.field_key === "headshot" ? "image/*" : ".pdf,.doc,.docx,image/*"} /></>;
    }
    if (field.field_type === "role_selector") {
      const previousChoices = (priorRoles ?? []).filter((role) => Array.isArray(saved) && saved.includes(role.id));
      if(!payload.roles.length && !previousChoices.length)return <p className="muted">No vacant project roles are currently available.</p>;
      const grouped=new Map<string,Role[]>();
      for(const role of payload.roles)grouped.set(role.role_group,[...(grouped.get(role.role_group)??[]),role]);
      const groups=[...grouped.entries()].sort(([a],[b])=>{const ai=roleGroupOrder.indexOf(a),bi=roleGroupOrder.indexOf(b);return (ai<0?999:ai)-(bi<0?999:bi)||a.localeCompare(b);});
      return <div className="role-interest-groups"><p className="muted">Choose from the currently available project roles.</p>
        {groups.map(([group, roles]) => <section key={group}><h3>{roleGroupLabel(group)}</h3>
          <div className={roles.some((role) => descriptionByRoleId.get(role.id)) ? "choice-grid described-role-grid" : "choice-grid"}>
            {roles.map((role) => {
              const description = descriptionByRoleId.get(role.id);
              const choiceId = `role-choice-${field.id}-${role.id}`;
              return <label className={description ? "checkbox-card described-role-choice" : "checkbox-card"} key={role.id}>
                <input type="checkbox" name={field.field_key} value={role.id} defaultChecked={Array.isArray(saved) && saved.includes(role.id)} aria-labelledby={`${choiceId}-name`} aria-describedby={description ? `${choiceId}-description` : undefined} />
                <span><span id={`${choiceId}-name`}>{role.name}</span>
                  {description ? <span className="public-role-description" id={`${choiceId}-description`}>{description}</span> : null}
                </span>
              </label>;
            })}
          </div>
        </section>)}
        {previousChoices.length ? <section><h3>Your earlier choices</h3><p className="muted">These roles are no longer open for new selections, but you can keep or remove your earlier choices.</p><div className="choice-grid">
          {previousChoices.map((role) => <label className="checkbox-card" key={role.id}><input type="checkbox" name={field.field_key} value={role.id} defaultChecked /><span>{role.name}</span></label>)}
        </div></section> : null}
      </div>;
    }
    if (field.field_type === "slot_selector") {
      const category=field.settings?.booking_category||"general";
      const booking=savedBookings.get(field.field_key);
      const current=booking?.audition_slots;
      const currentChoice=booking&&current ? {id:booking.slot_id,sessionId:current.session_id,startsAt:current.starts_at,label:formatSlot({...current,id:booking.slot_id,booked:0},current.audition_sessions??undefined,true)} : null;
      if(edit&&!edit.form.allow_reschedule) return <p className="muted">{currentChoice?.label ?? "No slot booked"}. Contact production staff to change your time.</p>;
      const choices=availableSlots.filter((slot)=>slot.id!==currentChoice?.id&&(sessionById.get(slot.session_id)?.booking_category||"general")===category).map((slot)=>({id:slot.id,sessionId:slot.session_id,startsAt:slot.starts_at,label:formatSlot(slot,sessionById.get(slot.session_id))}));
      if(currentChoice)choices.unshift(currentChoice);
      return choices.length?<AuditionSlotSelector fieldKey={field.field_key} required={field.required} choices={choices} sameDayAs={field.settings?.same_day_as} dependencyFilter={field.settings?.dependency_filter} sessionMap={field.settings?.session_map} condition={field.conditional_logic} initialSelection={currentChoice?.id}/>:<p className="setup-warning">No available {category.replace(/_/g," ")} times are currently published.</p>;
    }
    const options = field.field_type === "yes_no" ? ["Yes", "No"] : field.options;
    const checkbox = field.field_type === "multiple_choice" || field.field_type === "acknowledgement";
    const selected = Array.isArray(saved) ? saved.filter((value): value is string => typeof value === "string") : typeof saved === "string" ? [saved] : [];
    return <>{field.field_key==="callback_availability"?<div className="audition-callback-schedule">{callbackSessions.length?callbackSessions.map((session)=><div className="schedule-block" key={session.id}><h3>{session.title||"Callbacks"}</h3><p>{formatSession(session)}{session.location?`\n${session.location}`:""}{session.instructions?`\n${session.instructions}`:""}</p></div>):<p className="audition-empty-note">No callback date has been published for this project yet.</p>}</div>:null}{isAuditionOtherField(field.field_type, options) ? <AuditionOtherChoices fieldKey={field.field_key} options={options} selected={selected} multiple={checkbox} required={field.required} initialDetail={auditionOtherDetail(saved, otherDetails?.[field.field_key])} /> : <div className="choice-grid">{options.map((option) => <label className="checkbox-card" key={option}><input type={checkbox ? "checkbox" : "radio"} name={field.field_key} value={option} required={field.required && !checkbox} defaultChecked={selected.includes(option)} /><span>{option}</span></label>)}</div>}</>;
  };
  const renderQuestion = (field: Field) => {
    const label = `${field.label}${field.required ? " *" : ""}`;
    const content = <>{fieldHelpText(field) ? <small>{fieldHelpText(field)}</small> : null}{renderField(field)}</>;
    return (field.field_type === "role_selector" || isAuditionOtherField(field.field_type, field.options))
      ? <fieldset className="field audition-field audition-choice-field" key={field.id}><legend>{label}</legend>{content}</fieldset>
      : <label className="field audition-field" key={field.id}><span>{label}</span>{content}</label>;
  };
  const deadline = payload.form.closes_at ? new Date(payload.form.closes_at).toLocaleString("en-US", {
    weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: EASTERN_TIME_ZONE
  }) : null;
  return <div className="page audition-public-page">
    <header className="page-header"><div><p className="eyebrow">{payload.project.title}</p><h1>{edit ? "Edit your audition" : payload.form.title}</h1><p className="muted audition-form-intro">{payload.form.description}</p></div></header>
    {!edit && deadline ? <p className="muted">Registration closes {deadline} Eastern.</p> : null}
    {edit && query?.edit ? <div className="panel"><p>Update your answers and any available booking choices below. Your original registration stays in place until you save.</p><Link href={auditionConfirmationPath(token, query.edit)}>Back to your audition receipt</Link></div> : null}
    {preview?<div className="audition-preview-toolbar"><p className="setup-warning"><strong>Staff preview.</strong> This link shows the current form and schedule without applicant responses. Profile verification and submission are disabled.</p><div className="audition-preview-actions"><PrintButton /></div></div>:null}
    {query?.error ? <p className="setup-warning">{query.error}</p> : null}{query?.success ? <p className="setup-success">{query.success}</p> : null}{query?.notice ? <p className="setup-success">{query.notice}</p> : null}
    {!preview&&!edit?<section className="panel audition-profile-loader"><h2>Load your saved Siena Theatre profile</h2><p className="muted">Optional: enter the email already on your profile and your exact 90# when applicable. We will email a six-digit verification code before filling saved vocal range, interests, experience, and skills.</p>
      <form action={requestIntakeVerificationCodeAction} className="form-row"><input type="hidden" name="contextType" value="audition"/><input type="hidden" name="contextId" value={payload.form.id}/><input type="hidden" name="contextToken" value={token}/><label className="field"><span>Email</span><input type="email" name="email" required/></label><label className="field"><span>90# (if applicable)</span><input name="vendorNumber"/></label><button type="submit">Load my saved profile</button></form>
      {query?.challenge?<form action={verifyIntakeCodeAction} className="form-row"><input type="hidden" name="contextType" value="audition"/><input type="hidden" name="contextId" value={payload.form.id}/><input type="hidden" name="contextToken" value={token}/><input type="hidden" name="challengeId" value={query.challenge}/><label className="field"><span>Six-digit verification code</span><input name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required/></label><button type="submit">Verify and add details</button></form>:null}
    </section>:null}
    {preview?<fieldset className="stacked-form audition-preview-fields" disabled>
      {payload.sections.map((section) => {
        const fields = payload.fields.filter((field) => field.section_key === section.section_key);
        if (!fields.length) return null;
        return <section className={`panel audition-form-section ${fields.some((field) => field.sensitivity === "sensitive") ? "sensitive-section" : ""}`} key={section.id}>
          <h2>{section.title}</h2><p className="muted">{section.description}</p>
          {section.section_key==="schedule"?<>{auditionConflictWindows.length?<ConflictResponseEditor windows={auditionConflictWindows} calendar={auditionConflictCalendar} name="auditionConflictResponses" oneOffName="auditionOneOffConflicts"/>:hasProjectSchedule(payload.schedule)?<div className="audition-schedule"><p><strong>Review these project dates before confirming your availability.</strong></p><ProjectScheduleDisplay schedule={payload.schedule!}/></div>:<p className="setup-warning">The project schedule has not been configured yet. Staff must add it under Schedule &amp; Conflicts before this form can collect meaningful availability.</p>}</>:null}
          <div className="stacked-form">{fields.map(renderQuestion)}</div>
        </section>;
      })}
      <button type="button" disabled>Preview only — publish to accept submissions</button>
    </fieldset>:<AuditionSubmissionForm token={token} profileSession={query?.profile??""} edit={edit && query?.edit ? { access: query.edit, formRevision: edit.form.updated_at, submissionRevision: edit.updated_at } : undefined} fieldDefinitions={JSON.stringify(payload.fields.map(({ field_key, field_type, required,settings,conditional_logic }) => ({ field_key, field_type, required,settings,conditional_logic })))}>
      {payload.sections.map((section) => {
        const fields = payload.fields.filter((field) => field.section_key === section.section_key);
        if (!fields.length) return null;
        return <section className={`panel audition-form-section ${fields.some((field) => field.sensitivity === "sensitive") ? "sensitive-section" : ""}`} key={section.id}>
          <h2>{section.title}</h2><p className="muted">{section.description}</p>
          {section.section_key==="schedule"?<>{auditionConflictWindows.length?<ConflictResponseEditor windows={auditionConflictWindows} calendar={auditionConflictCalendar} name="auditionConflictResponses" oneOffName="auditionOneOffConflicts" initialAnswers={savedConflicts?.responses} initialOneOff={savedConflicts?.one_off_conflicts?.filter((conflict) => conflictWindowIds.has(conflict.window_id))}/>:hasProjectSchedule(payload.schedule)?<div className="audition-schedule"><p><strong>Review these project dates before confirming your availability.</strong></p><ProjectScheduleDisplay schedule={payload.schedule!}/></div>:<p className="setup-warning">The project schedule has not been configured yet. Please contact production staff before confirming your availability.</p>}</>:null}
          <div className="stacked-form">{fields.map(renderQuestion)}</div>
        </section>;
      })}
    </AuditionSubmissionForm>}
  </div>;
}
