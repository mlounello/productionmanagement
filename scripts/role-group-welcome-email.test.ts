import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { formatRoleGroupWelcomeEmail, insertBeforeEmailSignoff, removeProparedWelcomeLinks } from "../lib/role-group-welcome-email.ts";

test("places an automatically supplied profile block before the signature", () => {
  const body = "<p>Hello Mike,</p><p>Welcome aboard.</p><p>Best,<br>Mike</p>";
  const result = formatRoleGroupWelcomeEmail({
    bodyHtml: body,
    templateSource: "<p>Hello {{person_name}},</p><p>Welcome aboard.</p><p>Best,<br>Mike</p>",
    projectTitle: "Rent",
    roleGroup: "cast",
    profileAccessUrl: "https://example.com/profile",
  });
  assert.ok(result.indexOf("Step 1: Update your Production Profile") < result.indexOf("Best,"));
  assert.match(result, /Siena Theatre/);
  assert.match(result, /background:#164c3c/);
});

test("does not duplicate a profile section supplied by the template", () => {
  const result = formatRoleGroupWelcomeEmail({
    bodyHtml: '<p><a href="https://example.com/profile">Open My Production Profile</a></p><p>Best,<br>Mike</p>',
    templateSource: '<p><a href="{{profile_access_url}}">Open My Production Profile</a></p><p>Best,<br>Mike</p>',
    projectTitle: "Rent",
    roleGroup: "production_team",
    profileAccessUrl: "https://example.com/profile",
  });
  assert.equal(result.match(/Open My Production Profile/g)?.length, 1);
});

test("falls back to appending when no recognizable signoff is present", () => {
  assert.equal(insertBeforeEmailSignoff("<p>Hello</p>", "<p>Profile</p>"), "<p>Hello</p><p>Profile</p>");
});

test("removes legacy welcome links while preserving the private profile, mailto, and resource links", () => {
  const template = '<p><a href="{{ propared_rolegroup_link }}">Open the old book</a></p>' +
    '<p><a href="https://company.propared.com/private">Old calendar</a></p>' +
    '<p><a href="{{profile_access_url}}">Profile</a> · <a href="mailto:{{google_group_email}}">Email the group</a></p>' +
    '<p><a href="https://example.net/rehearsal">Rehearsal materials</a></p>';
  const result = removeProparedWelcomeLinks(template);
  assert.doesNotMatch(result, /propared|Old calendar|old book/i);
  assert.match(result, /\{\{profile_access_url\}\}/);
  assert.match(result, /mailto:\{\{google_group_email\}\}/);
  assert.match(result, /example\.net\/rehearsal/);
});

test("an accepted participant's welcome includes the private book and profile links", () => {
  const template = "<p>Welcome.</p><p>Best,<br>Stage Management</p>";
  const rendered = formatRoleGroupWelcomeEmail({
    bodyHtml:template, templateSource:template, projectTitle:"Sample show", roleGroup:"cast",
    profileAccessUrl:"https://example.org/profile-access/sample",
    productionBookUrl:"https://example.org/production-book/sample",
    bookmarkUrl:"https://example.org/2026/sample-show/production-book/cast",
  });
  assert.match(rendered, /href="https:\/\/example\.org\/production-book\/sample"[^>]*>Open Your Production Book/);
  assert.match(rendered, /href="https:\/\/example\.org\/profile-access\/sample"[^>]*>Open My Production Profile/);
  assert.match(rendered, /href="https:\/\/example\.org\/2026\/sample-show\/production-book\/cast"/);
  assert.ok(rendered.indexOf("Open Your Production Book") < rendered.indexOf("Best,"));
});
