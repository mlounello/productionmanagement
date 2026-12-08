import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadBookAcknowledgment } from "@/lib/production-book-acknowledgment";
import { acknowledgeProductionItemAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {robots:{index:false,follow:false},referrer:"no-referrer"};

export default async function AcknowledgmentPage({params,searchParams}: {
  params:Promise<{token:string}>;searchParams:Promise<{error?:string}>;
}) {
  const {token} = await params;
  const query = await searchParams;
  const data = await loadBookAcknowledgment(token);
  if (!data) notFound();
  const {request,project,title} = data;
  const person = request.people as unknown as {full_name:string;preferred_name:string} | null;
  const when = new Intl.DateTimeFormat("en-US",{dateStyle:"medium",timeStyle:"short",timeZone:project.production_timezone});
  const complete = Boolean(request.acknowledged_at);
  return <div className="page public-form-page"><section className="panel">
    <p className="eyebrow">{project.title}</p><h1>{complete ? "Acknowledgment recorded" : "Please acknowledge"}</h1>
    <p><strong>{person?.preferred_name || person?.full_name}</strong></p><p>{title}</p>
    {!complete && request.due_at && <p className="muted">Requested by {when.format(new Date(request.due_at))}</p>}
    {!complete && query.error && <p role="alert" className="setup-warning">Could not record the response. Please try again.</p>}
    {complete ? <p>Recorded {when.format(new Date(request.acknowledged_at))}.</p>
      : <form action={acknowledgeProductionItemAction}><input type="hidden" name="token" value={token}/><button>I have read and acknowledge this update</button></form>}
  </section></div>;
}
