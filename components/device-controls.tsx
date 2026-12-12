"use client";

import { useEffect, useState } from "react";

type Choice = "yes" | "no" | null;
const storageKey = "pb_remember_choice";

// Remembering is the participant's choice. "Forget this device" also stops the page from asking again.
export function DeviceControls({ token, forget }: { token: string; forget: () => void | Promise<void> }) {
  const [choice, setChoice] = useState<Choice>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const saved = window.localStorage.getItem(storageKey);
    setChoice(saved === "yes" || saved === "no" ? saved : null);
    setReady(true);
  }, []);
  useEffect(() => {
    if (choice !== "yes") return;
    fetch("/api/production-book/remember", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) }).catch(() => {});
  }, [choice, token]);
  const pick = (value: "yes" | "no") => { window.localStorage.setItem(storageKey, value); setChoice(value); };
  if (!ready) return null;
  if (choice === null) return <div className="device-prompt" role="region" aria-label="Stay signed in">
    <p>Stay signed in on this device? You won’t need to enter your email again for about four months. Don’t choose this on a shared computer.</p>
    <div className="top-actions"><button type="button" onClick={() => pick("yes")}>Remember this device</button>
      <button type="button" className="secondary" onClick={() => pick("no")}>Not now</button></div></div>;
  if (choice === "yes") return <form action={forget} onSubmit={() => window.localStorage.setItem(storageKey, "no")}>
    <button className="link-button" type="submit">Forget this device</button></form>;
  return <button className="link-button" type="button" onClick={() => pick("yes")}>Remember this device</button>;
}
