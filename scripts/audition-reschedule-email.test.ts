import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's TypeScript test runner requires the extension.
import { auditionRescheduledEmail, type AuditionRescheduleBooking } from "../lib/audition-confirmation-model.ts";

const previous: AuditionRescheduleBooking = {
  auto_assigned: false, field_key: "acting", session_id: "first", slot_id: "old",
  title: "Acting", location: "Old studio", starts_at: "2026-12-06T23:00:00Z", ends_at: "2026-12-06T23:05:00Z",
};
test("reschedule sends both times, instructions, and the existing private registration link", () => {
  const email = auditionRescheduledEmail({
    to: "actor@example.com", applicantName: "A & B", productionTitle: "The Country Wife\r\n",
    previous: [previous], updated: [{ ...previous, starts_at: "2026-12-07T23:00:00Z", ends_at: null,
      title: "Acting & Dance", location: "New studio", instructions: "Arrive early.\nBring <sides>." }],
    manageUrl: "https://example.com/private?x=a&y=b",
  });
  assert.equal(email.subject, "Audition rescheduled: The Country Wife");
  assert.match(email.html, /do not need to register again/);
  assert.match(email.html, /December 6, 2026.*Old studio/);
  assert.match(email.html, /December 7, 2026.*New studio/);
  assert.match(email.html, /Arrive early\.<br>Bring &lt;sides&gt;\./);
  assert.match(email.html, /private\?x=a&amp;y=b/);
});
