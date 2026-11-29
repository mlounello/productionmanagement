import Link from "next/link";
import { z } from "zod";
import { CastingOfferTracker } from "@/components/casting-offer-tracker";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { SITE_URL } from "@/lib/config";
import type { CastingOffer } from "@/lib/casting-offers";
import { sanitizeRichText } from "@/lib/rich-text";
import { cancelCommunicationCampaignAction,sendCommunicationCampaignAction } from "@/app/projects/[projectId]/communications/actions";
import { ConfirmSubmitButton } from "@/components/confirm-submit-button";

export async function DirectorSendReview({projectId,owner,campaignId}:{
  projectId:string; owner:boolean; campaignId?:string;
}){
  if(!owner)return <section className="panel"><h3>Ready for production management</h3>
    <p>Prepared callback invitations and casting offers are available on this step for the owner to review and send. Your drafts do not send automatically.</p>
    <p className="muted">Tell the owner which round or group is ready. You can go back to keep working on another group.</p>
  </section>;
  const supabase=await createSupabaseServerClient();
  const base=`/projects/${projectId}/auditions/control?step=review`;
  const [campaigns,offers]=await Promise.all([
    supabase.from("communication_campaigns").select("id,name,status,recipient_count,created_at").eq("project_id",projectId).eq("message_type","audition_callback").in("status",["draft","partial","sending","sent"]).order("created_at",{ascending:false}).limit(20),
    supabase.from("casting_offers").select("id,draft_id,project_id,draft_revision,public_token,status,snapshot,expires_at,responded_at,released_at,onboarding_status,onboarding_error,email_job_id,delivery_status,delivery_error,sent_at,provider_message_id").eq("project_id",projectId).eq("status","prepared").order("created_at"),
  ]);
  const selected=campaigns.data?.find((row)=>row.id===campaignId)??(!campaignId?campaigns.data?.find((row)=>row.status!=="sent"):undefined);
  const recipients=selected&&z.string().uuid().safeParse(selected.id).success ? await supabase.from("communication_recipients")
    .select("id,display_name,to_email,subject,body,status,error_message").eq("campaign_id",selected.id).order("display_name").limit(500):null;
  return <div className="stacked-form">
    <section className="panel"><h3>Callback invitations</h3>
      {campaigns.error?<p role="alert">Callback drafts could not be loaded.</p>:!campaigns.data?.length?<p className="muted">No callback drafts yet. Prepare a batch from step 2.</p>:
        <ul className="director-campaign-list">{campaigns.data.map((row)=><li key={row.id}><Link aria-current={selected?.id===row.id?"true":undefined} href={`${base}&campaign=${row.id}`}>{row.name} · {row.recipient_count} recipient{row.recipient_count===1?"":"s"} · {row.status} · {new Date(row.created_at).toLocaleString("en-US",{dateStyle:"medium",timeStyle:"short",timeZone:"America/New_York"})} ET</Link></li>)}</ul>}
      {selected?<div className="stacked-form"><h4>Review exact email for each recipient</h4>
        {recipients?.error?<p role="alert">The recipient list could not be loaded.</p>:(recipients?.data??[]).map((recipient)=><details key={recipient.id} className="integration-panel">
          <summary><strong>{recipient.display_name}</strong> <span>{recipient.to_email} · {recipient.status}</span></summary>
          <p><strong>Subject:</strong> {recipient.subject}</p>
          <div className="rich-render" dangerouslySetInnerHTML={{__html:sanitizeRichText(recipient.body)}}/>
          {recipient.error_message?<p className="setup-warning">{recipient.error_message}</p>:null}
        </details>)}
        {selected.status!=="sent" && recipients?.data?.length===selected.recipient_count && selected.recipient_count>0?<form action={sendCommunicationCampaignAction} className="stacked-form">
          <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="campaignId" value={selected.id}/><input type="hidden" name="directorWorkflow" value="yes"/>
          <label className="check-row"><input type="checkbox" name="confirmSend" required/><span>I reviewed the recipients and their exact messages.</span></label>
          <PendingSubmitButton pendingLabel="Sending invitations…">{selected.status==="partial"?"Retry unsent callback invitations":"Send callback invitations"}</PendingSubmitButton>
        </form>:null}
        {selected.status==="draft"?<form action={cancelCommunicationCampaignAction} className="form-actions">
          <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="campaignId" value={selected.id}/><input type="hidden" name="directorWorkflow" value="yes"/>
          <ConfirmSubmitButton className="button secondary" message="Discard this unsent callback draft? Applicants will not be contacted.">Discard unsent draft</ConfirmSubmitButton>
        </form>:null}
      </div>:null}
    </section>
    {offers.error?<p className="setup-warning" role="alert">Prepared casting offers could not be loaded.</p>:
      <CastingOfferTracker projectId={projectId} offers={(offers.data??[]) as CastingOffer[]} siteUrl={SITE_URL} releaseEnabled={false} sendOnly/>}
  </div>;
}
