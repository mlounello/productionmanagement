import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const sync=readFileSync(new URL("../lib/audition-calendar-sync.ts",import.meta.url),"utf8");
const actions=readFileSync(new URL("../app/projects/[projectId]/auditions/actions.ts",import.meta.url),"utf8");

test("retired blocks never reach Calendar upsert and in-flight upserts get a cleanup check",()=>{
  const skip=sync.indexOf("if(slot.audition_sessions?.archived_at)continue");
  const upsert=sync.indexOf("await upsertGoogleCalendarEvent");
  const cleanup=sync.indexOf("await removeRetiredAuditionCalendarEvents(projectId,{slotIds:uniqueSlotIds})");
  assert.ok(skip>=0&&skip<upsert&&upsert<cleanup);
});
test("retirement commits before Calendar cleanup and shared live events are protected",()=>{
  assert.match(actions,/rpc\("retire_audition_block"[\s\S]*await removeRetiredAuditionCalendarEvents/);
  assert.match(sync,/if\(other\?\.length\)throw[\s\S]*await deleteGoogleCalendarEvent\(settings.calendar_id,eventId\)[\s\S]*google_calendar_event_id:null/);
});
