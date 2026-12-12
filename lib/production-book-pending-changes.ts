// Which published events have changed since participants were last emailed about them.
// Sending stays manual; this only decides what to flag.

export type PendingEvent = { id: string; title: string; startsAt: string; status: "published" | "canceled"; revision: number };
export type PendingSummary = { changed: PendingEvent[]; unannounced: PendingEvent[] };

// jobKeys are idempotency keys like "production-book-notice:event:<eventId>:<revision>:<personId>".
export function summarizePendingChanges(events: PendingEvent[], jobKeys: string[], now = Date.now()): PendingSummary {
  const notified = new Map<string, number>();
  for (const key of jobKeys) {
    const parts = key.split(":");
    // ["production-book-notice","event",id,revision,person]
    if (parts[0] !== "production-book-notice" || parts[1] !== "event") continue;
    const revision = Number(parts[3]);
    if (Number.isFinite(revision)) notified.set(parts[2], Math.max(notified.get(parts[2]) ?? 0, revision));
  }
  const cutoff = now - 24 * 60 * 60 * 1000; // ignore events that are already over
  const changed: PendingEvent[] = [], unannounced: PendingEvent[] = [];
  for (const event of events) {
    if (Date.parse(event.startsAt) < cutoff) continue;
    const last = notified.get(event.id);
    if (last === undefined) unannounced.push(event);
    else if (last < event.revision) changed.push(event);
  }
  const byTime = (a: PendingEvent, b: PendingEvent) => a.startsAt.localeCompare(b.startsAt);
  return { changed: changed.sort(byTime), unannounced: unannounced.sort(byTime) };
}
