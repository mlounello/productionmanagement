"use client";

import { useId, useRef, useState } from "react";
import { PendingSubmitButton } from "@/components/pending-submit-button";

export type AuditionRescheduleSlot = {
  id: string; title: string; when: string; location: string; available: number; capacity: number;
};
export type AuditionRescheduleField = {
  key: string; label: string; current: AuditionRescheduleSlot; options: AuditionRescheduleSlot[];
};

export function AuditionRescheduleDialog({ projectId, submissionId, name, fields, canOverride, action }: {
  projectId: string; submissionId: string; name: string; fields: AuditionRescheduleField[];
  canOverride: boolean; action: (data: FormData) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [override, setOverride] = useState(false);
  const hasSelection = fields.some((field) => field.options.some((slot) => slot.id === selected[field.key]));
  return <>
    <button type="button" className="button secondary compact-button" onClick={() => dialog.current?.showModal()}>Reschedule Audition</button>
    <dialog ref={dialog} aria-labelledby={titleId} className="panel audition-reschedule-dialog" onClose={() => { setSelected({}); setOverride(false); }}>
      <form action={action} className="stacked-form">
        <input type="hidden" name="projectId" value={projectId}/>
        <input type="hidden" name="submissionId" value={submissionId}/>
        <header><p className="eyebrow">Audition booking</p><h2 id={titleId}>Reschedule {name}</h2><p className="muted">The submitted form and files stay with this registration. If two bookings are linked, change both here when needed.</p></header>
        {!fields.some((field) => field.options.length) ? <p role="status">No other upcoming, open audition slots are available in the matching categories.</p> : null}
        {canOverride ? <label className="checkbox-card"><input type="checkbox" name="confirmCapacityOverride" checked={override} onChange={(event) => {
          setOverride(event.target.checked);
          if (!event.target.checked) setSelected((current) => Object.fromEntries(Object.entries(current).filter(([key, id]) =>
            fields.find((field) => field.key === key)?.options.some((slot) => slot.id === id && slot.available > 0))));
        }}/><span>I authorize booking into a full destination if needed. The capacity limit itself will not change.</span></label> : null}
        {fields.map(({ key, label, current, options }) => {
          const destination=options.find((slot)=>slot.id===selected[key]);
          return <fieldset className="integration-panel" key={key}>
            <legend>{label}</legend>
            <p><strong>Current:</strong> {current.title} · {current.when} · {current.location || "Location TBD"}</p>
            <input type="hidden" name={`current:${key}`} value={current.id}/>
            <label className="field"><span>Destination session and time</span><select name={`destination:${key}`} value={selected[key]??""} onChange={(event) => setSelected({ ...selected, [key]: event.target.value })}>
              <option value="">Keep current booking</option>
              {options.map((slot) => <option key={slot.id} value={slot.id} disabled={slot.available<=0&&!override}>
                {slot.when} · {slot.title} · {slot.available>0?`${slot.available} of ${slot.capacity} open`:"Full"}
              </option>)}
            </select></label>
            {destination ? <p role="status"><strong>New location:</strong> {destination.location||"Location TBD"}. {destination.available<=0?"Capacity override required.":`${destination.available} of ${destination.capacity} places open.`}</p> : null}
          </fieldset>;
        })}
        <label className="field"><span>Administrative reason (optional)</span><textarea name="reason" rows={2} maxLength={1000}/></label>
        <label className="checkbox-card"><input type="checkbox" name="notifyParticipant" defaultChecked/><span>Notify participant by email <small>Google Calendar may still send its own invitation updates if email is unchecked.</small></span></label>
        <div className="form-actions"><button type="button" className="button secondary" onClick={() => dialog.current?.close()}>Cancel</button>
          <PendingSubmitButton pendingLabel="Rescheduling…" disabled={!hasSelection}>Confirm reschedule</PendingSubmitButton></div>
      </form>
    </dialog>
  </>;
}
