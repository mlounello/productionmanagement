"use client";

import { useActionState } from "react";
import Image from "next/image";
import { createAccessLinkAction, type AccessLinkActionState } from "@/app/projects/[projectId]/production-book/actions";

export function ProductionBookAccessLinkForm({ projectId, audiences, people }: { projectId: string; audiences: Array<{id:string;name:string}>; people: Array<{id:string;full_name:string}> }) {
  const [state, action, pending] = useActionState(createAccessLinkAction, {} as AccessLinkActionState);
  return <form action={action} className="stacked-form">
    <input type="hidden" name="projectId" value={projectId}/>
    <div className="form-row"><label className="field"><span>Label</span><input name="label" required placeholder="Cast Production Book"/></label><label className="field"><span>Scope</span><select name="scopeType" defaultValue="general"><option value="general">General production</option><option value="audience">Audience</option><option value="person">Individual Production Book</option><option value="calendar">Individual calendar feed</option></select></label></div>
    <div className="form-row"><label className="field"><span>Audience (for audience links)</span><select name="audienceId" defaultValue=""><option value="">Select audience</option>{audiences.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label><label className="field"><span>Participant (for individual links)</span><select name="personId" defaultValue=""><option value="">Select participant</option>{people.map(p=><option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label></div>
    <label className="field"><span>Optional expiration</span><input type="datetime-local" name="expiresAt"/></label>
    <button disabled={pending} type="submit">{pending ? "Creating…" : "Create secure link"}</button>
    {state.error?<p className="setup-warning" role="alert">{state.error}</p>:null}
    {state.url?<div className="secure-link-result" role="status"><strong>Copy this link now.</strong><p>For security, the credential is shown only once. A QR code grants the same access as its link.</p><input aria-label="Production Book link" readOnly value={state.url} onFocus={e=>e.currentTarget.select()}/>
      {state.qr && <div><Image unoptimized src={state.qr} alt="QR code for this access link" width={144} height={144}/><p><a className="button secondary" href={state.qr} download="production-book-qr.png">Download QR code</a></p></div>}
    </div>:null}
  </form>;
}
