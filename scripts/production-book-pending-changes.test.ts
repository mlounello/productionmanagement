import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error node test loader needs the extension
import { summarizePendingChanges } from "../lib/production-book-pending-changes.ts";

const now = Date.parse("2027-01-10T12:00:00Z");
const ev = (id: string, revision: number, startsAt = "2027-01-20T23:00:00Z") => ({ id, title: id, startsAt, status: "published" as const, revision });
const key = (id: string, revision: number, person = "p1") => `production-book-notice:event:${id}:${revision}:${person}`;

test("an event notified at its current revision is not flagged", () => {
  const out = summarizePendingChanges([ev("a", 2)], [key("a", 2)], now);
  assert.equal(out.changed.length + out.unannounced.length, 0);
});
test("a revision after the last notice is flagged as changed", () => {
  const out = summarizePendingChanges([ev("a", 3)], [key("a", 2), key("a", 1)], now);
  assert.equal(out.changed.length, 1); assert.equal(out.unannounced.length, 0);
});
test("never-notified published events are listed separately", () => {
  const out = summarizePendingChanges([ev("a", 1)], [key("zzz", 1), "something-else"], now);
  assert.equal(out.unannounced.length, 1); assert.equal(out.changed.length, 0);
});
test("past events are ignored", () => {
  assert.equal(summarizePendingChanges([ev("a", 5, "2027-01-01T00:00:00Z")], [], now).unannounced.length, 0);
});
