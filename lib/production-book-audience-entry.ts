import { SITE_URL } from "@/lib/config";
import { createProductionBookToken, hashProductionBookToken } from "@/lib/production-book";
import { canOpenBookAudience, productionBookAudiencePath, type BookAddress } from "@/lib/production-book-address";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function loadBookAudienceAddress(address: BookAddress) {
  if (!productionBookAudiencePath(address)) return null;
  const admin = createSupabaseAdminClient();
  const {data:project} = await admin.from("projects").select("id,title").eq("production_book_enabled",true)
    .eq("production_book_year",Number(address.year)).eq("production_book_slug",address.show).maybeSingle();
  if (!project) return null;
  const {data:audience} = await admin.from("production_book_audiences")
    .select("id,slug,active,role_groups,departments").eq("project_id",project.id).eq("slug",address.group).eq("active",true).maybeSingle();
  return audience ? {project,audience} : null;
}

export async function bookAudienceAllowsPerson(target: NonNullable<Awaited<ReturnType<typeof loadBookAudienceAddress>>>, personId: string) {
  const admin = createSupabaseAdminClient();
  const [assignments, grant] = await Promise.all([
    admin.from("role_assignments").select("project_roles!inner(role_group,department,project_id)")
      .eq("project_id",target.project.id).eq("project_roles.project_id",target.project.id)
      .eq("person_id",personId).eq("status","accepted"),
    admin.from("production_book_audience_people").select("person_id")
      .eq("audience_id",target.audience.id).eq("person_id",personId).maybeSingle(),
  ]);
  if (assignments.error || grant.error) return false;
  const roles = (assignments.data ?? []).map(row=>row.project_roles as unknown as {role_group:string;department:string});
  return canOpenBookAudience(target.audience,roles,Boolean(grant.data));
}

export async function createIndividualBookUrl(input: {
  projectId:string; personId:string; label:string; actorUserId?:string|null; expiresAt?:string;
}) {
  const token = createProductionBookToken();
  const {error} = await createSupabaseAdminClient().from("production_book_access_links").insert({
    project_id:input.projectId,person_id:input.personId,label:input.label,scope_type:"person",
    token_hash:hashProductionBookToken(token),created_by:input.actorUserId ?? null,expires_at:input.expiresAt ?? null,
  });
  if (error) throw new Error("The private Production Book link could not be created.");
  return `${SITE_URL.replace(/\/+$/, "")}/production-book/${token}`;
}
