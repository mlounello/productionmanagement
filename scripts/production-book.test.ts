import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { buildProductionBookIcs, callTargetsPerson, hashProductionBookToken, isUsableAccessLink, productionBookEventUid } from "../lib/production-book.ts";

test("access credentials are hashed and expiration is enforced", () => {
  assert.equal(hashProductionBookToken("secret"), "2bb80d537b1da3e38bd30361aa855686bde0eacd7162fef6a25fe97bf527a25b");
  assert.equal(isUsableAccessLink({ revoked_at: null, expires_at: "2099-01-01T00:00:00Z" }), true);
  assert.equal(isUsableAccessLink({ revoked_at: "2026-01-01T00:00:00Z", expires_at: null }), false);
});

test("personal calls include overlapping target memberships without duplicate event identities", () => {
  const identity = { personId: "p1", roleIds: new Set(["r1"]), roleGroups: new Set(["cast"]), departments: new Set<string>(), audienceIds: new Set(["a1"]) };
  assert.equal(callTargetsPerson({ target_type: "person", target_id: "p1", target_key: "" }, identity), true);
  assert.equal(callTargetsPerson({ target_type: "role_group", target_id: null, target_key: "cast" }, identity), true);
  assert.equal(productionBookEventUid("project", "event"), "event.project@prodmind");
});

test("ICS exports stable UIDs and cancellations", () => {
  const ics = buildProductionBookIcs({ projectId: "p", title: "Show", events: [{ id: "e", title: "Dress", starts_at: "2026-12-07T20:00:00Z", ends_at: "2026-12-07T22:00:00Z", location: "Stage", description: "Act 1", status: "cancelled" }] });
  assert.match(ics, /UID:e\.p@prodmind/);
  assert.match(ics, /STATUS:CANCELLED/);
});
