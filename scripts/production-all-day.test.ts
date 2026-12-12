import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error node test loader needs the extension
import { isAllDay, localDate, nextDay } from "../lib/production-all-day.ts";

const zone = "America/New_York";
test("midnight to 11:59 pm local is all day", () => assert.equal(isAllDay("2027-02-01T05:00:00Z", "2027-02-02T04:59:00Z", zone), true));
test("a normal event is not all day", () => assert.equal(isAllDay("2027-02-01T23:00:00Z", "2027-02-02T01:00:00Z", zone), false));
test("missing end is not all day", () => assert.equal(isAllDay("2027-02-01T05:00:00Z", null, zone), false));
test("local date uses the production zone", () => assert.equal(localDate("2027-02-01T03:00:00Z", zone), "2027-01-31"));
test("next day crosses a month end", () => assert.equal(nextDay("2027-01-31"), "2027-02-01"));
