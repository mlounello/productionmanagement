import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error node test loader needs the extension
import { scheduleOccurrences, occurrenceHasEvent } from "../lib/production-schedule-occurrences.ts";

const weekly = { id: "w1", label: "Monday rehearsal", recurrence_type: "weekly" as const, day_of_week: 1, event_date: null, starts_at: "18:00:00", ends_at: "22:00:00" };
const dated = { id: "d1", label: "Tech 1", recurrence_type: "date" as const, day_of_week: null, event_date: "2027-03-01", starts_at: "18:00:00", ends_at: "22:00:00", schedule_category: "tech" };

test("weekly windows expand across the range and skip blocked dates", () => {
  const out = scheduleOccurrences([weekly], { starts_on: "2027-02-01", ends_on: "2027-02-22", excluded_dates: ["2027-02-15"] });
  assert.deepEqual(out.map((o: { date: string }) => o.date), ["2027-02-01", "2027-02-08", "2027-02-22"]);
});
test("dated windows appear even without a rehearsal range; inactive ones do not", () => {
  const out = scheduleOccurrences([dated, { ...weekly, active: false }], null);
  assert.equal(out.length, 1);
  assert.equal(out[0].category, "tech");
});
test("output is sorted and times are trimmed", () => {
  const out = scheduleOccurrences([dated, weekly], { starts_on: "2027-02-22", ends_on: "2027-03-01" });
  assert.deepEqual(out.map((o: { date: string }) => o.date), ["2027-02-22", "2027-03-01", "2027-03-01"]);
  assert.equal(out[0].start, "18:00");
});
test("matching an existing event uses local date and start time", () => {
  const [occ] = scheduleOccurrences([dated], null);
  assert.equal(occurrenceHasEvent(occ, ["2027-03-01T18:00:00"]), true);
  assert.equal(occurrenceHasEvent(occ, ["2027-03-01T19:00"]), false);
});
