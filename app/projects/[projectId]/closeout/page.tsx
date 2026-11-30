import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { isArchivedProduction } from "@/lib/project-lifecycle";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { setProductionCloseoutAction } from "./actions";

export const dynamic = "force-dynamic";

const steps = [
  { id: "review", title: "Review outstanding work" },
  { id: "effects", title: "Review what changes" },
  { id: "confirm", title: "Confirm closeout" },
] as const;

const closeDate = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/New_York" });

export default async function ProductionCloseoutPage({ params, searchParams }: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ step?: string; error?: string; closeAgain?: string }>;
}) {
  await requireUser();
  const { projectId } = await params;
  if (!z.string().uuid().safeParse(projectId).success) notFound();
  const query = await searchParams;
  const base = `/projects/${projectId}`;
  const supabase = await createSupabaseServerClient();
  const [{ data: project }, { data: role }, { data: manager }] = await Promise.all([
    supabase.from("projects").select("title,status,closed_at,operations_suspended").eq("id", projectId).maybeSingle(),
    supabase.rpc("get_user_role"),
    supabase.rpc("has_project_role", { target_project_id: projectId, allowed_roles: ["project_manager", "producer"] }),
  ]);
  if (!project || !(role === "owner" || manager)) notFound();

  const archived = isArchivedProduction(project);
  const suspended = !archived && project.operations_suspended;
  const closing = !archived && (!suspended || query.closeAgain === "1");
  const stepHref = (id: string) => `${base}/closeout?step=${id}${suspended ? "&closeAgain=1" : ""}`;
  const step = Math.max(0, steps.findIndex((item) => item.id === query.step));
  const admin = createSupabaseAdminClient();
  const { data: lastCloseout } = archived && project.closed_at ? await admin.from("audit_log").select("reason")
    .eq("entity_type", "project").eq("entity_id", projectId).eq("action", "production_close")
    .order("created_at", { ascending: false }).limit(1).maybeSingle() : { data: null };
  const checks = closing && step !== 1 ? await Promise.all([
    admin.from("role_acceptance_requests").select("id", { count: "exact", head: true }).eq("project_id", projectId).in("status", ["draft", "sent", "opened"]),
    admin.from("casting_offers").select("id", { count: "exact", head: true }).eq("project_id", projectId).is("released_at", null).in("status", ["prepared", "accepted", "discussion"]),
    admin.from("project_publicity_submissions").select("id", { count: "exact", head: true }).eq("project_id", projectId).eq("bio_required", true).in("status", ["draft", "awaiting_person_approval", "person_approved", "changes_requested"]),
    admin.from("outbound_email_jobs").select("id", { count: "exact", head: true }).eq("project_id", projectId).eq("status", "queued"),
    admin.from("outbound_email_jobs").select("id", { count: "exact", head: true }).eq("project_id", projectId).in("status", ["processing", "uncertain"]),
    admin.from("communication_campaigns").select("id", { count: "exact", head: true }).eq("project_id", projectId).in("status", ["sending", "partial"]),
  ]) : null;

  const reviewRows = [
    { label: "Unanswered agreements", path: "/onboarding" },
    { label: "Offers awaiting a decision or release (includes unsent drafts)", path: "/casting" },
    { label: "Required publicity copies still in progress", path: "/publicity" },
    { label: "Queued project emails that will be cancelled", path: "/communications" },
    { label: "Project emails in flight or with uncertain delivery", path: "/communications" },
    { label: "Campaigns still sending or partially delivered", path: "/communications" },
  ];
  const effects = <>
    <p><strong>Moves to the Archive:</strong> the project leaves active lists, readiness alerts, and Operations dashboard counts. Its roster, files, notes, signed agreements, and integration links stay available.</p>
    <p><strong>Stops Production Management activity:</strong> project-scoped email, automatic publicity reminders and retries, and new audition, callback, and agreement responses stop. Previously queued project emails won’t restart after reopening. Mail already handed to Gmail cannot be recalled.</p>
    <p><strong>Leaves linked apps alone:</strong> published Playbills, Theatre Budget records, Google Groups, and existing calendar events are not removed or changed. Check any reminders or drafts managed in those apps separately.</p>
  </>;

  return <div className="page workspace-page">
    <header className="page-header"><div><p className="eyebrow">{project.title} · Project lifecycle</p><h1>{closing ? "Close production" : archived ? "Reopen production" : "Resume operations"}</h1><p className="muted">Keep the complete production record, without keeping finished work in your active queue.</p></div><Link className="button secondary" href={`${base}/overview`}>Back to Overview</Link></header>
    {query.error ? <p className="setup-warning" role="alert">{query.error}</p> : null}
    {!closing ? <section className="panel stacked-form">
      <h2>{archived ? "Bring this production back to Active Work" : "Restart this production’s live workflows"}</h2>
      {archived && project.closed_at && <p className="muted">Closed {closeDate.format(new Date(project.closed_at))} Eastern.</p>}
      {lastCloseout?.reason && <p><strong>Closeout note:</strong> {lastCloseout.reason}</p>}
      <p>{archived ? "Reopening restores the project to Active Work with its records intact. It does not enable email, automations, or public responses." : "Only resume after reviewing deadlines and automation settings. Existing links that are still published and unexpired can accept responses again. Email queued before closeout will not be sent."}</p>
      <form action={setProductionCloseoutAction} className="stacked-form">
        <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="operation" value={archived ? "reopen" : "resume"}/>
        <label className="check-row"><input type="checkbox" name="confirmed" required/><span>{archived ? "Reopen this production and keep operations paused." : "I’ve reviewed the settings and want to resume operations."}</span></label>
        <div className="form-actions"><PendingSubmitButton pendingLabel={archived ? "Reopening…" : "Resuming…"}>{archived ? "Reopen production" : "Resume operations"}</PendingSubmitButton></div>
      </form>
      {suspended ? <Link href={`${base}/closeout?step=review&closeAgain=1`}>Close again instead</Link> : null}
    </section> : <>
      <nav className="panel" aria-label="Closeout steps"><ol className="closeout-steps">{steps.map((item, index) =>
        <li key={item.id}><Link href={stepHref(item.id)} aria-current={index === step ? "step" : undefined}>{index + 1}. {item.title}</Link></li>
      )}</ol></nav>
      <section className="panel stacked-form">
        <h2>{steps[step].title}</h2>
        {step === 0 && <><p>These are prompts to review, not requirements to clear. Closing preserves unresolved records.</p>
          <ul className="compact-list">{reviewRows.map((item, index) => <li className="compact-row" key={item.label}><span><strong>{checks?.[index].error ? "Not verified" : checks?.[index].count ?? 0}</strong> · {item.label}</span><Link href={base + item.path} target="_blank" rel="noreferrer">Review <span className="muted">(new tab)</span></Link></li>)}</ul>
          <p>Before closing, verify outstanding payments and contracts in <Link href={`${base}/integrations`}>Theatre Budget and Integrations</Link>. Closeout does not clear or approve them.</p></>}
        {step === 1 && effects}
        {step === 2 && <>{effects}
          {checks?.some((check) => check.error) && <p className="setup-warning">Some outstanding work could not be verified. Go back to review, or continue if you’ve checked it separately.</p>}
          {((checks?.[4].count ?? 0) > 0 || (checks?.[5].count ?? 0) > 0 || checks?.[4].error || checks?.[5].error) && <p className="setup-warning">Check Siena Sent for in-flight or uncertain emails. Closeout cannot recall a message already submitted for delivery.</p>}
          <form action={setProductionCloseoutAction} className="stacked-form">
            <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="operation" value="close"/>
            <label className="field"><span>Internal closeout note (optional)</span><textarea name="note" maxLength={2000} rows={3}/><small>Recorded in the project audit log.</small></label>
            <label className="check-row"><input type="checkbox" name="confirmed" required/><span>I’ve reviewed the outstanding work and want to close {project.title} without deleting its records.</span></label>
            <div className="form-actions"><Link className="button secondary" href={stepHref("effects")}>Back</Link><PendingSubmitButton pendingLabel="Closing production…">Close production</PendingSubmitButton></div>
          </form></>}
        {step < 2 && <div className="form-actions">{step > 0 && <Link className="button secondary" href={stepHref(steps[step - 1].id)}>Back</Link>}<Link className="button" href={stepHref(steps[step + 1].id)}>Continue</Link></div>}
      </section>
    </>}
  </div>;
}
