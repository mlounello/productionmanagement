import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error node test loader needs the extension
import { summarizeDay } from "../lib/production-day-status.ts";

const s = (...statuses: string[]) => statuses.map(status => ({ status })) as never;
test("everyone free is green", () => assert.equal(summarizeDay(s("fully_available", "fully_available")).tone, "green"));
test("any conflict is gold and counted", () => {
  const out = summarizeDay(s("fully_available", "unavailable", "partially_available"));
  assert.equal(out.tone, "gold"); assert.equal(out.conflicts, 2);
});
test("nobody free is red", () => assert.equal(summarizeDay(s("unavailable", "unavailable")).tone, "red"));
test("no answers is neutral and unanswered people are noted, not counted as conflicts", () => {
  assert.equal(summarizeDay(s("missing", "missing")).tone, "none");
  const out = summarizeDay(s("fully_available", "missing"));
  assert.equal(out.tone, "green"); assert.match(out.label, /1 not answered/);
});
