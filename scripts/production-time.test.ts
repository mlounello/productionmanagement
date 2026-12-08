import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { easternDateTimeInput, parseEasternDateTime } from "../lib/production-time.ts";

test("Eastern wall times round-trip across standard and daylight time", () => {
  for (const [local, utc] of [
    ["2026-12-08T20:00", "2026-12-09T01:00:00.000Z"],
    ["2026-07-08T20:00", "2026-07-09T00:00:00.000Z"],
    ["2026-12-08T00:00", "2026-12-08T05:00:00.000Z"]
  ]) {
    assert.equal(parseEasternDateTime(local)?.toISOString(), utc);
    assert.equal(easternDateTimeInput(utc), local);
  }
});

test("Eastern input handles daylight-saving gaps and duplicated clock times", () => {
  assert.equal(parseEasternDateTime("2026-03-08T02:30"), null);
  assert.equal(parseEasternDateTime("2026-11-01T01:30")?.toISOString(), "2026-11-01T06:30:00.000Z");
  assert.equal(parseEasternDateTime("2026-11-01T01:30:00-04:00")?.toISOString(), "2026-11-01T05:30:00.000Z");
  assert.equal(parseEasternDateTime("2026-02-30T12:00"), null);
  assert.equal(easternDateTimeInput(null), "");
});
