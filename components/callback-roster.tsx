"use client";

import { useActionState, useState } from "react";
import { saveApplicantMessagesAction } from "@/app/projects/[projectId]/auditions/callbacks/actions";
import { AuditionRosterFilters } from "@/components/audition-roster-filters";
import { auditionRosterMatches, auditionRosterSlotLabel, type AuditionRosterSlot } from "@/lib/audition-roster";

export type CallbackRosterApplicant = {
  id: string; name: string; recommended: boolean; status: string; slot: AuditionRosterSlot | null;
  callbackNote: string; offerNote: string; noteRevision: string;
};

function MessageEditor({ projectId, applicant, showOfferNotes }: { projectId: string; applicant: CallbackRosterApplicant;showOfferNotes:boolean }) {
  const [result, save, saving] = useActionState(saveApplicantMessagesAction, {});
  const [callback, setCallback] = useState(applicant.callbackNote);
  const [offer, setOffer] = useState(applicant.offerNote);
  return <form action={save} className="stacked-form">
    <input type="hidden" name="projectId" value={projectId} />
    <input type="hidden" name="submissionId" value={applicant.id} />
    <input type="hidden" name="revision" value={result.revision ?? applicant.noteRevision} />
    <label className="field"><span>Personal callback message</span>
      <textarea name="callbackNote" rows={3} maxLength={2000} value={callback} onChange={(event)=>setCallback(event.target.value)} />
    </label>
    {showOfferNotes?<label className="field"><span>Personal casting offer message</span>
      <textarea name="offerNote" rows={3} maxLength={2000} value={offer} onChange={(event)=>setOffer(event.target.value)} />
    </label>:<input type="hidden" name="offerNote" value={offer}/>}
    <p className="muted">{showOfferNotes?"These messages are for this applicant only and are included when a new callback draft or casting offer is prepared.":"This note is added only to this applicant’s invitation when you prepare a new batch."} Saving does not send anything.</p>
    {result.error ? <p className="setup-warning" role="alert">{result.error}</p> : result.success ? <p className="setup-success" role="status">{result.success}</p> : null}
    <button type="submit" disabled={saving}>{saving ? "Saving…" : "Save draft messages"}</button>
  </form>;
}

export function CallbackRoster({ projectId, applicants, slots, showOfferNotes=true }: { projectId: string; applicants: CallbackRosterApplicant[]; slots: AuditionRosterSlot[]; showOfferNotes?:boolean }) {
  const [show, setShow] = useState("callbacks");
  const [query, setQuery] = useState("");
  const [date, setDate] = useState("");
  const [slotId, setSlotId] = useState("");
  const visible = applicants.filter((applicant) =>
    (show === "all" || applicant.recommended || applicant.status !== "Not invited")
    && applicant.name.toLowerCase().includes(query.trim().toLowerCase())
    && auditionRosterMatches(applicant.slot ? [applicant.slot] : [],date,slotId));
  return <section className="panel workspace-section">
    <div className="audition-room-toolbar">
      <label className="field"><span>Find applicant</span><input type="search" value={query} onChange={(event)=>setQuery(event.target.value)} /></label>
      <label className="field"><span>Roster</span><select value={show} onChange={(event)=>setShow(event.target.value)}><option value="callbacks">Callback list</option><option value="all">Full applicant roster</option></select></label>
      <AuditionRosterFilters slots={slots} date={date} slotId={slotId} setDate={setDate} setSlotId={setSlotId} eventName="Callback" />
    </div>
    <div className="stacked-form">
      {visible.map((applicant) => <details className="integration-panel" key={applicant.id}>
        <summary><strong>{applicant.name}</strong> <span>{applicant.status}{applicant.slot ? ` · ${auditionRosterSlotLabel(applicant.slot)}` : ""}</span></summary>
        <MessageEditor projectId={projectId} applicant={applicant} showOfferNotes={showOfferNotes} />
      </details>)}
      {!visible.length ? <p className="muted">No applicants match this view. Switch to Full applicant roster to draft a message for anyone.</p> : null}
    </div>
  </section>;
}
