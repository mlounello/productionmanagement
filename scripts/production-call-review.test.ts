import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's TypeScript loader requires the extension.
import { reviewCallAvailability, type BookCallReview } from "../lib/production-call-review.ts";

test("dated exceptions override a regular availability response inside the call",()=>{
  const response:BookCallReview["availability"][number] = {
    person_id:"actor",
    windows:[{id:"weekly",recurrence_type:"weekly",event_date:null,day_of_week:1,starts_at:"18:00",ends_at:"22:00"}],
    answers:[{window_id:"weekly",availability:"fully_available",unavailable:[]}],
    one_off:[{
      window_id:"weekly",occurrence_date:"2027-03-01",availability:"partially_available",
      unavailable:[{starts_at:"18:30",ends_at:"19:00"}],
    }],
  };
  const calendar = {starts_on:"2027-03-01",ends_on:"2027-03-15",excluded_dates:["2027-03-15"]};
  assert.deepEqual(reviewCallAvailability(response,calendar,"2027-03-01T18:15","2027-03-01T19:30"),{
    reviewed:true,conflicts:["2027-03-01 · 18:30–19:00"],
  });
  assert.deepEqual(reviewCallAvailability(response,calendar,"2027-03-01T19:00","2027-03-01T19:30"),{reviewed:true,conflicts:[]});
  assert.deepEqual(reviewCallAvailability(response,calendar,"2027-03-15T18:30","2027-03-15T19:30"),{reviewed:false,conflicts:[]});
});

test("an overnight call checks an availability window on the next date",()=>{
  const response:BookCallReview["availability"][number] = {
    person_id:"actor",
    windows:[{id:"strike",recurrence_type:"date",event_date:"2027-03-02",day_of_week:null,starts_at:"00:30",ends_at:"02:00"}],
    answers:[{window_id:"strike",availability:"unavailable",unavailable:[]}],
    one_off:[],
  };
  assert.deepEqual(reviewCallAvailability(response,null,"2027-03-01T23:30","2027-03-02T01:00"),{
    reviewed:true,conflicts:["2027-03-02 · 00:30–02:00"],
  });
});
