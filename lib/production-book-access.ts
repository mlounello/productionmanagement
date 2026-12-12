import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { callTargetsPerson, hashProductionBookToken, isUsableAccessLink } from "@/lib/production-book";
import { confirmedProductionName } from "@/lib/production-display-name";
import { primaryCalls } from "@/lib/production-operations";
import { eventVisibleThroughCalls } from "@/lib/production-book-call-visibility";
import { effectiveModuleModes } from "@/lib/production-book-modules";

import { hasBookAssignment, resolveBookVisibility, visibleBookResource, type FaceSheetEntry } from "@/lib/production-book-visibility";

type LinkRow = { id:string;project_id:string;scope_type:"general"|"audience"|"person"|"calendar";audience_id:string|null;person_id:string|null;expires_at:string|null;revoked_at:string|null };
/** The select string varies (the `module` column exists only after migration 202612120100), so the row type is explicit. */
type BookResourceRow = {id:string;name:string;url:string;description:string;category:string;audience_ids:string[];department:string;person_ids:string[];sort_order:number;staff_only:boolean;module?:string|null};
type SnapshotCall = { target_type:string; target_id:string|null; target_key:string; call_at:string; release_at:string|null };
type SnapshotEvent = { id:string; title:string; starts_at:string; ends_at:string|null; location:string; event_type:string; objectives:string; material:string; audience_ids:string[]; calls:SnapshotCall[] };
type ParticipantAction = {request_id:string;title:string;due_at:string|null;subject_type:"calendar_item"|"announcement"|"call_sheet"};

export async function loadProductionBookAccess(token: string) {
  if (!/^[A-Za-z0-9_-]{40,100}$/.test(token)) return null;
  const admin = createSupabaseAdminClient();
  const { data: rawLink } = await admin.from("production_book_access_links").select("id,project_id,scope_type,audience_id,person_id,expires_at,revoked_at").eq("token_hash",hashProductionBookToken(token)).maybeSingle();
  const link = rawLink as LinkRow|null;
  if (!link || !isUsableAccessLink(link)) return null;
  return loadLinkData(admin, link, token);
}

/** Staff preview: same visibility rules as a participant link, but no credential is used, recorded, or acted on. */
export async function loadProductionBookPreview(link: Omit<LinkRow,"id"|"expires_at"|"revoked_at">) {
  return loadLinkData(createSupabaseAdminClient(), { ...link, id:"preview", expires_at:null, revoked_at:null }, null);
}

