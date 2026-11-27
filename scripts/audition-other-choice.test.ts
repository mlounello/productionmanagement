import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { AUDITION_OTHER_DETAILS, auditionAnswerWithOther, auditionOtherDetail, auditionOtherInputName, isAuditionOtherField } from "../lib/audition-other-choice.ts";

test("only choice fields with an explicit Other option get a textbox", () => {
  assert.equal(isAuditionOtherField("single_choice", ["Yes", "Other"]), true);
  assert.equal(isAuditionOtherField("multiple_choice", ["Lighting", " other "]), true);
  assert.equal(isAuditionOtherField("multiple_choice", ["Other role"]), false);
  assert.equal(isAuditionOtherField("acknowledgement", ["Other"]), false);
  assert.equal(auditionOtherInputName("source"), "$other:source");
});

test("unselected options and blank details do not save a write-in", () => {
  assert.equal(auditionOtherDetail("Yes", "Old text"), "");
  assert.equal(auditionOtherDetail(["Lighting"], "Old text"), "");
  assert.equal(auditionOtherDetail("Other", "   "), "");
  assert.equal(auditionOtherDetail(["Lighting", "Other"], " Scenic painting "), "Scenic painting");
});

test("review and packet formatting keep the original answer and legacy submissions", () => {
  const answers = { source: "Other", roles: ["Lighting", "Other"], [AUDITION_OTHER_DETAILS]: {
    source: "A workshop", roles: "Scenic painting"
  } };
  assert.equal(auditionAnswerWithOther(answers, "source"), "Other: A workshop");
  assert.deepEqual(auditionAnswerWithOther(answers, "roles"), ["Lighting", "Other: Scenic painting"]);
  assert.equal(answers.source, "Other");
  assert.equal(auditionAnswerWithOther({ source: "Other" }, "source"), "Other");
});
