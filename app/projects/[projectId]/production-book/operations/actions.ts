"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { DISABLE_OUTBOUND_EMAIL } from "@/lib/config";
import { queueHtmlEmail } from "@/lib/outbound-email-queue";
import { bookNoticeKind, bookNoticeKeyPrefix } from "@/lib/production-book-notices";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { productionBookTemplate, productionBookTemplateVersion } from "@/lib/production-book-template";
import { bookReportDefaults } from "@/lib/production-report-fields";
import { bookEditorPermissions, bookReportTypes, bookSections, eventDates } from "@/lib/production-operations";
import { productionSchedulePattern } from "@/lib/production-schedule-pattern";
import { needsConflictAcknowledgement, reportedConflicts, type BookCallReview } from "@/lib/production-call-review";
import { productionDateTime } from "@/lib/production-operations";
import { occurrenceHasEvent, scheduleOccurrences, type ScheduleWindow } from "@/lib/production-schedule-occurrences";
import { parseCallTargets } from "@/lib/production-call-targets";
import { scheduleCategoryLabels, type ScheduleCategory } from "@/lib/rehearsal-conflicts";
import { createSupabaseServerClient } from "@/lib/supabase-server";

const uuid = z.string().uuid();
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const field = (data: FormData, key: string) => String(data.get(key) ?? "").trim();

function finish(project: string, tab: string, message: string, error = false): never {
  const search = new URLSearchParams({ tab, [error ? "error" : "success"]: message });
  redirect(`/projects/${project}/production-book/operations?${search}`);
}

async function context(data: FormData, permission: string, tab: string) {
  const project = uuid.parse(field(data, "projectId"));
  const user = await requireUser(`/projects/${project}/production-book/operations`);
  const db = await createSupabaseServerClient();
  const { data: allowed } = await db.rpc("has_production_book_permission", { target_project_id: project, requested: permission });
  if (!allowed) finish(project, tab, "You do not have permission for this change.", true);
  return { project, db, user };
}

export async function saveScheduleAction(data: FormData) {
  const { project, db } = await context(data, "manage_schedule", "schedule");
  const input = z.object({
    id: uuid.optional(), title: z.string().min(1).max(180), date: z.string().date(),
    start: clock, end: clock, endDays: z.coerce.number().int().min(0).max(14),
    pattern: z.enum(["once", "daily", "weekly"]), count: z.coerce.number().int().min(1).max(52),
    location: z.string().max(500), eventType: z.string().min(1).max(80),
    status: z.enum(["draft", "published", "canceled"]), objectives: z.string().max(4000),
    material: z.string().max(2000), audiences: z.array(uuid).max(50),
  }).safeParse({
    id: field(data,"eventId") || undefined, title: field(data,"title"), date: field(data,"date"),
    start: data.get("allDay")==="on" ? "00:00" : field(data,"start"), end: data.get("allDay")==="on" ? "23:59" : field(data,"end"), endDays: data.get("allDay")==="on" ? 0 : (field(data,"endDays") || 0),
    pattern: field(data,"pattern") || "once", count: field(data,"count") || 1, location: field(data,"location"),
    eventType: field(data,"eventType"), status: field(data,"status"), objectives: field(data,"objectives"),
    material: field(data,"material"), audiences: data.getAll("audienceId"),
  });
  if (!input.success) finish(project,"schedule","Enter a title, date, valid times, and up to 52 occurrences.",true);
  const { id, date, pattern, count, ...payload } = input.data;
  const target = field(data,"operation") === "duplicate" ? undefined : id;
  let wasPublished = false;
  let conflictCount = 0;
  const zone = (await db.from("projects").select("production_timezone").eq("id",project).maybeSingle()).data?.production_timezone ?? "America/New_York";
  if (target && payload.status === "published") {
    const before = await db.from("production_schedule_details").select("publication_status").eq("project_id",project).eq("calendar_item_id",target).maybeSingle();
    wasPublished = before.data?.publication_status === "published";
    const review = await db.rpc("book_schedule_call_review",{target_project:project,target_event:target});
    conflictCount = review.data ? reportedConflicts(review.data as BookCallReview, iso=>productionDateTime(iso,zone)).length : 0;
    // Speed bump on first publication only. Once acknowledged, publishing always proceeds.
    if (needsConflictAcknowledgement({wasPublished,publishing:true,conflictCount,acknowledged:data.get("acknowledgeConflicts")==="on"})) {
      const search = new URLSearchParams({tab:"schedule",reviewEvent:target,error:`${conflictCount} ${conflictCount===1?"person has":"people have"} a reported conflict. Review them below, then tick "I have reviewed any reported conflicts" and publish again.`});
      redirect(`/projects/${project}/production-book/operations?${search}#call-review`);
    }
  }
  const dates = eventDates(date, target ? "once" : pattern,count);
  const { error } = await db.rpc("save_book_events", {
    target_project: project, target_event: target ?? null, payload, local_dates: dates,
  });
  if (error) finish(project,"schedule",error.message,true);
  finish(project,"schedule",target ? "Schedule event updated." : `${dates.length} schedule event${dates.length === 1 ? "" : "s"} saved.`);
}

