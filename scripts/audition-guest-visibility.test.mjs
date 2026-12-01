import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../integrations/apps-script/google-groups-membership-check.gs", import.meta.url), "utf8");

function bridge(existing = false) {
  const calls = [];
  let visibility;
  const event = {
    setGuestsCanSeeGuests(value) { visibility = value; return this; },
    setGuestsCanInviteOthers(value) { assert.equal(value, false); return this; },
    setGuestsCanModify(value) { assert.equal(value, false); return this; },
    setTitle() { return this; }, setDescription() { return this; },
    setLocation() { return this; }, setTime() { return this; },
    getGuestList() { return []; }, getId() { return "calendar-event"; },
    addGuest() { calls.push(visibility); },
  };
  const calendar = {
    getEventById: () => existing ? event : null,
    getEvents: () => [],
    createEvent: () => event,
  };
  const doPost = runInNewContext(source + "\ndoPost", {
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => "test-secret" }) },
    CalendarApp: { getDefaultCalendar: () => calendar },
    ContentService: {
      MimeType: { JSON: "json" }, createTextOutput: (output) => ({ setMimeType: () => JSON.parse(output) })
    },
  });
  return { calls, visibility: () => visibility, request: (options) => doPost({
    postData: { contents: JSON.stringify({ secret: "test-secret", ...options }) },
  }) };
}

for (const existing of [false, true]) {
  for (const requested of [undefined, false, "true", true]) {
    test(`guest visibility is opt-in for ${existing ? "existing" : "new"} events: ${typeof requested} ${requested}`, () => {
      const scenario = bridge(existing);
      const result = scenario.request({ action: "upsert_calendar_event", eventId: existing ? "event" : undefined,
        guestEmails: ["test@example.com"], startsAt: "2026-12-01T22:00:00Z", endsAt: "2026-12-01T22:05:00Z",
        guestsCanSeeGuests: requested });
      assert.equal(result.ok, true);
      assert.equal(scenario.visibility(), requested === true);
      assert.equal(scenario.calls.length, 1);
      if (existing) assert.deepEqual(scenario.calls, [false]);
    });
  }
}

test("Calendar Bridge v4 advertises guest visibility without losing older capabilities", () => {
  assert.deepEqual(bridge().request({ action: "calendar_capabilities" }), {
    ok: true, bridgeVersion: 4, idempotentUpsert: true, calendarChangeReview: true, auditionGuestVisibility: true,
  });
});
