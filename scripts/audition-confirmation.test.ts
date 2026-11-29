import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error Node's TypeScript loader requires explicit extensions.
import { auditionConfirmationEmail, auditionConfirmationPath, auditionMaterialsUrl, formatAuditionBookingTime } from "../lib/audition-confirmation-model.ts";

const booking = {
  field_key: "acting", auto_assigned: false, slot_id: "slot-a",
  starts_at: "2026-09-15T23:25:00Z", ends_at: "2026-09-15T23:30:00Z",
  title: "Acting & Singing", location: "Studio <Theatre>",
};

test("uses Eastern time for the actual booked times, including slots that cross midnight UTC", () => {
  assert.match(formatAuditionBookingTime(booking), /Tuesday, September 15, 2026 · 7:25 PM–7:30 PM Eastern time/);
  assert.match(formatAuditionBookingTime({ ...booking, starts_at: "2026-09-16T00:00:00Z", ends_at: null }), /Tuesday, September 15, 2026 · 8:00 PM Eastern time/);
});

test("builds one private email covering both booked slots and the optional practice sides", () => {
  const base = {
    to: "applicant@example.com", applicantName: "A < B", productionTitle: "The Country Wife",
    bookings: [booking, { ...booking, title: "Dance Call", auto_assigned: true }],
    manageUrl: "https://example.com/auditions/form/confirmation?access=test-private-token",
  };
  const email = auditionConfirmationEmail({ ...base, materialsUrl: "https://drive.google.com/drive/folders/sides" });
  assert.equal(email.subject, "Audition confirmed: The Country Wife");
  assert.match(email.html, /A &lt; B/);
  assert.match(email.html, /Acting &amp; Singing/);
  assert.match(email.html, /Studio &lt;Theatre&gt;/);
  assert.match(email.html, /Dance Call/);
  assert.match(email.html, /confirmation\?access=test-private-token/);
  assert.match(email.html, /drive\.google\.com\/drive\/folders\/sides/);
  assert.doesNotMatch(auditionConfirmationEmail(base).html, /practice materials/);
});

test("accepts only shareable HTTPS links and encodes the receipt query", () => {
  for (const raw of ["http://example.com", "javascript:alert(1)", "https://user:password@example.com/", "https://", "//example.com"]) {
    assert.equal(auditionMaterialsUrl(raw), "");
  }
  assert.equal(auditionMaterialsUrl(" https://drive.google.com/drive/folders/sides "), "https://drive.google.com/drive/folders/sides");
  assert.equal(auditionConfirmationPath("form", "a&b"), "/auditions/form/confirmation?access=a%26b");
});