export async function saveReportChoicesAction(data: FormData) {
  const { project, db, user } = await context(data,"manage_book","settings");
  const types = z.array(z.enum(bookReportTypes)).max(3).safeParse(data.getAll("reportType"));
  if (!types.success) finish(project,"settings","Invalid report selection.",true);
  const { error } = await db.from("production_book_settings").upsert({
    project_id: project, report_types: [...new Set(types.data)], updated_by: user.id,
  }, { onConflict: "project_id" });
  if (error) finish(project,"settings","Could not save report choices.",true);
  finish(project,"settings","Report choices saved.");
}

export async function saveContactSharingAction(data: FormData) {
  const {project,db} = await context(data,"manage_audiences","settings");
  const person = uuid.safeParse(field(data,"personId"));
  const audiences = z.array(uuid).max(50).safeParse(data.getAll("audienceId"));
  if (!person.success || !audiences.success) finish(project,"settings","Choose a participant and valid audiences.",true);
  const shareEmail = field(data,"shareEmail") === "on";
  const sharePhone = field(data,"sharePhone") === "on";
  if ((shareEmail || sharePhone) && field(data,"confirmed") !== "on") finish(project,"settings","Confirm permission to share the selected contact fields.",true);
  if (audiences.data.length) {
    const {data:actual} = await db.from("production_book_audiences").select("id").eq("project_id",project).eq("active",true).in("id",audiences.data);
    if (actual?.length !== new Set(audiences.data).size) finish(project,"settings","Choose active audiences from this production.",true);
  }
  const {error} = await db.from("production_book_contact_sharing").upsert({
    project_id:project, person_id:person.data, share_email:shareEmail, share_phone:sharePhone, audience_ids:audiences.data,
  },{onConflict:"project_id,person_id"});
  if (error) finish(project,"settings","Contact settings could not be saved for this participant.",true);
  finish(project,"settings","Contact visibility saved.");
}

export async function saveAudienceAction(data: FormData) {
  const { project, db } = await context(data,"manage_audiences","settings");
  const input = z.object({
    id: uuid.optional(), name: z.string().min(1).max(120),
    slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80).optional(),
    groups: z.array(z.string().regex(/^[a-z0-9_]+$/).max(80)).max(50),
    departments: z.array(z.string().min(1).max(120)).max(50),
    sections: z.array(z.enum(bookSections)).max(bookSections.length),
  }).safeParse({ id: field(data,"audienceId") || undefined, name: field(data,"name"), slug: field(data,"slug") || undefined,
    groups: data.getAll("roleGroup").map(value => String(value)), departments: data.getAll("department").map(value => String(value)), sections: data.getAll("section") });
  if (!input.success) finish(project,"settings","Check the audience name and address ending.",true);
  const { id, name, groups, departments, sections } = input.data;
  let slug = input.data.slug;
  if (!slug) {
    // Make the address ending from the name, adding -2, -3 … if another audience already uses it.
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70) || "group";
    const { data: taken } = await db.from("production_book_audiences").select("slug").eq("project_id", project);
    const used = new Set((taken ?? []).map(row => row.slug));
    slug = base;
    for (let n = 2; used.has(slug); n += 1) slug = `${base}-${n}`;
  }
  const row = { name, slug, role_groups: groups, departments, sections, active: field(data,"active") === "on" };
  const result = id
    ? await db.from("production_book_audiences").update(row).eq("project_id", project).eq("id",id).select("id").maybeSingle()
    : await db.from("production_book_audiences").insert({ ...row, project_id: project }).select("id").single();
  if (result.error || !result.data) finish(project,"settings","Could not save this audience. Its slug must be unique.",true);
  finish(project,"settings","Audience saved.");
}

export async function saveAudienceMembersAction(data: FormData) {
  const {project,db} = await context(data,"manage_audiences","settings");
  const audience = uuid.safeParse(field(data,"audienceId"));
  const members = z.array(uuid).max(250).safeParse([...new Set(data.getAll("memberId"))]);
  if (!audience.success || !members.success) finish(project,"settings","Choose a production audience and up to 250 participants.",true);
  const {error} = await db.rpc("set_book_audience_members",{target_project:project,target_audience:audience.data,members:members.data});
  if (error) finish(project,"settings","Could not save audience membership.",true);
  finish(project,"settings","Additional audience members saved.");
}

