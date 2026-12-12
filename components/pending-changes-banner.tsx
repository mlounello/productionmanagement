import Link from "next/link";
import type { PendingSummary } from "@/lib/production-book-pending-changes";

export function PendingChangesBanner({ projectId, summary }: { projectId: string; summary: PendingSummary | null }) {
  if (!summary || (!summary.changed.length && !summary.unannounced.length)) return null;
  const list = [...summary.changed.map(event => ({ ...event, why: event.status === "canceled" ? "canceled" : "changed" })),
    ...summary.unannounced.map(event => ({ ...event, why: "not announced yet" }))].slice(0, 5);
  return <section className="pending-banner" role="alert" aria-labelledby="pending-banner-title">
    <div>
      <h2 id="pending-banner-title">
        {summary.changed.length ? `${summary.changed.length} schedule change${summary.changed.length === 1 ? "" : "s"} not sent to participants yet` : "Published events participants haven’t been told about"}
      </h2>
      <p>Participants only see updates in their Book. Nothing is emailed until you send it.
        {summary.unannounced.length > 0 && summary.changed.length > 0 ? ` Also ${summary.unannounced.length} published event${summary.unannounced.length === 1 ? " has" : "s have"} never been announced.` : ""}</p>
      <ul>{list.map(event => <li key={event.id}><strong>{event.title}</strong> — {event.why}</li>)}</ul>
    </div>
    <Link className="button" href={`/projects/${projectId}/production-book/operations?tab=notices`}>Review and send</Link>
  </section>;
}
