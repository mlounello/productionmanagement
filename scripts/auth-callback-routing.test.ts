import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { AUTH_CALLBACK_PATH, GMAIL_OAUTH_CALLBACK_PATH, PROFILE_AUTH_CALLBACK_PATH, safeAuthDestination, shouldNormalizeAuthCallback, signInDestination } from "../lib/auth-callback-routing.ts";

test("dedicated cross-device profile callbacks are not intercepted", () => {
  assert.equal(shouldNormalizeAuthCallback(PROFILE_AUTH_CALLBACK_PATH, true), false);
});

test("Gmail OAuth authorization codes reach the dedicated integration callback", () => {
  assert.equal(shouldNormalizeAuthCallback(GMAIL_OAUTH_CALLBACK_PATH, true), false);
});

test("generic callbacks remain in place and stray callback parameters normalize", () => {
  assert.equal(shouldNormalizeAuthCallback(AUTH_CALLBACK_PATH, true), false);
  assert.equal(shouldNormalizeAuthCallback("/projects", true), true);
  assert.equal(shouldNormalizeAuthCallback("/projects", false), false);
});

test("profile destinations remain local and default to My Profile", () => {
  assert.equal(safeAuthDestination("/my-profile", "/projects"), "/my-profile");
  assert.equal(safeAuthDestination("https://example.com", "/my-profile"), "/my-profile");
  assert.equal(safeAuthDestination("//example.com", "/my-profile"), "/my-profile");
  assert.equal(safeAuthDestination(null, "/my-profile"), "/my-profile");
  assert.equal(safeAuthDestination("/\\example.com", "/my-profile"), "/my-profile");
  assert.equal(safeAuthDestination("/\t/example.com", "/my-profile"), "/my-profile");
});

test("sign-in preserves staff calendar and directory links without permitting login loops", () => {
  const workspace = "/projects/e38ce63d-455e-4dca-a58e-f25a9b030af7/auditions/control?step=auditions&slot=662a93e4-46fe-4ba6-80ae-819874e0ff66";
  assert.equal(signInDestination(workspace), workspace);
  assert.equal(signInDestination("/audition-workspaces"), "/audition-workspaces");
  assert.equal(signInDestination("/login"), "/projects");
  assert.equal(signInDestination("/audition-workspaces/../login"), "/projects");
  assert.equal(signInDestination("//example.com/audition-workspaces"), "/projects");
});