export async function saveMeetingAction(data: FormData) {
  const { project, db, user } = await context(data,"manage_reports","meetings");
  const input = z.object({
    id: uuid.optional(), version: z.string().datetime({ offset: true }).optional(), eventId: uuid.optional(),
    title: z.string().min(1).max(180), date: z.string().date(), agenda: z.string().max(20000),
    attendance: z.string().max(4000), decisions: z.string().max(20000), next: z.string().max(1000),
    status: z.enum(["agenda","minutes","published"]),
  }).safeParse({
    id: field(data,"meetingId") || undefined, version: field(data,"version") || undefined, eventId: field(data,"eventId") || undefined,
    title: field(data,"title"), date: field(data,"date"), agenda: field(data,"agenda"), attendance: field(data,"attendance"),
    decisions: field(data,"decisions"), next: field(data,"next"), status: field(data,"status"),
  });
  if (!input.success) finish(project,"meetings","Check the meeting title, date, and notes.",true);
  const { id, version, eventId, title, date, agenda, attendance, decisions, next, status } = input.data;
  const row = { calendar_item_id: eventId ?? null, title, meeting_date: date, agenda, attendance, decisions,
    next_meeting: next, status, published_at: status === "published" ? new Date().toISOString() : null };
  const result = id && version
    ? await db.from("production_meetings").update(row).eq("project_id",project).eq("id",id).eq("updated_at",version).select("id").maybeSingle()
    : id ? { data: null } : await db.from("production_meetings").insert({ ...row, project_id: project, prepared_by: user.id }).select("id").single();
  if (!result.data) finish(project,"meetings","Could not save this meeting. Check permissions or reload for the latest edits.",true);
  finish(project,"meetings",status === "published" ? "Minutes published to staff." : "Meeting saved.");
}

export async function addMeetingActionItem(data: FormData) {
  const { project, db } = await context(data,"manage_reports","meetings");
  const input = z.object({
    meeting: uuid, action: z.string().min(1).max(4000), person: uuid.optional(), department: z.string().max(120),
    dueOn: z.string().date().optional(),
  }).safeParse({ meeting: field(data,"meetingId"), action: field(data,"action"), person: field(data,"owner") || undefined,
    department: field(data,"department"), dueOn: field(data,"dueOn") || undefined });
  if (!input.success) finish(project,"meetings","Check the action, owner, and due date.",true);
  const { error } = await db.from("production_meeting_actions").insert({
    project_id: project, meeting_id: input.data.meeting, action: input.data.action, department: input.data.department,
    owner_person_id: input.data.person ?? null, due_on: input.data.dueOn ?? null,
  });
  if (error) finish(project,"meetings","Could not save this action. Choose a meeting and owner from this production.",true);
  finish(project,"meetings","Action added to the shared meeting follow-up list.");
}

export async function completeMeetingActionItem(data: FormData) {
  const { project, db } = await context(data,"manage_reports","meetings");
  const id = uuid.parse(field(data,"id"));
  const { data: updated, error } = await db.from("production_meeting_actions").update({ completed_at: new Date().toISOString() })
    .eq("id",id).eq("project_id",project).is("completed_at",null).select("id").maybeSingle();
  if (error || !updated) finish(project,"meetings","Could not complete this action.",true);
  finish(project,"meetings","Action marked complete.");
}

export async function saveSchedulePatternAction(data: FormData) {
  const {project,db,user} = await context(data,"manage_schedule","schedule");
  const kinds = data.getAll("callKind");
  const targets = data.getAll("callTarget");
  const offsets = data.getAll("callOffset");
  const input = productionSchedulePattern.safeParse({
    title:field(data,"title"),event_type:field(data,"eventType"),start:field(data,"start"),end:field(data,"end"),
    end_days:Number(field(data,"endDays") || "0"),repeat:field(data,"repeat"),
    calls:kinds.flatMap((kind,index)=>kind ? [{
      kind,target:kind === "production" ? "" : String(targets[index] ?? ""),
      offset_minutes:String(offsets[index] ?? "").trim() === "" ? undefined : Number(offsets[index]),
    }] : []),
  });
  if (!input.success) finish(project,"schedule",input.error.issues[0]?.message ?? "Check the schedule pattern.",true);
  const {error} = await db.from("production_book_templates").insert({
    name:input.data.title,configuration:{schedule_pattern:input.data},created_by:user.id,
  });
  if (error) finish(project,"schedule","Could not save this pattern. Shared template library access is required.",true);
  finish(project,"schedule","Schedule and call pattern saved.");
}

