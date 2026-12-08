import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { hashProductionBookToken } from "@/lib/production-book";

export async function loadBookAcknowledgment(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const admin = createSupabaseAdminClient();
  const { data: request } = await admin.from("production_acknowledgment_requests")
    .select("id,project_id,person_id,subject_type,subject_id,subject_revision,due_at,acknowledged_at,people(full_name,preferred_name)")
    .eq("acknowledgment_token_hash", hashProductionBookToken(token)).maybeSingle();
  if (!request) return null;
  const [{ data: project }, { data: assignment }] = await Promise.all([
    admin.from("projects").select("title,production_timezone,production_book_enabled").eq("id",request.project_id).maybeSingle(),
    admin.from("role_assignments").select("id").eq("project_id",request.project_id).eq("person_id",request.person_id).eq("status","accepted").limit(1).maybeSingle(),
  ]);
  if (!project?.production_book_enabled || !assignment) return null;
  let title: string;
  if (request.subject_type === "calendar_item") {
    const { data } = await admin.from("production_schedule_details")
      .select("revision,publication_status,calendar_items!inner(title,project_id,starts_at)")
      .eq("project_id",request.project_id).eq("calendar_items.project_id",request.project_id)
      .eq("calendar_item_id",request.subject_id).maybeSingle();
    const event = data?.calendar_items as unknown as {title:string;starts_at:string|null} | null;
    if (!event || data?.publication_status !== "published" || data.revision !== request.subject_revision) return null;
    title = event.title;
  } else if (request.subject_type === "announcement") {
    const { data } = await admin.from("production_announcements").select("title,status,expires_at,revision")
      .eq("project_id",request.project_id).eq("id",request.subject_id).maybeSingle();
    if (data?.status !== "published" || data.revision !== request.subject_revision || (data.expires_at && Date.parse(data.expires_at) <= Date.now())) return null;
    title = data.title;
  } else {
    const { data } = await admin.from("production_call_sheets").select("title,status,revision")
      .eq("project_id",request.project_id).eq("id",request.subject_id).maybeSingle();
    if (data?.status !== "published" || data.revision !== request.subject_revision) return null;
    title = data.title;
  }
  return { admin, request, project, title };
}
