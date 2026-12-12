import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error node test loader needs the extension
import { parseCallTarget, parseCallTargets, conflictsForTargets } from "../lib/production-call-targets.ts";

const id = "11111111-1111-4111-8111-111111111111";
const people = [
  { id, name: "Ana", status: "unavailable", detail: "", roleGroups: ["cast"], roleIds: [], departments: ["Performance"] },
  { id: "22222222-2222-4222-8222-222222222222", name: "Cy", status: "partially_available", detail: "", roleGroups: ["crew"], roleIds: [], departments: ["Lighting"] },
] as never;

test("parses each kind and rejects junk", () => {
  assert.equal(parseCallTarget("production")?.type, "production");
  assert.equal(parseCallTarget("role_group:cast")?.key, "cast");
  assert.equal(parseCallTarget(`person:${id}`)?.id, id);
  assert.equal(parseCallTarget("person:not-an-id"), null);
  assert.equal(parseCallTarget("nope"), null);
});
test("everyone replaces narrower choices and duplicates are dropped", () => {
  assert.equal(parseCallTargets(["role_group:cast", "production"]).length, 1);
  assert.equal(parseCallTargets(["role_group:cast", "role_group:cast"]).length, 1);
});
test("conflicts follow the chosen groups", () => {
  assert.equal(conflictsForTargets(people, ["role_group:cast"]).affected.length, 1);
  assert.equal(conflictsForTargets(people, ["role_group:cast", "department:Lighting"]).affected.length, 2);
  assert.equal(conflictsForTargets(people, ["production"]).affected.length, 2);
  assert.equal(conflictsForTargets(people, [`person:${id}`]).affected[0].name, "Ana");
});
test("audiences are reported as unchecked", () => {
  assert.equal(conflictsForTargets(people, [`audience:${id}`]).unchecked.length, 1);
});