export async function applySchedulePatternAction(data: FormData) {
  const {project,db} = await context(data,"manage_schedule","schedule");
  const input = z.object({
    id:uuid,date:z.string().date(),location:z.string().max(500),occurrences:z.coerce.number().int().min(1).max(52),
  }).safeParse({id:field(data,"templateId"),date:field(data,"firstDate"),location:field(data,"location"),
    occurrences:field(data,"occurrences")});
  if (!input.success || field(data,"confirmPattern") !== "on") finish(project,"schedule","Choose a first date and confirm the draft events.",true);
  const {data:template} = await db.from("production_book_templates").select("configuration")
    .eq("id",input.data.id).eq("active",true).maybeSingle();
  if (!template || !productionSchedulePattern.safeParse(template.configuration?.schedule_pattern).success
    || productionBookTemplateVersion(template.configuration) !== field(data,"templateVersion")) {
    finish(project,"schedule","Review the current schedule pattern before applying it.",true);
  }
  const result = await db.rpc("apply_book_schedule_pattern",{
    target_project:project,template_id:input.data.id,reviewed_config:template.configuration,
    first_date:input.data.date,event_location:input.data.location,occurrence_count:input.data.occurrences,
  });
  if (result.error) finish(project,"schedule",result.error.message,true);
  finish(project,"schedule",result.data ? `Created ${result.data} draft schedule event${result.data === 1 ? "" : "s"} with its planned calls.`
    : "This pattern has already been applied with that first date.");
}

export async function saveBookReportConfigurationAction(data: FormData) {
  const {project,db,user} = await context(data,"manage_book","settings");
  const departments = [...new Set(field(data,"reportDepartments").split("\n").map(name=>name.trim()).filter(Boolean))];
  const configuration = z.object({
    departments:z.array(z.string().max(80)).min(1).max(24),defaults:bookReportDefaults,
  }).safeParse({
    departments,defaults:{rehearsalPlan:field(data,"defaultRehearsalPlan"),performanceHandoff:field(data,"defaultPerformanceHandoff")},
  });
  if (!configuration.success) finish(project,"settings","Enter one to 24 department names and check the length of the defaults.",true);
  const {error} = await db.from("production_book_settings").update({
    report_departments:configuration.data.departments,report_defaults:configuration.data.defaults,updated_by:user.id,
  }).eq("project_id",project);
  if (error) finish(project,"settings","Could not save the report configuration.",true);
  finish(project,"settings","Report departments and defaults saved.");
}

export async function changeBookPermissionAction(data: FormData) {
  const { project, db, user } = await context(data,"manage_book","settings");
  const permissionValues = data.getAll("permission").map(value => String(value)).filter(Boolean);
  const input = z.object({userId:uuid,permissions:z.array(z.enum(bookEditorPermissions)).min(1).max(6),intent:z.enum(["grant","revoke"])}).safeParse({
    userId:field(data,"userId"),permissions:permissionValues,intent:field(data,"intent"),
  });
  if (!input.success) finish(project,"settings","Choose a project member and a permission.",true);
  const {userId,permissions,intent} = input.data;
  if (intent === "grant") {
    const {data:member} = await db.from("project_memberships").select("user_id").eq("project_id",project).eq("user_id",userId).eq("active",true).limit(1).maybeSingle();
    if (!member) finish(project,"settings","Add this user as an active project member before assigning Production Book access.",true);
  }
  const result = intent === "grant"
    ? await db.from("production_book_permissions").upsert(permissions.map(permission => ({project_id:project,user_id:userId,permission,granted_by:user.id})),{onConflict:"project_id,user_id,permission",ignoreDuplicates:true})
    : await db.from("production_book_permissions").delete().eq("project_id",project).eq("user_id",userId).in("permission",permissions);
  if (result.error) finish(project,"settings","Could not change this Production Book permission.",true);
  finish(project,"settings",intent === "grant" ? "Editor added." : "Editor removed.");
}

export async function saveBookPresetAction(data: FormData) {
  const { project, db } = await context(data,"manage_templates","settings");
  const input = z.object({
    name:z.string().min(1).max(120),description:z.string().max(300),
    audiences:z.array(uuid).max(40),steps:z.array(uuid).max(100),
  }).safeParse({
    name:field(data,"name"),description:field(data,"description"),audiences:data.getAll("templateAudience"),steps:data.getAll("templateStep"),
  });
  if (!input.success || field(data,"confirmTemplate") !== "on") finish(project,"settings","Name the template and confirm the selected entries are reusable.",true);
  const {error} = await db.rpc("save_production_book_template",{
    source_project:project,template_name:input.data.name,template_description:input.data.description,
    audience_selection:input.data.audiences,step_selection:input.data.steps,
  });
  if (error) finish(project,"settings",error.message,true);
  finish(project,"settings","Production Book template saved.");
}

