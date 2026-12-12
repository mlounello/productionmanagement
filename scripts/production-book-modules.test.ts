import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error Node strips types at runtime; tsc cannot resolve a .ts extension.
import { effectiveModuleModes, showsModuleLinks, showsNativeContent } from "../lib/production-book-modules.ts";

test("with no new table, enabled modules are Prodmind and others are off", () => {
  const modes = effectiveModuleModes(["schedule","resources"], null);
  assert.equal(modes.schedule, "prodmind");
  assert.equal(modes.announcements, "off");
});

test("a null module list (older rows) means every legacy module is enabled", () => {
  assert.equal(effectiveModuleModes(null, null)["call-sheets"], "prodmind");
});

test("stored external and both modes are honored for enabled modules", () => {
  const modes = effectiveModuleModes(["schedule","announcements"], [{module:"schedule",mode:"external"},{module:"announcements",mode:"both"}]);
  assert.equal(modes.schedule, "external");
  assert.equal(modes.announcements, "both");
});

test("the old list wins: a module removed there stays off even if the new table says otherwise", () => {
  assert.equal(effectiveModuleModes(["schedule"], [{module:"resources",mode:"both"}]).resources, "off");
});

test("a stale or unknown stored mode falls back to Prodmind, and a stored off cannot hide a module the old list enables", () => {
  const modes = effectiveModuleModes(["schedule","resources"], [{module:"schedule",mode:"nonsense"},{module:"resources",mode:"off"}]);
  assert.equal(modes.schedule, "prodmind");
  assert.equal(modes.resources, "prodmind");
});

test("what each mode shows", () => {
  assert.deepEqual(["prodmind","external","both","off"].map(showsNativeContent as (m:string)=>boolean), [true,false,true,false]);
  assert.deepEqual(["prodmind","external","both","off"].map(showsModuleLinks as (m:string)=>boolean), [false,true,true,false]);
});
