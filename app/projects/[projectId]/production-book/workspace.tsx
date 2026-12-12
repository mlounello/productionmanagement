import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ProjectWorkspaceNav } from "@/components/project-workspace-nav";
import { ProductionBookAccessLinkForm } from "@/components/production-book-access-link-form";
import { ProductionBookAcknowledgmentForm } from "@/components/production-book-acknowledgment-form";
import { ProductionBookAnnouncementForm } from "@/components/production-book-announcement-form";
import { ProductionReportForm } from "@/components/production-report-form";
import { ProductionBookCallSheetForm } from "@/components/production-book-call-sheet-form";
import { ProductionBookResourceForm } from "@/components/production-book-resource-form";
import { productionBookTemplateVersion } from "@/lib/production-book-template";
import { missingGroupAudiences } from "@/lib/production-book-audience-sync";
import { bookChecklist } from "@/lib/production-book-checklist";
import { bookSections, productionDateTime } from "@/lib/production-operations";
import { sheetNeedsReview } from "@/lib/production-book-auto-sheets-core";
import { effectiveModuleModes, legacyModules, moduleModeLabels, moduleModes as allModuleModes } from "@/lib/production-book-modules";
import { bookGroupName, bookSectionLabels, hasBookAssignment, resolveBookVisibility, visibleBookResource, type FaceSheetEntry } from "@/lib/production-book-visibility";
import { ProductionDisplayNameFields } from "@/components/production-display-name-fields";
import { ProductionBookDirectory } from "@/components/production-book-directory";
import { attendanceStatusLabels, reportAttendanceSnapshot } from "@/lib/production-attendance";
import { bookReportDefaults, productionReportFields, performanceTimingTotals, reportDepartments, reportFollowUps } from "@/lib/production-report-fields";
import { FeedbackBanner } from "@/components/ui/feedback-banner";
import { EmptyState } from "@/components/ui/empty-state";
import { Hint } from "@/components/ui/hint";
import { InlineHelp } from "@/components/ui/inline-help";
import { bookGuides, bookPageHelp } from "@/lib/production-book-help";
import { requireUser } from "@/lib/auth";
import { confirmedProductionName, productionRosterName } from "@/lib/production-display-name";
import { productionBookAudiencePath } from "@/lib/production-book-address";
import { DISABLE_OUTBOUND_EMAIL, SITE_URL } from "@/lib/config";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { PendingChangesBanner } from "@/components/pending-changes-banner";
import { loadPendingChanges } from "@/lib/production-book-pending-server";
import { copyBookSettingsAction, setAutoCallSheetsAction, addMissingGroupAudiencesAction, activateProductionBookAction, applyBookResourceTemplateAction, publishEventAction, queueBookAcknowledgmentRemindersAction, removeBookCallAction, revokeAccessLinkAction, saveBookSettingsAction, saveBookModulesAction, saveBookResourceTemplateAction, setStaffProductionNameAction, shareBookReportSummaryAction, startBookReportRevisionAction } from "./actions";

export type BookWorkspaceQuery = {error?:string;success?:string;draft?:string;page?:string;group?:string;person?:string;department?:string};