export async function applyBookPresetAction(data: FormData) {
  const { project, db } = await context(data,"manage_book","settings");
  const id = uuid.safeParse(field(data,"presetId"));
  const copyReports = field(data,"copyReports") === "on";
  const copyAudiences = field(data,"copyAudiences") === "on";
  const copySteps = field(data,"copySteps") === "on";
  if (!id.success || field(data,"confirmPreset") !== "on" || !(copyReports || copyAudiences || copySteps)) {
    finish(project,"settings","Review the template and choose which settings to apply.",true);
  }
  const {data:preset} = await db.from("production_book_templates").select("configuration").eq("id",id.data).eq("active",true).maybeSingle();
  if (!preset || !productionBookTemplate.safeParse(preset.configuration).success ||
    productionBookTemplateVersion(preset.configuration) !== field(data,"templateVersion")) {
    finish(project,"settings","Review the current template before applying it.",true);
  }
  const {data:result,error} = await db.rpc("apply_production_book_template",{
    target_project:project,template_id:id.data,reviewed_config:preset.configuration,
    copy_reports:copyReports,copy_audiences:copyAudiences,copy_steps:copySteps,
  });
  if (error) finish(project,"settings","Could not apply this template. Reload the preview before retrying.",true);
  finish(project,"settings",`Template applied. ${result.audiences} audiences added, ${result.showSteps} show entries added.`);
}

export async function setBookEmailUpdatesAction(data: FormData) {
  const {project,db} = await context(data,"manage_book","settings");
  // Automatic call sheets need email on. Switch them off first so turning email off cannot fail on that rule.
  if (field(data,"enabled") !== "on") await db.from("production_book_settings").update({auto_call_sheet_since:null}).eq("project_id",project);
  const {error} = await db.rpc("set_book_email_preferences",{
    target_project:project,enable_email:field(data,"enabled") === "on",enable_automatic:field(data,"automaticReminders") === "on",
  });
  if (error) finish(project,"settings","Could not save the email setting.",true);
  finish(project,"settings","Production Book email setting saved.");
}

export async function saveBookAttendanceAction(data: FormData) {
  const {project,db,user} = await context(data,"manage_reports","attendance");
  const event = uuid.safeParse(field(data,"eventId"));
  const allowed = z.enum(["unmarked","present","late","excused","absent","conflict","released_early"]);
  if (!event.success) finish(project,"attendance","Choose a production event.",true);
  const entries = [...data.entries()].filter(([key,value])=>key.startsWith("attendance:") && value !== "");
  if (!entries.length || entries.length > 500) finish(project,"attendance","Choose at least one attendance status.",true);
  const parsed = z.array(z.object({personId:uuid,status:allowed})).safeParse(
    entries.map(([key,value])=>({personId:key.slice("attendance:".length),status:value})),
  );
  if (!parsed.success) finish(project,"attendance","Check the selected attendance statuses.",true);
  const rows = parsed.data.map(row=>({
    project_id:project,calendar_item_id:event.data,person_id:row.personId,status:row.status,
    recorded_by:user.id,recorded_at:new Date().toISOString(),
  }));
  // "Conflict" is saved separately: until migration 202612120300 is applied the database rejects it, and that
  // must never lose the other marks on the sheet.
  const usual = rows.filter(row=>row.status!=="conflict");
  const conflictRows = rows.filter(row=>row.status==="conflict");
  const {error} = usual.length ? await db.from("production_attendance").upsert(usual,{onConflict:"calendar_item_id,person_id"}) : {error:null};
  const conflictResult = conflictRows.length && !error ? await db.from("production_attendance").upsert(conflictRows,{onConflict:"calendar_item_id,person_id"}) : {error:null};
  const message = error ? "Attendance could not be saved for this event."
    : conflictResult.error ? (conflictResult.error.code==="23514" ? "Saved, except \"Conflict\" marks: that status needs a pending database update. Use Excused absence for now." : "Saved, except the \"Conflict\" marks, which could not be saved.")
    : "Attendance saved.";
  const search = new URLSearchParams({tab:"attendance",meetingEvent:event.data,
    [error || conflictResult.error ? "error" : "success"]:message});
  redirect(`/projects/${project}/production-book/operations?${search}`);
}

