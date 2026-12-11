"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { respondToCastingOfferAction } from "@/app/casting-offer/[token]/actions";
import { anticipatedCreditHelp, type OfferSnapshot } from "@/lib/casting-offers";
import { ProductionDisplayNameFields } from "@/components/production-display-name-fields";
import { ConflictResponseEditor } from "@/components/conflict-response-editor";
import { sanitizeRichText } from "@/lib/rich-text";
import { reviewableAuditionConflicts } from "@/lib/rehearsal-conflicts";

export function CastingOfferResponse({ token, snapshot, initialFirst, initialLast }: { token: string; snapshot: OfferSnapshot; initialFirst?:string; initialLast?:string }) {
  const [decision, setDecision] = useState("accepted");
  const [message, setMessage] = useState<{ error?: string; success?: string }>({});
  const [pending, startTransition] = useTransition();
  const messageRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const carried = useMemo(() => reviewableAuditionConflicts(snapshot.conflict_prefill ?? {},snapshot.conflict_windows ?? [],snapshot.conflict_calendar ?? null),[snapshot]);
  const hasCarried = Boolean(carried.responses.length || carried.oneOffs.length || carried.generalNotes);
  useEffect(() => {
    if (!message.error && !message.success) return;
    messageRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    messageRef.current?.focus({ preventScroll: true });
  }, [message]);
  return <form className="panel stacked-form" action={(data) => startTransition(async () => {
    setMessage({});
    try { const result = await respondToCastingOfferAction(data); setMessage(result); if (result.success) router.refresh(); }
    catch { setMessage({ error: "We could not confirm your response. Your entries remain here. Reload to check whether it was saved before trying again." }); }
  })}>
    <h2>Your response</h2>
    <div ref={messageRef} tabIndex={-1}>
      {message.error ? <p role="alert" className="setup-warning"><strong>Your response was not submitted.</strong><br/>{message.error}</p> : null}
      {message.success ? <p role="status" className="setup-success">{message.success}</p> : null}
    </div>
    <fieldset disabled={pending} className="casting-fieldset"><input type="hidden" name="token" value={token}/>
      <label className="field"><span>Decision</span><select name="decision" value={decision} onChange={(event) => setDecision(event.target.value)}><option value="accepted">I accept this offer</option><option value="declined">I decline this offer</option><option value="discussion">I need to discuss this offer</option></select></label>
      {decision === "accepted" ? <>
        {hasCarried?<p className="setup-success">Your audition conflicts are filled in where they still match the schedule. Review them, answer any new or changed dates, and make final edits before accepting.</p>:null}
        {snapshot.conflict_windows?.length ? <ConflictResponseEditor windows={snapshot.conflict_windows} calendar={snapshot.conflict_calendar} initialAnswers={carried.responses} initialOneOff={carried.oneOffs} agreementSections={snapshot.sections}/> : snapshot.sections.map((section)=><section className="commitment-agreement" key={section.key}><h3>{section.title}</h3><div className="rich-render" dangerouslySetInnerHTML={{__html:sanitizeRichText(section.body)}}/>{section.requires_response?<label className="check-row agreement-check"><input type="checkbox" name={`ack_${section.key}`} required/><span className="rich-render" dangerouslySetInnerHTML={{__html:sanitizeRichText(section.acknowledgement)}}/></label>:null}</section>)}
        <label className="field"><span>{snapshot.conflict_windows?.length ? "Additional conflict notes" : "Rehearsal conflicts"}</span><textarea name="conflicts" maxLength={6000} rows={4} defaultValue={carried.generalNotes}/><small>{snapshot.conflict_windows?.length ? "Add context that does not fit one schedule item." : "You can disclose rehearsal conflicts while accepting. Production management will review them."}</small></label>
        <label className="field"><span>How many credits do you currently expect to register for?</span><select name="creditChoice" required defaultValue=""><option value="">Choose your anticipated credits</option>{snapshot.credit_options.map((choice) => <option key={choice}>{choice}</option>)}</select><small>{anticipatedCreditHelp}</small></label>
        <ProductionDisplayNameFields initialFirst={initialFirst} initialLast={initialLast}/><label className="check-row"><input type="checkbox" name="electronicSignature" required/><span>By typing my legal name below, I electronically sign this agreement.</span></label>
      </> : null}
      <label className="field"><span>{decision==="accepted" ? "Legal name for this agreement" : "Name for this response"}</span><input name="typedName" required minLength={2} maxLength={180}/>{decision==="accepted" && <small>Your typed signature is kept with the agreement.</small>}</label>
      <label className="field"><span>Questions or comments</span><textarea name="comments" maxLength={6000} rows={4}/></label>
      <button type="submit">{pending ? "Saving your response…" : "Submit response"}</button>
      {pending ? <p role="status" aria-live="polite" className="muted">Please keep this page open while your response is checked and saved.</p> : null}
    </fieldset>
  </form>;
}
