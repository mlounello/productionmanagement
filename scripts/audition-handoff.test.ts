import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's TypeScript loader requires explicit extensions.
import { auditionRosterDate, auditionRosterFilters, auditionRosterMatches } from "../lib/audition-roster.ts";
// @ts-expect-error Node's TypeScript loader requires explicit extensions.
import { applicantPersonalMessageHtml } from "../lib/applicant-personal-message.ts";
// @ts-expect-error Node's TypeScript loader requires explicit extensions.
import { selectCommunicationCandidates, type CommunicationCandidate } from "../lib/communications-model.ts";

test("all roster slots participate in Eastern date and booking filters", () => {
  const dance = {id:"dance",startsAt:"2026-11-30T23:00:00Z",title:"Dance"};
  const acting = {id:"acting",startsAt:"2026-12-01T02:00:00Z",title:"Acting"};
  const later = {id:"later",startsAt:"2026-12-02T00:00:00Z",title:"Acting"};
  const easternDate=auditionRosterDate(dance.startsAt);
  assert.equal(auditionRosterDate(acting.startsAt),easternDate);
  assert.notEqual(auditionRosterDate(later.startsAt),easternDate);
  assert.equal(auditionRosterMatches([dance,acting],easternDate,"acting"),true);
  assert.equal(auditionRosterMatches([],"",""),true);
  assert.equal(auditionRosterMatches([dance,acting],easternDate,"later"),false);
  assert.deepEqual(auditionRosterFilters([acting,dance,acting]).slots,[dance,acting]);
});

test("personal messages preserve paragraph spacing and are never interpreted as markup or templates", () => {
  assert.equal(applicantPersonalMessageHtml("Great work, {{person_name}}.\nSee you there!\n\n<Director>"),
    "<p>Great work, {{person_name}}.<br />See you there!</p><p>&lt;Director&gt;</p>");
  assert.equal(applicantPersonalMessageHtml("   "),"");
});

test("callback composer targets explicit callback decisions, not every applicant or private reviewer recommendation", () => {
  const candidate: CommunicationCandidate = {personId:"a",email:"a@example.com",fullName:"Applicant",preferredName:"",roleName:"",roleGroup:"",assignmentStatus:"",auditionStatus:"",auditionSubmissionId:"abc"};
  const recommended = {...candidate, callbackRecommended:true};
  const independent = {...candidate,personId:"b",email:"b@example.com",auditionRecommendations:["callback"]};
  assert.deepEqual(selectCommunicationCandidates([recommended,independent],{mode:"callback_list"}),[recommended]);
});
