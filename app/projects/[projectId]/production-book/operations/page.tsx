import { OneOffConflictCheck } from "@/components/one-off-conflict-check";
import { productionRosterName } from "@/lib/production-display-name";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ProjectWorkspaceNav } from "@/components/project-workspace-nav";
import { FeedbackBanner } from "@/components/ui/feedback-banner";
import { isAllDay } from "@/lib/production-all-day";
import { ProductionBookCalendar } from "@/components/production-book-calendar";
import { PendingChangesBanner } from "@/components/pending-changes-banner";
import { loadPendingChanges } from "@/lib/production-book-pending-server";
import { ProductionBookNoticeForm } from "@/components/production-book-notice-form";
import { requireUser } from "@/lib/auth";
import { productionBookTemplate, productionBookTemplateVersion } from "@/lib/production-book-template";
import { bookReportDefaults, reportDepartments } from "@/lib/production-report-fields";
import { reportedConflicts, reviewCallAvailability, type BookCallReview } from "@/lib/production-call-review";
import { bookEditorPermissions, bookReportTypes, bookSections, productionDateTime } from "@/lib/production-operations";
import { formatGroupCallOffset, productionSchedulePattern } from "@/lib/production-schedule-pattern";
import { showKindLabels, showPhaseLabels } from "@/lib/production-show-running";
import { occurrenceHasEvent, scheduleOccurrences, type ScheduleWindow } from "@/lib/production-schedule-occurrences";
import { buildCompanyAvailabilityCalls, type CompanyAvailabilityPerson, type CompanyAvailabilityResponse } from "@/lib/company-availability";
import { OpenDayButton, ScheduleWorkspace, type PanelDay } from "@/components/schedule-day-panel";
import type { ConflictPerson } from "@/lib/production-call-targets";
import { summarizeDay, dayToneColors, type DaySummary } from "@/lib/production-day-status";
import { scheduleCategoryLabels, type ConflictCalendarSnapshot, type ConflictWindowSnapshot, type ScheduleCategory } from "@/lib/rehearsal-conflicts";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { publishDayEventAction, deleteDraftEventAction, saveModuleVisibilityAction, saveDayCallsAction, updateDayCallAction, removeDayCallAction, addMeetingActionItem, applyBookPresetAction, applySchedulePatternAction, changeBookPermissionAction, completeMeetingActionItem, saveAudienceAction, saveAudienceMembersAction, saveBookAttendanceAction, saveBookPresetAction, saveBookReportConfigurationAction, saveContactSharingAction, saveMeetingAction, saveReportChoicesAction, saveScheduleAction, saveSchedulePatternAction, setBookEmailUpdatesAction } from "./actions";

export const dynamic = "force-dynamic";
const tabs = ["schedule", "meetings", "attendance", "notices", "settings"] as const;
const reportLabels = { rehearsal: "Rehearsal reports", performance: "Performance reports", meeting: "Production meetings" };
type Audience = { id: string; name: string; slug: string; role_groups: string[]; departments: string[]; sections: string[]; active: boolean };
type Schedule = {
  id: string; title: string; starts_at: string; ends_at: string | null; location: string;
  event_type: string; publication_status: string; audience_ids: string[]; rehearsal_objectives: string; material: string;
};
type Meeting = {
  id: string; updated_at: string; calendar_item_id: string | null; title: string; meeting_date: string;
  agenda: string; attendance: string; decisions: string; next_meeting: string; status: string;
};
type Person = { id: string; full_name: string };
type CallFilter = {people:Person[];departments:string[];event_ids:string[]};
type SignInPerson = {person_id:string;full_name:string;status:string|null;is_called:boolean;call_at:string|null};

function SignInRow({person,zone,reported}: {person:SignInPerson;zone:string;reported?:string[]}) {
  return <label className="field">
    <span>{person.full_name}{person.call_at ? ` · Call ${productionDateTime(person.call_at,zone).replace("T"," ")}` : ""}</span>
    {reported && reported.length > 0 && <small className="setup-warning">Reported conflict · {reported.join(" · ")}</small>}
    <select name={`attendance:${person.person_id}`} defaultValue={person.status ?? ""}>
      <option value={person.status === null ? "" : "unmarked"}>Unmarked</option><option value="present">Present</option>
      <option value="late">Late</option><option value="excused">Excused absence</option><option value="absent">Unexcused absence</option>
      <option value="conflict">Conflict</option><option value="released_early">Released early</option>
    </select>
  </label>;
}

function CallReview({review,zone}: {review:BookCallReview;zone:string}) {
  if (!review.roster.length) return <p>No accepted participants match this event’s calls. Add calls before reviewing availability.</p>;
  const responses = new Map(review.availability.map(response=>[response.person_id,response]));
  const otherCalls = Map.groupBy(review.overlaps,other=>other.person_id);
  return <ul className="compact-list">{review.roster.map(person=>{
    const start = productionDateTime(person.call_at,zone);
    const end = productionDateTime(person.ends_at,zone);
    const availability = reviewCallAvailability(responses.get(person.person_id),review.calendar,start,end);
    const conflicts = otherCalls.get(person.person_id) ?? [];
    return <li key={person.person_id}>
      <strong>{person.full_name}</strong><span>{start.replace("T"," ")} to {end.replace("T"," ")}</span>
      {availability.conflicts.map(conflict=><span className="setup-warning" key={conflict}>Reported unavailable · {conflict}</span>)}
      {!availability.conflicts.length && <span>{availability.reviewed ? "No reported unavailability in the overlapping responses."
        : "No submitted availability for this part of the call."}</span>}
      {conflicts.map(other=><span className="setup-warning" key={other.event_id}>
        Overlapping call · {other.title} · {productionDateTime(other.call_at,zone).replace("T"," ")}
      </span>)}
    </li>;
  })}</ul>;
}

function ScheduleForm({ project, audiences, canPublish, zone, event, newDate, conflictPeople }: {
  conflictPeople?: Record<string, ConflictPerson[]>; newDate?: string; project: string; audiences: Audience[]; canPublish: boolean; zone: string; event?: Schedule;
}) {
  const start = productionDateTime(event?.starts_at ?? null, zone);
  const end = productionDateTime(event?.ends_at ?? null, zone);
  const endDays = start && end
    ? Math.round((Date.parse(end.slice(0, 10)) - Date.parse(start.slice(0, 10))) / 86400000)
    : 0;
  return <form action={saveScheduleAction} className="stacked-form">
    <input type="hidden" name="projectId" value={project}/>
    {event && <input type="hidden" name="eventId" value={event.id}/>}
    <div className="form-row">
      <label className="field"><span>Title</span><input name="title" required maxLength={180} defaultValue={event?.title}/></label>
      <label className="field"><span>Event type</span><input name="eventType" required maxLength={80} defaultValue={event?.event_type ?? "Rehearsal"} list="production-event-types"/></label>
      <label className="field"><span>Location</span><input name="location" maxLength={500} defaultValue={event?.location}/></label>
    </div>
    <label className="checkline"><input type="checkbox" name="allDay" defaultChecked={isAllDay(event?.starts_at, event?.ends_at, zone)}/>All-day event (no start or end time), like “lighting plans due.” The time boxes below are ignored.</label>
    <div className="form-row">
      <label className="field"><span>Start date</span><input type="date" name="date" required defaultValue={start.slice(0,10) || newDate}/></label>
      <label className="field"><span>Start time</span><input type="time" name="start" defaultValue={start.slice(11)}/></label>
      <label className="field"><span>End time</span><input type="time" name="end" defaultValue={end.slice(11)}/></label>
      <label className="field"><span>Days after start for end time</span><input type="number" name="endDays" min={0} max={14} defaultValue={Math.max(0,endDays)}/></label>
    </div>
    {!event && <div className="form-row">
      <label className="field"><span>Repeat</span><select name="pattern"><option value="once">Once</option><option value="daily">Daily</option><option value="weekly">Weekly</option></select></label>
      <label className="field"><span>Occurrences (including first)</span><input type="number" name="count" min={1} max={52} defaultValue={1}/></label>
    </div>}
    <label className="field"><span>Rehearsal objectives</span><textarea name="objectives" maxLength={4000} defaultValue={event?.rehearsal_objectives}/></label>
    <label className="field"><span>Scenes, acts, or material</span><input name="material" maxLength={2000} defaultValue={event?.material}/></label>
    <fieldset><legend>Who can see this event?</legend>
      <p className="muted">For events without calls, like a production meeting or “scenic designs due,” tick the groups that should see it. If you tick none, nobody sees it. Events with calls are shown to the people called.</p>
      {audiences.map(audience => <label key={audience.id} className="checkline">
        <input name="audienceId" type="checkbox" value={audience.id} defaultChecked={event?.audience_ids.includes(audience.id)}/>{audience.name}
      </label>)}
    </fieldset>
    {conflictPeople && <OneOffConflictCheck peopleByDate={conflictPeople} audiences={audiences.map(audience=>({id:audience.id,name:audience.name,roleGroups:audience.role_groups,departments:audience.departments}))}/>}
    <label className="field"><span>Publication</span><select name="status" defaultValue={event?.publication_status ?? "draft"}>
      {(!event || event.publication_status === "draft") && <option value="draft">Draft</option>}
      {canPublish && <><option value="published">Published</option>{event && <option value="canceled">Canceled</option>}</>}
    </select></label>
    {event && canPublish && event.publication_status === "draft" && <label className="checkline">
      <input type="checkbox" name="acknowledgeConflicts"/>I have reviewed any reported conflicts for this event
      <small> If people called to this event have reported conflicts, publishing asks you to review them first.</small>
    </label>}
    <div className="top-actions"><button>{event ? "Save event" : "Add to schedule"}</button>
      {event && <button className="secondary" name="operation" value="duplicate">Save as a new event</button>}
    </div>
  </form>;
}

