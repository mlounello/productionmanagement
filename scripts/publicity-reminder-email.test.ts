import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { formatPublicityReminderEmail } from "../lib/publicity-reminder-email.ts";

test("renders a branded reminder with approve and skip instructions", () => {
  const html = formatPublicityReminderEmail({
    bodyHtml: '<p>Hello Mike,</p><p><a href="https://example.com/private">Review My Publicity Profile</a></p>',
    templateSource: '<p>Hello {{person_name}},</p><p><a href="{{profile_access_url}}">Review My Publicity Profile</a></p>',
    projectTitle: "Rent",
    profileAccessUrl: "https://example.com/private",
    outstandingItems: ["show-specific bio", "approve your show bio"]
  });
  assert.match(html, /Siena Theatre · Production Management/);
  assert.match(html, /Approve &amp; Submit to Playbill/);
  assert.match(html, /No bio needed for this production/);
  assert.match(html, /Review, Approve, or Skip My Bio/);
  assert.equal(html.match(/https:\/\/example\.com\/private/g)?.length, 1);
});

test("escapes project names and outstanding item labels", () => {
  const html = formatPublicityReminderEmail({
    bodyHtml: "<p>Hello.</p>",
    templateSource: "<p>Hello.</p>",
    projectTitle: "Rent <Final>",
    profileAccessUrl: "https://example.com/private",
    outstandingItems: ["bio <draft>"]
  });
  assert.match(html, /Rent &lt;Final&gt;/);
  assert.match(html, /bio &lt;draft&gt;/);
});

test("does not claim completed bio and headshot items are still due", () => {
  const html = formatPublicityReminderEmail({
    bodyHtml: '<p>Still needed: approve your show bio</p><ul><li>Bio due: November 1, 2026</li><li>Headshot due: November 1, 2026</li></ul><p><a href="https://example.com/profile">Review</a></p>',
    templateSource: '<p>{{outstanding_items}}</p><ul><li>Bio due: {{bio_due_date}}</li><li>Headshot due: {{headshot_due_date}}</li></ul><p><a href="{{profile_access_url}}">Review</a></p>',
    projectTitle: "Rent",
    profileAccessUrl: "https://example.com/profile",
    outstandingItems: ["approve your show bio"]
  });
  assert.doesNotMatch(html, /Bio due:/);
  assert.doesNotMatch(html, /Headshot due:/);
  assert.match(html, /approve your show bio/);
});
