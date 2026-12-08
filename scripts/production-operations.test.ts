import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { eventDates, primaryCalls, productionDateTime } from "../lib/production-operations.ts";

test("weekly occurrences use local dates across daylight saving", () => {
  assert.deepEqual(eventDates("2027-03-07","weekly",3),["2027-03-07","2027-03-14","2027-03-21"]);
  assert.equal(productionDateTime("2027-03-07T23:00:00Z","America/New_York"),"2027-03-07T18:00");
  assert.equal(productionDateTime("2027-03-14T22:00:00Z","America/New_York"),"2027-03-14T18:00");
});

test("an individual call overrides groups and overlapping groups use the earliest report time", () => {
  const calls = [
    {id:"a",calendar_item_id:"performance",target_type:"department",call_at:"2027-01-10T22:00:00Z"},
    {id:"b",calendar_item_id:"performance",target_type:"person",call_at:"2027-01-10T22:30:00Z"},
    {id:"c",calendar_item_id:"rehearsal",target_type:"production",call_at:"2027-01-09T23:00:00Z"},
    {id:"d",calendar_item_id:"rehearsal",target_type:"audience",call_at:"2027-01-09T22:45:00Z"},
  ];
  assert.deepEqual(primaryCalls(calls).map(call=>call.id),["d","b"]);
});