function SchedulePatternForm({project}: {project:string}) {
  return <form action={saveSchedulePatternAction} className="stacked-form">
    <input type="hidden" name="projectId" value={project}/>
    <div className="form-row">
      <label className="field"><span>Event title</span><input name="title" maxLength={120} required/></label>
      <label className="field"><span>Event type</span><input name="eventType" maxLength={80} required list="production-event-types" defaultValue="Rehearsal"/></label>
      <label className="field"><span>Repeat</span><select name="repeat">
        <option value="once">Once</option><option value="daily">Daily</option><option value="weekly">Weekly</option>
      </select></label>
    </div>
    <div className="form-row">
      <label className="field"><span>Start time</span><input type="time" name="start" required/></label>
      <label className="field"><span>End time</span><input type="time" name="end" required/></label>
      <label className="field"><span>Days after start for end time</span><input name="endDays" type="number" min={0} max={14} defaultValue={0}/></label>
    </div>
    <fieldset><legend>Optional group calls</legend>
      <p className="muted">Use a negative offset for an early call, zero for event start, and a positive offset for a later call.</p>
      {Array.from({length:4},(_,index)=><div className="form-row" key={index}>
        <label className="field"><span>Who is called</span><select name="callKind" aria-label={`Group call ${index + 1} audience`}>
          <option value="">Skip this row</option><option value="production">Entire production</option>
          <option value="role_group">Role group</option><option value="department">Department</option>
        </select></label>
        <label className="field"><span>Role group or department</span><input name="callTarget" maxLength={120} aria-label={`Group call ${index + 1} role group or department`}/></label>
        <label className="field"><span>Offset in minutes</span><input name="callOffset" type="number" min={-1440} max={1440} defaultValue={0} aria-label={`Group call ${index + 1} offset in minutes`}/></label>
      </div>)}
    </fieldset>
    <button>Save reusable pattern</button>
  </form>;
}

function MeetingForm({ project, canPublish, events, meeting }: {
  project: string; canPublish: boolean; events: Array<{id:string;title:string}>; meeting?: Meeting;
}) {
  return <form action={saveMeetingAction} className="stacked-form">
    <input type="hidden" name="projectId" value={project}/>
    {meeting && <><input type="hidden" name="meetingId" value={meeting.id}/><input type="hidden" name="version" value={meeting.updated_at}/></>}
    <div className="form-row">
      <label className="field"><span>Meeting title</span><input name="title" required maxLength={180} defaultValue={meeting?.title}/></label>
      <label className="field"><span>Meeting date</span><input type="date" name="date" required defaultValue={meeting?.meeting_date}/></label>
    </div>
    <label className="field"><span>Related calendar item</span><select name="eventId" defaultValue={meeting?.calendar_item_id ?? ""}>
      <option value="">No related item</option>{events.map(event => <option key={event.id} value={event.id}>{event.title}</option>)}
    </select></label>
    <label className="field"><span>Agenda and topics</span><textarea name="agenda" rows={4} defaultValue={meeting?.agenda}/></label>
    <label className="field"><span>Attendance</span><textarea name="attendance" rows={2} defaultValue={meeting?.attendance}/></label>
    <label className="field"><span>Minutes and decisions</span><textarea name="decisions" rows={4} defaultValue={meeting?.decisions}/></label>
    <label className="field"><span>Next meeting</span><input name="next" defaultValue={meeting?.next_meeting}/></label>
    <label className="field"><span>Status</span><select name="status" defaultValue={meeting?.status ?? "agenda"}>
      <option value="agenda">Agenda</option><option value="minutes">Draft minutes</option>
      {canPublish && <option value="published">Publish minutes to staff</option>}
    </select></label>
    <button>Save meeting</button>
  </form>;
}

const humanGroup = (group: string) => group.replace(/[_-]+/g, " ").replace(/\b\w/g, char => char.toUpperCase());
function PickList({ legend, name, options, selected, empty }: { legend: string; name: string; options: Array<{ value: string; label: string }>; selected: string[]; empty: string }) {
  const chosen = options.filter(option => selected.includes(option.value));
  return <details className="pick-list"><summary><strong>{legend}</strong> <span className="muted">{chosen.length ? chosen.map(option => option.label).join(", ") : "None selected"}</span></summary>
    {options.length ? options.map(option => <label className="checkline" key={option.value}>
      <input type="checkbox" name={name} value={option.value} defaultChecked={selected.includes(option.value)}/>{option.label}</label>) : <p className="muted">{empty}</p>}
  </details>;
}
function AudienceForm({ project, audience, groupOptions, departmentOptions }: { project: string; audience?: Audience; groupOptions: string[]; departmentOptions: string[] }) {
  return <form action={saveAudienceAction} className="stacked-form">
    <input type="hidden" name="projectId" value={project}/>
    {audience && <input type="hidden" name="audienceId" value={audience.id}/>}
    <div className="form-row">
      <label className="field"><span>Audience name</span><input name="name" required defaultValue={audience?.name}/></label>
      <label className="field"><span>Book address ending</span><input name="slug" pattern="[a-z0-9]+(-[a-z0-9]+)*" defaultValue={audience?.slug} placeholder="Leave blank to make one from the name"/>{audience ? <small>Changing this ending changes the group’s shareable address.</small> : <small>Optional. Lowercase letters, numbers and dashes.</small>}</label>
    </div>
    <PickList legend="Role groups" name="roleGroup" selected={audience?.role_groups ?? []} empty="No role groups are used in this show yet."
      options={[...new Set([...groupOptions, ...(audience?.role_groups ?? [])])].sort().map(value => ({ value, label: humanGroup(value) }))}/>
    <p className="muted">Everyone with a role in a ticked group is in this audience, such as Directorial Team.</p>
    <PickList legend="Departments" name="department" selected={audience?.departments ?? []} empty="No departments are set on this show’s roles yet."
      options={[...new Set([...departmentOptions, ...(audience?.departments ?? [])])].sort().map(value => ({ value, label: value }))}/>
    <fieldset><legend>Visible sections</legend>{bookSections.map(section => <label className="checkline" key={section}>
      <input type="checkbox" name="section" value={section} defaultChecked={audience?.sections.includes(section) ?? true}/>{section.replace("-", " ")}
    </label>)}</fieldset>
    <label className="checkline"><input type="checkbox" name="active" defaultChecked={audience?.active ?? true}/>Active audience</label>
    <button>Save audience</button>
  </form>;
}

