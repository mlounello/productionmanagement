import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/print-button";
import { ProjectWorkspaceNav } from "@/components/project-workspace-nav";
import { FeedbackBanner } from "@/components/ui/feedback-banner";
import { requireUser } from "@/lib/auth";
import { performanceTimingTotals, productionReportFields } from "@/lib/production-report-fields";
import { showKindLabels, showKinds, showPhaseLabels, showPhases, showStateLabels, showStates, showStepsForEvent } from "@/lib/production-show-running";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { addStarterChecklistAction, recordShowProgressAction, saveShowStepAction } from "./actions";

export const dynamic = "force-dynamic";
type Step = {
  id:string;calendar_item_id:string|null;kind:typeof showKinds[number];phase:typeof showPhases[number];
  title:string;position:number;department:string;reference:string;instructions:string;active:boolean;updated_at:string;
};

function EditStep({projectId,eventId,step}: {projectId:string;eventId?:string;step?:Step}) {
  return <form className="stacked-form" action={saveShowStepAction}>
    <input type="hidden" name="projectId" value={projectId}/>
    <input type="hidden" name="selectedEvent" value={eventId ?? ""}/>
    {step ? <>
      <input type="hidden" name="id" value={step.id}/><input type="hidden" name="version" value={step.updated_at}/>
      <input type="hidden" name="scope" value={step.calendar_item_id ? "event" : "master"}/>
    </> : <label className="field"><span>Applies to</span><select name="scope">
      <option value="master">Every run of this production</option>{eventId && <option value="event">This event only</option>}
    </select></label>}
    <div className="form-row">
      <label className="field"><span>Entry type</span><select name="kind" defaultValue={step?.kind ?? "checklist"}>
        {showKinds.map(kind=><option key={kind} value={kind}>{showKindLabels[kind]}</option>)}
      </select></label>
      <label className="field"><span>Phase</span><select name="phase" defaultValue={step?.phase ?? "preset"}>
        {showPhases.map(phase=><option key={phase} value={phase}>{showPhaseLabels[phase]}</option>)}
      </select></label>
      <label className="field"><span>Order within phase</span><input name="position" type="number" min={0} max={100000} required defaultValue={step?.position ?? 10}/></label>
    </div>
    <label className="field"><span>Title or action</span><input name="title" required maxLength={180} defaultValue={step?.title}/></label>
    <div className="form-row">
      <label className="field"><span>Department or track</span><input name="department" maxLength={120} defaultValue={step?.department}/></label>
      <label className="field"><span>Cue, page, or scene reference</span><input name="reference" maxLength={120} defaultValue={step?.reference} placeholder="LX 21 · p. 43"/></label>
    </div>
    <label className="field"><span>Trigger, standby, or instructions</span><textarea name="instructions" rows={3} maxLength={4000} defaultValue={step?.instructions}/></label>
    <div className="top-actions"><button name="intent" value="save">{step?.active === false ? "Restore entry" : "Save entry"}</button>
      {step?.active && <button className="secondary" name="intent" value="archive">Archive entry</button>}</div>
  </form>;
}

