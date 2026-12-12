import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error Node strips types at runtime; tsc cannot resolve a .ts extension.
import { reportedConflicts, needsConflictAcknowledgement } from "../lib/production-call-review.ts";

const toLocal = (iso: string) => iso.slice(0, 16);
const review = (over: Record<string, unknown> = {}) => ({
  roster: [
    { person_id: "a", full_name: "Ana", call_at: "2026-12-14T18:00:00", ends_at: "2026-12-14T21:00:00" },
    { person_id: "b", full_name: "Ben", call_at: "2026-12-14T18:00:00", ends_at: "2026-12-14T21:00:00" },
  ],
  overlaps: [],
  availability: [{
    person_id: "a",
    windows: [{ id: "w1", recurrence_type: "date", event_date: "2026-12-14", day_of_week: null, starts_at: "17:00", ends_at: "22:00" }],
    answers: [{ window_id: "w1", availability: "unavailable", unavailable: [] }], one_off: [],
  }],
  calendar: null, ...over,
}) as never;

test("a person whose reported unavailability overlaps their call is listed, others are not", () => {
  const result = reportedConflicts(review(), toLocal);
  assert.deepEqual(result.map((c: { name: string }) => c.name), ["Ana"]);
  assert.match(result[0].reasons[0], /Reported unavailable/);
});

test("an overlapping call elsewhere is a conflict even with no availability response", () => {
  const result = reportedConflicts(review({ overlaps: [{ person_id: "b", event_id: "e2", title: "Fight call", call_at: "2026-12-14T19:00:00" }] }), toLocal);
  assert.deepEqual(result.map((c: { name: string }) => c.name).sort(), ["Ana", "Ben"]);
  assert.match(result.find((c: { name: string }) => c.name === "Ben")!.reasons[0], /Fight call/);
});

test("no conflicts means an empty list", () => {
  assert.deepEqual(reportedConflicts(review({ availability: [] }), toLocal), []);
});

test("only publishing a draft with unreviewed conflicts needs the tick", () => {
  const base = { wasPublished: false, publishing: true, conflictCount: 2, acknowledged: false };
  assert.equal(needsConflictAcknowledgement(base), true);
  assert.equal(needsConflictAcknowledgement({ ...base, acknowledged: true }), false);
  assert.equal(needsConflictAcknowledgement({ ...base, conflictCount: 0 }), false);
  assert.equal(needsConflictAcknowledgement({ ...base, wasPublished: true }), false);
  assert.equal(needsConflictAcknowledgement({ ...base, publishing: false }), false);
});
