import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { missingGroupAudiences, newGroupAudienceSections } from "../lib/production-book-audience-sync.ts";

const standard = [
  { slug: "general", role_groups: [] },
  { slug: "cast", role_groups: ["cast"] },
  { slug: "creative-team", role_groups: ["creative_team", "directorial_team"] },
];

test("a group with roles but no audience gets one, with a readable name", () => {
  const rows = missingGroupAudiences(["cast", "music_band", "front_of_house"], standard);
  assert.deepEqual(rows.map(row => row.name), ["Front Of House", "Music Band"]);
  assert.deepEqual(rows.map(row => row.slug), ["front-of-house", "music-band"]);
  assert.deepEqual(rows.map(row => row.role_groups), [["front_of_house"], ["music_band"]]);
});

test("groups already named by any audience, active or not, are never re-created", () => {
  assert.deepEqual(missingGroupAudiences(["cast", "creative_team", "directorial_team"], standard), []);
  // The audience list passed in includes switched-off audiences: a manager's choice stands.
  assert.deepEqual(missingGroupAudiences(["music_band"], [...standard, { slug: "band", role_groups: ["music_band"] }]), []);
});

test("new audiences never take an existing slug", () => {
  const rows = missingGroupAudiences(["music_band"], [...standard, { slug: "music-band", role_groups: [] }]);
  assert.equal(rows[0].slug, "music-band-2");
});

test("empty, blank, duplicate and malformed groups are ignored", () => {
  assert.deepEqual(missingGroupAudiences([null, undefined, "", "Bad Group!", "../x"], standard), []);
  assert.equal(missingGroupAudiences(["tech", "tech", "tech"], standard).length, 1);
});

test("new group audiences keep the face sheet and call sheets opt-in", () => {
  assert.ok(!newGroupAudienceSections.includes("directory" as never));
  assert.ok(!newGroupAudienceSections.includes("call-sheets" as never));
  assert.deepEqual(missingGroupAudiences(["tech"], standard)[0].sections, [...newGroupAudienceSections]);
});