export async function queueBookNoticeAction(data: FormData) {
  const {project} = await context(data,"publish","notices");
  const input = z.object({
    kind:bookNoticeKind,item:uuid,revision:z.coerce.number().int().positive(),recipients:z.array(uuid).min(1).max(80),
  }).safeParse({
    kind:field(data,"kind"),item:field(data,"item"),revision:field(data,"revision"),recipients:[...new Set(data.getAll("recipient"))],
  });
  if (!input.success || field(data,"confirmSend") !== "on") finish(project,"notices","Review the recipients and confirm before queueing.",true);
  if (DISABLE_OUTBOUND_EMAIL) finish(project,"notices","Outbound email is disabled in this environment.",true);
  const {kind,item,revision,recipients} = input.data;
  const {data:eligible,error} = await createSupabaseAdminClient().rpc("book_notice_recipients",{
    target_project:project,notice_kind:kind,item_id:item,expected_revision:revision,requested_people:recipients,
  });
  if (error || !eligible?.length) finish(project,"notices","This item or its recipients changed. Review the current notice before retrying.",true);
  const addresses = new Set<string>();
  const topic = kind === "announcement" ? "update" : kind === "sheet" ? "daily call sheet" : "schedule update";
  let processed = 0;
  for (const recipient of eligible as {email:string;person_id:string}[]) {
    if (!z.string().email().safeParse(recipient.email).success || addresses.has(recipient.email)) continue;
    try {
      const job = await queueHtmlEmail({
        to:recipient.email,subject:`ProdMind Production Book · ${topic}`,
        html:`<p>There is a new ${topic} in your ProdMind Production Book.</p><p>Use the Book link your production team shared to see the latest information.</p>`,
      },{projectId:project,personId:recipient.person_id,idempotencyKey:`${bookNoticeKeyPrefix}${kind}:${item}:${revision}:${recipient.person_id}`});
      addresses.add(recipient.email);
      if (["queued","processing","sent"].includes(job.status)) processed++;
    } catch {
      // A retry uses the same key for this revision and person.
    }
  }
  finish(project,"notices",`${processed} queued or previously delivered. ${recipients.length-processed} skipped or could not queue.`,processed===0);
}

// ---- Calls, made from the calendar's day panel -------------------------------------------

function backToDay(project: string, eventId: string | null, message: string, error = false): never {
  const search = new URLSearchParams({ tab: "schedule", [error ? "error" : "success"]: message });
  if (eventId) search.set("day", eventId);
  redirect(`/projects/${project}/production-book/operations?${search}`);
}

// Creates the draft Book event for a production-schedule day (reading, never editing, the
// schedule tables). The day is re-derived on the server, never trusted from the form.
async function ensureDayEvent(db: Awaited<ReturnType<typeof createSupabaseServerClient>>, project: string, windowId: string, date: string) {
  const [windowResult, calendarResult, projectResult, eventResult] = await Promise.all([
    db.from("project_conflict_windows").select("id,label,recurrence_type,day_of_week,event_date,starts_at,ends_at,active,schedule_category,location,applies_to").eq("project_id", project).eq("id", windowId).eq("active", true).limit(1),
    db.from("project_conflict_calendars").select("starts_on,ends_on,excluded_dates").eq("project_id", project).limit(1),
    db.from("projects").select("production_timezone").eq("id", project).limit(1),
    db.from("calendar_items").select("id,starts_at").eq("project_id", project).not("starts_at", "is", null),
  ]);
  const zone = projectResult.data?.[0]?.production_timezone ?? "America/New_York";
  const window = (windowResult.data?.[0] ?? null) as ScheduleWindow | null;
  const occurrence = window ? scheduleOccurrences([window], calendarResult.data?.[0] ?? null).find(item => item.date === date) : undefined;
  if (!occurrence) backToDay(project, null, "That day is no longer in the production schedule. Reload the page and try again.", true);
  const existing = (eventResult.data ?? []).find(row => productionDateTime(row.starts_at, zone).slice(0, 16) === `${occurrence.date}T${occurrence.start}`);
  if (existing) return { eventId: existing.id as string, zone, occurrence };
  const label = scheduleCategoryLabels[occurrence.category as ScheduleCategory] ?? "Rehearsal";
  const { data: ids, error } = await db.rpc("save_book_events", {
    target_project: project, target_event: null, local_dates: [occurrence.date],
    payload: { title: occurrence.title, start: occurrence.start, end: occurrence.end, endDays: 0, location: occurrence.location,
      eventType: label, status: "draft", objectives: "", material: "", audiences: [] },
  });
  const eventId = (ids as string[] | null)?.[0];
  if (error || !eventId) backToDay(project, null, error?.message ?? "The day could not be added.", true);
  return { eventId, zone, occurrence };
}

