import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { performanceTimingTotals, productionReportFields } from "../lib/production-report-fields.ts";

const performance = { type: "performance", substitutions: "", technicalExceptions: "", houseNotes: "", handoff: "" };

test("performance timing separates playing time and intermission, including midnight", () => {
  const report = productionReportFields.parse({
    ...performance, houseCount: 0, houseCapacity: 120,
    timings: [
      { label: "Act I", kind: "act", up: "23:00", down: "23:45" },
      { label: "Intermission", kind: "intermission", up: "23:45", down: "00:05" },
      { label: "Act II", kind: "act", up: "00:05", down: "00:40" },
    ],
  });
  assert.equal(report.type, "performance");
  assert.deepEqual(performanceTimingTotals(report.timings), { running: 80, intermission: 20, total: 100 });
});

test("performance report accepts omitted timings and rejects inconsistent house counts or overlaps", () => {
  assert.equal(productionReportFields.safeParse({ ...performance, timings: [] }).success, true);
  assert.equal(productionReportFields.safeParse({ ...performance, houseCount: 121, houseCapacity: 120, timings: [] }).success, false);
  assert.equal(productionReportFields.safeParse({
    ...performance,
    timings: [
      { label: "Act I", kind: "act", up: "19:30", down: "20:15" },
      { label: "Intermission", kind: "intermission", up: "20:10", down: "20:25" },
    ],
  }).success, false);
});
