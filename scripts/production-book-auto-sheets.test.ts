import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error Node strips types at runtime; tsc cannot resolve a .ts extension.
import { runAutoCallSheets, autoSheetAudienceIds, sheetNeedsReview } from "../lib/production-book-auto-sheets-core.ts";

const due = { project_id: "p1", sheet_date: "2026-12-14" };
function deps(over: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const base = {
    enabled: true, emailDisabled: false, allowlist: [] as string[],
    due: async () => [due], claim: async () => { calls.push("claim"); return true; },
    release: async () => { calls.push("release"); }, existingPublishedSheet: async () => null,
    createPublishedSheet: async () => { calls.push("create"); return { id: "s1", revision: 1 }; },
    linkRun: async () => { calls.push("link"); }, queueEmails: async () => { calls.push("email"); return 3; },
  };
  return { calls, d: { ...base, ...over } };
}

test("does nothing unless explicitly enabled, and never when email is disabled", async () => {
  for (const [over, status] of [[{ enabled: false }, "disabled"], [{ emailDisabled: true }, "email-disabled"]] as const) {
    const { calls, d } = deps(over);
    assert.equal((await runAutoCallSheets(d)).status, status);
    assert.deepEqual(calls, []);
  }
});

test("creates one sheet and queues its emails", async () => {
  const { calls, d } = deps();
  const result = await runAutoCallSheets(d);
  assert.deepEqual(calls, ["claim", "create", "link", "email"]);
  assert.equal(result.status === "ran" && result.emailsQueued, 3);
});

test("a second runner that loses the claim creates and sends nothing", async () => {
  const { calls, d } = deps({ claim: async () => false });
  const result = await runAutoCallSheets(d);
  assert.deepEqual(calls, []);
  assert.equal(result.status === "ran" && result.skippedClaimed, 1);
});

test("a call sheet a manager already published suppresses the automatic one", async () => {
  const { calls, d } = deps({ existingPublishedSheet: async () => "manual-1" });
  const result = await runAutoCallSheets(d);
  assert.deepEqual(calls, ["claim", "link"]);
  assert.equal(result.status === "ran" && result.skippedExisting, 1);
});

test("productions outside the allowlist are never claimed", async () => {
  const { calls, d } = deps({ allowlist: ["other"] });
  const result = await runAutoCallSheets(d);
  assert.deepEqual(calls, []);
  assert.equal(result.status === "ran" && result.skippedAllowlist, 1);
});

test("a failure before the sheet exists releases the claim so a later run can retry", async () => {
  const { calls, d } = deps({ createPublishedSheet: async () => null });
  const result = await runAutoCallSheets(d);
  assert.deepEqual(calls, ["claim", "release"]);
  assert.equal(result.status === "ran" && result.failed, 1);
});

test("only active audiences that can see call sheets receive it", () => {
  assert.deepEqual(autoSheetAudienceIds([
    { id: "a", active: true, sections: ["schedule", "call-sheets"] },
    { id: "b", active: false, sections: ["call-sheets"] },
    { id: "c", active: true, sections: ["schedule"] },
    { id: "d", active: true, sections: null },
  ]), ["a"]);
});

test("a changed time, place, added or cancelled event flags the sheet for review; reordering does not", () => {
  const a = { id: "1", starts_at: "2026-12-14T23:00:00Z", ends_at: "2026-12-15T02:00:00Z", location: "Stage" };
  const b = { id: "2", starts_at: "2026-12-14T21:00:00Z", ends_at: null, location: "Studio" };
  assert.equal(sheetNeedsReview([a, b], [b, a]), false);
  assert.equal(sheetNeedsReview([a, b], [{ ...a, location: "Studio" }, b]), true);
  assert.equal(sheetNeedsReview([a, b], [a]), true);
  assert.equal(sheetNeedsReview([a], [a, b]), true);
  assert.equal(sheetNeedsReview(null, [a]), false);
});
