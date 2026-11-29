"use client";

import { useState } from "react";
import { PendingSubmitButton } from "@/components/pending-submit-button";

export function AuditionConfirmationSettings({
  projectId, calendarEnabled, confirmationEnabled, materialsEnabled, materialsUrl, action,
}: {
  projectId: string;
  calendarEnabled: boolean;
  confirmationEnabled: boolean;
  materialsEnabled: boolean;
  materialsUrl: string;
  action: (formData: FormData) => Promise<void>;
}) {
  const [includeMaterials, setIncludeMaterials] = useState(materialsEnabled);
  const [link, setLink] = useState(materialsUrl);
  return <form action={action} className="stacked-form">
    <input type="hidden" name="projectId" value={projectId} />
    <label className="checkbox-card">
      <input type="checkbox" name="confirmationEnabled" defaultChecked={confirmationEnabled && calendarEnabled} disabled={!calendarEnabled} />
      <span><strong>Send automatic audition confirmations</strong><small>Email new applicants through Siena Gmail after all of their booked slots sync to Google Calendar.</small></span>
    </label>
    <label className="checkbox-card">
      <input type="checkbox" name="materialsEnabled" checked={includeMaterials} onChange={(event) => setIncludeMaterials(event.target.checked)} />
      <span><strong>Include audition practice materials</strong><small>Show the link in the private confirmation email and on the applicant’s booking page.</small></span>
    </label>
    {includeMaterials ? <label className="field">
      <span>Practice materials link</span>
      <input type="url" name="materialsUrl" value={link} onChange={(event) => setLink(event.target.value)} required maxLength={2048} placeholder="https://drive.google.com/drive/folders/…" />
      <small>Use a link your applicants already have permission to open.</small>
    </label> : <input type="hidden" name="materialsUrl" value={link} />}
    {!calendarEnabled ? <p className="muted">Enable and save Google Calendar invitations above to turn on automatic email.</p> : null}
    <PendingSubmitButton pendingLabel="Saving…">Save audition confirmation settings</PendingSubmitButton>
  </form>;
}
