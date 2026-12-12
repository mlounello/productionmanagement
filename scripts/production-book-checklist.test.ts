import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { bookChecklist } from "../lib/production-book-checklist.ts";

const done = {
  acceptedPeople: 12, hasOverview: true, hasContactEmail: true, publishedEvents: 5, draftEvents: 0,
  publishedEventsWithoutCalls: 0, activeAccessLinks: 3, participantsWithoutConfirmedName: 0, groupsWithoutAudience: [],
};

test("a fully set-up Book has nothing outstanding", () => {
  assert.ok(bookChecklist(done).every(item => item.done));
});

test("a brand-new Book leads with people and never reports a missing report time", () => {
  const items = bookChecklist({ ...done, acceptedPeople: 0, hasOverview: false, publishedEvents: 0, activeAccessLinks: 0 });
  assert.equal(items[0].id, "people");
  assert.equal(items[0].done, false);
  assert.ok(!items.some(item => item.id === "calls"), "report-time step only appears once something is published");
});

test("drafts are explained as invisible rather than counted as published", () => {
  const events = bookChecklist({ ...done, publishedEvents: 0, draftEvents: 2 }).find(item => item.id === "events")!;
  assert.equal(events.done, false);
  assert.match(events.detail, /2 events are saved as drafts/);
});

test("missing report times, audiences and names each produce a specific, singular/plural-correct item", () => {
  const items = bookChecklist({ ...done, publishedEventsWithoutCalls: 1, groupsWithoutAudience: ["Music Band", "Front Of House"], participantsWithoutConfirmedName: 1 });
  const byId = Object.fromEntries(items.map(item => [item.id, item]));
  assert.equal(byId.calls.title, "Add report times to 1 event");
  assert.equal(byId.audiences.title, "Add an audience for Music Band, Front Of House");
  assert.equal(byId.names.title, "1 person still needs to confirm a production name");
});
