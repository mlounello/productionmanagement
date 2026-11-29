import { sanitizeRichText } from "@/lib/rich-text";
import type { OfferSnapshot } from "@/lib/casting-offers";

export function CastingOfferDocument({ snapshot }: { snapshot: OfferSnapshot }) {
  return <>
    <section className="panel"><h2>{snapshot.person_name}</h2><p>Offered role: <strong>{snapshot.role_name}</strong></p>
      {snapshot.role_description ? <p className="public-role-description">{snapshot.role_description}</p> : null}
      {snapshot.personal_message ? <p className="public-role-description">{snapshot.personal_message}</p> : null}
      {snapshot.coverage_type !== "none" ? <p>{snapshot.coverage_type === "swing" ? "Swing" : "Understudy"} covering {snapshot.covered_roles.join(", ")}</p> : null}
      <div className="rich-render" dangerouslySetInnerHTML={{ __html: sanitizeRichText(snapshot.introduction) }}/>
      <div className="rich-render" dangerouslySetInnerHTML={{ __html: sanitizeRichText(snapshot.actor_notes) }}/>
      {snapshot.additional_duties ? <><h3>Additional duties</h3><div className="rich-render" dangerouslySetInnerHTML={{ __html: sanitizeRichText(snapshot.additional_duties) }}/></> : null}
    </section>
  </>;
}
