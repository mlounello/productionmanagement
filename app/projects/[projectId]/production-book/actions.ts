"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import QRCode from "qrcode";
import { requireUser } from "@/lib/auth";
import { DISABLE_OUTBOUND_EMAIL, SITE_URL } from "@/lib/config";
import { parseConfirmedProductionName } from "@/lib/production-name-input";
import { captureReportAttendance } from "@/lib/production-attendance";
import { createProductionBookToken, hashProductionBookToken } from "@/lib/production-book";
import { queueBookReminderEmails } from "@/lib/production-book-reminder-email";
import { productionBookTemplateVersion } from "@/lib/production-book-template";
import { performanceTimingTotals, productionReportFields, reportDepartments, reportFollowUps } from "@/lib/production-report-fields";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { isStaffBookMaterial } from "@/lib/production-book-visibility";
import { missingGroupAudiences } from "@/lib/production-book-audience-sync";
import { bookSections } from "@/lib/production-operations";
import { isModuleMode, legacyModules } from "@/lib/production-book-modules";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const uuid = z.string().uuid();
const scopeType = z.enum(["general", "audience", "person", "calendar"]);
const eventStatus = z.enum(["draft", "published", "canceled"]);
const localDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/);
const httpUrl = z.string().url().refine(value => /^https?:\/\//i.test(value),"Enter an HTTP or HTTPS URL.");

function bookPath(projectId: string, message?: string, error = false) {
  return `/projects/${projectId}/production-book${message ? `?${error ? "error" : "success"}=${encodeURIComponent(message)}` : ""}`;
}

function bookSectionPath(projectId:string, section:string, message?:string, error=false) {
  const query = message ? `?${error ? "error" : "success"}=${encodeURIComponent(message)}` : "";
  return `${bookPath(projectId)}/manage/${section}${query}`;
}

async function manager(projectId: string, permission = "manage_book") {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.rpc("has_production_book_permission", { target_project_id: projectId, requested: permission });
  if (!data) throw new Error("You do not have permission to manage this Production Book.");
  return supabase;
}

export async function activateProductionBookAction(formData: FormData) {
  const user = await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  const supabase = await manager(projectId);
  const { error } = await supabase.from("projects").update({ production_book_enabled: true }).eq("id", projectId);
  if (error) redirect(bookPath(projectId, error.message, true));
  await supabase.from("audit_log").insert({ entity_type: "production_book", entity_id: projectId, action: "activated", changed_by: user.id });
  revalidatePath(`/projects/${projectId}`);
  redirect(bookPath(projectId, "Production Book activated with default audiences."));
}

export async function setStaffProductionNameAction(formData: FormData) {
  await requireUser();
  const projectId = uuid.parse(formData.get("projectId"));
  const person = uuid.safeParse(formData.get("personId"));
  const expectedVersion = z.string().datetime({ offset:true }).nullable().safeParse(formData.get("version") || null);
  const name = parseConfirmedProductionName(formData);
  const editorPath = (message: string, error = false) =>
    `${bookSectionPath(projectId,"face-sheet",message,error)}#staff-production-names`;
  if (!person.success || !expectedVersion.success || !name.success) {
    redirect(editorPath(name.success ? "Reload the face sheet and choose a participant." : name.error.issues[0].message,true));
  }
  const supabase = await createSupabaseServerClient();
  const {error} = await supabase.rpc("staff_set_production_name",{
    target_project:projectId,target_person:person.data,first_given:name.data.first,last_given:name.data.last,
    expected_version:expectedVersion.data,
  });
  if (error) {
    const known = error.code==="42501" || error.code==="40001";
    redirect(editorPath(known ? error.message : "The production name could not be saved.",true));
  }
  revalidatePath(`/projects/${projectId}/production-book/manage/face-sheet`);
  redirect(editorPath("Production name saved. It now appears on the face sheet and rosters."));
}

export async function saveBookSettingsAction(formData: FormData) {
  const user = await requireUser();
  const parsed = z.object({ projectId: uuid, overview: z.string().max(10000), venueDetails: z.string().max(4000), contactEmail: z.string().email().or(z.literal("")) }).safeParse({
    projectId: String(formData.get("projectId") ?? ""), overview: String(formData.get("overview") ?? ""), venueDetails: String(formData.get("venueDetails") ?? ""), contactEmail: String(formData.get("contactEmail") ?? "")
  });
  if (!parsed.success) redirect(bookSectionPath(String(formData.get("projectId") ?? ""), "settings", parsed.error.issues[0]?.message ?? "Invalid settings.", true));
  const { projectId, ...settings } = parsed.data;
  const supabase = await manager(projectId);
  const { error } = await supabase.from("production_book_settings").upsert({
    project_id: projectId, overview: settings.overview, venue_details: settings.venueDetails,
    contact_email: settings.contactEmail, updated_by: user.id
  }, { onConflict: "project_id" });
  if (error) redirect(bookSectionPath(projectId, "settings", error.message, true));
  revalidatePath(bookSectionPath(projectId, "settings"));
  redirect(bookSectionPath(projectId, "settings", "Production Book settings saved."));
}

export async function saveBookModulesAction(formData: FormData) {
  const user = await requireUser();
  const projectId = uuid.parse(formData.get("projectId"));
  const supabase = await manager(projectId);
  const modes = legacyModules.flatMap(module => {
    const mode = formData.get(`mode:${module}`);
    return isModuleMode(mode) ? [[module, mode] as const] : [];
  });
  if (modes.length) {
    // Four-way modes: the database function keeps the older on/off list in step.
    for (const [module, mode] of modes) {
      const {error} = await supabase.rpc("set_book_module_mode", {target_project:projectId, target_module:module, new_mode:mode});
      if (error) redirect(bookSectionPath(projectId, "settings", "Could not save participant modules.", true));
    }
    revalidatePath(bookSectionPath(projectId, "settings"));
    redirect(bookSectionPath(projectId, "settings", "Participant modules saved."));
  }
  const modules = z.array(z.enum(bookSections)).max(bookSections.length).parse(formData.getAll("module"));
  const { error } = await supabase.from("production_book_settings").upsert({
    project_id: projectId, participant_modules: [...new Set(modules)], updated_by: user.id,
  }, { onConflict: "project_id" });
  redirect(bookSectionPath(projectId, "settings", error ? "Could not save participant modules." : "Participant modules saved.", Boolean(error)));
}

export async function setAutoCallSheetsAction(formData: FormData) {
  const projectId = uuid.parse(formData.get("projectId"));
  const supabase = await manager(projectId, "publish");
  const enable = formData.get("enable") === "on";
  const days = z.coerce.number().int().min(1).max(7).catch(1).parse(formData.get("horizonDays"));
  const { error } = await supabase.rpc("set_book_auto_call_sheets", { target_project: projectId, enable_auto: enable, horizon_days: days });
  revalidatePath(bookSectionPath(projectId, "calls"));
  redirect(bookSectionPath(projectId, "calls", error
    ? (error.code === "23514" ? "Turn on Production Book email updates before enabling automatic call sheets." : "Could not save the automatic call sheet setting.")
    : enable ? "Automatic call sheets are on for this production." : "Automatic call sheets are off.", Boolean(error)));
}

export async function createResourceAction(formData: FormData) {
  const user = await requireUser();
  const parsed = z.object({
    projectId:uuid,id:uuid.optional(),name:z.string().trim().min(1).max(180),url:httpUrl,
    description:z.string().max(2000),category:z.string().trim().min(1).max(80),audienceIds:z.array(uuid).max(50),
    personIds:z.array(uuid).max(100),department:z.string().trim().max(120),order:z.coerce.number().int().min(0).max(9999),
  }).safeParse({
    projectId:formData.get("projectId"),id:formData.get("id") || undefined,name:formData.get("name"),url:formData.get("url"),
    description:formData.get("description") ?? "",category:formData.get("category") ?? "General",
    audienceIds:formData.getAll("audienceId"),personIds:formData.getAll("resourcePersonId"),
    department:formData.get("department") ?? "",order:formData.get("sortOrder") || 0,
  });
  if (!parsed.success) redirect(bookSectionPath(String(formData.get("projectId") ?? ""), "resources", parsed.error.issues[0]?.message ?? "Invalid resource.", true));
  const supabase = await manager(parsed.data.projectId, "manage_resources");
  const {projectId,id,name,url,description,category,audienceIds,personIds,department,order} = parsed.data;
  const resource = {name,url,description,category,audience_ids:audienceIds,person_ids:personIds,department,
    sort_order:order,active:!id || formData.get("active")==="on",staff_only:formData.get("staffOnly")==="on" || isStaffBookMaterial(name,category),
    // Only sent when the form offered the field, i.e. once the module-mode database update exists.
    ...(formData.has("module") ? {module:z.enum(legacyModules).nullable().catch(null).parse(formData.get("module") || null)} : {})};
  const result = id
    ? await supabase.from("production_book_resources").update(resource).eq("project_id",projectId).eq("id",id).select("id").maybeSingle()
    : await supabase.from("production_book_resources").insert({ project_id: projectId, ...resource, created_by: user.id }).select("id").single();
  if (result.error || !result.data) redirect(bookSectionPath(projectId, "resources", "Could not save this resource.", true));
  revalidatePath(bookSectionPath(parsed.data.projectId, "resources"));
  redirect(bookSectionPath(projectId, "resources", id ? "Resource updated." : "Resource added."));
}

export async function saveBookResourceTemplateAction(data:FormData) {
  const projectId=uuid.parse(data.get("projectId"));
  const resourceId=uuid.parse(data.get("resourceId"));
  if (data.get("confirmReusable")!=="on") redirect(bookSectionPath(projectId,"resources","Confirm that this link can be reused across productions.",true));
  const db=await manager(projectId,"manage_resources");
  const result=await db.rpc("save_book_resource_template",{source_project:projectId,source_resource:resourceId});
  redirect(bookSectionPath(projectId,"resources",result.error?.message ?? "Reusable resource saved.",Boolean(result.error)));
}

export async function applyBookResourceTemplateAction(data:FormData) {
  const projectId=uuid.parse(data.get("projectId"));
  const templateId=uuid.parse(data.get("templateId"));
  const db=await manager(projectId,"manage_resources");
  const {data:template}=await db.from("production_book_templates").select("configuration").eq("id",templateId).eq("active",true).maybeSingle();
  if (!template || productionBookTemplateVersion(template.configuration)!==data.get("templateVersion")) {
    redirect(bookSectionPath(projectId,"resources","Review the current resource template before adding it.",true));
  }
  const result=await db.rpc("apply_book_resource_template",{target_project:projectId,target_template:templateId,reviewed_config:template.configuration});
  redirect(bookSectionPath(projectId,"resources",result.error?.message ??
    (result.data ? "Resource added as inactive. Review its audience before activating it." : "This resource was already added."),Boolean(result.error)));
}

export async function createAnnouncementAction(formData: FormData) {
  const user = await requireUser();
  const parsed = z.object({
    projectId:uuid,id:uuid.optional(),title:z.string().trim().min(1).max(180),body:z.string().trim().min(1).max(10000),
    status:z.enum(["draft","published","archived"]),audiences:z.array(uuid).max(50),people:z.array(uuid).max(100),
    department:z.string().trim().max(120),expiresAt:localDateTime.optional(),
  }).safeParse({
    projectId:String(formData.get("projectId") ?? ""),id:String(formData.get("id") ?? "") || undefined,
    title:String(formData.get("title") ?? ""),body:String(formData.get("body") ?? ""),status:String(formData.get("status") ?? "draft"),
    audiences:formData.getAll("audienceId"),people:formData.getAll("personId"),department:String(formData.get("department") ?? ""),
    expiresAt:String(formData.get("expiresAt") ?? "") || undefined,
  });
  if (!parsed.success) redirect(bookSectionPath(String(formData.get("projectId") ?? ""), "updates", parsed.error.issues[0]?.message ?? "Invalid announcement.", true));
  const {projectId,id,title,body,status,audiences,people,department,expiresAt} = parsed.data;
  const supabase = await manager(projectId,"manage_announcements");
  const expiry = expiresAt ? await supabase.rpc("book_local_timestamp",{target_project:projectId,local_value:expiresAt}) : null;
  if (expiry?.error) redirect(bookSectionPath(projectId, "updates","Check the expiration time in the production time zone.",true));
  const row = {title,body,status,pinned:formData.get("pinned")==="on",audience_ids:audiences,person_ids:people,department,
    expires_at:expiry?.data ?? null,published_at:status==="published" ? new Date().toISOString() : null,updated_by:user.id};
  const result = id
    ? await supabase.from("production_announcements").update(row).eq("id",id).eq("project_id",projectId).select("id").maybeSingle()
    : await supabase.from("production_announcements").insert({...row,project_id:projectId,created_by:user.id}).select("id").single();
  if (result.error || !result.data) redirect(bookSectionPath(projectId, "updates",result.error?.message || "Could not save the announcement.",true));
  redirect(bookSectionPath(projectId, "updates",status==="published" ? "Announcement published." : status==="archived" ? "Announcement archived." : "Announcement saved as draft."));
}

export async function publishEventAction(formData: FormData) {
  const user = await requireUser();
  const parsed = z.object({ projectId: uuid, eventId: uuid, status: eventStatus, eventType: z.string().trim().min(1).max(80), objectives: z.string().max(4000), material: z.string().max(2000) }).safeParse({ projectId: String(formData.get("projectId") ?? ""), eventId: String(formData.get("eventId") ?? ""), status: String(formData.get("status") ?? "draft"), eventType: String(formData.get("eventType") ?? "custom"), objectives: String(formData.get("objectives") ?? ""), material: String(formData.get("material") ?? "") });
  if (!parsed.success) redirect(bookSectionPath(String(formData.get("projectId") ?? ""), "calls", parsed.error.issues[0]?.message ?? "Invalid event.", true));
  const supabase = await manager(parsed.data.projectId, "manage_schedule");
  const { data: existing } = await supabase.from("production_schedule_details").select("revision,publication_status").eq("project_id",parsed.data.projectId).eq("calendar_item_id", parsed.data.eventId).maybeSingle();
  if (existing?.publication_status && existing.publication_status !== "draft" && parsed.data.status === "draft") redirect(bookSectionPath(parsed.data.projectId, "calls","Cancel a published event instead of reverting it to draft.",true));
  const revision = Number(existing?.revision ?? 0) + 1;
  const { error } = await supabase.from("production_schedule_details").upsert({ calendar_item_id: parsed.data.eventId, project_id: parsed.data.projectId, event_type: parsed.data.eventType, rehearsal_objectives: parsed.data.objectives, material: parsed.data.material, publication_status: parsed.data.status, audience_ids: formData.getAll("audienceId").map(String), published_at: parsed.data.status === "published" ? new Date().toISOString() : null, published_by: parsed.data.status === "published" ? user.id : null, revision }, { onConflict: "calendar_item_id" });
  if (error) redirect(bookSectionPath(parsed.data.projectId, "calls", error.message, true));
  revalidatePath(bookSectionPath(parsed.data.projectId, "calls"));
  redirect(bookSectionPath(parsed.data.projectId, "calls", `Event marked ${parsed.data.status}.`));
}

export async function createEventCallAction(formData: FormData) {
  const user = await requireUser();
  const parsed = z.object({
    projectId:uuid,eventId:uuid,targetType:z.enum(["production","audience","role_group","department","role","person","people"]),
    targetId:uuid.optional(),people:z.array(uuid).max(100),targetKey:z.string().trim().max(120),
    callAt:localDateTime,releaseAt:localDateTime.optional(),notes:z.string().max(1000),
  }).safeParse({
    projectId:formData.get("projectId"),eventId:formData.get("eventId"),targetType:formData.get("targetType") ?? "production",
    targetId:formData.get("targetId") || undefined,people:[...new Set(formData.getAll("callPersonId"))],
    targetKey:String(formData.get("targetKey") ?? ""),callAt:formData.get("callAt"),
    releaseAt:formData.get("releaseAt") || undefined,notes:String(formData.get("notes") ?? ""),
  });
  if (!parsed.success) redirect(bookSectionPath(String(formData.get("projectId") ?? ""), "calls", parsed.error.issues[0]?.message ?? "Invalid call.", true));
  const { projectId, eventId, targetType, targetId, people, targetKey, callAt, releaseAt, notes } = parsed.data;
  const supabase = await manager(projectId, "manage_calls");
  const needsId = ["audience","role","person"].includes(targetType);
  const needsKey = ["role_group","department"].includes(targetType);
  if ((needsId && !targetId) || (needsKey && !targetKey)) redirect(bookSectionPath(projectId, "calls","Choose the record or group for this call.",true));
  if (targetType === "people" && !people.length) redirect(bookSectionPath(projectId, "calls","Select at least one participant for this call.",true));
  const [start,end] = await Promise.all([
    supabase.rpc("book_local_timestamp",{target_project:projectId,local_value:callAt}),
    releaseAt ? supabase.rpc("book_local_timestamp",{target_project:projectId,local_value:releaseAt}) : null,
  ]);
  if (start.error || !start.data || end?.error) redirect(bookSectionPath(projectId, "calls","Check the call and release times in the production time zone.",true));
  if (targetType === "people") {
    const {data,error} = await supabase.rpc("add_book_person_calls",{
      target_project:projectId,target_event:eventId,person_ids:people,report_time:start.data,release_time:end?.data ?? null,call_notes:notes,
    });
    if (error) redirect(bookSectionPath(projectId, "calls",error.message,true));
    revalidatePath(bookSectionPath(projectId, "calls"));
    redirect(bookSectionPath(projectId, "calls",data ? `Added ${data} individual call${data === 1 ? "" : "s"}.` : "The selected calls already exist."));
  }
  const { error } = await supabase.from("production_event_calls").insert({
    project_id:projectId, calendar_item_id:eventId, target_type:targetType, target_id:needsId ? targetId : null,
    target_key:needsKey ? targetKey : "", call_at:start.data, release_at:end?.data ?? null, notes, created_by:user.id,
  });
  if (error) redirect(bookSectionPath(parsed.data.projectId, "calls", error.message, true));
  revalidatePath(bookSectionPath(parsed.data.projectId, "calls"));
  redirect(bookSectionPath(parsed.data.projectId, "calls", "Call time added."));
}

export async function removeBookCallAction(formData: FormData) {
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  const eventId = uuid.parse(String(formData.get("eventId") ?? ""));
  const callId = uuid.parse(String(formData.get("callId") ?? ""));
  await requireUser();
  const db = await manager(projectId,"manage_calls");
  const {data,error} = await db.from("production_event_calls").delete().eq("project_id",projectId)
    .eq("calendar_item_id",eventId).eq("id",callId).select("id").maybeSingle();
  if (error || !data) redirect(bookSectionPath(projectId, "calls",error?.message || "The call could not be removed.",true));
  redirect(bookSectionPath(projectId, "calls","Call removed. Published call sheet snapshots were preserved."));
}

export async function createCallSheetAction(formData: FormData) {
  const user = await requireUser();
  const parsed = z.object({
    projectId:uuid,sheetId:uuid.optional(),sheetDate:z.string().date(),title:z.string().trim().min(1).max(180),
    notes:z.string().max(10000),status:z.enum(["draft","published"]),
    audiences:z.array(uuid).max(50),resources:z.array(uuid).max(30),announcements:z.array(uuid).max(30),
    sheetVersion:z.string().datetime({offset:true}).optional(),
  }).safeParse({
    projectId:formData.get("projectId"),sheetId:formData.get("sheetId") || undefined,sheetDate:formData.get("sheetDate"),
    title:formData.get("title"),notes:formData.get("notes") ?? "",status:formData.get("status") ?? "draft",
    audiences:formData.getAll("audienceId"),resources:formData.getAll("resourceId"),announcements:formData.getAll("announcementId"),
    sheetVersion:formData.get("sheetVersion") || undefined,
  });
  if (!parsed.success) redirect(bookSectionPath(String(formData.get("projectId") ?? ""), "calls", parsed.error.issues[0]?.message ?? "Invalid call sheet.", true));
  const supabase = await manager(parsed.data.projectId, "manage_schedule");
  const {projectId,sheetId,sheetDate,title,notes,status,audiences,resources,announcements} = parsed.data;
  const row = {
    title,notes,status,audience_ids:audiences,resource_ids:resources,announcement_ids:announcements,
    published_at:status==="published" ? new Date().toISOString() : null,published_by:status==="published" ? user.id : null,
  };
  let result;
  if (sheetId) {
    if (!parsed.data.sheetVersion) redirect(bookSectionPath(projectId,"calls","Reload the draft before saving it.",true));
    result = await supabase.from("production_call_sheets").update(row)
      .eq("project_id",projectId).eq("id",sheetId).eq("sheet_date",sheetDate).eq("status","draft")
      .eq("updated_at",parsed.data.sheetVersion).select("id").maybeSingle();
  } else {
    const {data:latest} = await supabase.from("production_call_sheets").select("revision").eq("project_id",projectId)
      .eq("sheet_date",sheetDate).order("revision",{ascending:false}).limit(1).maybeSingle();
    result = await supabase.from("production_call_sheets").insert({
      ...row,project_id:projectId,sheet_date:sheetDate,revision:Number(latest?.revision ?? 0)+1,created_by:user.id,
    }).select("id").single();
  }
  if (result.error || !result.data) redirect(bookSectionPath(projectId,"calls",result.error?.message ?? "Could not save this draft.",true));
  revalidatePath(bookSectionPath(parsed.data.projectId, "calls"));
  redirect(bookSectionPath(parsed.data.projectId, "calls", parsed.data.status === "published" ? "Daily call sheet published." : "Daily call sheet draft saved."));
}

export type ReportActionState = { error?: string; success?: string };

export async function startBookReportRevisionAction(formData: FormData) {
  const projectId = uuid.parse(formData.get("projectId"));
  const reportId = uuid.parse(formData.get("reportId"));
  const db = await manager(projectId,"manage_reports");
  const {data,error} = await db.rpc("start_book_report_revision",{target_project:projectId,target_report:reportId});
  if (error || !data) redirect(bookSectionPath(projectId,"reports","Could not start a revision. Use the latest published report.",true));
  revalidatePath(bookSectionPath(projectId,"reports"));
  redirect(`${bookSectionPath(projectId,"reports","Report revision draft opened.")}&draft=${data}#report-${data}`);
}

export async function shareBookReportSummaryAction(formData: FormData) {
  const input = z.object({
    projectId:uuid,reportId:uuid,title:z.string().trim().min(1).max(180),body:z.string().trim().min(1).max(6000),audiences:z.array(uuid).max(40),
  }).safeParse({
    projectId:formData.get("projectId"),reportId:formData.get("reportId"),title:formData.get("title"),
    body:formData.get("body"),audiences:[...new Set(formData.getAll("audienceId"))],
  });
  const projectId = uuid.parse(formData.get("projectId"));
  if (!input.success || formData.get("confirmShare") !== "on") {
    redirect(bookSectionPath(projectId,"reports","Review the summary and its audience before publishing.",true));
  }
  const db = await manager(projectId,"manage_reports");
  const {data,error} = await db.rpc("share_book_report_summary",{
    target_project:projectId,target_report:input.data.reportId,summary_title:input.data.title,summary_body:input.data.body,
    recipient_audiences:input.data.audiences,whole_production:formData.get("wholeProduction")==="on",
  });
  if (error || !data) redirect(bookSectionPath(projectId,"reports",error?.message ?? "This revision already has a shared summary. Open Updates to edit it.",true));
  redirect(bookSectionPath(projectId,"updates","The report summary was published to the selected audience."));
}

export async function createProductionReportAction(_state: ReportActionState, formData: FormData): Promise<ReportActionState> {
  const user = await requireUser();
  const field = (name: string) => String(formData.get(name) ?? "").trim();
  const optionalNumber = (name: string) => field(name) === "" ? undefined : Number(field(name));
  const parsed = z.object({
    projectId: uuid,
    reportId: uuid.optional(),
    expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
    reportDate: z.string().date("Choose a report date."),
    eventId: uuid.optional(),
    actualStart:localDateTime.optional(),
    actualEnd:localDateTime.optional(),
    material: z.string().max(4000),
    generalNotes: z.string().max(20000),
    status: z.enum(["draft", "published"]),
  }).safeParse({
    projectId: field("projectId"), reportDate: field("reportDate"),
    reportId: field("reportId") || undefined, expectedUpdatedAt: field("expectedUpdatedAt") || undefined,
    eventId: field("eventId") || undefined, material: field("material"), generalNotes: field("generalNotes"),
    actualStart:field("actualStart") || undefined,actualEnd:field("actualEnd") || undefined,
    status: field("status"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the report fields." };
  if (parsed.data.reportId && !parsed.data.expectedUpdatedAt) return { error: "Reload the draft before saving." };

  const labels = formData.getAll("timingLabel");
  const kinds = formData.getAll("timingKind");
  const starts = formData.getAll("timingUp");
  const ends = formData.getAll("timingDown");
  const timings = labels.map((label, index) => ({
    label: String(label).trim(), kind: kinds[index], up: starts[index], down: ends[index],
  })).filter(row => row.label || row.up || row.down);
  const details = productionReportFields.safeParse({
    type: field("reportType"), number: optionalNumber("reportNumber"),
    planned: field("planned"), actual: field("actual"),
    present: field("present"), exceptions: field("attendanceExceptions"), handoff: field("handoff"),
    houseCount: optionalNumber("houseCount"), houseCapacity: optionalNumber("houseCapacity"),
    timings, substitutions: field("substitutions"), technicalExceptions: field("technicalExceptions"),
    houseNotes: field("houseNotes"),
  });
  if (!details.success) return { error: details.error.issues[0]?.message ?? "Check the report details." };

  const supabase = await manager(parsed.data.projectId, "manage_reports");
  if (parsed.data.status === "published") await manager(parsed.data.projectId, "publish");
  const [actualStart,actualEnd] = await Promise.all([parsed.data.actualStart,parsed.data.actualEnd].map(value=>value
    ? supabase.rpc("book_report_local_timestamp",{target_project:parsed.data.projectId,local_value:value}) : null));
  if (actualStart?.error || actualEnd?.error || (actualStart?.data && actualEnd?.data &&
    Date.parse(actualEnd.data)<Date.parse(actualStart.data))) return {error:"Check the actual start and end in the production time zone."};
  const [reportSettings,currentDraft] = await Promise.all([
    supabase.from("production_book_settings").select("report_departments").eq("project_id",parsed.data.projectId).maybeSingle(),
    parsed.data.reportId ? supabase.from("production_reports").select("calendar_item_id,department_notes,follow_up_items")
      .eq("project_id",parsed.data.projectId).eq("id",parsed.data.reportId)
      .eq("status","draft").eq("updated_at",parsed.data.expectedUpdatedAt!).maybeSingle() : null,
  ]);
  if (reportSettings.error || (currentDraft && (currentDraft.error || !currentDraft.data))) return {error:"Reload the report before saving."};
  const departments = new Set<string>(reportSettings.data?.report_departments ?? reportDepartments);
  for (const department of Object.keys(currentDraft?.data?.department_notes ?? {})) departments.add(department);
  const departmentNotes = Object.fromEntries([...departments].map(department =>
    [department, field(`department:${department}`)] as const).filter(([,note])=>note));
  if (Object.values(departmentNotes).some(note=>note.length>4000)) return {error:"Keep each department note to 4,000 characters."};
  const followUpText = formData.getAll("followUp");
  const owners = formData.getAll("followUpOwner");
  const dueDates = formData.getAll("followUpDue");
  const states = formData.getAll("followUpStatus");
  const followUps = reportFollowUps.safeParse(followUpText.flatMap((entry,index)=>{
    const text=String(entry).trim();
    if (!text && !owners[index] && !dueDates[index]) return [];
    return [{text,owner_id:owners[index] || undefined,due_on:dueDates[index] || undefined,status:states[index] || "open"}];
  }));
  if (!followUps.success) return {error:"Check the follow-up text, owner, and due date."};
  const previous = reportFollowUps.safeParse(currentDraft?.data?.follow_up_items ?? []);
  const previousOwners = new Set(previous.success ? previous.data.map(item=>item.owner_id) : []);
  const newOwners = [...new Set(followUps.data.flatMap(item=>item.owner_id && !previousOwners.has(item.owner_id) ? [item.owner_id] : []))];
  if (newOwners.length) {
    const [assignments,members] = await Promise.all([
      supabase.from("role_assignments").select("person_id").eq("project_id",parsed.data.projectId).eq("status","accepted").in("person_id",newOwners),
      supabase.from("project_memberships").select("person_id").eq("project_id",parsed.data.projectId).eq("active",true).in("person_id",newOwners),
    ]);
    const allowed = new Set([...(assignments.data ?? []),...(members.data ?? [])].map(row=>row.person_id));
    if (newOwners.some(owner=>!allowed.has(owner))) return {error:"Choose a follow-up owner from this production."};
  }
  let scheduledStart: string | null = null;
  if (parsed.data.eventId) {
    const { data: event, error } = await supabase.from("calendar_items").select("starts_at")
      .eq("id", parsed.data.eventId).eq("project_id", parsed.data.projectId).maybeSingle();
    if (error || !event) return { error: "Select a calendar event from this production." };
    scheduledStart = event.starts_at;
  }
  const report = details.data;
  let attendance: Record<string, unknown> | undefined;
  if (report.type === "rehearsal" && formData.get("importAttendance") === "on") {
    if (!parsed.data.eventId) return { error: "Link the rehearsal to a calendar event before copying attendance." };
    const { data, error } = await supabase.rpc("book_event_attendance", {
      target_project: parsed.data.projectId, target_event: parsed.data.eventId,
    }).not("status", "is", null).neq("status", "unmarked").limit(501);
    if (error) return { error: "Attendance could not be read for this event." };
    const marks = data as { status: string; full_name: string }[] | null;
    if (!marks?.length) return { error: "Record attendance in Production operations before copying it." };
    const snapshot = captureReportAttendance(parsed.data.eventId, new Date().toISOString(),
      marks.map(mark => ({ status: mark.status, name: mark.full_name })));
    if (!snapshot.success) return { error: "The attendance list could not be copied. Check the event roster." };
    attendance = snapshot.data;
  } else if (report.type === "rehearsal" && parsed.data.reportId) {
    if (currentDraft?.data?.calendar_item_id !== (parsed.data.eventId ?? null)) attendance = {};
  }
  const totals = report.type === "performance" && report.timings.length ? performanceTimingTotals(report.timings) : null;
  const values = {
    ...(attendance ? { attendance } : {}),
    project_id: parsed.data.projectId, calendar_item_id: parsed.data.eventId ?? null,
    report_type: report.type, report_date: parsed.data.reportDate, status: parsed.data.status,
    scheduled_start: scheduledStart, material: parsed.data.material, general_notes: parsed.data.generalNotes,
    actual_start:actualStart?.data ?? null,actual_end:actualEnd?.data ?? null,
    report_details: report, department_notes: departmentNotes,
    follow_up_items: followUps.data,
    performance_number: report.type === "performance" ? report.number ?? null : null,
    attendance_figure: report.type === "performance" ? report.houseCount ?? null : null,
    intermission_minutes: totals?.intermission ?? null,
    substitutions: report.type === "performance" ? report.substitutions : "",
    published_at: parsed.data.status === "published" ? new Date().toISOString() : null,
  };
  if (parsed.data.reportId) {
    const { data, error } = await supabase.from("production_reports").update(values)
      .eq("project_id", parsed.data.projectId).eq("id", parsed.data.reportId).eq("report_type", report.type)
      .eq("status", "draft").eq("updated_at", parsed.data.expectedUpdatedAt!).select("id").maybeSingle();
    if (error || !data) return { error: "This draft could not be saved. Reload it to check for another editor’s changes." };
  } else {
    const { error } = await supabase.from("production_reports").insert({ ...values, prepared_by: user.id });
    if (error) return { error: "The report could not be saved. Check the report fields and try again." };
  }
  revalidatePath(bookSectionPath(parsed.data.projectId, "reports"));
  if (report.type === "performance") revalidatePath(`${bookPath(parsed.data.projectId)}/show-running`);
  return { success: parsed.data.status === "published" ? "Report published to the staff workspace." : "Report draft saved." };
}

export type AccessLinkActionState = { error?: string; url?: string; qr?: string };
export async function createAccessLinkAction(_state: AccessLinkActionState, formData: FormData): Promise<AccessLinkActionState> {
  const user = await requireUser();
  const parsed = z.object({ projectId: uuid, label: z.string().trim().min(1).max(120), scopeType, audienceId: z.string().uuid().optional(), personId: z.string().uuid().optional(), expiresAt: z.string().optional() }).safeParse({ projectId: String(formData.get("projectId") ?? ""), label: String(formData.get("label") ?? ""), scopeType: String(formData.get("scopeType") ?? "general"), audienceId: String(formData.get("audienceId") ?? "") || undefined, personId: String(formData.get("personId") ?? "") || undefined, expiresAt: String(formData.get("expiresAt") ?? "") || undefined });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid access link." };
  try {
    const supabase = await manager(parsed.data.projectId, "manage_access_links");
    const token = createProductionBookToken();
    const { projectId,scopeType,label,audienceId,personId,expiresAt } = parsed.data;
    const path = scopeType === "calendar" ? `/production-book/${token}/calendar.ics` : `/production-book/${token}`;
    const url = `${SITE_URL.replace(/\/$/, "")}${path}`;
    const qr = scopeType === "calendar" ? undefined : await QRCode.toDataURL(url,{width:400, margin:4});
    if (scopeType === "audience") {
      const { data: audience } = await supabase.from("production_book_audiences").select("id").eq("project_id",projectId).eq("id",audienceId ?? "").eq("active",true).maybeSingle();
      if (!audience) return {error:"Choose an active audience from this production."};
    }
    if (scopeType === "calendar" || scopeType === "person") {
      if (!personId) return {error:"Choose a participant."};
      const { data: person } = await supabase.from("role_assignments").select("person_id").eq("project_id",projectId).eq("person_id",personId).eq("status","accepted").limit(1).maybeSingle();
      if (!person) return {error:"Choose a participant with an accepted assignment."};
    }
    const expiry = expiresAt ? await supabase.rpc("book_local_timestamp",{target_project:projectId,local_value:localDateTime.parse(expiresAt)}) : null;
    if (expiry?.error || (expiry?.data && Date.parse(expiry.data) <= Date.now())) return {error:"Choose an expiration in the future."};
    const { error } = await supabase.from("production_book_access_links").insert({ project_id:projectId, label, scope_type:scopeType, token_hash: hashProductionBookToken(token), audience_id: scopeType === "audience" ? audienceId ?? null : null, person_id: ["person","calendar"].includes(scopeType) ? personId ?? null : null, expires_at: expiry?.data ?? null, created_by: user.id });
    if (error) return { error: error.message };
    revalidatePath(bookSectionPath(parsed.data.projectId, "access"));
    return { url, qr };
  } catch (error) { return { error: error instanceof Error ? error.message : "Could not create access link." }; }
}

export type AcknowledgmentActionState = { error?: string; links?: Array<{personId:string;url:string}>; skipped?: number };

export async function createAcknowledgmentRequestAction(_state: AcknowledgmentActionState, formData: FormData): Promise<AcknowledgmentActionState> {
  const user = await requireUser();
  const parsed = z.object({
    projectId:uuid, subjectType:z.enum(["calendar_item","announcement","call_sheet"]),
    subjectId:uuid, people:z.array(uuid).min(1).max(100), dueAt:localDateTime.optional(),
  }).safeParse({
    projectId:String(formData.get("projectId") ?? ""), subjectType:String(formData.get("subjectType") ?? ""),
    subjectId:String(formData.get("subjectId") ?? ""), people:[...new Set(formData.getAll("personId"))],
    dueAt:String(formData.get("dueAt") ?? "") || undefined,
  });
  if (!parsed.success) return {error:"Choose a published item, one or more participants, and an optional deadline."};
  try {
    const {projectId,subjectType,subjectId,people,dueAt} = parsed.data;
    const db = await manager(projectId,"manage_acknowledgments");
    const subject = subjectType === "calendar_item"
      ? await db.from("production_schedule_details").select("revision").eq("project_id",projectId).eq("calendar_item_id",subjectId).eq("publication_status","published").maybeSingle()
      : subjectType === "call_sheet"
        ? await db.from("production_call_sheets").select("revision").eq("project_id",projectId).eq("id",subjectId).eq("status","published").maybeSingle()
        : await db.from("production_announcements").select("revision").eq("project_id",projectId).eq("id",subjectId).eq("status","published").maybeSingle();
    if (!subject.data) return {error:"Choose a published item you can access in this production."};
    const revision = Number(subject.data.revision);
    const {data:assigned,error:lookupError} = await db.from("role_assignments").select("person_id")
      .eq("project_id",projectId).eq("status","accepted").in("person_id",people);
    const active = new Set((assigned ?? []).map(row=>row.person_id));
    if (lookupError || people.some(person=>!active.has(person))) return {error:"Every recipient must have an accepted assignment in this production."};
    const deadline = dueAt ? await db.rpc("book_local_timestamp",{target_project:projectId,local_value:dueAt}) : null;
    if (deadline?.error) return {error:"Check the deadline in the production time zone."};
    const credentials = people.map(personId=>({personId,token:createProductionBookToken()}));
    const {data:inserted,error} = await db.from("production_acknowledgment_requests").upsert(credentials.map(({personId,token})=>({
      project_id:projectId,subject_type:subjectType,subject_id:subjectId,subject_revision:revision,person_id:personId,
      due_at:deadline?.data ?? null,acknowledgment_token_hash:hashProductionBookToken(token),created_by:user.id,
    })),{onConflict:"subject_type,subject_id,person_id,subject_revision",ignoreDuplicates:true}).select("person_id");
    if (error) return {error:"The acknowledgment requests could not be saved."};
    const stored = new Set((inserted ?? []).map(row=>row.person_id));
    const links = credentials.filter(person=>stored.has(person.personId)).map(({personId,token})=>({
      personId,url:new URL("/production-book/acknowledge/" + token,SITE_URL).toString(),
    }));
    revalidatePath(bookSectionPath(projectId, "updates"));
    return {links,skipped:people.length-links.length};
  } catch {
    return {error:"The acknowledgment requests could not be created with your current access."};
  }
}

export async function queueBookAcknowledgmentRemindersAction(formData: FormData) {
  await requireUser();
  const projectId = uuid.parse(formData.get("projectId"));
  const finish = (message: string, error = false): never =>
    redirect(`${bookSectionPath(projectId, "updates", message, error)}#acknowledgments`);
  const requestIds = z.array(uuid).min(1).max(80).safeParse([...new Set(formData.getAll("requestId"))]);
  if (!requestIds.success || formData.get("confirmReminders") !== "on") {
    return finish("Select pending requests and confirm before queueing reminders.", true);
  }
  if (DISABLE_OUTBOUND_EMAIL) return finish("Outbound email is disabled in this environment.", true);
  const db = await manager(projectId, "manage_acknowledgments");
  const enabled = await db.rpc("book_acknowledgment_reminders_enabled", {target_project: projectId});
  if (!enabled.data) return finish("Enable email updates for this active book before queueing reminders.", true);
  const admin = createSupabaseAdminClient();
  const {data: recipients,error} = await admin.rpc("book_acknowledgment_reminder_targets", {
    target_project: projectId, target_requests: requestIds.data,
  });
  if (error) return finish("The pending requests could not be verified.", true);
  const queued = await queueBookReminderEmails(projectId,recipients ?? []);
  return finish(`${queued} queued, already in progress, or sent. ${requestIds.data.length - queued} ineligible or could not queue.`, queued === 0);
}

export async function revokeAccessLinkAction(formData: FormData) {
  await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  const id = uuid.parse(String(formData.get("id") ?? ""));
  const supabase = await manager(projectId, "manage_access_links");
  const { error } = await supabase.from("production_book_access_links").update({ revoked_at: new Date().toISOString() }).eq("project_id", projectId).eq("id", id);
  if (error) redirect(bookSectionPath(projectId, "access", error.message, true));
  revalidatePath(bookSectionPath(projectId, "access"));
  redirect(bookSectionPath(projectId, "access", "Access link revoked."));
}

export async function addMissingGroupAudiencesAction(formData: FormData) {
  await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  const supabase = await manager(projectId, "manage_audiences");
  const [{ data: roles, error: roleError }, { data: audiences, error: audienceError }] = await Promise.all([
    supabase.from("project_roles").select("role_group").eq("project_id", projectId),
    supabase.from("production_book_audiences").select("slug,role_groups").eq("project_id", projectId),
  ]);
  if (roleError || audienceError) redirect(bookSectionPath(projectId, "access", "Could not check this production’s groups. Nothing was changed.", true));
  const rows = missingGroupAudiences((roles ?? []).map(role => role.role_group), audiences ?? []);
  if (!rows.length) redirect(bookSectionPath(projectId, "access", "Every production group already has an audience."));
  const { error } = await supabase.from("production_book_audiences").insert(rows.map(row => ({ ...row, project_id: projectId })));
  if (error) redirect(bookSectionPath(projectId, "access", "Could not add the audiences. Nothing was changed.", true));
  revalidatePath(bookSectionPath(projectId, "access"));
  redirect(bookSectionPath(projectId, "access", `Added ${rows.length === 1 ? "an audience" : `${rows.length} audiences`}: ${rows.map(row => row.name).join(", ")}.`));
}

// Starts this Book from another production the person also manages. Copies only configuration:
// never people, links, resources, schedule, announcements, reports, or on/off email switches.
export async function copyBookSettingsAction(formData: FormData) {
  const user = await requireUser();
  const projectId = uuid.parse(formData.get("projectId"));
  const sourceId = uuid.safeParse(formData.get("sourceId"));
  const copyModules = formData.get("copyModules") === "on", copyReports = formData.get("copyReports") === "on", copyAudiences = formData.get("copyAudiences") === "on";
  const back = (message: string, error = false) => redirect(bookSectionPath(projectId, "settings", message, error));
  if (!sourceId.success || sourceId.data === projectId || formData.get("confirmCopy") !== "on" || !(copyModules || copyReports || copyAudiences)) {
    back("Choose a production, what to copy, and confirm.", true);
  }
  const source = sourceId.data!;
  const supabase = await manager(projectId);
  const { data: canReadSource } = await supabase.rpc("has_production_book_permission", { target_project_id: source, requested: "manage_book" });
  if (!canReadSource) back("You can only copy from a production whose Book you manage.", true);
  const { data: from } = await supabase.from("production_book_settings")
    .select("participant_modules,report_types,report_defaults,report_departments,default_contact_visibility").eq("project_id", source).maybeSingle();
  if (!from) back("That production has no Book settings to copy.", true);
  const settings: Record<string, unknown> = { project_id: projectId, updated_by: user.id };
  const copied: string[] = [];
  if (copyModules && from!.participant_modules) { settings.participant_modules = from!.participant_modules; copied.push("modules"); }
  if (copyReports) {
    for (const key of ["report_types", "report_defaults", "report_departments", "default_contact_visibility"] as const) {
      if (from![key] !== null && from![key] !== undefined) settings[key] = from![key];
    }
    copied.push("report settings");
  }
  if (Object.keys(settings).length > 2) {
    const { error } = await supabase.from("production_book_settings").upsert(settings, { onConflict: "project_id" });
    if (error) back("Could not copy the settings.", true);
  }
  if (copyModules) {
    // Four-way module modes exist only after the module-modes migration; skip quietly if absent.
    const modes = await supabase.from("production_book_module_settings").select("module,mode").eq("project_id", source);
    if (!modes.error) for (const row of modes.data ?? []) await supabase.rpc("set_book_module_mode", { target_project: projectId, target_module: row.module, new_mode: row.mode });
  }
  if (copyAudiences) {
    const [mine, theirs] = await Promise.all([
      supabase.from("production_book_audiences").select("slug").eq("project_id", projectId),
      supabase.from("production_book_audiences").select("slug,name,description,sections,role_groups,departments,sort_order,active").eq("project_id", source),
    ]);
    const have = new Set((mine.data ?? []).map(row => row.slug));
    const missing = (theirs.data ?? []).filter(row => !have.has(row.slug)).map(row => ({ ...row, project_id: projectId }));
    if (missing.length) {
      const { error } = await supabase.from("production_book_audiences").insert(missing);
      if (error) back("Settings were copied, but the audiences could not be.", true);
    }
    copied.push(`${missing.length} audience${missing.length === 1 ? "" : "s"}`);
  }
  revalidatePath(bookSectionPath(projectId, "settings"));
  back(`Copied ${copied.join(", ")}. Nothing about people, links, schedules, or email was copied.`);
}