const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export async function saveDayCallsAction(data: FormData) {
  const { project, db, user } = await context(data, "manage_calls", "schedule");
  const input = z.object({
    eventId: uuid.optional(), windowId: uuid.optional(), date: z.string().date().optional(),
    start: clockTime, end: clockTime, notes: z.string().max(1000),
  }).safeParse({
    eventId: field(data, "eventId") || undefined, windowId: field(data, "windowId") || undefined, date: field(data, "date") || undefined,
    start: field(data, "start"), end: field(data, "end"), notes: field(data, "notes"),
  });
  const known = field(data, "eventId") || null;
  if (!input.success) backToDay(project, known, "Enter a start and end time for the call.", true);
  const targets = parseCallTargets(data.getAll("target").map(String));
  if (!targets.length) backToDay(project, known, "Choose who is called.", true);
  if (input.data.end <= input.data.start) backToDay(project, known, "The call must end after it starts.", true);
  let eventId = input.data.eventId ?? null, zone = "America/New_York", date = input.data.date ?? "";
  if (!eventId) {
    if (!input.data.windowId || !input.data.date) backToDay(project, null, "Choose a day first.", true);
    const created = await ensureDayEvent(db, project, input.data.windowId, input.data.date);
    eventId = created.eventId; zone = created.zone; date = created.occurrence.date;
  } else {
    const [item, projectRow] = await Promise.all([
      db.from("calendar_items").select("starts_at").eq("project_id", project).eq("id", eventId).maybeSingle(),
      db.from("projects").select("production_timezone").eq("id", project).limit(1),
    ]);
    if (!item.data?.starts_at) backToDay(project, null, "That event could not be found.", true);
    zone = projectRow.data?.[0]?.production_timezone ?? zone;
    date = productionDateTime(item.data.starts_at, zone).slice(0, 10);
  }
  const [from, to] = await Promise.all([
    db.rpc("book_local_timestamp", { target_project: project, local_value: `${date}T${input.data.start}` }),
    db.rpc("book_local_timestamp", { target_project: project, local_value: `${date}T${input.data.end}` }),
  ]);
  if (from.error || !from.data || to.error || !to.data) backToDay(project, eventId, "Check the call times.", true);
  const { error } = await db.from("production_event_calls").insert(targets.map(target => ({
    project_id: project, calendar_item_id: eventId, target_type: target.type, target_id: target.id, target_key: target.key,
    call_at: from.data, release_at: to.data, notes: input.data.notes, created_by: user.id,
  })));
  if (error) backToDay(project, eventId, error.message, true);
  backToDay(project, eventId, `Added ${targets.length} call${targets.length === 1 ? "" : "s"}. They stay private until you publish the event.`);
}

export async function updateDayCallAction(data: FormData) {
  const { project, db } = await context(data, "manage_calls", "schedule");
  const eventId = uuid.parse(field(data, "eventId"));
  const callId = uuid.parse(field(data, "callId"));
  const input = z.object({ start: clockTime, end: clockTime, notes: z.string().max(1000) })
    .safeParse({ start: field(data, "start"), end: field(data, "end"), notes: field(data, "notes") });
  if (!input.success) backToDay(project, eventId, "Enter a start and end time for the call.", true);
  if (input.data.end <= input.data.start) backToDay(project, eventId, "The call must end after it starts.", true);
  const [call, projectRow] = await Promise.all([
    db.from("production_event_calls").select("call_at").eq("project_id", project).eq("calendar_item_id", eventId).eq("id", callId).maybeSingle(),
    db.from("projects").select("production_timezone").eq("id", project).limit(1),
  ]);
  if (!call.data) backToDay(project, eventId, "That call could not be found.", true);
  const date = productionDateTime(call.data.call_at, projectRow.data?.[0]?.production_timezone ?? "America/New_York").slice(0, 10);
  const [from, to] = await Promise.all([
    db.rpc("book_local_timestamp", { target_project: project, local_value: `${date}T${input.data.start}` }),
    db.rpc("book_local_timestamp", { target_project: project, local_value: `${date}T${input.data.end}` }),
  ]);
  if (from.error || !from.data || to.error || !to.data) backToDay(project, eventId, "Check the call times.", true);
  const { error } = await db.from("production_event_calls").update({ call_at: from.data, release_at: to.data, notes: input.data.notes })
    .eq("project_id", project).eq("calendar_item_id", eventId).eq("id", callId);
  if (error) backToDay(project, eventId, error.message, true);
  backToDay(project, eventId, "Call updated.");
}

export async function removeDayCallAction(data: FormData) {
  const { project, db } = await context(data, "manage_calls", "schedule");
  const eventId = uuid.parse(field(data, "eventId"));
  const callId = uuid.parse(field(data, "callId"));
  const { data: removed, error } = await db.from("production_event_calls").delete().eq("project_id", project)
    .eq("calendar_item_id", eventId).eq("id", callId).select("id");
  if (error || !removed?.length) backToDay(project, eventId, error?.message ?? "The call could not be removed.", true);
  backToDay(project, eventId, "Call removed. Call sheets that were already published keep their saved copy.");
}

