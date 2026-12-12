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

// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { hasBookAssignment, isStaffBookMaterial, resolveBookVisibility, visibleBookResource } from "../lib/production-book-visibility.ts";

test("group inheritance does not share cast resources with crew or bypass module switches", () => {
  const audience = (id: string, role_groups: string[], sections: string[]) =>
    ({ id, slug:id, name:id, active:true, role_groups, departments:[], sections });
  const audiences = [
    audience("general",[],["overview","resources"]),
    audience("cast",["cast"],["directory","resources"]),
    audience("crew",["crew"],["directory","resources"]),
  ];
  const cast = resolveBookVisibility({audiences,includeGeneral:true,roleGroups:new Set(["cast"])});
  const crew = resolveBookVisibility({audiences,includeGeneral:true,roleGroups:new Set(["crew"]),modules:["directory"]});
  const resource = {audience_ids:["cast"],person_ids:[],department:""};
  assert.deepEqual([...crew.audienceIds],["general","crew"]);
  assert.equal(crew.sections.has("resources"),false);
  assert.equal(visibleBookResource(resource,{visibleTo:crew.visibleTo,departments:new Set()}),false);
  assert.equal(visibleBookResource(resource,{visibleTo:cast.visibleTo,departments:new Set()}),true);
  assert.equal(visibleBookResource({...resource,staff_only:true},{visibleTo:cast.visibleTo,departments:new Set()}),false);
  assert.equal(isStaffBookMaterial("Drive folder","Production meeting minutes"),true);
  assert.equal(isStaffBookMaterial("Rehearsal-report archive","General"),true);
});

test("individual access adds explicit audiences and requires each resource restriction", () => {
  const scope = resolveBookVisibility({includeGeneral:true,explicitIds:new Set(["a"]),audiences:[
    {id:"a",slug:"crew-leads",name:"Crew Leads",active:true,role_groups:[],departments:[],sections:["resources"]},
  ]});
  const resource = {audience_ids:["a"],person_ids:["p"],department:"Scenic"};
  assert.equal(visibleBookResource(resource,{visibleTo:scope.visibleTo,personId:"q",departments:new Set(["Scenic"])}),false);
  assert.equal(visibleBookResource(resource,{visibleTo:scope.visibleTo,personId:"p",departments:new Set(["Scenic"])}),true);
});

// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { canOpenBookAudience, productionBookAudiencePath } from "../lib/production-book-address.ts";

test("Book addresses are readable paths with strictly validated segments", () => {
  const address = {year:"2026",show:"the-country-wife",group:"cast"};
  assert.equal(productionBookAudiencePath(address),"/2026/the-country-wife/production-book/cast");
  assert.equal(productionBookAudiencePath({...address,group:"../crew"}),null);
  assert.equal(productionBookAudiencePath({...address,show:"the/show"}),null);
  assert.equal(productionBookAudiencePath({...address,year:"2026?access=test"}),null);
});

test("group entry requires an accepted role and a matching active audience", () => {
  const cast = {slug:"cast",active:true,role_groups:["cast"],departments:[]};
  const crew = [{role_group:"crew",department:"Sound"}];
  assert.equal(canOpenBookAudience(cast,[{role_group:"cast",department:""}],false),true);
  assert.equal(canOpenBookAudience(cast,crew,false),false);
  assert.equal(canOpenBookAudience(cast,crew,true),true);
  assert.equal(canOpenBookAudience(cast,[],true),false);
  assert.equal(canOpenBookAudience({...cast,active:false},crew,true),false);
  assert.equal(canOpenBookAudience({...cast,slug:"general"},crew,false),true);
  assert.equal(canOpenBookAudience({...cast,departments:["Sound"]},crew,false),true);
});

// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { confirmedProductionName, formatProductionDisplayName, productionRosterName } from "../lib/production-display-name.ts";

test("production names preserve the chosen surname and support a single name", () => {
  assert.equal(formatProductionDisplayName(" Jenn "," Rivera "), "Jenn Rivera");
  assert.equal(formatProductionDisplayName("Sasha",""),"Sasha");
  const legacy = {display_name:"",full_name:"Legacy name",preferred_name:"Legacy"};
  assert.equal(confirmedProductionName(legacy),"");
  assert.equal(productionRosterName(legacy,"abc123456"),"Name pending · 123456");
});

test("items with no audience, person or department are assigned to nobody", () => {
  assert.equal(hasBookAssignment({audience_ids:[],person_ids:[],department:""}), false);
  assert.equal(hasBookAssignment({audience_ids:["a"],person_ids:[],department:""}), true);
  assert.equal(hasBookAssignment({audience_ids:[],person_ids:["p"],department:""}), true);
  assert.equal(hasBookAssignment({audience_ids:[],person_ids:[],department:"Scenic"}), true);
});
