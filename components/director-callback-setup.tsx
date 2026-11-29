"use client";

import { useState } from "react";
import { createAuditionSessionAction } from "@/app/projects/[projectId]/auditions/actions";
import { createCommunicationDraftAction } from "@/app/projects/[projectId]/communications/actions";
import { HtmlMessageEditor } from "@/components/html-message-editor";
import { PendingSubmitButton } from "@/components/pending-submit-button";

export function DirectorCallbackSetup({projectId}:{projectId:string}){
  const [format,setFormat]=useState("group");
  return <details className="panel"><summary><strong>Add a callback session</strong></summary>
    <form action={createAuditionSessionAction} className="stacked-form">
      <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="directorWorkflow" value="yes"/>
      <input type="hidden" name="sessionType" value="callback"/><input type="hidden" name="bookingCategory" value="callback"/>
      <input type="hidden" name="bookingMode" value="self_book"/><input type="hidden" name="isPublished" value="on"/>
      <div className="form-row"><label className="field"><span>Session name</span><input name="title" defaultValue="Callbacks" required maxLength={200}/></label>
        <label className="field"><span>Location</span><input name="location" required maxLength={200}/></label></div>
      <div className="form-row"><label className="field"><span>Starts (Eastern)</span><input type="datetime-local" name="startsAt" required/></label>
        <label className="field"><span>Ends (Eastern)</span><input type="datetime-local" name="endsAt" required/></label></div>
      <div className="form-row"><label className="field"><span>How should applicants book?</span><select name="callbackFormat" value={format} onChange={(event)=>setFormat(event.target.value)}><option value="group">Confirm a group call</option><option value="individual">Pick an individual time</option></select></label>
        {format==="individual"?<><input type="hidden" name="capacity" value="1"/><label className="field"><span>Minutes per person</span><input type="number" name="intervalMinutes" min={1} max={240} defaultValue={10} required/></label></>:<><input type="hidden" name="intervalMinutes" value="15"/><label className="field"><span>People in the group</span><input name="capacity" type="number" min={1} max={500} defaultValue={20} required/></label></>}
      </div>
      <PendingSubmitButton pendingLabel="Saving callback session…">Save callback session</PendingSubmitButton>
    </form>
  </details>;
}

export function DirectorCallbackDraft({projectId,applicants}:{projectId:string;applicants:Array<{personId:string;name:string;recommended:boolean}>}){
  const [mode,setMode]=useState("callback_list");
  const [search,setSearch]=useState("");
  const [selected,setSelected]=useState<string[]>([]);
  const visible=applicants.filter((applicant)=>applicant.name.toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="panel"><h3>Draft callback invitations</h3>
    <form className="stacked-form" action={createCommunicationDraftAction}>
      <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="directorWorkflow" value="yes"/>
      <input type="hidden" name="messageType" value="audition_callback"/>
      {selected.map((personId)=><input key={personId} type="hidden" name="personId" value={personId}/>)}
      <label className="field"><span>Batch name (staff only)</span><input name="name" defaultValue="Callback invitations" maxLength={160} required/><small>Use a group name to tell different invitation batches apart during review.</small></label>
      <label className="field"><span>Who should get this invitation?</span><select name="audienceMode" value={mode} onChange={(event)=>setMode(event.target.value)}>
        <option value="callback_list">Recommended for callbacks</option><option value="individual">Choose applicants for this group</option>
      </select></label>
      {mode==="individual"?<fieldset><legend>Selected applicants ({selected.length})</legend>
        <label className="field"><span>Find by name</span><input type="search" value={search} onChange={(event)=>setSearch(event.target.value)}/></label>
        <div className="director-recipient-picker">{visible.map((person)=><label className="check-row" key={person.personId}><input type="checkbox" checked={selected.includes(person.personId)} onChange={(event)=>setSelected((current)=>event.target.checked?[...current,person.personId]:current.filter((id)=>id!==person.personId))}/><span>{person.name}{person.recommended?" · Recommended":""}</span></label>)}</div>
      </fieldset>:<p className="muted">{applicants.filter((person)=>person.recommended).length} recommended on the roster. Already-sent invitations are excluded.</p>}
      <label className="field"><span>Email subject</span><input name="subject" defaultValue="{{project_title}} callback invitation" maxLength={300} required/></label>
      <HtmlMessageEditor name="bodyHtml" label="Message for everyone in this invitation" initialValue={'<p>Hi {{person_name}},</p><p>We would like to invite you to callbacks for {{project_title}}.</p><p><a href="{{callback_response_url}}">Choose or confirm your callback time</a></p>'}/>
      <p className="muted">Each recipient gets their own booking link and any personal callback note saved above. Production management reviews and sends the draft.</p>
      <PendingSubmitButton pendingLabel="Preparing invitations…">Prepare for owner review</PendingSubmitButton>
    </form>
  </section>;
}
