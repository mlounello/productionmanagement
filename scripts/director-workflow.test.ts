import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's TypeScript loader requires explicit extensions.
import { canPoolDirectorReview,directorStep,directorSteps } from "../lib/director-workflow.ts";
// @ts-expect-error Node's TypeScript loader requires explicit extensions.
import { auditionRosterMatches } from "../lib/audition-roster.ts";

test("director steps are navigable and default to the first round",()=>{
  assert.deepEqual(directorSteps.map((step)=>step.id),["auditions","invitations","callbacks","offers","review"]);
  assert.equal(directorStep("callbacks"),"callbacks");
  assert.equal(directorStep("../communications"),"auditions");
});

test("an applicant in linked audition groups can be found in either group",()=>{
  const slots=[{id:"slot-a",groupId:"dance",startsAt:"2026-12-01T00:00:00Z",title:"Dance"},{id:"slot-b",groupId:"acting",startsAt:"2026-12-01T02:00:00Z",title:"Acting"}];
  assert.ok(auditionRosterMatches(slots,"","","dance"));
  assert.ok(auditionRosterMatches(slots,"","","acting"));
  assert.ok(!auditionRosterMatches(slots,"","slot-a","acting"));
});

test("intimacy-only reviewers do not appear in the shared directing notes",()=>{
  const privateRole={user_id:"private",reviewer_role:"intimacy_staff",active:true};
  assert.equal(canPoolDirectorReview("private","director",[privateRole]),false);
  assert.equal(canPoolDirectorReview("private","private",[privateRole]),true);
  assert.equal(canPoolDirectorReview("second-director","director",[privateRole]),true);
});