export async function ProductionBookWorkspace({projectId,query,view="home"}: {
  projectId:string;query:BookWorkspaceQuery;view?:string;
}) {
  await requireUser();
  const supabase = await createSupabaseServerClient();
  const [{data:project},{data:settings},{data:audiences},{data:resources},{data:announcements},{data:events},{data:details},{data:calls},{data:links},{data:roles},{data:assignments}] = await Promise.all([
    supabase.from("projects").select("id,title,status,venue,starts_on,ends_on,production_book_enabled,production_timezone,production_book_year,production_book_slug").eq("id",projectId).maybeSingle(),
    supabase.from("production_book_settings").select("overview,venue_details,contact_email,report_types,report_departments,report_defaults,participant_modules").eq("project_id",projectId).maybeSingle(),
    supabase.from("production_book_audiences").select("id,slug,name,description,role_groups,departments,sections,active").eq("project_id",projectId).order("sort_order"),
    supabase.from("production_book_resources").select("id,name,url,description,category,audience_ids,person_ids,department,active,sort_order,staff_only").eq("project_id",projectId).order("sort_order"),
    supabase.from("production_announcements").select("id,title,body,status,pinned,published_at,audience_ids,department,person_ids,expires_at").eq("project_id",projectId).order("created_at",{ascending:false}),
    supabase.from("calendar_items").select("id,title,starts_at,ends_at,location,status,description").eq("project_id",projectId).order("starts_at"),
    supabase.from("production_schedule_details").select("calendar_item_id,event_type,rehearsal_objectives,material,publication_status,audience_ids,revision").eq("project_id",projectId),
    supabase.from("production_event_calls").select("id,calendar_item_id,target_type,target_id,target_key,call_at,release_at,notes").eq("project_id",projectId).order("call_at"),
    supabase.from("production_book_access_links").select("id,label,scope_type,audience_id,person_id,expires_at,revoked_at,last_used_at,created_at").eq("project_id",projectId).order("created_at",{ascending:false}),
    supabase.from("project_roles").select("id,name,role_group,department").eq("project_id",projectId),
    supabase.from("role_assignments").select("person_id,role_id,status,people(id,display_name)").eq("project_id",projectId).not("status","in",'(declined,withdrawn)')
  ]);
  if (!project) notFound();
  const timeFormatter = new Intl.DateTimeFormat("en-US",{dateStyle:"medium",timeStyle:"short",timeZone:project.production_timezone});
  const fmt = (value: string | null) => value ? timeFormatter.format(new Date(value)) : "TBD";
  const sheetQuery = supabase.from("production_call_sheets").select("id,title,sheet_date,revision,status,notes,updated_at,audience_ids,resource_ids,announcement_ids")
    .eq("project_id",projectId).order("sheet_date",{ascending:false});
  const [{ data: canManageReports }, { data: canPublish }, { data: canExport }, { data: bookSheets }, { data: acknowledgments }, {data: canManageAcknowledgments}, {data: remindersEnabled}, {data: canManageBook}] = await Promise.all([
    supabase.rpc("has_production_book_permission", { target_project_id: projectId, requested: "manage_reports" }),
    supabase.rpc("has_production_book_permission", { target_project_id: projectId, requested: "publish" }),
    supabase.rpc("has_production_book_permission", { target_project_id: projectId, requested: "export_restricted" }),
    view === "access" ? sheetQuery : sheetQuery.limit(30),
    supabase.from("production_acknowledgment_requests").select("id,person_id,subject_title:subject_type,subject_id,subject_revision,due_at,acknowledged_at").eq("project_id",projectId).order("acknowledged_at",{ascending:false,nullsFirst:true}).order("created_at",{ascending:false}).limit(80),
    supabase.rpc("has_production_book_permission", { target_project_id: projectId, requested: "manage_acknowledgments" }),
    supabase.rpc("book_acknowledgment_reminders_enabled", { target_project: projectId }),
    supabase.rpc("has_production_book_permission", {target_project_id:projectId,requested:"manage_book"}),
  ]);
  const reportPage = Math.max(1,Math.min(1000,Math.trunc(Number(query.page) || 1)));
  const [reportResult,reportMembers] = project.production_book_enabled && canManageReports && view === "reports"
    ? await Promise.all([
      supabase.from("production_reports")
        .select("id,calendar_item_id,report_type,report_date,status,revision,supersedes_report_id,scheduled_start,actual_start,actual_end,updated_at,report_details,general_notes,department_notes,material,follow_up_items,attendance")
        .eq("project_id",projectId).order("report_date",{ascending:false}).order("created_at",{ascending:false}).order("id")
        .range((reportPage-1)*25,reportPage*25),
      supabase.from("project_memberships").select("people(id,display_name)").eq("project_id",projectId).eq("active",true),
    ]) : [null,null];
  const reports = reportResult?.data?.slice(0,25) ?? [];
  const reportError = reportResult?.error;
  const superseded = new Map(reports.flatMap(report=>report.supersedes_report_id
    ? [[report.supersedes_report_id,report.status] as const] : []));
  const audienceRows = audiences ?? [];
  const detailsByEvent = new Map((details??[]).map(row=>[row.calendar_item_id,row]));
  const callsByEvent = new Map<string, typeof calls>();
  for(const call of calls??[]) callsByEvent.set(call.calendar_item_id,[...(callsByEvent.get(call.calendar_item_id)??[]),call]);
  const people = [...new Map((assignments ?? []).flatMap(assignment => {
    const person = assignment.people as unknown as {id:string;display_name:string}|null;
    return person ? [[person.id,{id:person.id,full_name:productionRosterName(person,person.id)}] as const] : [];
  })).values()].sort((a,b)=>a.full_name.localeCompare(b.full_name));
  const acceptedIds = new Set((assignments ?? []).filter(assignment=>assignment.status==="accepted").map(assignment=>assignment.person_id));
  const acceptedPeople = people.filter(person=>acceptedIds.has(person.id));
  const reportOwners = [...new Map([
    ...acceptedPeople,
    ...(reportMembers?.data ?? []).flatMap(member=>{
      const person = member.people as unknown as {id:string;display_name:string}|null;
      return person ? [{id:person.id,full_name:productionRosterName(person,person.id)}] : [];
    }),
  ].map(person=>[person.id,person])).values()].sort((a,b)=>a.full_name.localeCompare(b.full_name));
  const defaults = bookReportDefaults.safeParse(settings?.report_defaults ?? {});
  const departments:string[] = settings?.report_departments ?? [...reportDepartments];
  const audienceName = new Map(audienceRows.map(a=>[a.id,a.name]));
  const enabledReportTypes: string[] = settings?.report_types ?? ["rehearsal", "performance", "meeting"];
  const reportEvents = (events ?? []).map(event => ({ id: event.id, label: `${event.title} · ${fmt(event.starts_at)}` }));
  const canQueueReminders = canManageAcknowledgments && remindersEnabled && !DISABLE_OUTBOUND_EMAIL;
  const subjectName = (item: NonNullable<typeof acknowledgments>[number]) =>
    (events??[]).find(event=>event.id===item.subject_id)?.title ?? (announcements??[]).find(a=>a.id===item.subject_id)?.title ??
    (bookSheets??[]).find(sheet=>sheet.id===item.subject_id)?.title ?? item.subject_title.replaceAll("_"," ");
  const personName = (personId: string) => people.find(person=>person.id===personId)?.full_name ?? "Participant";
  const roleNames = new Map((roles ?? []).map(role=>[role.id,role.name]));
  const callTargetName = (call: NonNullable<typeof calls>[number]) => {
    if (call.target_type === "production") return "Entire production";
    if (call.target_type === "person") return personName(call.target_id ?? "");
    if (call.target_type === "role") return roleNames.get(call.target_id) ?? "Role";
    if (call.target_type === "audience") return audienceName.get(call.target_id) ?? "Audience";
    return call.target_key.replaceAll("_"," ");
  };

  const [resourceTemplates,templatePermission,activity,staffRoster,explicitMembers] = await Promise.all([
    view==="resources" ? supabase.from("production_book_templates").select("id,configuration")
      .eq("active",true).not("configuration->resource","is",null).order("name").limit(40) : null,
    view==="resources" ? supabase.rpc("has_app_role",{allowed_roles:["admin","producer"]}) : null,
    view==="activity" && canManageBook ? supabase.from("production_book_activity").select("id,record_type,record_id,actor_id,action,status,occurred_at")
      .eq("project_id",projectId).order("occurred_at",{ascending:false}).order("id",{ascending:false}).limit(100) : null,
    view==="face-sheet" && canManageBook ? supabase.from("role_assignments").select("person_id,role_id,people(display_name,display_first_name,display_last_name,display_name_confirmed_at,display_name_staff_entered,email,publicity_headshot_url)")
      .eq("project_id",projectId).eq("status","accepted") : null,
    view==="access" && canManageBook && acceptedIds.has(query.person ?? "") && audienceRows.length
      ? supabase.from("production_book_audience_people").select("audience_id").in("audience_id",audienceRows.map(audience=>audience.id)).eq("person_id",query.person!)
      : null,
  ]);
  const resourceFormProps = {
    projectId,audiences:audienceRows.filter(a=>a.active),
    people:acceptedPeople.map(person=>({id:person.id,name:person.full_name})),
    departments:[...new Set((roles ?? []).map(role=>String(role.department ?? "")).filter(Boolean))].sort(),
  };
  const sheetFormProps = {
    projectId,audiences:resourceFormProps.audiences,resources:(resources ?? []).filter(resource=>resource.active && !resource.staff_only),
    announcements:(announcements ?? []).filter(item=>item.status==="published").map(item=>({id:item.id,name:item.title})),
    canPublish:Boolean(canPublish),
  };
  const resourceTemplateSchema = z.object({resource:z.object({name:z.string(),url:z.string().url(),description:z.string()})});
  const base = `/projects/${projectId}/production-book`;
  const modules = settings?.participant_modules ?? bookSections;
  // Optional until the module-mode database update is applied; a missing table just keeps the on/off checkboxes.
  const {data:moduleRows,error:moduleRowsError} = await supabase.from("production_book_module_settings").select("module,mode").eq("project_id",projectId);
  const modeStorage = !moduleRowsError;
  // Automatic call sheets: optional until the database update exists. Only managers with publish rights see the panel.
  const homeEmail = view==="home" ? (await supabase.from("production_book_settings").select("email_updates_enabled").eq("project_id",projectId).maybeSingle()).data : null;
  const homePending = homeEmail?.email_updates_enabled ? await loadPendingChanges(projectId) : null;
  const copySources = view==="settings" && canManageBook ? await (async () => {
    const {data:others} = await supabase.from("projects").select("id,title").eq("production_book_enabled",true).neq("id",projectId).order("created_at",{ascending:false}).limit(15);
    const checks = await Promise.all((others??[]).map(async other=>({other,ok:Boolean((await supabase.rpc("has_production_book_permission",{target_project_id:other.id,requested:"manage_book"})).data)})));
    return checks.filter(item=>item.ok).map(item=>item.other);
  })() : [];
  const activeLinks = (links ?? []).filter(link=>!link.label.startsWith("Opened from") && !link.revoked_at && (!link.expires_at || Date.parse(link.expires_at)>Date.now()));
  const linkReview = { active:activeLinks.length, noExpiry:activeLinks.filter(link=>!link.expires_at).length,
    general:activeLinks.filter(link=>link.scope_type==="general"||link.scope_type==="audience").length,
    stale:activeLinks.filter(link=>!link.last_used_at ? Date.now()-Date.parse(link.created_at)>30*86400000 : Date.now()-Date.parse(link.last_used_at)>30*86400000).length };
  const autoSheet = view==="calls" && canPublish ? await supabase.from("production_book_settings").select("auto_call_sheet_since,auto_call_sheet_horizon_days,email_updates_enabled").eq("project_id",projectId).maybeSingle() : null;
  const autoSheetAvailable = Boolean(autoSheet && !autoSheet.error);
  const reviewSnapshots = view==="calls" ? (await supabase.from("production_call_sheets").select("id,sheet_date,revision,schedule_snapshot").eq("project_id",projectId).eq("status","published")).data ?? [] : [];
  const localDay = new Intl.DateTimeFormat("en-CA",{timeZone:project.production_timezone,year:"numeric",month:"2-digit",day:"2-digit"});
  const publishedIds = new Set((details??[]).filter(d=>d.publication_status==="published").map(d=>d.calendar_item_id));
  const currentFor = (date:string) => (events??[]).filter(e=>publishedIds.has(e.id) && e.status!=="cancelled" && localDay.format(new Date(e.starts_at))===date)
    .map(e=>({id:e.id,starts_at:e.starts_at,ends_at:e.ends_at,location:e.location??""}));
  const newestRevision = new Map<string,number>();
  for (const s of reviewSnapshots) newestRevision.set(s.sheet_date,Math.max(newestRevision.get(s.sheet_date)??0,s.revision));
  const sheetsToReview = new Set(reviewSnapshots.filter(s=>s.revision===newestRevision.get(s.sheet_date) &&
    sheetNeedsReview(Array.isArray(s.schedule_snapshot) ? s.schedule_snapshot as {id:string;starts_at:string;ends_at:string|null;location:string}[] : null,currentFor(s.sheet_date))).map(s=>s.id));
  const modes = effectiveModuleModes(settings?.participant_modules, modeStorage ? moduleRows ?? [] : null);
  // Existing resources keep their module when edited: fetch it separately because the column is optional too.
  const {data:resourceModules} = modeStorage ? await supabase.from("production_book_resources").select("id,module").eq("project_id",projectId) : {data:null};
  const moduleByResource = new Map((resourceModules ?? []).map(row=>[row.id,row.module as string|null]));
  const moduleChoices = modeStorage ? legacyModules.map(value=>({value,label:bookSectionLabels[value]})) : undefined;
  const missingAudiences = canManageBook ? missingGroupAudiences((roles ?? []).map(role=>role.role_group), audienceRows) : [];
  const checklist = bookChecklist({
    acceptedPeople: acceptedPeople.length,
    hasOverview: Boolean(settings?.overview?.trim()), hasContactEmail: Boolean(settings?.contact_email?.trim()),
    publishedEvents: (details??[]).filter(row=>row.publication_status==="published").length,
    draftEvents: (details??[]).filter(row=>row.publication_status==="draft").length,
    publishedEventsWithoutCalls: (details??[]).filter(row=>row.publication_status==="published" && !callsByEvent.get(row.calendar_item_id)?.length).length,
    activeAccessLinks: (links ?? []).filter(link=>!link.label.startsWith("Opened from") && !link.revoked_at && (!link.expires_at || Date.parse(link.expires_at)>Date.now())).length,
    participantsWithoutConfirmedName: new Set((assignments ?? []).filter(assignment=>assignment.status==="accepted" &&
      !confirmedProductionName(assignment.people as unknown as {display_name:string}|null)).map(assignment=>assignment.person_id)).size,
    groupsWithoutAudience: missingGroupAudiences((roles ?? []).map(role=>role.role_group), audienceRows).map(row=>row.name),
  });
  const checklistHref = {
    roles:`/projects/${projectId}/roles`, settings:`/projects/${projectId}/production-book/manage/settings`,
    operations:`/projects/${projectId}/production-book/operations`, calls:`/projects/${projectId}/production-book/manage/calls`,
    access:`/projects/${projectId}/production-book/manage/access`, "face-sheet":`/projects/${projectId}/production-book/manage/face-sheet`,
  } as const;
  const groups = [...new Set(audienceRows.flatMap(audience=>audience.role_groups).concat((roles ?? []).map(role=>role.role_group)))].filter(Boolean).sort();
  const previewPerson = acceptedPeople.find(person=>person.id===query.person);
  const previewGroup = groups.find(group=>group===query.group) ?? groups[0];
  const previewDepartments = [...new Set((roles ?? []).filter(role=>role.role_group===previewGroup).map(role=>role.department).filter(Boolean))].sort();
  const previewRoles = previewPerson ? (roles ?? []).filter(role => (assignments ?? []).some(assignment =>
    assignment.status==="accepted" && assignment.person_id===previewPerson.id && assignment.role_id===role.id
  )) : [];
  const departmentsToPreview = new Set(previewPerson ? previewRoles.map(role=>role.department)
    : previewDepartments.filter(department=>department===query.department));
  const groupScope = resolveBookVisibility({
    audiences:audienceRows, modules, includeGeneral:true,
    roleGroups:new Set(previewPerson ? previewRoles.map(role=>role.role_group) : previewGroup ? [previewGroup] : []),
    departments:departmentsToPreview, explicitIds:new Set((explicitMembers?.data ?? []).map(row=>row.audience_id)),
  });
  const canPreviewItem = (item: {audience_ids:string[];person_ids?:string[];department?:string}) => visibleBookResource({
    audience_ids:item.audience_ids, person_ids:item.person_ids ?? [], department:item.department ?? "",
  }, {visibleTo:groupScope.visibleTo, departments:departmentsToPreview, personId:previewPerson?.id});
  const groupItems: {section:string;items:{name:string;audiences:string[]}[]}[] = [
    {section:"resources", items:(resources ?? []).filter(item=>item.active && !item.staff_only && hasBookAssignment(item) && canPreviewItem(item)).map(item=>({name:item.name,audiences:item.audience_ids}))},
    {section:"announcements", items:(announcements ?? []).filter(item=>item.status==="published" && (!item.expires_at || Date.parse(item.expires_at)>Date.now()) && hasBookAssignment(item) && canPreviewItem(item)).map(item=>({name:item.title,audiences:item.audience_ids}))},
    {section:"schedule", items:(details ?? []).filter(item=>["published","canceled"].includes(item.publication_status) && canPreviewItem(item)).flatMap(item=>{
      const event=(events ?? []).find(event=>event.id===item.calendar_item_id);
      return event ? [{name:event.title,audiences:item.audience_ids}] : [];
    })},
    {section:"call-sheets", items:(bookSheets ?? []).filter(item=>item.status==="published" && hasBookAssignment(item) && canPreviewItem(item)).map(item=>({name:item.title,audiences:item.audience_ids}))},
  ];
  const faceRows = new Map<string, FaceSheetEntry>();
  const nameEditors = new Map<string, {
    id:string;name:string;first:string;last:string;version:string|null;email:string;assignments:Set<string>;
  }>();
  for (const assignment of staffRoster?.data ?? []) {
    const role = (roles ?? []).find(item=>item.id===assignment.role_id);
    const person = assignment.people as unknown as {
      display_name:string; display_first_name:string; display_last_name:string; display_name_confirmed_at:string|null;
      display_name_staff_entered:boolean; email:string; publicity_headshot_url:string;
    } | null;
    if (!role || !person) continue;
    const name = confirmedProductionName(person);
    if (!name || person.display_name_staff_entered) {
      const editor = nameEditors.get(assignment.person_id) ?? {
        id:assignment.person_id,name,first:person.display_first_name,last:person.display_last_name,
        version:person.display_name_confirmed_at,email:person.email,assignments:new Set<string>(),
      };
      editor.assignments.add(`${bookGroupName(role.role_group)} · ${role.name}`);
      nameEditors.set(assignment.person_id,editor);
    }
    if (!name) continue;
    const key = `${role.role_group}:${assignment.person_id}`;
    const row: FaceSheetEntry = faceRows.get(key) ?? {
      id:assignment.person_id, group:role.role_group, name,
      roles:[], email:person.email, headshot:person.publicity_headshot_url,
    };
    if (role.name && !row.roles.includes(role.name)) row.roles.push(role.name);
    faceRows.set(key,row);
  }
  const editableNames = [...nameEditors.values()].sort((a,b) =>
    [...a.assignments][0].localeCompare([...b.assignments][0]) || (a.name || a.email || a.id).localeCompare(b.name || b.email || b.id)
  );
  const pendingNames = editableNames.filter(person=>!person.name);
  const staffEnteredNames = editableNames.filter(person=>person.name);
  const renderNameEditor = (person: (typeof editableNames)[number]) => <details key={person.id} className="assignment-card">
    <summary>
      <strong>{person.name || person.email || `Participant · ${person.id.slice(-6)}`}</strong>
      <span>{[...person.assignments].join(" / ")}{person.name && person.email ? ` · ${person.email}` : ""}</span>
      <span>{person.name ? "Edit staff-entered name" : "Set production name"}</span>
    </summary>
    <form action={setStaffProductionNameAction} className="stacked-form">
      <input type="hidden" name="projectId" value={projectId}/>
      <input type="hidden" name="personId" value={person.id}/>
      <input type="hidden" name="version" value={person.version ?? ""}/>
      <ProductionDisplayNameFields initialFirst={person.first} initialLast={person.last} staffEntry/>
      <button>Save production name</button>
    </form>
  </details>;
  const pageLinks = [
    {group:"Today",id:"home",label:"Overview",href:base,description:"Open the production workspace",enabled:true},
    {group:"Plan & tell people",id:"calls",label:"Calls & sheets",href:`${base}/manage/calls`,description:"Assign report times and publish daily call sheets",enabled:true},
    {group:"Plan & tell people",id:"updates",label:"Updates",href:`${base}/manage/updates`,description:"Post announcements and track acknowledgments",enabled:true},
    {group:"Plan & tell people",id:"resources",label:"Resources",href:`${base}/manage/resources`,description:"Manage the links and materials students need",enabled:true},
    {group:"Access & setup",id:"access",label:"Participant access",href:`${base}/manage/access`,description:"Create and revoke Book links",enabled:true},
    {group:"Records",id:"face-sheet",label:"Face Sheet",href:`${base}/manage/face-sheet`,description:"See accepted cast and crew by production group",enabled:Boolean(canManageBook)},
    {group:"Records",id:"reports",label:"Reports",href:`${base}/manage/reports`,description:"Prepare rehearsal and performance reports",enabled:Boolean(canManageReports) && (enabledReportTypes.some(type=>type==="rehearsal" || type==="performance") || view==="reports")},
    {group:"Access & setup",id:"settings",label:"Book settings",href:`${base}/manage/settings`,description:"Set the overview, contact, and time zone",enabled:true},
    {group:"Access & setup",id:"help",label:"How-to guides",href:`${base}/manage/help`,description:"Step-by-step help for common jobs",enabled:true},
    {group:"Records",id:"activity",label:"Activity",href:`${base}/manage/activity`,description:"Review recent changes to the Book",enabled:Boolean(canManageBook)},
  ].filter(page=>page.enabled);
  const selected = pageLinks.find(page=>page.id===view);
  if (!selected || (!project.production_book_enabled && view!=="home")) notFound();

  return <div className="page workspace-page production-book-admin">
    <header className="page-header">
      <div><p className="eyebrow">Production Book</p><h1>{view==="home" ? project.title : selected.label}</h1>
        {view!=="home" && <p className="muted">{project.title}</p>}
      </div>
      <div className="top-actions">{project.production_book_enabled &&
        <Link className="button secondary" href={`${base}/operations`}>Schedule & operations</Link>}
        <Link className="button secondary" href={`/projects/${projectId}/overview`}>Project overview</Link>
      </div>
    </header>
    <ProjectWorkspaceNav projectId={projectId} active="production-book"/>
    <FeedbackBanner error={query.error} success={query.success}/>
    {!project.production_book_enabled ? <section className="panel book-activation"><h2>Activate Production Book</h2>
      <p>Set up the Book using the production’s existing schedule and assignments.</p>
      <form action={activateProductionBookAction}><input type="hidden" name="projectId" value={projectId}/><button>Activate for this production</button></form>
    </section> : <>
      <nav className="book-staff-tabs" aria-label="Production Book management">
        {["Today","Plan & tell people","Records","Access & setup"].map(group=>{
          const items = pageLinks.filter(page=>page.group===group);
          return items.length ? <div key={group} className="book-staff-tab-group"><span>{group}</span>
            <ul>{items.map(page=><li key={page.id}><Link href={page.href} aria-current={view===page.id ? "page" : undefined}>{page.label}</Link></li>)}</ul></div> : null;
        })}
      </nav>
      {bookPageHelp[view] && <InlineHelp title={bookPageHelp[view].title}><ul>{bookPageHelp[view].points.map(point=><li key={point}>{point}</li>)}</ul></InlineHelp>}
      {view==="home" && <>
        <PendingChangesBanner projectId={projectId} summary={homePending}/>
        <section className="book-status-strip" aria-label="Production Book status">
          <div><strong>Active</strong><span>Production Book</span></div>
          <div><strong>{acceptedPeople.length}</strong><span>accepted participants</span></div>
          <div><strong>{(details ?? []).filter(event=>event.publication_status==="published").length}</strong><span>published events</span></div>
          <div><strong>{(links ?? []).filter(link=>!link.label.startsWith("Opened from") && !link.revoked_at && (!link.expires_at || Date.parse(link.expires_at)>Date.now())).length}</strong><span>active access links</span></div>
        </section>
        <section className="panel book-checklist" aria-labelledby="book-checklist-heading">
          <div className="section-heading"><div><h2 id="book-checklist-heading">{checklist.every(item=>item.done) ? "Everything is set up" : `${checklist.filter(item=>!item.done).length} to do before this Book is ready`}</h2>
            <p className="muted">This list updates as you work. Nothing here is sent to anyone.</p></div></div>
          <ol className="book-checklist-list">{checklist.map(item=><li key={item.id} className={item.done ? "done" : "todo"}>
            <span className="book-checklist-mark" aria-hidden="true">{item.done ? "✓" : "○"}</span>
            <div><strong><span className="sr-only">{item.done ? "Done: " : "To do: "}</span>{item.title}</strong><p className="muted">{item.detail}</p></div>
            <Link className={item.done ? "button secondary compact" : "button compact"} href={checklistHref[item.to]}>{item.action}</Link>
          </li>)}</ol>
        </section>
        <div className="book-shortcuts">
          <Link href={`${base}/operations`}><strong>Schedule & operations</strong><span>Build the calendar and check calls</span><span aria-hidden="true">→</span></Link>
          <Link href={`${base}/manage/calls`}><strong>Calls & sheets</strong><span>Assign report times and publish daily call sheets</span><span aria-hidden="true">→</span></Link>
          <Link href={`${base}/manage/updates`}><strong>Updates</strong><span>Post announcements and track acknowledgments</span><span aria-hidden="true">→</span></Link>
          {canManageBook && <Link href={`${base}/preview`}><strong>Preview the Book</strong><span>See exactly what a group or person sees</span><span aria-hidden="true">→</span></Link>}
          {canManageReports && <Link href={`${base}/show-running`}><strong>Show running</strong><span>Open checklists, cues, and the run log</span><span aria-hidden="true">→</span></Link>}
        </div>
      </>}
      <div className="book-staff-body">
        {view === "settings" && canManageBook && copySources.length > 0 && <section className="panel">
          <div className="section-heading"><div><p className="eyebrow">Save time</p><h2>Start from a previous production</h2>
            <p className="muted">Copy how another Book was set up. This never copies people, links, resources, schedules, announcements, reports, or email switches.</p></div></div>
          <form action={copyBookSettingsAction} className="stacked-form"><input type="hidden" name="projectId" value={projectId}/>
            <label className="field"><span>Copy from</span><select name="sourceId" required defaultValue=""><option value="" disabled>Choose a production</option>
              {copySources.map(source=><option key={source.id} value={source.id}>{source.title}</option>)}</select></label>
            <fieldset><legend>What to copy</legend>
              <label className="checkline"><input type="checkbox" name="copyModules" defaultChecked/>Which sections participants see</label>
              <label className="checkline"><input type="checkbox" name="copyReports" defaultChecked/>Report types and defaults</label>
              <label className="checkline"><input type="checkbox" name="copyAudiences"/>Audience groups (only ones this Book doesn’t have yet)</label></fieldset>
            <label className="checkline"><input type="checkbox" name="confirmCopy" required/>I understand this changes this Book’s settings.</label>
            <button className="secondary" type="submit">Copy settings</button></form>
        </section>}
        {view === "settings" && <section className="panel"><div className="section-heading"><div><p className="eyebrow">Configuration</p><h2>Overview</h2></div></div><form action={saveBookSettingsAction} className="stacked-form"><input type="hidden" name="projectId" value={projectId}/><label className="field"><span>Participant-facing overview</span><textarea name="overview" rows={5} defaultValue={settings?.overview??""}/></label><label className="field"><span>Venue and arrival details</span><textarea name="venueDetails" rows={3} defaultValue={settings?.venue_details??""}/></label><div className="form-row"><label className="field"><span>Production contact email</span><input type="email" name="contactEmail" defaultValue={settings?.contact_email??""}/></label><label className="field"><span>Production time zone</span><input value="Eastern time (America/New_York)" readOnly/></label></div><button>Save settings</button></form></section>}
        {view === "calls" && <section className="panel"><div className="section-heading"><div><p className="eyebrow">Canonical Schedule</p><h2>Publish events and calls<Hint term="report time">A call is when a group or person is needed, from a start time to an end time. One event can have different calls for different groups or people.</Hint></h2><p className="muted">Events come from the existing project calendar. Add multiple call times without duplicating an event.</p></div><Link className="button secondary" href={`/projects/${projectId}/conflicts`}>Availability workspace</Link></div><div className="book-event-list">{!(events??[]).length && <EmptyState title="No events yet" action={<Link className="button" href={`${base}/operations`}>Create the first rehearsal</Link>}>Events come from your schedule. Create a rehearsal there, then come back here to give people report times and publish it.</EmptyState>}{(events??[]).map(event=>{const detail=detailsByEvent.get(event.id);return <details key={event.id} className="assignment-card"><summary><div><strong>{event.title}</strong><span>{fmt(event.starts_at)} · {event.location||"Location TBD"}</span></div><span className={`status-badge ${detail?.publication_status??'draft'}`}>{detail?.publication_status??"draft"}</span></summary><form action={publishEventAction} className="stacked-form"><input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="eventId" value={event.id}/><div className="form-row"><label className="field"><span>Event type</span><input name="eventType" defaultValue={detail?.event_type??"rehearsal"}/></label><label className="field"><span>Publication</span><select name="status" defaultValue={detail?.publication_status??"draft"}><option value="draft">Draft</option><option value="published">Published</option><option value="canceled">Canceled</option></select></label></div><label className="field"><span>Objectives</span><textarea name="objectives" defaultValue={detail?.rehearsal_objectives??""}/></label><label className="field"><span>Scenes, acts, or material</span><input name="material" defaultValue={detail?.material??""}/></label><fieldset><legend>Visible audiences (none means general)</legend>{audienceRows.map(a=><label className="checkline" key={a.id}><input type="checkbox" name="audienceId" value={a.id} defaultChecked={detail?.audience_ids?.includes(a.id)}/>{a.name}</label>)}</fieldset><button>Save event publication</button></form><hr/><h3>Call times</h3><ul className="compact-list">{(callsByEvent.get(event.id)??[]).map(c=><li key={c.id}><strong>{fmt(c.call_at)}</strong> · {callTargetName(c)}{c.release_at && <span>Release {fmt(c.release_at)}</span>}
            <form action={removeBookCallAction}><input type="hidden" name="projectId" value={projectId}/>
              <input type="hidden" name="eventId" value={event.id}/><input type="hidden" name="callId" value={c.id}/>
              <button className="compact secondary" aria-label={`Remove call for ${callTargetName(c)} at ${fmt(c.call_at)}`}>Remove call</button>
            </form></li>)}</ul>
          <p><Link className="button secondary" href={`/projects/${projectId}/production-book/operations?tab=schedule&day=${event.id}`}>Add or edit calls on the calendar</Link></p>
          <p className="muted">Open the day on the Schedule calendar to choose who is called (one or many groups), set when the call starts and ends, and see reported conflicts as you go.</p></details>})}</div></section>}
        {view === "reports" && canManageReports && <section className="panel" id="production-reports">
          <h2>Stage management reports</h2>
          {enabledReportTypes.includes("meeting") && <p><Link className="button secondary" href={`/projects/${projectId}/production-book/operations?tab=meetings`}>Production meetings and action items</Link></p>}
          <div className="top-actions">
            <Link className="button secondary" href={`/projects/${projectId}/production-book/operations?tab=attendance`}>Record sign-in</Link>
            <Link className="button secondary" href={`/projects/${projectId}/production-book/show-running`}>Show running</Link>
          </div>
          <p className="muted">Staff only. Create either report when your production needs it.</p>
          <div className="stacked-form">
            {(["rehearsal", "performance"] as const).filter(type => enabledReportTypes.includes(type)).map(type => <ProductionReportForm key={type} projectId={projectId} type={type}
              canPublish={Boolean(canPublish)} events={reportEvents} owners={reportOwners} departments={departments} defaults={defaults.data}/>)}
          </div>
          {reportError ? <p className="setup-warning">The report history could not be loaded.</p> : <h3>Recent reports</h3>}
          {reports?.length === 0 && <p className="muted">There are no reports for this production yet.</p>}
          <div className="stacked-form">
            {reports?.map(report => {
              const details = productionReportFields.safeParse(report.report_details);
              const record = details.success ? details.data : null;
              const savedAttendance = reportAttendanceSnapshot.safeParse(report.attendance);
              const attendance = savedAttendance.success && savedAttendance.data.eventId === report.calendar_item_id
                ? savedAttendance.data : null;
              const totals = record?.type === "performance" && record.timings.length ? performanceTimingTotals(record.timings) : null;
              const notes = Object.entries(report.department_notes ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string");
              const followUp = reportFollowUps.safeParse(report.follow_up_items).data ?? [];
              const reportRows = record?.type === "rehearsal"
                ? [["Planned schedule", record.planned], ["Actual breakdown", record.actual], ["Present", record.present], ["Attendance exceptions", record.exceptions]]
                : record?.type === "performance"
                  ? [["House", record.houseCount === undefined ? "" : `${record.houseCount}${record.houseCapacity ? ` / ${record.houseCapacity}` : ""}`],
                    ["Timing", record.timings.map(row => `${row.label}  ${row.up}–${row.down}`).join("\n")],
                    ["Substitutions or coverage", record.substitutions], ["Technical exceptions", record.technicalExceptions], ["Front-of-house notes", record.houseNotes]]
                  : [];
              const typeLabel = report.report_type === "performance" ? "Performance" : "Rehearsal";
              return <details key={report.id} className="assignment-card" id={`report-${report.id}`} open={query.draft===report.id || undefined}>
                <summary><strong>{typeLabel} report{record?.number ? ` #${record.number}` : ""}</strong>
                  <span>{report.report_date} · Revision {report.revision} · {report.status}{superseded.get(report.id)==="published" ? " · Superseded" : ""}</span></summary>
                <dl>
                  {[["Scheduled start",report.scheduled_start ? fmt(report.scheduled_start) : ""],
                    ["Actual start",report.actual_start ? fmt(report.actual_start) : ""],["Actual end",report.actual_end ? fmt(report.actual_end) : ""],
                    ...reportRows, ["Material", report.material], ["General notes", report.general_notes],
                    ...notes, ["Next call or handoff", record?.handoff ?? ""]].map(([label, value], index) =>
                    value ? <div key={index}><dt><strong>{label}</strong></dt><dd className="book-prose">{value}</dd></div> : null)}
                  {totals && <div><dt><strong>Logged duration</strong></dt><dd>{totals.running} min playing time + {totals.intermission} min intermission = {totals.total} min</dd></div>}
                </dl>
                {attendance && <section><h4>Recorded attendance</h4><p className="muted">Copied {fmt(attendance.capturedAt)}</p>
                  <ul className="compact-list">{attendance.entries.map((person, index) => <li key={index}>
                    <strong>{person.name}</strong><span>{attendanceStatusLabels[person.status]}</span>
                  </li>)}</ul>
                </section>}
                {followUp.length > 0 && <><h4>Follow-up</h4><ul className="compact-list">{followUp.map((item,index)=><li key={index}>
                  <strong>{item.text}</strong><span>{item.status==="complete" ? "Complete" : "Open"}
                    {item.owner_id && ` · ${reportOwners.find(owner=>owner.id===item.owner_id)?.full_name ?? "Previous owner"}`}
                    {item.due_on && ` · Due ${item.due_on}`}</span></li>)}</ul></>}
                {canExport && <p><a href={`/projects/${projectId}/production-book/reports/${report.id}/download.pdf`}>Download staff report PDF</a></p>}
                {report.status==="published" && superseded.get(report.id)!=="published" && <>
                  <form action={startBookReportRevisionAction}>
                    <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="reportId" value={report.id}/>
                    <button className="secondary">{superseded.get(report.id)==="draft" ? "Open revision draft" : "Start a revision"}</button>
                  </form>
                  {canPublish && <details className="assignment-card"><summary>Share a summary with participants</summary>
                    <form action={shareBookReportSummaryAction} className="stacked-form">
                      <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="reportId" value={report.id}/>
                      <p className="muted">Write only the details this audience should see. The staff report remains private.</p>
                      <label className="field"><span>Update title</span><input name="title" required maxLength={180} defaultValue={`${typeLabel} update · ${report.report_date}`}/></label>
                      <label className="field"><span>Participant summary</span><textarea name="body" rows={4} required maxLength={6000}/></label>
                      <fieldset><legend>Who should see this?</legend>
                        <label className="checkline"><input type="checkbox" name="wholeProduction"/>Entire production</label>
                        {audienceRows.filter(audience=>audience.active).map(audience=><label className="checkline" key={audience.id}>
                          <input type="checkbox" name="audienceId" value={audience.id}/>{audience.name}</label>)}
                      </fieldset>
                      <label className="checkline"><input type="checkbox" name="confirmShare" required/>I reviewed the summary and audience.</label>
                      <button>Publish to Updates</button>
                    </form>
                  </details>}
                </>}
                {report.status === "draft" && record && <ProductionReportForm key={report.updated_at}
                  projectId={projectId} type={record.type} events={reportEvents} canPublish={Boolean(canPublish)} owners={reportOwners} departments={departments} defaults={defaults.data}
                  draft={{ id: report.id, updatedAt: report.updated_at, date: report.report_date, eventId: report.calendar_item_id,
                    details: record, material: report.material, generalNotes: report.general_notes,
                    actualStart:productionDateTime(report.actual_start,project.production_timezone),
                    actualEnd:productionDateTime(report.actual_end,project.production_timezone),
                    departmentNotes: Object.fromEntries(notes), followUps:followUp }}/>}
              </details>;
            })}
          </div>
          <nav aria-label="Report history pages" className="top-actions">
            {reportPage>1 && <Link className="button secondary" href={`?page=${reportPage-1}`}>Newer reports</Link>}
            {(reportResult?.data?.length ?? 0)>25 && <Link className="button secondary" href={`?page=${reportPage+1}`}>Older reports</Link>}
          </nav>
        </section>}
        {view === "access" && canManageBook && <section className="panel">
          <div className="section-heading"><div><h2>Access by production group<Hint term="audience">An audience is a group of people who should see the same things, such as Cast or Stage Management. Items you publish can be aimed at one or more audiences.</Hint></h2>
            <p className="muted">Review the modules and published items inherited by a group. Preview an accepted participant to include all their roles, departments, and individual grants.</p></div>
            <Link className="button secondary" href={`${base}/operations?tab=settings#audience-configuration`}>Manage audiences</Link></div>
          {missingAudiences.length>0 && <div className="callout-panel" role="note">
            <div><strong>{missingAudiences.map(row=>row.name).join(", ")} {missingAudiences.length===1 ? "has" : "have"} roles in this show but no audience</strong>
              <p className="muted">People in {missingAudiences.length===1 ? "this group" : "these groups"} currently see only General Production content. Adding an audience lets you target updates, resources and schedules to them. It changes nothing that anyone can see today.</p></div>
            <form action={addMissingGroupAudiencesAction}><input type="hidden" name="projectId" value={projectId}/><button>Add {missingAudiences.length===1 ? "this audience" : "these audiences"}</button></form>
          </div>}
          <div className="callout-panel">
            <div><strong>See it the way they do</strong>
              <p className="muted">Open the real participant Book, read-only, for a group or one person. You don’t need to belong to the group, and nothing is sent or saved.</p></div>
            <div className="top-actions">
              {previewPerson && <Link className="button" href={`${base}/preview?as=person:${previewPerson.id}`}>Preview as {previewPerson.full_name}</Link>}
              {!previewPerson && previewGroup && audienceRows.find(audience=>audience.active && audience.role_groups.includes(previewGroup)) &&
                <Link className="button" href={`${base}/preview?as=audience:${audienceRows.find(audience=>audience.active && audience.role_groups.includes(previewGroup))!.id}`}>Preview as {bookGroupName(previewGroup)}</Link>}
              <Link className="button secondary" href={`${base}/preview`}>Preview as anyone with the General link</Link>
            </div>
          </div>
          <form className="form-row" method="get">
            <label className="field"><span>Production group</span><select name="group" defaultValue={previewGroup}>
              {groups.map(group=><option key={group} value={group}>{bookGroupName(group)}</option>)}</select></label>
            <label className="field"><span>Department within {previewGroup ? bookGroupName(previewGroup) : "this group"}</span><select name="department" defaultValue={query.department ?? ""}>
              <option value="">Group-wide access</option>{previewDepartments.map(dept=><option key={dept}>{dept}</option>)}</select></label>
            <label className="field"><span>Accepted participant</span><select name="person" defaultValue={previewPerson?.id ?? ""}>
              <option value="">Group or department only</option>{acceptedPeople.map(person=><option key={person.id} value={person.id}>{person.full_name}</option>)}</select></label>
            <button className="secondary">Preview access</button>
          </form>
          {explicitMembers?.error && <p role="alert">Individual grants could not be loaded.</p>}
          <h3>{previewPerson?.full_name ?? (previewGroup ? bookGroupName(previewGroup) : "General Production")}</h3>
          <p><strong>Inherited audiences</strong> {groupScope.sources.map(audience=>audience.name).join(" · ") || "None"}</p>
          <p className="setup-warning">General Production modules and unscoped items are shared. A participant with multiple roles, departments, or individual grants can inherit additional access. Meeting minutes, staff reports, and resources marked Staff only are excluded.</p>
          <div className="book-access-grid">
            {bookSections.map(section=>{
              const matching = groupItems.find(item=>item.section===section)?.items;
              const sources = groupScope.sources.filter(audience=>audience.sections.includes(section));
              return <details className="assignment-card" key={section}>
                <summary><strong>{bookSectionLabels[section]}</strong><span>
                  {!modules.includes(section) ? "Off for this production" : !groupScope.sections.has(section) ? "Not granted" : matching ? `${matching.length} published` : "Granted"}
                </span></summary>
                {groupScope.sections.has(section) && <>
                  <p>Granted by {sources.map(audience=>audience.name).join(", ")}.</p>
                  {matching?.length ? <ul>{matching.map((item,index)=><li key={index}>{item.name} · {item.audiences.length ? item.audiences.map(id=>audienceName.get(id)).filter(Boolean).join(", ") : "Shared across audiences"}</li>)}</ul>
                    : matching && <p>Hidden from the participant menu until there is content.</p>}
                  {section==="directory" && <p>Participants see rows in their assigned production groups and groups included in their granted audiences. Email appears only when sharing is approved.</p>}
                </>}
              </details>;
            })}
          </div>
        </section>}
        {view==="face-sheet" && canManageBook && <section className="panel">
          <h2>Company by production group</h2>
          {staffRoster?.error ? <p role="alert">The face sheet could not be loaded.</p>
            : faceRows.size>0 ? <ProductionBookDirectory entries={[...faceRows.values()]}/> : <p>No production names have been set yet.</p>}
        </section>}
        {view==="face-sheet" && canManageBook && !staffRoster?.error && <section className="panel" id="staff-production-names">
          <h2>Set production names</h2>
          <p>Saved names appear immediately on face sheets and rosters across productions. Participants can review or change their name in My Profile.</p>
          <h3>Names pending ({pendingNames.length})</h3>
          {pendingNames.length ? pendingNames.map(renderNameEditor) : <p>Everyone with an accepted assignment has a production name.</p>}
          {staffEnteredNames.length>0 && <details>
            <summary>Entered by staff ({staffEnteredNames.length})</summary>
            {staffEnteredNames.map(renderNameEditor)}
          </details>}
        </section>}
        {view==="settings" && canManageBook && <section className="panel"><h2>Participant modules</h2>
          <p>Choose which sections are available for this production. Audience permissions still apply, and empty sections stay out of the participant menu.</p>
          <form className="stacked-form" action={saveBookModulesAction}>
            <input type="hidden" name="projectId" value={projectId}/>
            {modeStorage ? legacyModules.map(section=><fieldset className="module-mode" key={section}>
              <legend>{bookSectionLabels[section]}</legend>
              {allModuleModes.map(mode=><label className="checkline" key={mode}>
                <input type="radio" name={`mode:${section}`} value={mode} defaultChecked={modes[section]===mode}/>
                <span><strong>{moduleModeLabels[mode].label}</strong> <small>{moduleModeLabels[mode].help}</small></span>
              </label>)}
            </fieldset>) : bookSections.map(section=><label className="checkline" key={section}><input type="checkbox" name="module" value={section} defaultChecked={modules.includes(section)}/>{bookSectionLabels[section]}</label>)}
            <button>Save participant modules</button>
          </form>
          <Link href={`${base}/operations?tab=settings#report-choices`}>Configure staff meeting and report forms</Link>
        </section>}
        {view === "resources" && <section className="panel"><h2>Production resources</h2>{!(resources??[]).length && <EmptyState title="No resources yet">Add a link to a Google Drive folder, the script, or a form your company needs. Each one can be shown to everyone or only to certain groups.</EmptyState>}
          <details className="assignment-card"><summary>Add a link or material</summary>
            <ProductionBookResourceForm {...resourceFormProps} moduleChoices={moduleChoices}/>
          </details>
          {(resources ?? []).map(resource=><details className="assignment-card" key={resource.id}>
            <summary><strong>{resource.name}</strong><span>{resource.category}{resource.staff_only ? " · Staff only" : ""}{resource.active ? "" : " · Inactive"}</span></summary>
            <ProductionBookResourceForm {...resourceFormProps} resource={{...resource,module:moduleByResource.get(resource.id) ?? null}} moduleChoices={moduleChoices}/>
            {templatePermission?.data && !resource.staff_only && !resource.audience_ids.length && !resource.person_ids.length && !resource.department &&
              <form action={saveBookResourceTemplateAction} className="stacked-form">
                <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="resourceId" value={resource.id}/>
                <label className="checkline"><input type="checkbox" name="confirmReusable" required/>This link is appropriate for future productions.</label>
                <button className="secondary">Save to reusable resources</button>
              </form>}
          </details>)}
          {!!resourceTemplates?.data?.length && <section><h3>Reusable resources</h3>
            {resourceTemplates.data.flatMap(template=>{
              const parsed=resourceTemplateSchema.safeParse(template.configuration);
              if (!parsed.success) return [];
              return <details key={template.id} className="assignment-card"><summary>{parsed.data.resource.name}</summary>
                <p className="book-prose">{parsed.data.resource.description}</p>
                <p className="book-prose">{parsed.data.resource.url}</p>
                <form action={applyBookResourceTemplateAction}>
                  <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="templateId" value={template.id}/>
                  <input type="hidden" name="templateVersion" value={productionBookTemplateVersion(template.configuration)}/>
                  <button>Add as inactive resource</button>
                </form>
              </details>;
            })}
          </section>}
        </section>}
        {view === "updates" && <section className="panel"><h2>Announcements</h2>{!(announcements??[]).length && <EmptyState title="No updates yet">Post a short announcement for your company, such as a schedule change or a reminder. Choose who sees it, then publish.</EmptyState>}
          <details className="assignment-card"><summary>New announcement</summary><ProductionBookAnnouncementForm projectId={projectId} people={people}
            audiences={audienceRows} zone={project.production_timezone} canPublish={Boolean(canPublish)}/></details>
          {(announcements??[]).map(ann=><details className="assignment-card" key={ann.id}><summary><strong>{ann.title}</strong><span>{ann.status}</span></summary>
            {ann.status === "published" && !canPublish ? <p>Publication permission is required to edit this announcement.</p>
              : <ProductionBookAnnouncementForm projectId={projectId} ann={ann} people={people} audiences={audienceRows} zone={project.production_timezone} canPublish={Boolean(canPublish)}/>}
          </details>)}
        </section>}
        {view === "calls" && <section className="panel"><h2>Daily call sheets</h2>{!(bookSheets??[]).length && <EmptyState title="No call sheets yet">A call sheet gathers one day’s events, report times and notes on a single page for your company. Publish some events first, then create one.</EmptyState>}
          {autoSheetAvailable && <form className="stacked-form callout-panel" action={setAutoCallSheetsAction}>
            <input type="hidden" name="projectId" value={projectId}/>
            <h3>Send call sheets automatically <Hint term="automatic call sheets">Once a day, Prodmind publishes a call sheet for upcoming days that already have published events, then emails everyone in an audience that can see call sheets. It never sends a second sheet for a day that already has one, and it never edits a sheet after it goes out.</Hint></h3>
            <label className="checkline"><input type="checkbox" name="enable" defaultChecked={Boolean(autoSheet?.data?.auto_call_sheet_since)}/>Create and email a daily call sheet automatically</label>
            <label className="field"><span>How many days ahead</span><select name="horizonDays" defaultValue={autoSheet?.data?.auto_call_sheet_horizon_days ?? 1}>
              {[1,2,3,4,5,6,7].map(n=><option key={n} value={n}>{n===1 ? "Tomorrow only" : `The next ${n} days`}</option>)}
            </select></label>
            {!autoSheet?.data?.email_updates_enabled && <p role="status" className="setup-warning">Turn on email updates in Book settings first. Automatic call sheets are email.</p>}
            <p className="muted">Runs once a day, not at a chosen time. If the schedule changes after a sheet is sent, the sheet is flagged here and you decide whether to publish a new revision. Nothing is re-sent automatically.</p>
            <button>Save automatic call sheet setting</button>
          </form>}
          <details className="assignment-card"><summary>Create a call sheet</summary><ProductionBookCallSheetForm {...sheetFormProps}/></details>
          {(bookSheets ?? []).map(sheet=><details key={sheet.id} className="assignment-card">
            <summary><strong>{sheet.title}</strong><span>{sheet.sheet_date} · Revision {sheet.revision} · {sheet.status}{sheetsToReview.has(sheet.id) ? " · Schedule changed since publishing" : ""}</span></summary>
            {sheetsToReview.has(sheet.id) && <p role="status" className="setup-warning">The published schedule for this day has changed since this sheet went out. Publish a new revision if people need the update.</p>}
            {sheet.status==="draft" ? <ProductionBookCallSheetForm {...sheetFormProps} sheet={sheet}/> : <p className="book-prose">{sheet.notes}</p>}
          </details>)}
        </section>}
        {view === "help" && <section className="panel"><h2>How-to guides</h2>
          <p className="muted">Step-by-step help for the common jobs, written for someone using the Book for the first time.</p>
          <div className="stacked-form">{bookGuides.map(guide=><details key={guide.id} className="assignment-card" id={guide.id}>
            <summary><strong>{guide.title}</strong><span>For {guide.who}</span></summary>
            <p>{guide.summary}</p><ol>{guide.steps.map(step=><li key={step}>{step}</li>)}</ol>
            {guide.good_to_know && <><h3>Good to know</h3><ul>{guide.good_to_know.map(note=><li key={note}>{note}</li>)}</ul></>}
          </details>)}</div>
        </section>}
        {view === "activity" && <section className="panel"><h2>Recent activity</h2>
          {activity?.error ? <p role="alert">Could not load activity.</p> : !activity?.data?.length ? <p>No new changes have been recorded.</p>
            : <ul className="compact-list">{activity.data.map(item=><li key={item.id}>
              <strong>{item.record_type} · {item.action}</strong>
              <span>{fmt(item.occurred_at)}{item.status ? ` · ${item.status}` : ""}{item.actor_id ? ` · Staff ID …${item.actor_id.slice(-8)}` : " · System or private link"}</span>
              {item.record_id && <small>Record {item.record_id}</small>}
            </li>)}</ul>}
        </section>}
        {view === "access" && canManageBook && <section className="panel">
          <h2>Shareable group addresses</h2>
          <p>These addresses are ready to share. ProdMind checks each person’s accepted role and group access before opening their individual Book.</p>
          <ul className="compact-list">{audienceRows.filter(audience=>audience.active).map(audience=>{
            const path = productionBookAudiencePath({year:String(project.production_book_year),show:project.production_book_slug || "",group:audience.slug});
            if (!path) return null;
            const url = new URL(path,SITE_URL).toString();
            return <li key={audience.id}><strong>{audience.name}</strong><a href={url}>{url}</a></li>;
          })}</ul>
        </section>}
        {view === "access" && <section className="panel"><h2>Private links and calendar feeds<Hint term="private link">A private link opens one person’s Book without a password, so treat it like one. Revoke it and it stops working on the next click.</Hint></h2><p className="muted">Credentials are hashed at rest and shown once. Revocation takes effect on the next request.</p>
          <div className="callout-panel" role="note"><div><strong>Link review</strong>
            <p className="muted">{linkReview.active} active link{linkReview.active===1?"":"s"}. {linkReview.noExpiry>0 ? `${linkReview.noExpiry} never expire. ` : "All have an expiry date. "}{linkReview.general>0 ? `${linkReview.general} group-wide link${linkReview.general===1?"":"s"} (anyone holding one sees the whole group’s Book). ` : ""}{linkReview.stale>0 ? `${linkReview.stale} unused for 30+ days.` : ""}</p>
            <p className="muted">Personal links are safest because each one opens one person’s Book. Revoke anything you no longer need.</p></div></div><details><summary>Create a manual link</summary><ProductionBookAccessLinkForm projectId={projectId} audiences={audienceRows} people={people}/></details><ul className="compact-list access-link-list">{(links??[]).map(link=><li key={link.id}><div><strong>{link.label}</strong><span>{link.scope_type} · {link.audience_id?audienceName.get(link.audience_id):link.person_id?'individual':'all'} · {link.revoked_at?'revoked':link.expires_at?`expires ${fmt(link.expires_at)}`:'active'}</span></div>{!link.revoked_at?<form action={revokeAccessLinkAction}><input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="id" value={link.id}/><button className="danger compact">Revoke</button></form>:null}</li>)}</ul></section>}
        {view === "updates" && canManageAcknowledgments && <section className="panel" id="acknowledgments"><h2>Schedule acknowledgments</h2>
          <p className="muted">Request acknowledgment with a private link for each person.</p>
          <ProductionBookAcknowledgmentForm projectId={projectId} people={people}
            events={(events??[]).filter(event=>detailsByEvent.get(event.id)?.publication_status==="published")}
            announcements={(announcements??[]).filter(item=>item.status==="published")}
            sheets={(bookSheets??[]).filter(sheet=>sheet.status==="published").map(sheet=>({id:sheet.id,title:`${sheet.title} · ${sheet.sheet_date} · rev. ${sheet.revision}`}))}/>
          {canQueueReminders && acknowledgments?.some(item=>!item.acknowledged_at) && <form className="stacked-form" action={queueBookAcknowledgmentRemindersAction}>
            <input type="hidden" name="projectId" value={projectId}/>
            <fieldset><legend>Remind selected participants</legend>
              {acknowledgments.filter(item=>!item.acknowledged_at).map(item=><label className="checkline" key={item.id}>
                <input type="checkbox" name="requestId" value={item.id}/>
                {personName(item.person_id)} · {subjectName(item)} · Rev. {item.subject_revision}
              </label>)}
            </fieldset>
            <label className="checkline"><input type="checkbox" name="confirmReminders" required/>Queue one reminder per selected request.</label>
            <button className="secondary">Queue acknowledgment reminders</button>
          </form>}
          {!canQueueReminders && <p className="muted">Email reminders are disabled.</p>}
          <ul className="compact-list">{(acknowledgments??[]).map(item=><li key={item.id}>
            <strong>{personName(item.person_id)} · {item.acknowledged_at ? "Acknowledged" : "Pending"}</strong>
            <span>{subjectName(item)} · Revision {item.subject_revision}</span>
            {item.acknowledged_at || item.due_at ? <span>{item.acknowledged_at ? fmt(item.acknowledged_at) : `Due ${fmt(item.due_at)}`}</span> : null}
          </li>)}</ul>
        </section>}
      </div>
    </>}
  </div>;
}