async function loadLinkData(admin: ReturnType<typeof createSupabaseAdminClient>, link: LinkRow, token: string | null) {
  const [{data:project},{data:settings,error:settingsError},{data:moduleRows,error:moduleRowsError},{data:audiences,error:audienceError},{data:assignments,error:assignmentError},{data:explicitAudiences,error:membershipError}] = await Promise.all([
    admin.from("projects").select("id,title,description,venue,starts_on,ends_on,poster_image_url,production_book_enabled,production_timezone").eq("id",link.project_id).maybeSingle(),
    admin.from("production_book_settings").select("overview,venue_details,contact_email,default_contact_visibility,participant_modules").eq("project_id",link.project_id).maybeSingle(),
    // Optional: this table exists only after migration 202612120100 is applied. A missing table means "no modes set".
    admin.from("production_book_module_settings").select("module,mode").eq("project_id",link.project_id),
    admin.from("production_book_audiences").select("id,slug,name,sections,role_groups,departments,active").eq("project_id",link.project_id).eq("active",true).order("sort_order"),
    admin.from("role_assignments").select("id,person_id,role_id,status,assignment_kind,people(id,display_name,email,publicity_headshot_url),project_roles!inner(id,project_id,name,role_group,department)").eq("project_id",link.project_id).eq("project_roles.project_id",link.project_id).eq("status","accepted"),
    link.person_id ? admin.from("production_book_audience_people").select("audience_id").eq("person_id",link.person_id) : Promise.resolve({data:[],error:null})
  ]);
  // Only a missing table means "migration not applied". Any other error must not silently show hidden content.
  if (moduleRowsError && !["42P01","PGRST205","PGRST200"].includes((moduleRowsError as {code?:string}).code ?? "")) return null;
  if (!project?.production_book_enabled || settingsError || audienceError || assignmentError || membershipError) return null;
  const assignmentRows = assignments??[];
  const personAssignments = link.person_id ? assignmentRows.filter(a=>a.person_id===link.person_id) : [];
  if (link.person_id && !personAssignments.length) return null;
  if (link.audience_id && !audiences?.some(audience => audience.id === link.audience_id)) return null;
  const roleGroups = new Set(personAssignments.map(a=>(a.project_roles as unknown as {role_group:string}|null)?.role_group).filter((v):v is string=>Boolean(v)));
  const departments = new Set(personAssignments.map(a=>(a.project_roles as unknown as {department:string}|null)?.department).filter((v):v is string=>Boolean(v)));
  const roleIds = new Set(personAssignments.map(a=>a.role_id));
  const explicitIds = new Set((explicitAudiences??[]).map(a=>a.audience_id));
  const general = (audiences ?? []).find(audience => audience.active && audience.slug === "general");
  if (link.scope_type === "general" && !general) return null;
  const { sources, audienceIds, sections, visibleTo } = resolveBookVisibility({
    audiences: audiences ?? [], modules: settings?.participant_modules, roleGroups, departments, explicitIds,
    audienceId: link.audience_id, includeGeneral: link.scope_type !== "audience",
  });
  const [{data:resources},{data:announcements},{data:eventDetails},{data:calls},{data:callSheets},{data:contactSharing},{data:participantActions}] = await Promise.all([
    admin.from("production_book_resources").select(moduleRowsError ? "id,name,url,description,category,audience_ids,department,person_ids,sort_order,staff_only" : "id,name,url,description,category,audience_ids,department,person_ids,sort_order,staff_only,module").eq("project_id",link.project_id).eq("active",true).order("sort_order"),
    admin.from("production_announcements").select("id,title,body,pinned,audience_ids,department,person_ids,published_at,expires_at").eq("project_id",link.project_id).eq("status","published").order("pinned",{ascending:false}).order("published_at",{ascending:false}),
    admin.from("production_schedule_details").select("calendar_item_id,event_type,rehearsal_objectives,material,publication_status,audience_ids,revision,calendar_items!inner(id,title,starts_at,ends_at,location,status,updated_at)").eq("project_id",link.project_id).eq("calendar_items.project_id",link.project_id).in("publication_status",["published","canceled"]),
    admin.from("production_event_calls").select("id,calendar_item_id,target_type,target_id,target_key,call_at,release_at,notes").eq("project_id",link.project_id).order("call_at"),
    admin.from("production_call_sheets").select("id,sheet_date,title,notes,revision,published_at,audience_ids,schedule_snapshot,resource_ids,announcement_ids").eq("project_id",link.project_id).eq("status","published").order("sheet_date",{ascending:false}).order("revision",{ascending:false}),
    sections.has("directory") && link.scope_type !== "calendar"
      ? admin.from("production_book_contact_sharing").select("person_id,share_email,share_phone,audience_ids").eq("project_id",link.project_id)
      : Promise.resolve({data:[]}),
    link.scope_type === "person" && token ? admin.rpc("book_pending_participant_actions",{credential_hash:hashProductionBookToken(token)})
      : Promise.resolve({data:[]}),
  ]);
  const now=Date.now();
  const moduleModes = effectiveModuleModes(settings?.participant_modules, moduleRowsError ? null : moduleRows ?? []);
  const visibleResources=((resources ?? []) as unknown as BookResourceRow[]).filter(resource => hasBookAssignment(resource) && visibleBookResource(resource, {
    visibleTo, departments, personId: link.person_id,
  }));
  const visibleAnnouncements=(announcements??[]).filter(a=>(!a.expires_at||new Date(a.expires_at).getTime()>now)&&hasBookAssignment(a)&&visibleTo(a.audience_ids)&&(link.person_id?!a.person_ids?.length||a.person_ids.includes(link.person_id):!a.person_ids?.length)&&(link.person_id?!a.department||departments.has(a.department):!a.department));
  const eventCandidates=sections.has("schedule") || sections.has("call-sheets") ? (eventDetails??[]).filter(e=>visibleTo(e.audience_ids)) : [];
  const canSeeCall = (c: {target_type:string;target_id:string|null;target_key:string}) => {
    if (link.person_id) return callTargetsPerson(c,{personId:link.person_id,roleIds,roleGroups,departments,audienceIds});
    if (c.target_type === "production") return true;
    if (!link.audience_id) return false;
    if (c.target_type === "audience") return c.target_id === link.audience_id;
    const audience = audiences?.find(item => item.id === link.audience_id);
    return (c.target_type === "role_group" && Boolean(audience?.role_groups?.includes(c.target_key))) ||
      (c.target_type === "department" && Boolean(audience?.departments?.includes(c.target_key)));
  };
  // An event with calls is shown only to people those calls are for (so a Cast-only call is not shown to Crew).
  const callsByEvent = new Map<string, NonNullable<typeof calls>>();
  for (const call of calls ?? []) callsByEvent.set(call.calendar_item_id, [...(callsByEvent.get(call.calendar_item_id) ?? []), call]);
  const visibleEvents = eventCandidates.filter(e => eventVisibleThroughCalls(callsByEvent.get(e.calendar_item_id) ?? [], canSeeCall, (e.audience_ids ?? []).length > 0));
  const eventIds=new Set(visibleEvents.map(e=>e.calendar_item_id));
  const matchingCalls=(calls??[]).filter(c=>eventIds.has(c.calendar_item_id) && canSeeCall(c));
  const scopedCalls = link.person_id ? primaryCalls(matchingCalls) : matchingCalls;
  const visibleSheets = sections.has("call-sheets") ? (callSheets ?? []).filter(sheet => hasBookAssignment(sheet) && visibleTo(sheet.audience_ids)).map(sheet => {
    const snapshot = Array.isArray(sheet.schedule_snapshot) ? sheet.schedule_snapshot as SnapshotEvent[] : null;
    // Revalidate event visibility on every request, even for a historical snapshot.
    return { ...sheet,
      resources:sections.has("resources") ? visibleResources.filter(resource=>sheet.resource_ids?.includes(resource.id)) : [],
      announcements:sections.has("announcements") ? visibleAnnouncements.filter(announcement=>sheet.announcement_ids?.includes(announcement.id)) : [],
      schedule_snapshot: snapshot?.filter(event => eventIds.has(event.id) && visibleTo(event.audience_ids)).map(event => {
      const candidates = (event.calls ?? []).filter(canSeeCall);
      const visibleCalls = link.person_id ? primaryCalls(candidates.map((call,index)=>({ ...call, calendar_item_id:event.id,id:String(index) }))) : candidates;
      return { ...event, calls: visibleCalls };
    }) ?? null };
  }) : [];
  const directory = new Map<string,FaceSheetEntry>();
  const directoryConsent = new Map((contactSharing ?? []).map(consent=>[consent.person_id,consent]));
  if (sections.has("directory") && link.scope_type !== "calendar") {
    for (const assignment of assignmentRows) {
      const person = assignment.people as unknown as {id:string;display_name:string;publicity_headshot_url:string;email:string} | null;
      const role = assignment.project_roles as unknown as {name:string;role_group:string;department:string} | null;
      // The face sheet lists everyone working on the production, not only the viewer's own group.
      if (!person || !role) continue;
      const name = confirmedProductionName(person);
      if (!name) continue;
      const consent = directoryConsent.get(person.id);
      const canShowContact = consent && visibleTo(consent.audience_ids);
      const key = `${role.role_group}:${person.id}`;
      const entry = directory.get(key) ?? {
        id:person.id,group:role.role_group,name,
        roles:[], headshot:person.publicity_headshot_url,
        email:canShowContact && consent.share_email ? person.email : undefined,
      };
      if (role.name && !entry.roles.includes(role.name)) entry.roles.push(role.name);
      directory.set(key,entry);
    }
  }
  if (token) await admin.from("production_book_access_links").update({last_used_at:new Date().toISOString()}).eq("id",link.id);
  return {
    link, project, settings, sections, personAssignments, participantActions:(participantActions??[]) as ParticipantAction[],
    directory: [...directory.values()].sort((a,b)=>a.name.localeCompare(b.name)),
    resources: sections.has("resources") ? visibleResources.filter(resource => !resource.module || resource.module === "resources") : [],
    moduleLinks: visibleResources.filter(resource => resource.module && sections.has(resource.module)),
    moduleModes,
    announcements: sections.has("announcements") ? visibleAnnouncements : [],
    events: sections.has("schedule") ? visibleEvents : [],
    calls: sections.has("schedule") ? scopedCalls : [],
    callSheets: visibleSheets,
  };
}
