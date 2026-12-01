import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { directorWorkspacePath } from "@/lib/audition-workspace-routing";
import { createSupabaseServerClient } from "@/lib/supabase-server";

type Workspace = { project_id: string; project_title: string; reviewer_role: string };

export default async function AuditionWorkspacesPage() {
  const user = await requireUser("/audition-workspaces");
  const supabase = await createSupabaseServerClient();
  const { error: claimError } = await supabase.rpc("claim_pending_audition_access");
  const { data, error } = await supabase.rpc("list_my_audition_workspaces");
  const projects = new Map<string, { title: string; roles: Set<string> }>();
  for (const row of (data ?? []) as Workspace[]) {
    const project = projects.get(row.project_id) ?? { title: row.project_title, roles: new Set<string>() };
    project.roles.add(row.reviewer_role);
    projects.set(row.project_id, project);
  }

  return <div className="page">
    <header className="page-header"><div><p className="eyebrow">ProdMind</p><h1>My audition workspaces</h1>
      <p className="muted">Review sign-ups, see who’s booked, and leave notes for your production team.</p></div></header>
    <section className="panel" aria-label="Assigned audition workspaces">
      {claimError || error ? <p role="alert" className="setup-warning">Not all access could be checked. Refresh this page or contact production management.</p> : null}
      {!error && !claimError && !projects.size ? <div>
        <h2>No audition access yet</h2>
        <p>You’re signed in as {user.email}. Open the private invitation sent to that address to activate your access, or ask production management to resend it.</p>
      </div> : null}
      <div className="project-list">{[...projects].map(([projectId, project]) => {
        const director = project.roles.has("director") || project.roles.has("production_manager");
        const stageManager = project.roles.has("stage_manager");
        const href = director ? directorWorkspacePath(projectId) : `/projects/${projectId}/auditions${stageManager ? "/callbacks" : "#review"}`;
        return <div className="project-row" key={projectId}><div><strong>{project.title}</strong>
          <span className="muted">{[...project.roles].map((role) => role.replace(/_/g, " ")).join(" · ")}</span></div>
          <Link className="button" href={href}>{director ? "Open Director Workspace" : stageManager ? "Open callbacks workspace" : "Review auditions"}</Link>
        </div>;
      })}</div>
    </section>
  </div>;
}
