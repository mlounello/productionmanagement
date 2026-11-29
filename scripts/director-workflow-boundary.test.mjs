import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url),"utf8");

test("the production owner is checked on send, not inferred from a button or project role",()=>{
  const comms=read("app/projects/[projectId]/communications/actions.ts");
  const send=comms.slice(comms.indexOf("export async function sendCommunicationCampaignAction"),comms.indexOf("export async function cancelCommunicationCampaignAction"));
  assert.match(send,/audition_callback[\s\S]+?role!=="owner"/);
  assert.ok(send.indexOf('role!=="owner"')<send.indexOf("sendHtmlEmailBatch("));
  assert.match(send,/is\("cancelled_at",null\)/);
  const casting=read("app/projects/[projectId]/casting/actions.ts");
  const sendOffer=casting.slice(casting.indexOf("export async function sendCastingOffersAction"),casting.indexOf("export async function releaseCastingOffersAction"));
  assert.ok(sendOffer.includes('ownerRole!=="owner"'));
  assert.ok(sendOffer.indexOf('ownerRole!=="owner"')<sendOffer.indexOf("queueHtmlEmail("));
});

test("review saving keeps per-reviewer, per-round notes and does not trigger delivery",()=>{
  const auditions=read("app/projects/[projectId]/auditions/actions.ts");
  const save=auditions.slice(auditions.indexOf("export async function saveAuditionReviewAction"),auditions.indexOf("export async function archiveAuditionApplicantAction"));
  assert.match(save,/submission_id: submissionId, reviewer_user_id: user.id/);
  assert.match(save,/callback_notes:notes,callback_recommendation:recommendation/);
  assert.doesNotMatch(save,/sendHtmlEmail|queueHtmlEmail|beginAssignmentOnboarding/);
});

test("callback and offer preparation do not use delivery primitives",()=>{
  const comms=read("app/projects/[projectId]/communications/actions.ts");
  const draft=comms.slice(comms.indexOf("export async function createCommunicationDraftAction"),comms.indexOf("export async function sendCommunicationTestAction"));
  assert.match(draft,/Prepare|Draft created/i);
  assert.doesNotMatch(draft,/sendHtmlEmail|queueHtmlEmail/);
  const casting=read("app/projects/[projectId]/casting/actions.ts");
  const prepare=casting.slice(casting.indexOf("export async function prepareCastingOfferAction"),casting.indexOf("export async function sendCastingOffersAction"));
  assert.match(prepare,/prepare_casting_offer/);
  assert.doesNotMatch(prepare,/sendHtmlEmail|queueHtmlEmail/);
});
