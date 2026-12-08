"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { showKinds, showPhases, showStates } from "@/lib/production-show-running";
import { createSupabaseServerClient } from "@/lib/supabase-server";

const uuid = z.string().uuid();
const read = (form:FormData,name:string) => String(form.get(name) ?? "").trim();

function finish(projectId:string, eventId:string|undefined, message:string, error=false):never {
  const query = new URLSearchParams({[error ? "error" : "success"]:message});
  if (eventId) query.set("event",eventId);
  redirect(`/projects/${projectId}/production-book/show-running?${query}`);
}

async function context(form: FormData) {
  const projectId = uuid.parse(read(form,"projectId"));
  const selected = uuid.safeParse(read(form,"selectedEvent"));
  const eventId = selected.success ? selected.data : undefined;
  const user = await requireUser(`/projects/${projectId}/production-book/show-running`);
  const db = await createSupabaseServerClient();
  const [permission,project] = await Promise.all([
    db.rpc("has_production_book_permission",{target_project_id:projectId,requested:"manage_reports"}),
    db.from("projects").select("production_book_enabled").eq("id",projectId).maybeSingle(),
  ]);
  if (!permission.data || !project.data?.production_book_enabled) finish(projectId,eventId,"Stage-management access is required.",true);
  return {projectId,eventId,user,db};
}

export async function saveShowStepAction(form:FormData) {
  const {projectId,eventId,user,db} = await context(form);
  const parsed = z.object({
    id:uuid.optional(),updatedAt:z.string().datetime({offset:true}).optional(),scope:z.enum(["master","event"]),
    kind:z.enum(showKinds),phase:z.enum(showPhases),position:z.coerce.number().int().min(0).max(100000),
    title:z.string().min(1).max(180),department:z.string().max(120),reference:z.string().max(120),instructions:z.string().max(4000),
  }).safeParse({
    id:read(form,"id") || undefined,updatedAt:read(form,"version") || undefined,scope:read(form,"scope"),
    kind:read(form,"kind"),phase:read(form,"phase"),position:read(form,"position"),
    title:read(form,"title"),department:read(form,"department"),reference:read(form,"reference"),instructions:read(form,"instructions"),
  });
  if (!parsed.success || (parsed.data.scope === "event" && !eventId)) finish(projectId,eventId,"Check the title, order, and event for this entry.",true);
  const {id,updatedAt,scope,...fields} = parsed.data;
  const active = read(form,"intent") !== "archive";
  const row = {...fields,active};
  const result = id && updatedAt
    ? await db.from("production_show_steps").update(row).eq("project_id",projectId).eq("id",id).eq("updated_at",updatedAt).select("id").maybeSingle()
    : id ? {data:null} : await db.from("production_show_steps").insert({
      project_id:projectId,calendar_item_id:scope === "event" ? eventId : null,...row,created_by:user.id,
    }).select("id").single();
  if (!result.data) finish(projectId,eventId,"Could not save the entry. Reload before retrying an existing entry.",true);
  finish(projectId,eventId,active ? "Show entry saved." : "Show entry archived. Run records were retained.");
}

export async function recordShowProgressAction(form:FormData) {
  const {projectId,eventId,user,db} = await context(form);
  const parsed = z.object({
    stepId:uuid,state:z.enum(showStates),note:z.string().max(2000),updatedAt:z.string().datetime({offset:true}).optional(),
  }).safeParse({
    stepId:read(form,"stepId"),state:read(form,"state"),note:read(form,"note"),
    updatedAt:read(form,"version") || undefined,
  });
  if (!parsed.success || !eventId) finish(projectId,eventId,"Choose a calendar event and a valid progress state.",true);
  const {stepId,state,note,updatedAt} = parsed.data;
  const fields = {state,note,marked_by:user.id};
  const progress = db.from("production_show_progress");
  const {data,error} = updatedAt
    ? await progress.update(fields).eq("project_id",projectId).eq("calendar_item_id",eventId)
      .eq("step_id",stepId).eq("updated_at",updatedAt).select("step_id").maybeSingle()
    : await progress.insert({project_id:projectId,calendar_item_id:eventId,step_id:stepId,...fields}).select("step_id").single();
  if (error || !data) finish(projectId,eventId,"Could not save progress. Reload to check the event and any other editor’s changes.",true);
  finish(projectId,eventId,"Run progress saved.");
}

export async function addStarterChecklistAction(form:FormData) {
  const {projectId,eventId,db} = await context(form);
  const {data,error} = await db.rpc("seed_show_checklist",{target_project:projectId});
  if (error) finish(projectId,eventId,"Could not add the starter checklist.",true);
  finish(projectId,eventId,data ? `Added ${data} starter tasks to the master checklist.` : "The starter checklist is already in this project.");
}
