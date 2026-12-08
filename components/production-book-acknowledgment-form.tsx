"use client";

import { useActionState, useState } from "react";
import { createAcknowledgmentRequestAction } from "@/app/projects/[projectId]/production-book/actions";

type Item = {id:string;title:string};
export function ProductionBookAcknowledgmentForm({projectId,people,events,announcements,sheets=[]}: {
  projectId:string;people:Array<{id:string;full_name:string}>;events:Item[];announcements:Item[];sheets?:Item[];
}) {
  const [state,action,pending]=useActionState(createAcknowledgmentRequestAction,{});
  const [subject,setSubject]=useState("");
  const [subjectType,subjectId] = subject.split(":");
  const names = new Map(people.map(person=>[person.id,person.full_name]));
  return <form action={action} className="stacked-form">
    <input type="hidden" name="projectId" value={projectId}/>
    <input type="hidden" name="subjectType" value={subjectType ?? ""}/>
    <input type="hidden" name="subjectId" value={subjectId ?? ""}/>
    <label className="field"><span>Participants</span><select name="personId" required multiple size={Math.min(8, Math.max(3,people.length))}>
      {people.map(person=><option key={person.id} value={person.id}>{person.full_name}</option>)}
    </select><small>Select one or more people. Each gets a different link.</small></label>
    <label className="field"><span>Published item</span><select required value={subject} onChange={event=>setSubject(event.target.value)}>
      <option value="">Select an item</option>
      <optgroup label="Events">{events.map(item=><option key={item.id} value={`calendar_item:${item.id}`}>{item.title}</option>)}</optgroup>
      <optgroup label="Announcements">{announcements.map(item=><option key={item.id} value={`announcement:${item.id}`}>{item.title}</option>)}</optgroup>
      <optgroup label="Call sheets">{sheets.map(item=><option key={item.id} value={`call_sheet:${item.id}`}>{item.title}</option>)}</optgroup>
    </select></label>
    <label className="field"><span>Optional deadline</span><input type="datetime-local" name="dueAt"/></label>
    <button disabled={pending || !people.length}>{pending ? "Creating…" : "Create requests"}</button>
    {state.error && <p role="alert" className="setup-warning">{state.error}</p>}
    {Boolean(state.skipped) && <p role="status">{state.skipped} already requested for this revision.</p>}
    {!!state.links?.length && <div className="secure-link-result">
      <strong>Copy these private links now.</strong>
      {state.links.map(link=><label className="field" key={link.personId}><span>{names.get(link.personId) ?? "Participant"}</span>
        <input readOnly value={link.url} onFocus={event=>event.currentTarget.select()}/>
      </label>)}
    </div>}
  </form>;
}