// "Who sees each section": the same per-audience section lists the Audience editor uses, shown by section.
export async function saveModuleVisibilityAction(data: FormData) {
  const { project, db } = await context(data, "manage_audiences", "settings");
  const { data: audiences, error } = await db.from("production_book_audiences").select("id,sections").eq("project_id", project);
  if (error || !audiences) finish(project, "settings", "Could not read the audiences.", true);
  const checked = new Set(data.getAll("view").map(String)); // "<audienceId>:<module>"
  for (const audience of audiences) {
    const keep = (audience.sections as string[]).filter(section => !(bookSections as readonly string[]).includes(section));
    const next = [...keep, ...bookSections.filter(section => checked.has(`${audience.id}:${section}`))];
    if (next.length === audience.sections.length && next.every(section => audience.sections.includes(section))) continue;
    const { error: updateError } = await db.from("production_book_audiences").update({ sections: next }).eq("project_id", project).eq("id", audience.id);
    if (updateError) finish(project, "settings", "Could not save who sees each section.", true);
  }
  finish(project, "settings", "Saved who sees each section.");
}

// Removes an event that was never published (for example a test day). Published events must be canceled
// instead so participants see that they are off. The Setup production schedule is not touched.
export async function deleteDraftEventAction(data: FormData) {
  const { project, db } = await context(data, "manage_schedule", "schedule");
  const eventId = uuid.parse(field(data, "eventId"));
  const { data: detail } = await db.from("production_schedule_details").select("publication_status,published_at")
    .eq("project_id", project).eq("calendar_item_id", eventId).maybeSingle();
  if (!detail) backToDay(project, null, "That event could not be found.", true);
  if (detail.publication_status !== "draft" || detail.published_at) backToDay(project, eventId, "Only an event that was never published can be deleted. Cancel a published event instead.", true);
  const { data: removed, error } = await db.from("calendar_items").delete().eq("project_id", project).eq("id", eventId).select("id");
  if (error || !removed?.length) backToDay(project, eventId, "The event could not be deleted. It may have records attached, such as attendance. Cancel it instead.", true);
  backToDay(project, null, "Draft event deleted. Your production schedule was not changed.");
}

// Publishes a draft event from the day panel. Same rules as the full event form: publish permission,
// and a one-time "I have reviewed reported conflicts" step when called people have conflicts.
export async function publishDayEventAction(data: FormData) {
  const { project, db } = await context(data, "manage_schedule", "schedule");
  const eventId = uuid.parse(field(data, "eventId"));
  const [itemResult, detailResult, projectRow] = await Promise.all([
    db.from("calendar_items").select("title,starts_at,ends_at,location").eq("project_id", project).eq("id", eventId).maybeSingle(),
    db.from("production_schedule_details").select("publication_status,event_type,rehearsal_objectives,material,audience_ids").eq("project_id", project).eq("calendar_item_id", eventId).maybeSingle(),
    db.from("projects").select("production_timezone").eq("id", project).limit(1),
  ]);
  const item = itemResult.data, detail = detailResult.data;
  if (!item?.starts_at || !detail) backToDay(project, null, "That event could not be found.", true);
  if (detail.publication_status !== "draft") backToDay(project, eventId, "This event is already published or canceled.", true);
  const zone = projectRow.data?.[0]?.production_timezone ?? "America/New_York";
  const startLocal = productionDateTime(item.starts_at, zone), endLocal = productionDateTime(item.ends_at ?? item.starts_at, zone);
  const review = await db.rpc("book_schedule_call_review", { target_project: project, target_event: eventId });
  const conflictCount = review.data ? reportedConflicts(review.data as BookCallReview, iso => productionDateTime(iso, zone)).length : 0;
  if (needsConflictAcknowledgement({ wasPublished: false, publishing: true, conflictCount, acknowledged: data.get("acknowledgeConflicts") === "on" })) {
    backToDay(project, eventId, `${conflictCount} ${conflictCount === 1 ? "person has" : "people have"} a reported conflict. Review them, tick “I have reviewed any reported conflicts,” and publish again.`, true);
  }
  const dayShift = Math.round((Date.parse(`${endLocal.slice(0, 10)}T12:00:00Z`) - Date.parse(`${startLocal.slice(0, 10)}T12:00:00Z`)) / 86400000);
  const { error } = await db.rpc("save_book_events", {
    target_project: project, target_event: eventId, local_dates: [startLocal.slice(0, 10)],
    payload: { title: item.title, start: startLocal.slice(11, 16), end: endLocal.slice(11, 16), endDays: Math.max(0, Math.min(14, dayShift)),
      location: item.location ?? "", eventType: detail.event_type, status: "published", objectives: detail.rehearsal_objectives ?? "", material: detail.material ?? "", audiences: detail.audience_ids ?? [] },
  });
  if (error) backToDay(project, eventId, error.message, true);
  backToDay(project, eventId, "Published. Participants can now see it in their Book. Nothing was emailed.");
}
