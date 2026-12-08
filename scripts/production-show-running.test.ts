import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { captureReportAttendance } from "../lib/production-attendance.ts";
// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { showStepsForEvent } from "../lib/production-show-running.ts";

test("an event includes sorted master entries and its own active entries only", () => {
  const steps = [
    { calendar_item_id: null, phase: "show", position: 20, title: "LX 20", active: true },
    { calendar_item_id: "opening", phase: "show", position: 10, title: "LX 10", active: true },
    { calendar_item_id: "matinee", phase: "show", position: 30, title: "LX 30", active: true },
    { calendar_item_id: null, phase: "preset", position: 20, title: "Preset Props", active: true },
    { calendar_item_id: null, phase: "preset", position: 10, title: "Archived task", active: false },
  ] as const;
  assert.deepEqual(showStepsForEvent([...steps], "opening").map(step => step.title), ["Preset Props", "LX 10", "LX 20"]);
  assert.deepEqual(showStepsForEvent([...steps], null).map(step => step.title), ["Preset Props", "LX 20"]);
});

test("rehearsal report attendance copies marked names and stays independent of the sign-in list", () => {
  const marks = [
    { name: "Zora", status: "late" },
    { name: "Bea", status: "unmarked" },
    { name: "Ada", status: "released_early" },
  ];
  const eventId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const capturedAt = "2026-12-07T00:00:00.000Z";
  const captured = captureReportAttendance(eventId, capturedAt, marks);
  marks[0].status = "present";
  assert.deepEqual(captured.data, {
    eventId, capturedAt,
    entries: [{ name: "Ada", status: "released_early" }, { name: "Zora", status: "late" }],
  });
  assert.equal(captureReportAttendance(eventId, capturedAt, [{ status: "late" }]).success, false);
  assert.equal(captureReportAttendance(eventId, capturedAt, [{ name: "Bea", status: "unmarked" }]).success, false);
});
