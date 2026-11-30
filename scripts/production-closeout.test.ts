import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's TypeScript loader requires explicit extensions.
import { isArchivedProduction, projectEmailCanSend, projectOperationsEnabled } from "../lib/project-lifecycle.ts";

test("completed and archived productions aren't operational; reopened projects stay paused", () => {
  assert.equal(isArchivedProduction({ status: "completed" }), true);
  assert.equal(isArchivedProduction({ status: "archived" }), true);
  assert.equal(isArchivedProduction({ status: "active", operations_suspended: true }), false);
  assert.equal(projectOperationsEnabled({ status: "active", operations_suspended: true }), false);
  assert.equal(projectOperationsEnabled({ status: "archived", operations_suspended: false }), false);
  assert.equal(projectOperationsEnabled(null), false);
  assert.equal(projectOperationsEnabled({ status: "planning", operations_suspended: false }), true);
});

test("resuming does not restart old email", () => {
  const project = { status: "active", operations_suspended: false, closed_at: "2026-11-29T07:30:00Z" };
  assert.equal(projectEmailCanSend(project, "2026-11-29T07:29:00Z"), false);
  assert.equal(projectEmailCanSend(project, "2026-11-29T07:30:00Z"), false);
  assert.equal(projectEmailCanSend(project, "2026-11-29T07:31:00Z"), true);
});
