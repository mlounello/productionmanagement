import Link from "next/link";
import { notFound } from "next/navigation";
import { AuditionRoomControl } from "@/components/audition-room-control";
import { ProjectWorkspaceNav } from "@/components/project-workspace-nav";
import { requireUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import type { AuditionRosterSlot } from "@/lib/audition-roster";

export const dynamic = "force-dynamic";

function text(value: unknown) { return Array.isArray(value) ? value.join(", ") : String(value ?? ""); }
type BookedSlot = { id: string; starts_at: string; audition_sessions: { title: string; session_type: string } | null };
function rosterSlots(row: { audition_submission_slots?: Array<{ audition_slots: BookedSlot | null }> }): AuditionRosterSlot[] {
  return (row.audition_submission_slots ?? []).flatMap(({audition_slots: slot}) =>
    slot && slot.audition_sessions?.session_type !== "callback" ? [{id:slot.id,startsAt:slot.starts_at,title:slot.audition_sessions?.title ?? "Audition"}] : [])
    .sort((a,b) => a.startsAt.localeCompare(b.startsAt));
}

export default async function AuditionControlPage({ params }: { params: Promise<{ projectId: string }> }) {
  await requireUser();
  const { projectId } = await params;
  const supabase = await createSupabaseServerClient();
  const [{ data: project }, { data: allowed }, { data: roles }, { data: reads }] = await Promise.all([
    supabase.from("projects").select("id,title").eq("id", projectId).maybeSingle(),
    supabase.rpc("can_manage_auditions", { target_project_id: projectId }),
    supabase.from("project_roles").select("id,name").eq("project_id", projectId).eq("role_group", "cast").order("name"),
    supabase.from("audition_character_reads").select("submission_id,project_role_id"),
  ]);
  if (!project || !allowed) notFound();
  const loadPage = (from:number) => supabase.from("audition_submissions")
    .select("id,applicant_email,audition_status,room_recommendation,people(full_name,preferred_name,email),audition_submission_slots(audition_slots(id,starts_at,audition_sessions(title,session_type)))")
    .eq("project_id",projectId).is("cancelled_at",null).neq("status","cancelled").order("submitted_at").order("id").range(from,from+499);
  const submissions: NonNullable<Awaited<ReturnType<typeof loadPage>>["data"]> = [];
  for (let from=0; ; from+=500) {
    const {data,error}=await loadPage(from);
    if(error) return <div className="page"><h1>Audition Room</h1><p role="alert">The roster could not be loaded. Please refresh or contact production management.</p></div>;
    submissions.push(...(data??[]));
    if((data?.length??0)<500)break;
  }
  const readMap = new Map<string, string[]>();
  for (const read of reads ?? []) readMap.set(String(read.submission_id), [...(readMap.get(String(read.submission_id)) ?? []), String(read.project_role_id)]);
  const applicants = (submissions ?? []).map((row) => {
    const person = row.people as unknown as { full_name?: string; preferred_name?: string; email?: string } | null;
    return {
      id: String(row.id),
      name: person?.preferred_name || person?.full_name || text(row.applicant_email) || "Applicant",
      email: person?.email || String(row.applicant_email ?? ""),
      auditionStatus: String(row.audition_status),
      recommendation: String(row.room_recommendation??""),
      readRoleIds: readMap.get(String(row.id)) ?? [],
      slots: rosterSlots(row as unknown as Parameters<typeof rosterSlots>[0])
    };
  });

  return <div className="page audition-control-page">
    <div className="page-header"><div><p className="eyebrow">{project.title}</p><h1>Audition Room</h1><p className="muted">Live check-in, character reads, and reviewer decisions. Every change saves immediately.</p></div><div className="top-actions"><Link className="button" href={`/projects/${projectId}/communications#compose`}>Prepare audition emails</Link><Link className="button secondary" href={`/projects/${projectId}/auditions#review`}>Full applicant review</Link><Link className="button secondary" href={`/projects/${projectId}/overview`}>Project overview</Link></div></div>
    <ProjectWorkspaceNav projectId={projectId} active="auditions"/>
    <div className="form-actions"><Link className="button secondary" href={`/projects/${projectId}/auditions/callbacks`}>Callbacks & applicant messages</Link></div>
    <AuditionRoomControl projectId={projectId} applicants={applicants} roles={(roles ?? []).map((role) => ({ id: String(role.id), name: String(role.name) }))}/>
  </div>;
}
