"use client";

import { startTransition, useActionState, useRef, useState } from "react";
import { createProductionReportAction, type ReportActionState } from "@/app/projects/[projectId]/production-book/actions";
import { reportDepartments, type ProductionReportDetails, type reportFollowUps, type bookReportDefaults } from "@/lib/production-report-fields";
import type { z } from "zod";

type EventOption = { id: string; label: string };
type ReportType = "rehearsal" | "performance";
type Draft = {
  id: string;
  updatedAt: string;
  date: string;
  eventId: string | null;
  actualStart?:string;
  actualEnd?:string;
  details: ProductionReportDetails | null;
  material: string;
  generalNotes: string;
  departmentNotes: Record<string, string>;
  followUps:z.infer<typeof reportFollowUps>;
};

export function ProductionReportForm({
  projectId, type, events, canPublish, draft, owners=[], departments=reportDepartments, defaults,
}: {
  projectId: string;
  type: ReportType;
  events: EventOption[];
  canPublish: boolean;
  draft?: Draft;
  owners?:{id:string;full_name:string}[];
  departments?:readonly string[];
  defaults?:z.infer<typeof bookReportDefaults>;
}) {
  const rehearsalDetails = draft?.details?.type === "rehearsal" ? draft.details : null;
  const performanceDetails = draft?.details?.type === "performance" ? draft.details : null;
  const originalTimings = performanceDetails?.timings ?? [];
  const formRef = useRef<HTMLFormElement>(null);
  const [timingRows, setTimingRows] = useState<number[]>(() => originalTimings.map((_, index) => index));
  const [nextTimingRow, setNextTimingRow] = useState(originalTimings.length);
  const [followUpRows,setFollowUpRows] = useState<number[]>(()=>draft?.followUps.length
    ? draft.followUps.map((_,index)=>index) : [0]);
  const [nextFollowUpRow,setNextFollowUpRow] = useState(Math.max(1,draft?.followUps.length ?? 0));
  const [state, submit, pending] = useActionState(async (previous: ReportActionState, data: FormData) => {
    const result = await createProductionReportAction(previous, data);
    if (result.success && !draft) {
      formRef.current?.reset();
      setTimingRows([]);
      setFollowUpRows([0]);
      setNextFollowUpRow(1);
    }
    return result;
  }, {});
  const rehearsal = type === "rehearsal";
  const name = rehearsal ? "Rehearsal report" : "Performance report";

  return <details className="assignment-card">
    <summary><strong>{draft ? "Edit draft" : name}</strong></summary>
    <form ref={formRef} className="stacked-form" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      startTransition(() => submit(data));
    }}>
      <input type="hidden" name="projectId" value={projectId}/>
      <input type="hidden" name="reportType" value={type}/>
      {draft && <><input type="hidden" name="reportId" value={draft.id}/><input type="hidden" name="expectedUpdatedAt" value={draft.updatedAt}/></>}
      <div className="form-row">
        <label className="field"><span>Report date</span><input required type="date" name="reportDate" defaultValue={draft?.date}/></label>
        <label className="field"><span>{rehearsal ? "Rehearsal" : "Performance"} number</span><input name="reportNumber" type="number" min={1} max={9999} defaultValue={draft?.details?.number}/></label>
      </div>
      <label className="field"><span>Calendar event</span>
        <select name="eventId" defaultValue={draft?.eventId ?? ""}>
          <option value="">No linked event</option>
          {events.map(event => <option key={event.id} value={event.id}>{event.label}</option>)}
        </select>
      </label>
      <div className="form-row">
        <label className="field"><span>Actual start (local time)</span><input name="actualStart" type="datetime-local" defaultValue={draft?.actualStart}/></label>
        <label className="field"><span>Actual end (local time)</span><input name="actualEnd" type="datetime-local" defaultValue={draft?.actualEnd}/></label>
      </div>
      {rehearsal ? <>
        <div>
          <label className="checkline"><input type="checkbox" name="importAttendance"/>Copy saved sign-in from the linked event</label>
          <p className="muted">Use this when adding or refreshing the report’s attendance list. Changing the event clears the previous copy.</p>
        </div>
        <label className="field"><span>Planned schedule</span><textarea name="planned" rows={3} maxLength={8000} defaultValue={rehearsalDetails?.planned ?? defaults?.rehearsalPlan}/></label>
        <label className="field"><span>What actually happened</span><textarea name="actual" rows={4} maxLength={8000} defaultValue={rehearsalDetails?.actual} placeholder="Include actual start and end, work blocks, breaks, and schedule changes."/></label>
        <label className="field"><span>Scenes or material worked</span><textarea name="material" rows={2} maxLength={4000} defaultValue={draft?.material}/></label>
        <div className="form-row">
          <label className="field"><span>Present</span><textarea name="present" rows={2} maxLength={4000} defaultValue={rehearsalDetails?.present}/></label>
          <label className="field"><span>Attendance exceptions</span><textarea name="attendanceExceptions" rows={2} maxLength={4000} defaultValue={rehearsalDetails?.exceptions} placeholder="Late, absent, or released early"/></label>
        </div>
      </> : <>
        <div className="form-row">
          <label className="field"><span>House count</span><input name="houseCount" type="number" min={0} max={100000} defaultValue={performanceDetails?.houseCount}/></label>
          <label className="field"><span>House capacity</span><input name="houseCapacity" type="number" min={1} max={100000} defaultValue={performanceDetails?.houseCapacity}/></label>
        </div>
        <fieldset>
          <legend>Act and intermission timing</legend>
          <div className="stacked-form">
            {timingRows.map((row, index) => <fieldset key={row}>
              <legend>Timing row {index + 1}</legend>
              <div className="form-row">
                <label className="field"><span>Label</span><input required name="timingLabel" maxLength={100} defaultValue={originalTimings[row]?.label} placeholder="Act I or Intermission"/></label>
                <label className="field"><span>Type</span><select name="timingKind" defaultValue={originalTimings[row]?.kind ?? "act"}><option value="act">Playing time</option><option value="intermission">Intermission</option></select></label>
              </div>
              <div className="form-row">
                <label className="field"><span>Up / start</span><input required name="timingUp" type="time" defaultValue={originalTimings[row]?.up}/></label>
                <label className="field"><span>Down / end</span><input required name="timingDown" type="time" defaultValue={originalTimings[row]?.down}/></label>
              </div>
              <button type="button" className="secondary" onClick={() => setTimingRows(rows => rows.filter(key => key !== row))}>Remove timing row {index + 1}</button>
            </fieldset>)}
            <button type="button" className="secondary" disabled={timingRows.length >= 12} onClick={() => {
              setTimingRows(rows => [...rows, nextTimingRow]);
              setNextTimingRow(row => row + 1);
            }}>Add timing row</button>
          </div>
        </fieldset>
        <label className="field"><span>Substitutions or coverage</span><textarea name="substitutions" rows={2} maxLength={4000} defaultValue={performanceDetails?.substitutions}/></label>
        <label className="field"><span>Technical exceptions</span><textarea name="technicalExceptions" rows={3} maxLength={8000} defaultValue={performanceDetails?.technicalExceptions} placeholder="Cue, act or scene, what happened, and any action taken"/></label>
        <label className="field"><span>Front-of-house notes</span><textarea name="houseNotes" rows={2} maxLength={4000} defaultValue={performanceDetails?.houseNotes}/></label>
      </>}
      <label className="field"><span>General notes</span><textarea name="generalNotes" rows={3} maxLength={20000} defaultValue={draft?.generalNotes}/></label>
      <details>
        <summary>Department notes</summary>
        {[...new Set([...departments,...Object.keys(draft?.departmentNotes ?? {})])].map(department => <label className="field" key={department}>
          <span>{department}</span><textarea name={`department:${department}`} rows={2} maxLength={4000} defaultValue={draft?.departmentNotes[department]}/>
        </label>)}
      </details>
      <label className="field"><span>{rehearsal ? "Next rehearsal or production meeting" : "Next performance handoff"}</span><textarea name="handoff" rows={2} maxLength={4000} defaultValue={draft?.details?.handoff ?? (rehearsal ? undefined : defaults?.performanceHandoff)}/></label>
      <fieldset><legend>Follow-up tasks</legend>
        {followUpRows.map((row,index)=>{
          const task = draft?.followUps[row];
          return <fieldset key={row}>
            <legend>Task {index+1}</legend>
            <label className="field"><span>Action</span><textarea name="followUp" rows={2} maxLength={10000} defaultValue={task?.text}/></label>
            <div className="form-row">
              <label className="field"><span>Owner</span><select name="followUpOwner" defaultValue={task?.owner_id ?? ""}>
                <option value="">Unassigned</option>
                {owners.map(person=><option key={person.id} value={person.id}>{person.full_name}</option>)}
                {task?.owner_id && !owners.some(person=>person.id===task.owner_id) && <option value={task.owner_id}>Previous owner</option>}
              </select></label>
              <label className="field"><span>Due date</span><input type="date" name="followUpDue" defaultValue={task?.due_on}/></label>
              <label className="field"><span>Status</span><select name="followUpStatus" defaultValue={task?.status ?? "open"}>
                <option value="open">Open</option><option value="complete">Complete</option>
              </select></label>
            </div>
            <button type="button" className="secondary" onClick={()=>setFollowUpRows(rows=>rows.filter(key=>key!==row))}>Remove task {index+1}</button>
          </fieldset>;
        })}
        <button type="button" className="secondary" disabled={followUpRows.length>=20} onClick={()=>{
          setFollowUpRows(rows=>[...rows,nextFollowUpRow]);
          setNextFollowUpRow(value=>value+1);
        }}>Add follow-up task</button>
      </fieldset>
      <label className="field"><span>Save as</span>
        <select name="status"><option value="draft">Staff draft</option>{canPublish && <option value="published">Publish to staff</option>}</select>
      </label>
      <button disabled={pending}>{pending ? "Saving…" : `Save ${name.toLowerCase()}`}</button>
      {state.error && <p role="alert" className="setup-warning">{state.error}</p>}
      {state.success && <p role="status" className="setup-success">{state.success}</p>}
    </form>
  </details>;
}
