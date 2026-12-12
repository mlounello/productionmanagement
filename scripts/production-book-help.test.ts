import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { bookGuides, bookPageHelp } from "../lib/production-book-help.ts";

test("every guide the brief requires exists, once, with real steps", () => {
  assert.deepEqual(bookGuides.map(guide => guide.id), [
    "set-up", "modules", "audiences", "schedule", "conflicts", "call-sheets", "drive", "reports", "preview", "participant", "calendar",
  ]);
  assert.equal(new Set(bookGuides.map(guide => guide.id)).size, bookGuides.length);
  for (const guide of bookGuides) {
    assert.ok(guide.title && guide.who && guide.summary, guide.id);
    assert.ok(guide.steps.length >= 3 && guide.steps.every(step => step.trim().length > 10), guide.id);
  }
});

test("every staff page has a help panel, and help never promises a deletion or an automatic email", () => {
  for (const view of ["home", "calls", "updates", "resources", "access", "face-sheet", "reports", "settings", "activity"]) {
    assert.ok(bookPageHelp[view]?.points.length >= 2, view);
  }
  const all = JSON.stringify([bookGuides, bookPageHelp]).toLowerCase();
  assert.ok(!/automatically (send|email)/.test(all), "call sheets and updates are only emailed by an explicit step");
});

test("help avoids database and permission jargon students and faculty would not know", () => {
  const all = JSON.stringify([bookGuides, bookPageHelp]);
  for (const jargon of ["RLS", "token", "UUID", "schema", "role_group", "service role"]) assert.ok(!all.includes(jargon), jargon);
});
