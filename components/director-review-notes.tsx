import { saveAuditionReviewAction } from "@/app/projects/[projectId]/auditions/actions";
import { PendingSubmitButton } from "@/components/pending-submit-button";

export type DirectorReview = { reviewer:string; own:boolean; notes:string; recommendation:string; callbackNotes:string; callbackRecommendation:string };
const decisions = [["","No recommendation"],["callback","Callback"],["consider","Consider"],["cast","Cast"],["not_cast","Do not cast"],["discuss","Needs discussion"]];
const label = (value:string)=>decisions.find(([key])=>key===value)?.[1]??"No recommendation";

export function DirectorReviewNotes({projectId,submissionId,reviews,round}:{
  projectId:string; submissionId:string; reviews:DirectorReview[]; round:"auditions"|"callbacks";
}){
  const mine=reviews.find((review)=>review.own);
  const callback=round==="callbacks";
  const notesFor=(review:DirectorReview)=>callback?review.callbackNotes:review.notes;
  const recommendationFor=(review:DirectorReview)=>callback?review.callbackRecommendation:review.recommendation;
  const others=reviews.filter((review)=>!review.own&&(notesFor(review)||recommendationFor(review)));
  return <div className="director-review-layout">
    <form action={saveAuditionReviewAction} className="stacked-form">
      <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="submissionId" value={submissionId}/>
      <input type="hidden" name="directorWorkflow" value="yes"/><input type="hidden" name="reviewStage" value={round}/>
      <h4>Your {callback?"callback":"audition"} review</h4>
      <label className="field"><span>Your recommendation</span><select name="recommendation" defaultValue={mine?recommendationFor(mine):""}>{decisions.map(([value,title])=><option key={value} value={value}>{title}</option>)}</select></label>
      <label className="field"><span>Your notes</span><textarea name="reviewNotes" defaultValue={mine?notesFor(mine):""} rows={4} maxLength={10000}/></label>
      <p className="muted">Your review is shared with authorized staff. It doesn’t change the team decision or send a message.</p>
      <PendingSubmitButton pendingLabel="Saving review…">Save my review</PendingSubmitButton>
    </form>
    <div className="director-team-notes">
      <h4>Other reviewers</h4>
      {others.length?others.map((review,index)=><article key={index}><strong>{review.reviewer}</strong><span> · {label(recommendationFor(review))}</span><p>{notesFor(review)||"No written notes."}</p></article>):<p className="muted">No other reviews for this round yet.</p>}
      {callback&&reviews.some((review)=>review.notes||review.recommendation)?<details><summary>First-round reviews</summary>{reviews.filter((review)=>review.notes||review.recommendation).map((review,index)=><article key={index}><strong>{review.own?"You":review.reviewer}</strong><span> · {label(review.recommendation)}</span><p>{review.notes||"No written notes."}</p></article>)}</details>:null}
    </div>
  </div>;
}