export default async function OperationsPage({ params, searchParams }: {
  params: Promise<{projectId:string}>;
  searchParams: Promise<{
    tab?:string;success?:string;error?:string;from?:string;to?:string;status?:string;meetingEvent?:string;
    reviewEvent?:string;newDate?:string;day?:string;noticeChoice?:string;eventType?:string;audience?:string;participant?:string;department?:string;
  }>;
}) {
  const { projectId } = await params;
  await requireUser(`/projects/${projectId}/production-book/operations`);
  const query = await searchParams;
  const requestedTab = tabs.find(value => value === query.tab) ?? "schedule";
  const db = await createSupabaseServerClient();
  const [projectResult, settings, canSchedule, canReport, canPublish, canSettings, canAudience] = await Promise.all([
    db.from("projects").select("title,production_book_enabled,production_timezone").eq("id",projectId).maybeSingle(),
    db.from("production_book_settings").select("report_types,report_departments,report_defaults,email_updates_enabled,automatic_ack_reminders_since").eq("project_id",projectId).maybeSingle(),
    ...["manage_schedule","manage_reports","publish","manage_book","manage_audiences"].map(permission =>
      db.rpc("has_production_book_permission",{target_project_id:projectId,requested:permission})),
  ]);
  const project = projectResult.data;
  if (!project?.production_book_enabled) notFound();
  const enabledReports: string[] = settings.data?.report_types ?? [...bookReportTypes];
  const reportDefaults = bookReportDefaults.safeParse(settings.data?.report_defaults ?? {}).data;
  const available = tabs.filter(tab => ({
    schedule: canSchedule.data, meetings: canReport.data && (enabledReports.includes("meeting") || query.tab==="meetings"),
    attendance: canReport.data, notices: canPublish.data, settings: canSettings.data || canAudience.data,
  })[tab]);
  const tab = available.includes(requestedTab) ? requestedTab : available[0];
  if (!tab) notFound();
  const [audienceResult, meetingResult, actionResult, eventResult, scheduleResult, peopleResult] = await Promise.all([
    db.from("production_book_audiences").select("id,name,slug,role_groups,departments,sections,active").eq("project_id",projectId).order("sort_order"),
    tab === "meetings" ? db.from("production_meetings").select("*").eq("project_id",projectId).order("meeting_date",{ascending:false}).limit(40) : null,
    tab === "meetings" ? db.from("production_meeting_actions").select("*").eq("project_id",projectId).order("created_at",{ascending:false}).limit(250) : null,
    db.from("calendar_items").select("id,title,starts_at,ends_at,location").eq("project_id",projectId).not("starts_at","is",null).order("starts_at"),
    tab === "schedule" || tab === "notices" ? db.from("production_schedule_details").select("*").eq("project_id",projectId) : null,
    (tab === "meetings" || (tab === "settings" && canAudience.data)) ? db.from("role_assignments").select("people(id,display_name)").eq("project_id",projectId).eq("status","accepted") : null,
  ]);
  const audiences = (audienceResult.data ?? []) as Audience[];
  const memberships = tab === "settings" && canAudience.data && audiences.length
    ? await db.from("production_book_audience_people").select("audience_id,person_id").in("audience_id",audiences.map(audience=>audience.id))
    : null;
  const meetings = (meetingResult?.data ?? []) as Meeting[];
  const people = [...new Map((peopleResult?.data ?? []).flatMap(row => {
    const person = row.people as unknown as {id:string;display_name:string} | null;
    return person ? [[person.id,{id:person.id,full_name:productionRosterName(person,person.id)}] as const] : [];
  })).values()].sort((a,b) => a.full_name.localeCompare(b.full_name));
  const zone = project.production_timezone;
  const events = eventResult.data ?? [];
  const attendanceEvent = tab === "attendance" ? events.find(event=>event.id===query.meetingEvent) : undefined;
  const details = new Map((scheduleResult?.data ?? []).map(row => [row.calendar_item_id, row]));
  const reviewEvent = tab === "schedule" && query.reviewEvent && details.get(query.reviewEvent)?.publication_status !== "canceled"
    ? events.find(event=>event.id===query.reviewEvent && details.has(event.id)) : undefined;
  const [attendance,callReview,signInReview] = await Promise.all([
    attendanceEvent ? db.rpc("book_event_sign_in", {target_project:projectId,target_event:attendanceEvent.id}) : null,
    reviewEvent ? db.rpc("book_schedule_call_review", {target_project:projectId,target_event:reviewEvent.id}) : null,
    // Reported conflicts shown beside names on the sign-in sheet. Staff-only; failure just hides the badges.
    attendanceEvent ? db.rpc("book_schedule_call_review", {target_project:projectId,target_event:attendanceEvent.id}) : null,
  ]);
  const signInConflicts = new Map((signInReview?.data ? reportedConflicts(signInReview.data as BookCallReview, iso=>productionDateTime(iso,zone)) : [])
    .map(conflict=>[conflict.person_id,conflict.reasons]));
  const signIn = (attendance?.data ?? []) as SignInPerson[];
  const called = signIn.filter(person=>person.is_called);
  const additionalSignIn = signIn.filter(person=>!person.is_called);
  const dateMatchedSchedule = events.flatMap(event => {
    const detail = details.get(event.id);
    if (!detail) return [];
    const day = productionDateTime(event.starts_at,zone).slice(0,10);
    if ((query.from && day < query.from) || (query.to && day > query.to) ||
        (query.status && detail.publication_status !== query.status) ||
        (query.eventType && tab === "schedule" && detail.event_type !== query.eventType) ||
        (query.audience && tab === "schedule" && detail.audience_ids.length && !detail.audience_ids.includes(query.audience))) return [];
    return [{ ...event, ...detail } as Schedule];
  });
  const participant = z.string().uuid().safeParse(query.participant);
  const callFilterResult = tab === "schedule" ? await db.rpc("book_schedule_call_filter", {
    target_project:projectId,event_ids:dateMatchedSchedule.map(event=>event.id),
    participant:participant.data ?? null,requested_department:query.department?.trim().slice(0,120) || null,
  }) : null;
  const callFilter = callFilterResult?.data as CallFilter | null;
  const matchingEvents = new Set(callFilter?.event_ids ?? []);
  const schedule = callFilter ? dateMatchedSchedule.filter(event=>matchingEvents.has(event.id)) : dateMatchedSchedule;
  const eventTypes = [...new Set((scheduleResult?.data ?? []).map(row=>String(row.event_type)))].sort();
  const overlaps = new Set<string>();
  for (const [index, event] of schedule.entries()) {
    if (!event.location || !event.ends_at || event.publication_status === "canceled") continue;
    for (const other of schedule.slice(index+1)) {
      if (Date.parse(other.starts_at) >= Date.parse(event.ends_at)) break;
      if (other.publication_status !== "canceled" && event.location.trim().toLowerCase() === other.location.trim().toLowerCase()) {
        overlaps.add(event.id);
        overlaps.add(other.id);
      }
    }
  }
  const actions = actionResult?.data ?? [];
  const [noticeAnnouncements,noticeSheets] = tab === "notices" ? await Promise.all([
    db.from("production_announcements").select("id,title,audience_ids,person_ids,department").eq("project_id",projectId).eq("status","published"),
    db.from("production_call_sheets").select("id,title,sheet_date,revision,audience_ids").eq("project_id",projectId).eq("status","published"),
  ]) : [null,null];
  const noticeItems = [
    ...schedule.filter(event=>event.publication_status !== "draft")
      .map(event=>({id:event.id,kind:"event",title:`${event.title} · ${event.publication_status}`})),
    ...(noticeAnnouncements?.data ?? [])
      .map(item=>({id:item.id,kind:"announcement",title:item.title})),
    ...(noticeSheets?.data ?? [])
      .map(item=>({id:item.id,kind:"sheet",title:`${item.title} · ${item.sheet_date} · rev. ${item.revision}`})),
  ];
  const selectedNotice = tab==="notices" ? noticeItems.find(item=>`${item.kind}:${item.id}`===query.noticeChoice) : undefined;
  const noticePreview = selectedNotice ? await db.rpc("preview_book_notice_recipients",{
    target_project:projectId,notice_kind:selectedNotice.kind,item_id:selectedNotice.id,
  }) : null;
  const peopleById = new Map(people.map(person => [person.id,person.full_name]));
  const [members, grants, presets, availableTemplates, templateSteps, contactSettings, schedulePatterns, canApplyCalls] = await Promise.all([
    tab === "settings" && canSettings.data ? db.from("project_memberships").select("user_id,role,title,people(full_name)").eq("project_id",projectId).eq("active",true) : null,
    tab === "settings" && canSettings.data ? db.from("production_book_permissions").select("user_id,permission").eq("project_id",projectId) : null,
    (tab === "settings" && canSettings.data) || tab === "schedule" ? db.rpc("has_app_role",{allowed_roles:["admin","producer"]}) : null,
    tab === "settings" && canSettings.data ? db.from("production_book_templates").select("id,name,description,configuration").eq("active",true)
      .not("configuration->report_types","is",null).order("name").limit(40) : null,
    tab === "settings" && canSettings.data ? db.from("production_show_steps").select("id,title,reference,instructions")
      .eq("project_id",projectId).is("calendar_item_id",null).eq("active",true).order("position").limit(100) : null,
    tab === "settings" && canAudience.data ? db.from("production_book_contact_sharing").select("person_id,share_email,share_phone,audience_ids").eq("project_id",projectId) : null,
    tab === "schedule" ? db.from("production_book_templates").select("id,configuration").eq("active",true)
      .not("configuration->schedule_pattern","is",null).order("name").limit(50) : null,
    tab === "schedule" ? db.rpc("has_production_book_permission",{target_project_id:projectId,requested:"manage_calls"}) : null,
  ]);
  const [windowRows, calendarRow, responseRows, assignmentRows, offerRows, callRows, roleRows] = tab === "schedule" ? await Promise.all([
    db.from("project_conflict_windows").select("id,label,recurrence_type,day_of_week,event_date,starts_at,ends_at,call_type,max_call_minutes,collect_preferences,applies_to,required,instructions,schedule_category,location,include_in_audition,active").eq("project_id",projectId).eq("active",true),
    db.from("project_conflict_calendars").select("starts_on,ends_on,excluded_dates").eq("project_id",projectId).maybeSingle(),
    db.from("rehearsal_conflict_responses").select("id,person_id,source_type,source_id,responses,one_off_conflicts,general_notes,submitted_at,people(display_name,email)").eq("project_id",projectId).order("submitted_at",{ascending:false}),
    db.from("role_assignments").select("person_id,role_id,people(display_name,email),project_roles(name,role_group,department)").eq("project_id",projectId).eq("status","accepted"),
    db.from("casting_offers").select("id,status,released_at").eq("project_id",projectId),
    db.from("production_event_calls").select("id,calendar_item_id,target_type,target_id,target_key,call_at,release_at,notes").eq("project_id",projectId).order("call_at"),
    db.from("project_roles").select("id,name,role_group,department").eq("project_id",projectId).order("name"),
  ]) : [null,null,null,null,null,null,null];
  const eventStarts = events.map(event=>productionDateTime(event.starts_at,zone));
  const planWindows = (windowRows?.data ?? []) as unknown as ConflictWindowSnapshot[];
  const planCalendar = (calendarRow?.data ?? null) as ConflictCalendarSnapshot;
  const planDays = scheduleOccurrences(planWindows as unknown as ScheduleWindow[], planCalendar);
  // Same cast roster and answers the Company Availability page uses.
  const castPeople = new Map<string,CompanyAvailabilityPerson>();
  const personRoleIds = new Map<string,string[]>();
  const personDepartments = new Map<string,string[]>();
  for (const row of (assignmentRows?.data ?? []) as unknown as Array<{person_id:string;people:{display_name:string;email:string}|null;project_roles:{name:string;role_group:string}|null}>) {
    if (!row.people || !row.project_roles) continue;
    const current = castPeople.get(row.person_id) ?? {id:row.person_id,name:productionRosterName(row.people,row.person_id),email:row.people.email||"",roles:[],roleGroups:[]};
    if (!current.roles.includes(row.project_roles.name)) current.roles.push(row.project_roles.name);
    if (!current.roleGroups.includes(row.project_roles.role_group)) current.roleGroups.push(row.project_roles.role_group);
    castPeople.set(row.person_id,current);
    const asRow = row as unknown as {role_id:string|null;project_roles:{department?:string|null}|null};
    if (asRow.role_id) personRoleIds.set(row.person_id,[...(personRoleIds.get(row.person_id)??[]),asRow.role_id]);
    if (asRow.project_roles?.department) personDepartments.set(row.person_id,[...(personDepartments.get(row.person_id)??[]),asRow.project_roles.department]);
  }
  // Actors who accepted an offer but have not been released yet have no official assignment, so use their offer answers.
  const unreleasedOffers = new Set((offerRows?.data ?? []).filter(offer=>offer.status==="accepted"&&!offer.released_at).map(offer=>offer.id));
  let pendingCast = 0;
  for (const response of (responseRows?.data ?? []) as unknown as Array<{person_id:string;source_type:string;source_id:string;people:{display_name:string;email:string}|null}>) {
    if (response.source_type!=="casting_offer"||!unreleasedOffers.has(response.source_id)||castPeople.has(response.person_id)) continue;
    castPeople.set(response.person_id,{id:response.person_id,name:productionRosterName(response.people,response.person_id),email:response.people?.email||"",roles:["Cast"],roleGroups:["cast"]});
    pendingCast += 1;
  }
  const activeOffers = new Set((offerRows?.data ?? []).filter(offer=>offer.status!=="superseded").map(offer=>offer.id));
  const planResponses = ((responseRows?.data ?? []) as unknown as CompanyAvailabilityResponse[]).filter(response=>response.source_type!=="casting_offer"||activeOffers.has(response.source_id));
  const daySummaries = new Map<string,DaySummary>();
  const dayPeople = new Map<string,ConflictPerson[]>();
  if (tab === "schedule") {
    const calls = buildCompanyAvailabilityCalls({windows:planWindows,calendar:planCalendar,people:[...castPeople.values()].filter(person=>person.roleGroups.includes("cast")),responses:planResponses,showNotes:false});
    for (const call of calls) {
      daySummaries.set(call.key,summarizeDay(call.people));
      dayPeople.set(call.key,call.people.flatMap(person=>person.status==="unavailable"||person.status==="partially_available"
        ? [{id:person.id,name:person.name,status:person.status,detail:person.detail,roleGroups:person.roleGroups,
            roleIds:personRoleIds.get(person.id)??[],departments:personDepartments.get(person.id)??[]}] : []));
    }
  }
  const todayLocal = productionDateTime(new Date().toISOString(),zone).slice(0,10);
  const upcomingPlan = planDays.filter(day=>day.date >= todayLocal);
  const roleList = (roleRows?.data ?? []) as Array<{id:string;name:string;role_group:string;department:string|null}>;
  const audienceNames = new Map(audiences.map(audience=>[audience.id,audience.name]));
  const roleNames = new Map(roleList.map(role=>[role.id,role.name]));
  const callLabel = (call:{target_type:string;target_id:string|null;target_key:string}) =>
    call.target_type==="production" ? "Everyone in the production" :
    call.target_type==="person" ? castPeople.get(call.target_id??"")?.name ?? "A person" :
    call.target_type==="role" ? roleNames.get(call.target_id??"") ?? "A role" :
    call.target_type==="audience" ? audienceNames.get(call.target_id??"") ?? "A participant-access group" :
    call.target_key.replaceAll("_"," ").replace(/^./,letter=>letter.toUpperCase());
  const callsByEvent = new Map<string,PanelDay["calls"]>();
  for (const call of (callRows?.data ?? []) as Array<{id:string;calendar_item_id:string;target_type:string;target_id:string|null;target_key:string;call_at:string;release_at:string|null;notes:string}>) {
    const list = callsByEvent.get(call.calendar_item_id) ?? [];
    list.push({id:call.id,who:callLabel(call),start:productionDateTime(call.call_at,zone).slice(11,16),end:call.release_at ? productionDateTime(call.release_at,zone).slice(11,16) : "",notes:call.notes});
    callsByEvent.set(call.calendar_item_id,list);
  }
  const panelDays: PanelDay[] = [];
  const usedPlanKeys = new Set<string>();
  for (const event of schedule) {
    const local = productionDateTime(event.starts_at,zone), endLocal = productionDateTime(event.ends_at,zone);
    const match = planDays.find(day=>`${day.date}T${day.start}`===local.slice(0,16));
    if (match) usedPlanKeys.add(match.key);
    const summary = match ? daySummaries.get(match.key) : undefined;
    panelDays.push({id:event.id,eventId:event.id,windowId:match ? match.key.split(":")[0] : null,date:local.slice(0,10),title:event.title,
      start:local.slice(11,16),end:(endLocal||local).slice(11,16),tone:summary?.tone,status:summary?.label,canceled:event.publication_status==="canceled",draft:event.publication_status==="draft",
      visibleTo:(event.audience_ids??[]).length ? (event.audience_ids as string[]).map(id=>audienceNames.get(id)??"a group").join(", ") : undefined,
      people:match ? dayPeople.get(match.key) ?? [] : [],calls:callsByEvent.get(event.id) ?? [],noConflictData:!match});
  }
  for (const day of upcomingPlan) {
    if (usedPlanKeys.has(day.key) || occurrenceHasEvent(day,eventStarts)) continue;
    const summary = daySummaries.get(day.key);
    panelDays.push({id:day.key,eventId:null,windowId:day.key.split(":")[0],date:day.date,title:day.title,start:day.start,end:day.end,
      tone:summary?.tone ?? "none",status:summary?.label ?? "No availability answers yet",people:dayPeople.get(day.key) ?? [],calls:[]});
  }
  const conflictPeopleByDate: Record<string, ConflictPerson[]> = {};
  for (const day of planDays) {
    const list = conflictPeopleByDate[day.date] ?? (conflictPeopleByDate[day.date] = []);
    for (const person of dayPeople.get(day.key) ?? []) {
      const existing = list.find(item => item.id === person.id);
      if (!existing) list.push(person);
      else if (person.status === "unavailable" && existing.status !== "unavailable") Object.assign(existing, person);
    }
  }
  const callChoices = {
    roleGroups:[...new Set(roleList.map(role=>role.role_group).filter(Boolean))].sort(),
    departments:[...new Set(roleList.map(role=>role.department ?? "").filter(Boolean))].sort(),
    audiences:audiences.filter(audience=>audience.active).map(audience=>({id:audience.id,name:audience.name})),
    roles:roleList.map(role=>({id:role.id,name:role.name})),
    people:[...castPeople.values()].map(person=>({id:person.id,name:person.name})).sort((a,b)=>a.name.localeCompare(b.name)),
  };
  const memberNames = new Map<string,string>();
  for (const member of members?.data ?? []) {
    const person = member.people as unknown as {full_name:string} | null;
    memberNames.set(member.user_id, person?.full_name || member.title || `${member.role.replaceAll("_"," ")} · …${member.user_id.slice(-8)}`);
  }

  const moduleRows = [
    {id:"overview",label:"Overview",permissions:["manage_book"]},{id:"directory",label:"Company directory",permissions:["manage_book"]},
    {id:"resources",label:"Resources and links",permissions:["manage_resources"]},{id:"schedule",label:"Schedule",permissions:["manage_schedule"]},
    {id:"announcements",label:"Announcements",permissions:["manage_announcements"]},{id:"call-sheets",label:"Call sheets",permissions:["manage_calls","publish"]},
  ];
  const editorsFor = (permissions: string[]) => [...new Set((grants?.data ?? []).filter(row=>permissions.includes(row.permission)).map(row=>memberNames.get(row.user_id) ?? "Inactive member"))];
  return <div className="page workspace-page">
    <div className="page-header"><div><p className="eyebrow">Production Book</p><h1>{project.title}</h1></div>
      <div className="top-actions">{canReport.data && <Link className="button secondary" href={`/projects/${projectId}/production-book/show-running`}>Show running</Link>}
        <Link className="button secondary" href={`/projects/${projectId}/production-book`}>Book workspace</Link></div></div>
    <ProjectWorkspaceNav projectId={projectId} active="production-book"/>
    <nav className="setup-step-nav" aria-label="Operations sections">
      {available.filter(item=>item!=="meetings" || enabledReports.includes("meeting")).map(section => <Link aria-current={tab === section ? "page" : undefined} className={tab === section ? "active" : ""} key={section} href={`?tab=${section}`}>{section[0].toUpperCase() + section.slice(1)}</Link>)}
    </nav>
    <FeedbackBanner error={query.error} success={query.success}/>
    {settings.data?.email_updates_enabled && tab !== "notices" && <PendingChangesBanner projectId={projectId} summary={await loadPendingChanges(projectId)}/>}
    {tab === "schedule" && <ScheduleWorkspace days={panelDays} choices={callChoices} zone={zone} projectId={projectId} openDay={query.day}
      actions={{save:saveDayCallsAction,update:updateDayCallAction,remove:removeDayCallAction,deleteDraft:deleteDraftEventAction,publish:publishDayEventAction}}/>}
    {tab === "schedule" && <section className="panel" id="production-schedule-days">
      <div className="section-heading"><div><p className="eyebrow">From your production schedule</p><h2>Rehearsals and show dates you already set up</h2>
        <p className="muted">This list comes straight from Schedule &amp; Conflicts. Change dates there, not here. Press “Add calls” to choose who is called on a day. Nothing is shown to participants until you publish it.</p></div>
        <Link className="button secondary" href={`/projects/${projectId}/conflicts`}>Edit production schedule</Link></div>
      {(responseRows?.error || assignmentRows?.error || windowRows?.error) ? <p className="setup-warning">Availability could not be loaded: {(responseRows?.error ?? assignmentRows?.error ?? windowRows?.error)?.message}</p> :
        <p className="muted">Colors use {[...castPeople.values()].filter(person=>person.roleGroups.includes("cast")).length} cast members{pendingCast ? ` (${pendingCast} accepted, not yet released)` : ""} and {planResponses.length} submitted availability answers.</p>}
      {!planDays.length ? <p className="empty-state">No production schedule yet. Add your rehearsal days and show dates under Schedule &amp; Conflicts and they will appear here.</p> :
      <div className="compact-list">{upcomingPlan.slice(0,60).map(day=>{
        const done = occurrenceHasEvent(day,eventStarts);
        const summary = daySummaries.get(day.key);
        return <div className="compact-row" id={`plan-${day.key}`} key={day.key}>
          <div><strong>{day.title}</strong><span>{day.date} · {day.start}–{day.end}{day.location ? ` · ${day.location}` : ""} · {scheduleCategoryLabels[day.category as ScheduleCategory] ?? day.category}</span>
            {summary && <span className="day-status" data-tone={summary.tone}><i aria-hidden="true" style={{background:dayToneColors[summary.tone].color}}/>{summary.label}</span>}</div>
          <OpenDayButton id={done ? (panelDays.find(item=>item.eventId&&item.windowId===day.key.split(":")[0]&&`${item.date}T${item.start}`===`${day.date}T${day.start}`)?.id ?? day.key) : day.key}>{done ? "Edit calls" : "Add calls"}</OpenDayButton>
        </div>;})}
        {upcomingPlan.length > 60 && <p className="muted">Showing the next 60 days.</p>}</div>}
    </section>}
    {tab === "schedule" && <div className="grid two">
      <section className="panel" id="one-off"><h2>Add a one-off event</h2><p className="muted">For events that are not part of your production schedule, such as a fitting or a guest visit. Times use {zone}.</p><datalist id="production-event-types">{["Rehearsal","Production Meeting","Design Deadline","Due Date","Fitting","Tech","Dress","Performance","Work Call","Load-In","Strike"].map(kind => <option key={kind} value={kind}/>)}</datalist>
        <ScheduleForm project={projectId} conflictPeople={conflictPeopleByDate} audiences={audiences.filter(a=>a.active)} canPublish={Boolean(canPublish.data)} zone={zone} newDate={/^\d{4}-\d{2}-\d{2}$/.test(query.newDate ?? "") ? query.newDate : undefined}/>
      </section>
      <section className="panel"><h2>Schedule</h2>
        <form className="form-row"><input type="hidden" name="tab" value="schedule"/>
          <label className="field"><span>From</span><input name="from" type="date" defaultValue={query.from}/></label>
          <label className="field"><span>To</span><input name="to" type="date" defaultValue={query.to}/></label>
          <label className="field"><span>Status</span><select name="status" defaultValue={query.status ?? ""}><option value="">All</option><option value="draft">Draft</option><option value="published">Published</option><option value="canceled">Canceled</option></select></label>
          <label className="field"><span>Event type</span><select name="eventType" defaultValue={query.eventType ?? ""}>
            <option value="">All event types</option>{eventTypes.map(type=><option key={type} value={type}>{type}</option>)}
          </select></label>
          <label className="field"><span>Visible to audience</span><select name="audience" defaultValue={query.audience ?? ""}>
            <option value="">All audiences</option>{audiences.filter(a=>a.active).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
          </select></label>
          {callFilter && <>
            <label className="field"><span>Called participant</span><select name="participant" defaultValue={query.participant ?? ""}>
              <option value="">All participants</option>{callFilter.people.map(person=><option key={person.id} value={person.id}>{person.full_name}</option>)}
            </select></label>
            <label className="field"><span>Called department</span><select name="department" defaultValue={query.department ?? ""}>
              <option value="">All departments</option>{callFilter.departments.map(department=><option key={department} value={department}>{department}</option>)}
            </select></label>
          </>}
          <button>Filter</button>
        </form>
        <p className="callout-panel">Planning a time? <Link href={`/projects/${projectId}/availability`}>Open Company Availability</Link> for a calendar of who reported being unavailable, by day, call or person.</p>
        {callFilterResult?.error && <p role="alert" className="setup-warning">Participant and department filters could not be loaded.</p>}
        {!schedule.length && <p className="muted">No Production Book events match this view.</p>}
        <div className="stacked-form">{schedule.map(event => <details className="assignment-card" key={event.id} id={`book-event-${event.id}`}>
          <summary><strong>{event.title}</strong><span>{productionDateTime(event.starts_at,zone).replace("T"," ")} · {event.publication_status}</span></summary>
          {overlaps.has(event.id) && <p className="setup-warning">This event overlaps another booking at the same location.</p>}
          {event.publication_status !== "canceled" && <p><Link className="button secondary" href={`?tab=schedule&reviewEvent=${event.id}#call-review`}>Review calls and conflicts</Link></p>}
          {event.publication_status !== "draft" && !canPublish.data ? <p className="muted">Publication permission is required to edit this event.</p>
            : <ScheduleForm project={projectId} audiences={audiences} event={event} zone={zone} canPublish={Boolean(canPublish.data)}/>}
        </details>)}</div>
      </section>
    </div>}
    {reviewEvent && <section className="panel" id="call-review">
      <h2>Call review · {reviewEvent.title}</h2>
      <p className="muted">Review the saved calls and submitted availability before publishing. Overlaps include other draft and published calls in this production.</p>
      {callReview?.error ? <p role="alert" className="setup-warning">Could not review this event’s calls and availability.</p>
        : callReview?.data && <CallReview review={callReview.data as BookCallReview} zone={zone}/>}
    </section>}
    {tab === "schedule" && <section className="panel"><h2>Reusable schedule and call patterns</h2>
      <p className="muted">Choose new dates and a location for this production. Patterns create draft events in {zone}. Group calls from a pattern keep their offsets if the event moves.</p>
      {schedulePatterns?.error && <p role="alert">Schedule patterns could not be loaded.</p>}
      {(schedulePatterns?.data ?? []).flatMap(template=>{
        const parsed = productionSchedulePattern.safeParse(template.configuration?.schedule_pattern);
        if (!parsed.success) return [];
        const pattern = parsed.data;
        return <details className="assignment-card" key={template.id}>
          <summary><strong>{pattern.title}</strong><span>{pattern.event_type} · {pattern.repeat}</span></summary>
          <p>{pattern.start}–{pattern.end}{pattern.end_days ? ` · Ends ${pattern.end_days} day(s) later` : ""}</p>
          {pattern.calls.length > 0 && <ul className="compact-list">{pattern.calls.map((call,index)=><li key={index}>
            <strong>{call.kind === "production" ? "Entire production" : call.target}</strong>
            <span>{formatGroupCallOffset(call.offset_minutes)}</span>
          </li>)}</ul>}
          {pattern.calls.length > 0 && !canApplyCalls?.data ? <p>Call editing permission is required to apply this pattern.</p>
            : <form action={applySchedulePatternAction} className="stacked-form">
              <input type="hidden" name="projectId" value={projectId}/>
              <input type="hidden" name="templateId" value={template.id}/>
              <input type="hidden" name="templateVersion" value={productionBookTemplateVersion(template.configuration)}/>
              <div className="form-row">
                <label className="field"><span>First date</span><input name="firstDate" type="date" required/></label>
                <label className="field"><span>Location</span><input name="location" maxLength={500}/></label>
                {pattern.repeat === "once" ? <input type="hidden" name="occurrences" value={1}/>
                  : <label className="field"><span>Occurrences</span><input type="number" name="occurrences" min={1} max={52} defaultValue={1} required/></label>}
              </div>
              <label className="checkline"><input name="confirmPattern" type="checkbox" required/>Create these draft events and group calls.</label>
              <button>Apply pattern</button>
            </form>}
        </details>;
      })}
      {presets?.data && <details className="assignment-card"><summary>Create a reusable pattern</summary>
        <SchedulePatternForm project={projectId}/>
      </details>}
    </section>}
    {tab === "meetings" && <div className="grid two">
      <main className="grid">
        {enabledReports.includes("meeting") && <section className="panel"><h2>New production meeting</h2><MeetingForm project={projectId} events={events} canPublish={Boolean(canPublish.data)}/></section>}
        <section className="panel"><h2>Meeting history</h2>
          {!meetings.length && <p className="muted">Create an agenda for the first production meeting.</p>}
          <div className="stacked-form">{meetings.map(meeting => <details className="assignment-card" key={meeting.id}>
            <summary><strong>{meeting.title}</strong><span>{meeting.meeting_date} · {meeting.status}</span></summary>
            {meeting.status === "published" ? <dl>
              {[["Agenda",meeting.agenda],["Attendance",meeting.attendance],["Decisions and minutes",meeting.decisions],["Next meeting",meeting.next_meeting]]
                .map(([label,value])=>value && <div key={label}><dt><strong>{label}</strong></dt><dd className="book-prose">{value}</dd></div>)}
            </dl> : <MeetingForm project={projectId} meeting={meeting} events={events} canPublish={Boolean(canPublish.data)}/>}
            {actions.some(action=>action.meeting_id===meeting.id) && <ul className="compact-list">{actions.filter(action=>action.meeting_id===meeting.id).map(action=>
              <li key={action.id}>{action.action} · {action.completed_at ? "Complete" : "Open"}</li>)}</ul>}
          </details>)}</div>
        </section>
      </main>
      <aside className="panel"><h2>Open actions</h2><p className="muted">Open work carries forward across production meetings.</p>
        {actions.filter(action=>!action.completed_at).map(action => <div className="assignment-card" key={action.id}>
          <strong>{action.action}</strong><p>{[peopleById.get(action.owner_person_id) ?? "Unassigned",action.department,action.due_on].filter(Boolean).join(" · ")}</p>
          <form action={completeMeetingActionItem}><input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="id" value={action.id}/><button className="secondary">Mark complete</button></form>
        </div>)}
        {meetings.length > 0 && <form className="stacked-form" action={addMeetingActionItem}>
          <input type="hidden" name="projectId" value={projectId}/>
          <label className="field"><span>Meeting</span><select name="meetingId">{meetings.map(meeting=><option value={meeting.id} key={meeting.id}>{meeting.title} · {meeting.meeting_date}</option>)}</select></label>
          <label className="field"><span>Action</span><textarea name="action" required/></label>
          <label className="field"><span>Department</span><input name="department"/></label>
          <label className="field"><span>Owner</span><select name="owner"><option value="">Unassigned</option>{people.map(person=><option key={person.id} value={person.id}>{person.full_name}</option>)}</select></label>
          <label className="field"><span>Due date</span><input type="date" name="dueOn"/></label><button>Add action</button>
        </form>}
      </aside>
    </div>}
    {tab === "attendance" && <section className="panel"><h2>Stage management sign-in</h2>
      <p className="muted">Scheduled calls build the sign-in list. Use the additional roster for walk-ins and other approved attendance.</p>
      <form className="form-row"><input type="hidden" name="tab" value="attendance"/>
        <label className="field"><span>Event</span><select name="meetingEvent" defaultValue={attendanceEvent?.id ?? ""} required>
          <option value="">Choose an event</option>{events.map(event=><option key={event.id} value={event.id}>{event.title} · {productionDateTime(event.starts_at,zone).replace("T"," ")}</option>)}
        </select></label><button>Open sign-in</button>
      </form>
      {attendance?.error && <p role="alert" className="setup-warning">Could not load sign-in for this event.</p>}
      {attendanceEvent && !attendance?.error && <form className="stacked-form" action={saveBookAttendanceAction}>
        <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="eventId" value={attendanceEvent.id}/>
        {called.length ? <fieldset><legend>Called participants</legend>
          {called.map(person=><SignInRow key={person.person_id} person={person} zone={zone} reported={signInConflicts.get(person.person_id)}/>)}
        </fieldset> : <p>No accepted participants match this event’s calls yet.</p>}
        {additionalSignIn.length > 0 && <details open={additionalSignIn.some(person=>person.status && person.status !== "unmarked")}>
          <summary>Additional production roster</summary>
          {additionalSignIn.map(person=><SignInRow key={person.person_id} person={person} zone={zone}/>)}
        </details>}
        {signIn.length ? <button>Save attendance</button> : <p>No participants have accepted a role for this production.</p>}
      </form>}
    </section>}
    {tab === "notices" && <section className="panel"><h2>Production Book email notices</h2>
      <p className="muted">Review eligible recipients for a published item. The email directs them to the Production Book link they already have.</p>
      {settings.data?.email_updates_enabled ? <ProductionBookNoticeForm projectId={projectId} items={noticeItems} selected={selectedNotice} recipients={noticePreview?.data ?? []}/>
        : <p>Email updates are disabled in this production’s settings.</p>}
    </section>}
    {tab === "settings" && <div className="grid two">
      {canSettings.data && <section className="panel" id="report-choices"><h2>Staff meeting and report forms</h2><p>Turn off a form to hide it from the staff workspace. Saved records remain available to staff.</p>
        <div className="top-actions">
          {!enabledReports.includes("meeting") && canReport.data && <Link href={`/projects/${projectId}/production-book/operations?tab=meetings`}>Meeting history</Link>}
          {!enabledReports.some(type=>type==="rehearsal" || type==="performance") && canReport.data && <Link href={`/projects/${projectId}/production-book/manage/reports`}>Report history</Link>}
        </div>
        <form action={saveReportChoicesAction}><input type="hidden" name="projectId" value={projectId}/>
          {bookReportTypes.map(type=><label className="checkline" key={type}><input type="checkbox" name="reportType" value={type} defaultChecked={enabledReports.includes(type)}/>{reportLabels[type]}</label>)}
          <button>Save report choices</button>
        </form>
        <details><summary>Report departments and defaults</summary>
          <form className="stacked-form" action={saveBookReportConfigurationAction}>
            <input type="hidden" name="projectId" value={projectId}/>
            <label className="field"><span>Departments (one per line)</span><textarea name="reportDepartments" rows={8} required
              defaultValue={(settings.data?.report_departments ?? reportDepartments).join("\n")}/></label>
            <label className="field"><span>Default rehearsal plan</span><textarea name="defaultRehearsalPlan" maxLength={4000} rows={3} defaultValue={reportDefaults?.rehearsalPlan}/></label>
            <label className="field"><span>Default performance handoff</span><textarea name="defaultPerformanceHandoff" maxLength={4000} rows={3} defaultValue={reportDefaults?.performanceHandoff}/></label>
            <button>Save report configuration</button>
          </form>
        </details>
      </section>}
      {canSettings.data && <section className="panel"><h2>Email updates</h2>
        <form className="stacked-form" action={setBookEmailUpdatesAction}>
          <input type="hidden" name="projectId" value={projectId}/>
          <label className="checkline"><input name="enabled" type="checkbox" defaultChecked={Boolean(settings.data?.email_updates_enabled)}/>Allow production email notices and acknowledgment reminders</label>
          <label className="checkline"><input name="automaticReminders" type="checkbox" defaultChecked={Boolean(settings.data?.automatic_ack_reminders_since)}/>
            Schedule one reminder for each acknowledgment that becomes overdue after enabling this setting
          </label>
          <p className="muted">The daily job skips completed or replaced requests. Turning off email updates also stops these reminders.</p>
          <button>Save email setting</button>
        </form>
      </section>}
      {canSettings.data && <section className="panel"><h2>Participant onboarding</h2>
        <p>After role acceptance, the welcome email includes an individual Production Book link. The link uses that person’s current permissions and can be revoked under Participant access.</p>
        <Link href={`/projects/${projectId}/production-book/manage/access`}>Review participant access</Link>
      </section>}
      {canAudience.data && <section className="panel" id="audience-configuration"><h2>Audience configuration</h2>
        <details className="assignment-card"><summary>New audience</summary><AudienceForm project={projectId} groupOptions={callChoices.roleGroups} departmentOptions={callChoices.departments}/></details>
        {audiences.map(audience=><details key={audience.id} className="assignment-card"><summary>{audience.name} · {audience.active ? "Active" : "Inactive"}</summary>
          <AudienceForm project={projectId} audience={audience} groupOptions={callChoices.roleGroups} departmentOptions={callChoices.departments}/>
          <form action={saveAudienceMembersAction} className="stacked-form">
            <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="audienceId" value={audience.id}/>
            <label className="field"><span>Additional individual members</span>
              <select name="memberId" multiple size={Math.min(8,Math.max(2,people.length))} defaultValue={(memberships?.data ?? []).filter(member=>member.audience_id===audience.id).map(member=>member.person_id)}>
                {people.map(person=><option key={person.id} value={person.id}>{person.full_name}</option>)}
              </select><small>Role-group and department members are included automatically.</small>
            </label><button>Save additional members</button>
          </form>
        </details>)}
      </section>}
      {canAudience.data && <section className="panel"><h2>Company contact visibility</h2>
        <p>Contact details are private until authorized for this production. Changes apply to the web book and future downloads.</p>
        {people.map(person=>{
          const sharing = contactSettings?.data?.find(row=>row.person_id===person.id);
          return <details className="assignment-card" key={person.id}><summary>{person.full_name}</summary>
            <form className="stacked-form" action={saveContactSharingAction}>
              <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="personId" value={person.id}/>
              <label className="checkline"><input type="checkbox" name="shareEmail" defaultChecked={Boolean(sharing?.share_email)}/>Share email <small>(email is always shown on the face sheet; this box has no effect on it)</small></label>
              <label className="checkline"><input type="checkbox" name="sharePhone" defaultChecked={Boolean(sharing?.share_phone)}/>Share phone</label>
              <fieldset><legend>Limit to audiences</legend><small>Leave empty to share the selected fields with all directory viewers.</small>
                {audiences.filter(a=>a.active).map(audience=><label className="checkline" key={audience.id}>
                  <input type="checkbox" name="audienceId" value={audience.id} defaultChecked={sharing?.audience_ids.includes(audience.id)}/>{audience.name}
                </label>)}
              </fieldset>
              <label className="checkline"><input type="checkbox" name="confirmed"/>This person has authorized sharing the selected fields</label>
              <button>Save contact visibility</button>
            </form>
          </details>;
        })}
      </section>}
      {canAudience.data && audiences.length > 0 && <section className="panel" id="who-sees-each-section">
        <div className="section-heading"><div><p className="eyebrow">Sections</p><h2>Who sees and edits each section</h2>
          <p className="muted">Tick the groups who can see each section of the Book. Sensitive sections can stay with staff only. Groups come from your production’s roles.</p></div></div>
        <form action={saveModuleVisibilityAction} className="stacked-form"><input type="hidden" name="projectId" value={projectId}/>
          <div className="table-scroll"><table className="data-table"><thead><tr><th scope="col">Section</th>
            {audiences.filter(a=>a.active).map(a=><th scope="col" key={a.id}>{a.name}</th>)}<th scope="col">Who can edit</th></tr></thead><tbody>
            {moduleRows.map(row=><tr key={row.id}><th scope="row">{row.label}</th>
              {audiences.filter(a=>a.active).map(a=><td key={a.id}><label className="checkline"><input type="checkbox" name="view" value={`${a.id}:${row.id}`}
                defaultChecked={(a as unknown as {sections?:string[]}).sections?.includes(row.id)} aria-label={`${a.name} can see ${row.label}`}/><span className="sr-only">{a.name} can see {row.label}</span></label></td>)}
              <td>{editorsFor(row.permissions).length ? editorsFor(row.permissions).join(", ") : <span className="muted">Project managers and producers</span>}</td></tr>)}
          </tbody></table></div>
                    <button type="submit">Save who sees each section</button></form>
      </section>}
      {canSettings.data && memberNames.size > 0 && <section className="panel" id="who-edits-each-section">
        <div className="section-heading"><div><p className="eyebrow">Editors</p><h2>Who can edit each section</h2>
          <p className="muted">Editors can change a section’s content. They don’t need to be project managers. Project managers and producers can always edit everything.</p></div></div>
        <div className="table-scroll"><table className="data-table"><thead><tr><th scope="col">Section</th><th scope="col">Editors</th><th scope="col">Add an editor</th></tr></thead><tbody>
          {moduleRows.map(row=>{
            const editorIds=[...new Set((grants?.data ?? []).filter(g=>row.permissions.includes(g.permission)).map(g=>g.user_id))];
            return <tr key={row.id}><th scope="row">{row.label}</th>
              <td>{editorIds.length ? <ul className="compact-list">{editorIds.map(id=><li key={id}><strong>{memberNames.get(id) ?? "Inactive member"}</strong>
                <form action={changeBookPermissionAction}><input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="userId" value={id}/><input type="hidden" name="intent" value="revoke"/>
                  {row.permissions.map(permission=><input key={permission} type="hidden" name="permission" value={permission}/>)}
                  <button className="secondary" aria-label={`Remove ${memberNames.get(id) ?? "this editor"} as an editor of ${row.label}`}>Remove</button></form></li>)}</ul>
                : <span className="muted">No extra editors yet</span>}</td>
              <td><form action={changeBookPermissionAction} className="inline-form"><input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="intent" value="grant"/>
                {row.permissions.map(permission=><input key={permission} type="hidden" name="permission" value={permission}/>)}
                <label className="field"><span className="sr-only">Person to add as editor of {row.label}</span>
                  <select name="userId">{[...memberNames].filter(([id])=>!editorIds.includes(id)).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
                <button>Add editor</button></form></td></tr>;
          })}
        </tbody></table></div>
      </section>}
      {canSettings.data && <section className="panel"><h2>Staff access</h2>
        <p className="muted">Choose from active project members. Project managers and producers retain their built-in access.</p>
        {[...memberNames].length > 0 && <form action={changeBookPermissionAction} className="stacked-form">
          <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="intent" value="grant"/>
          <label className="field"><span>Project member</span><select name="userId">{[...memberNames].map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
          <label className="field"><span>Permission</span><select name="permission" defaultValue="manage_reports">
            {bookEditorPermissions.map(permission=><option key={permission} value={permission}>{permission.replaceAll("_"," ")}</option>)}
          </select></label><button>Grant permission</button>
        </form>}
        <ul className="compact-list">{(grants?.data ?? []).map(row=><li key={`${row.user_id}:${row.permission}`}>
          <strong>{memberNames.get(row.user_id) ?? "Inactive member"}</strong><span>{row.permission.replaceAll("_"," ")}</span>
          <form action={changeBookPermissionAction}>
            <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="userId" value={row.user_id}/>
            <input type="hidden" name="permission" value={row.permission}/><input type="hidden" name="intent" value="revoke"/>
            <button className="secondary">Revoke explicit grant</button>
          </form>
        </li>)}</ul>
      </section>}
      {canSettings.data && <section className="panel"><h2>Production Book templates</h2>
        {presets?.data && <form action={saveBookPresetAction} className="stacked-form">
          <input type="hidden" name="projectId" value={projectId}/>
          <label className="field"><span>Template name</span><input name="name" maxLength={120} required/></label>
          <label className="field"><span>Description</span><input name="description" maxLength={300}/></label>
          <p>Report forms included: {enabledReports.filter(type=>bookReportTypes.some(valid=>valid===type))
            .map(type=>reportLabels[type as keyof typeof reportLabels]).join(", ") || "None"}</p>
          {audiences.some(audience=>audience.active) && <fieldset><legend>Audience definitions to reuse</legend>
            {audiences.filter(audience=>audience.active).map(audience=><label className="checkline" key={audience.id}>
              <input type="checkbox" name="templateAudience" value={audience.id}/>{audience.name}
            </label>)}
          </fieldset>}
          {!!templateSteps?.data?.length && <fieldset><legend>Master show entries to reuse</legend>
            {templateSteps.data.map(step=><div key={step.id}>
              <label className="checkline"><input type="checkbox" name="templateStep" value={step.id}/>
                {step.reference ? `${step.reference} · ` : ""}{step.title}</label>
              {step.instructions && <p className="book-prose">{step.instructions}</p>}
            </div>)}
          </fieldset>}
          <label className="checkline"><input name="confirmTemplate" type="checkbox" required/>
            I reviewed these entries for personal details, dates, and production-specific instructions.
          </label>
          <button>Save to shared template library</button>
        </form>}
        {(availableTemplates?.data ?? []).flatMap(preset=>{
          const parsed = productionBookTemplate.safeParse(preset.configuration);
          if (!parsed.success) return [];
          const {report_types,audiences:templateAudiences,show_steps} = parsed.data;
          return <details className="assignment-card" key={preset.id}>
            <summary>{preset.name}</summary><p>{preset.description}</p>
            <p><strong>Report forms</strong> {report_types.map(type=>reportLabels[type]).join(", ") || "None"}</p>
            {templateAudiences.length > 0 && <ul className="compact-list">{templateAudiences.map(audience=><li key={audience.slug}>
              <strong>{audience.name}</strong>
              <span>{audience.sections.join(", ")}{audience.role_groups.length ? ` · Roles: ${audience.role_groups.join(", ")}` : ""}
                {audience.departments.length ? ` · Departments: ${audience.departments.join(", ")}` : ""}</span>
              {audiences.some(existing=>existing.slug===audience.slug) && <span>Already in this production</span>}
            </li>)}</ul>}
            {show_steps.length > 0 && <ul className="compact-list">{show_steps.map((step,index)=><li key={index}>
              <strong>{step.reference ? `${step.reference} · ` : ""}{step.title}</strong>
              <span>{showPhaseLabels[step.phase]} · {showKindLabels[step.kind]}{step.department ? ` · ${step.department}` : ""}</span>
              {step.instructions && <p className="book-prose">{step.instructions}</p>}
            </li>)}</ul>}
            <form action={applyBookPresetAction} className="stacked-form">
              <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="presetId" value={preset.id}/>
              <input type="hidden" name="templateVersion" value={productionBookTemplateVersion(preset.configuration)}/>
              <label className="checkline"><input name="copyReports" type="checkbox"/>Replace this production’s report choices</label>
              {templateAudiences.length > 0 && <label className="checkline"><input name="copyAudiences" type="checkbox"/>Add new audience definitions</label>}
              {show_steps.length > 0 && <label className="checkline"><input name="copySteps" type="checkbox"/>Add entries to the master run sheet</label>}
              <label className="checkline"><input name="confirmPreset" type="checkbox" required/>I reviewed the settings selected for this production.</label>
              <button>Apply selected settings</button>
            </form>
          </details>;
        })}
      </section>}
    </div>}
  </div>;
}