export default async function ShowRunningPage({params,searchParams}:{
  params:Promise<{projectId:string}>;searchParams:Promise<{event?:string;error?:string;success?:string;archived?:string}>;
}) {
  const {projectId} = await params;
  await requireUser(`/projects/${projectId}/production-book/show-running`);
  const query = await searchParams;
  const db = await createSupabaseServerClient();
  const [access, projectResult] = await Promise.all([
    db.rpc("has_production_book_permission",{target_project_id:projectId,requested:"manage_reports"}),
    db.from("projects").select("title,production_book_enabled,production_timezone").eq("id",projectId).maybeSingle(),
  ]);
  const project = projectResult.data;
  if (!access.data || !project?.production_book_enabled) notFound();
  const [eventResult,stepResult,reportResult] = await Promise.all([
    db.from("calendar_items").select("id,title,starts_at,status,location")
      .eq("project_id",projectId).in("item_type",["event","run_of_show"]).not("starts_at","is",null).order("starts_at").limit(500),
    db.from("production_show_steps").select("id,calendar_item_id,kind,phase,title,position,department,reference,instructions,active,updated_at")
      .eq("project_id",projectId).order("position").limit(1000),
    db.from("production_reports").select("id,report_date,performance_number,attendance_figure,report_details,supersedes_report_id,calendar_items(title)")
      .eq("project_id",projectId).eq("report_type","performance").eq("status","published").order("report_date",{ascending:false}).limit(100),
  ]);
  const events = eventResult.data ?? [];
  const selected = events.find(event=>event.id === query.event);
  if (query.event && !selected) notFound();
  const allSteps = (stepResult.data ?? []) as Step[];
  const steps = showStepsForEvent(allSteps, selected?.id ?? null);
  const archived = allSteps.filter(step=>!step.active && (step.calendar_item_id===null || step.calendar_item_id===selected?.id));
  const progressResult = selected
    ? await db.from("production_show_progress").select("step_id,state,note,updated_at").eq("project_id",projectId).eq("calendar_item_id",selected.id)
    : null;
  const progress = new Map((progressResult?.data ?? []).map(row=>[row.step_id,row]));
  const stamp = new Intl.DateTimeFormat("en-US",{dateStyle:"medium",timeStyle:"short",timeZone:project.production_timezone});
  const itemCount = steps.filter(item=>item.kind==="checklist").length;
  const completed = steps.filter(item=>item.kind==="checklist" && progress.get(item.id)?.state==="complete").length;
  const hasError = eventResult.error || stepResult.error || progressResult?.error;

  return <div className="page workspace-page show-running-workspace">
    <div className="page-header"><div><p className="eyebrow">Production Book</p><h1>{project.title}</h1></div>
      <div className="top-actions show-running-controls"><Link className="button secondary" href={`/projects/${projectId}/production-book/operations`}>Production operations</Link>
        <PrintButton label="Print run sheet"/></div></div>
    <div className="show-running-controls"><ProjectWorkspaceNav projectId={projectId} active="production-book"/><FeedbackBanner error={query.error} success={query.success}/></div>
    {hasError && <p role="alert" className="setup-warning">The show-running records could not be loaded. Reload before recording progress.</p>}
    <section className="panel show-running-controls">
      <h2>Run selection</h2><form className="form-row">
        <label className="field"><span>Calendar event</span><select name="event" defaultValue={selected?.id ?? ""}>
          <option value="">Master run sheet</option>{events.map(event=><option key={event.id} value={event.id}>
            {event.title} · {event.starts_at ? stamp.format(new Date(event.starts_at)) : "Time TBD"}{event.status==="cancelled" ? " · canceled" : ""}
          </option>)}
        </select></label><button>Open run</button>
      </form>
    </section>
    <section className="panel">
      <h2>{selected ? selected.title : "Master run sheet"}</h2>
      {selected ? <p>{selected.starts_at ? stamp.format(new Date(selected.starts_at)) : "Time TBD"}{selected.location ? ` · ${selected.location}` : ""}
        {selected.status==="cancelled" ? " · Canceled" : ""} · {completed} of {itemCount} checklist tasks complete</p>
        : <p>Master entries appear on every run. Choose a calendar event to track progress for that run.</p>}
      {!steps.length && <p>No cues, checklist tasks, or blocking notes have been added.</p>}
      {showPhases.map(phase=>{
        const list = steps.filter(step=>step.phase===phase);
        if (!list.length) return null;
        return <section key={phase} className="workspace-section">
          <h3>{showPhaseLabels[phase]}</h3>
          <ol className="compact-list">{list.map(step=>{
            const mark = progress.get(step.id);
            return <li key={step.id} className="assignment-card">
              <strong>{step.reference ? `${step.reference} · ` : ""}{step.title}</strong>
              <span>{showKindLabels[step.kind]}{step.department ? ` · ${step.department}` : ""}{step.calendar_item_id ? " · This event only" : ""}
                {selected && step.kind !== "blocking" ? ` · ${showStateLabels[(mark?.state ?? "pending") as keyof typeof showStateLabels]}` : ""}</span>
              {step.instructions && <p className="book-prose">{step.instructions}</p>}
              {mark?.note && <p className="book-prose"><strong>Run note: </strong>{mark.note}</p>}
              {selected && step.kind !== "blocking" && !hasError && selected.status !== "cancelled" && <form className="form-row show-running-controls" action={recordShowProgressAction}>
                <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="selectedEvent" value={selected.id}/>
                <input type="hidden" name="stepId" value={step.id}/>
                <input type="hidden" name="version" value={mark?.updated_at ?? ""}/>
                <label className="field"><span>Run state</span><select name="state" defaultValue={mark?.state ?? "pending"}>
                  {showStates.map(state=><option key={state} value={state}>{showStateLabels[state]}</option>)}
                </select></label>
                <label className="field"><span>Run note</span><input name="note" maxLength={2000} defaultValue={mark?.note}/></label><button className="secondary">Record</button>
              </form>}
              <details className="show-running-controls"><summary>Edit entry</summary><EditStep projectId={projectId} eventId={selected?.id} step={step}/></details>
            </li>;
          })}</ol>
        </section>;
      })}
    </section>
    {!hasError && <section className="panel workspace-section show-running-controls"><h2>Add a show entry</h2>
      <form action={addStarterChecklistAction}><input type="hidden" name="projectId" value={projectId}/>
        <input type="hidden" name="selectedEvent" value={selected?.id ?? ""}/><button className="secondary">Add starter checklist to master</button>
      </form>
      <EditStep projectId={projectId} eventId={selected?.id}/>
      {archived.length > 0 && <details open={query.archived === "true"}><summary>Archived entries</summary>
        {archived.map(step=><details key={step.id}><summary>{step.title}</summary><EditStep projectId={projectId} eventId={selected?.id} step={step}/></details>)}
      </details>}
    </section>}
    <section className="panel workspace-section show-running-controls"><h2>Performance run log</h2>
      <p className="muted">Summarized from published staff performance reports.</p>
      {reportResult.error ? <p role="alert">Performance reports could not be loaded.</p> : !(reportResult.data ?? []).length
        ? <p>No performance reports have been published.</p>
        : <ul className="compact-list">{reportResult.data?.filter(report=>
          !reportResult.data?.some(newer=>newer.supersedes_report_id===report.id)).map(report=>{
          const details = productionReportFields.safeParse(report.report_details);
          const parsed = details.success && details.data.type==="performance" ? details.data : null;
          const timing = parsed?.timings.length ? performanceTimingTotals(parsed.timings) : null;
          const event = report.calendar_items as unknown as {title:string} | null;
          return <li key={report.id}><strong>{event?.title ?? "Performance"}{report.performance_number ? ` #${report.performance_number}` : ""}</strong>
            <span>{report.report_date}{report.attendance_figure != null ? ` · House ${report.attendance_figure}` : ""}
              {timing ? ` · ${timing.running} min playing · ${timing.intermission} min intermission` : ""}</span>
            {parsed?.substitutions && <p className="book-prose"><strong>Coverage</strong> {parsed.substitutions}</p>}
            {parsed?.technicalExceptions && <p className="book-prose"><strong>Technical exceptions</strong> {parsed.technicalExceptions}</p>}
            {parsed?.handoff && <p className="book-prose"><strong>Handoff</strong> {parsed.handoff}</p>}
          </li>;
        })}</ul>}
    </section>
  </div>;
}
