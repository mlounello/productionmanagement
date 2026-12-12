"use client";

import { useEffect } from "react";

// Asks the server to remember this browser for this person. The server only does so for a valid personal link.
export function RememberDevice({ token }: { token: string }) {
  useEffect(() => {
    fetch("/api/production-book/remember", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) }).catch(() => {});
  }, [token]);
  return null;
}
