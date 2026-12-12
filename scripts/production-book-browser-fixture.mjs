// Standalone HTTP fixture for browser checks of the login-free Production Book.
// Run with node, then point NEXT_PUBLIC_SUPABASE_URL at the printed origin.
import { createServer } from "node:http";
import { createHash } from "node:crypto";

const project = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const audience = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const event = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const sheet = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const person = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const general = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const tokenHash = createHash("sha256").update("A".repeat(43)).digest("hex");
const individualHash = createHash("sha256").update("B".repeat(43)).digest("hex");
const fixtureUser = {id:person,aud:"authenticated",role:"authenticated",email:"fixture@example.test"};
const requestId = "99999999-9999-4999-8999-999999999999";
let fixtureAcknowledged = false;
const starts = new Date(Date.now()+86400000).toISOString();
const ends = new Date(Date.now()+86400000+3*3600000).toISOString();
const row = {id:event,title:"Blocking rehearsal",starts_at:starts,ends_at:null,location:"Studio A",status:"planned",updated_at:starts};
const server = createServer(async (request,response) => {
  const uri = new URL(request.url,"http://localhost");
  if (uri.pathname === "/fixture-sign-in") {
    const session = {access_token:"fixture-access",refresh_token:"fixture-refresh",expires_at:Math.floor(Date.now()/1000)+3600,user:fixtureUser};
    const cookie = Buffer.from(JSON.stringify(session)).toString("base64url");
    response.writeHead(303,{
      "Set-Cookie":`sb-127-auth-token=base64-${cookie}; Path=/; HttpOnly; SameSite=Lax`,
      Location:`http://127.0.0.1:3027/projects/${project}/production-book`,
    }).end();
    return;
  }
  if (uri.pathname === "/auth/v1/user") {
    if (request.headers.authorization !== "Bearer fixture-access") {
      response.writeHead(401,{"Content-Type":"application/json"}).end('{"message":"Invalid fixture session"}');
    } else response.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify(fixtureUser));
    return;
  }
  if (request.method === "PATCH") {
    response.writeHead(204).end();
    return;
  }
  const token = uri.searchParams.get("token_hash");
  const records = {
    production_book_access_links: uri.searchParams.get("token_hash") === `eq.${tokenHash}` ? [{
      id:"fixture-link",project_id:project,scope_type:"audience",audience_id:audience,person_id:null,expires_at:null,revoked_at:null,
    }] : token === `eq.${individualHash}` ? [{
      id:"fixture-individual",project_id:project,scope_type:"person",audience_id:null,person_id:person,expires_at:null,revoked_at:null,
    }] : [],
    projects:[{id:project,title:"Fixture Production",venue:"Mainstage",production_book_enabled:true,production_timezone:"America/New_York"}],
    production_book_settings:[{overview:"Company information",contact_email:"stage@example.test",default_contact_visibility:"none",report_types:["rehearsal","performance"]}],
    production_book_audiences:[
      {id:audience,slug:"cast",name:"Cast",active:true,sections:["overview","schedule","call-sheets","announcements","resources"],role_groups:["cast"],departments:[]},
      {id:general,slug:"general",name:"General",active:true,sections:["overview","schedule","call-sheets","resources","announcements","directory"],role_groups:[],departments:[]},
    ],
    role_assignments:[{person_id:person,status:"accepted",role_id:"fixture-role",
      people:{id:person,full_name:"Fixture Student",preferred_name:"Alex"},project_roles:{role_group:"cast",department:"Performance",name:"Cast"}
    },
    {person_id:"p1",status:"accepted",people:{display_name:"Ana Example"},project_roles:{role_group:"cast",name:"Cast"}},
    {person_id:"p2",status:"accepted",people:{display_name:"Ben Example"},project_roles:{role_group:"cast",name:"Cast"}},
    {person_id:"p3",status:"accepted",people:{display_name:"Cy Example"},project_roles:{role_group:"cast",name:"Cast"}}],
    casting_offers:[],
    project_roles:[{id:"rr1",name:"Mary",role_group:"cast",department:"Performance"},{id:"rr2",name:"Stage Manager",role_group:"crew",department:"Stage Management"}],
    production_event_calls:[{id:"call1",calendar_item_id:event,target_type:"role_group",target_id:null,target_key:"cast",call_at:starts,release_at:ends,notes:"Bring scripts"}],
    rehearsal_conflict_responses:[1,2,3].map(n=>({id:"r"+n,person_id:"p"+n,source_type:"manual",source_id:"x",submitted_at:"2026-12-01T00:00:00Z",general_notes:"",
      responses:[
        {window_id:"11111111-1111-4111-8111-111111111111",availability:"fully_available",unavailable_reason:"",unavailable:[],preference_enabled:false,preference_start:"",preference_end:"",preference_notes:""},
        {window_id:"22222222-2222-4222-8222-222222222222",availability:"unavailable",unavailable_reason:"",unavailable:[],preference_enabled:false,preference_start:"",preference_end:"",preference_notes:""}],
      one_off_conflicts:n===1?[{window_id:"11111111-1111-4111-8111-111111111111",occurrence_date:"2027-01-11",availability:"unavailable",unavailable_reason:"Class",unavailable:[]}]:[]})),
    production_book_resources:[
      {id:"fixture-handbook",name:"Rehearsal handbook",category:"Rehearsal",url:"https://example.test/handbook",description:"What to bring",audience_ids:[],person_ids:[],department:"",active:true},
      {id:"fixture-hidden-resource",name:"Restricted fixture resource",audience_ids:["other-audience"],person_ids:[],department:""},
    ],
    production_announcements:[{id:"fixture-update",title:"Bring your script",body:"Check in ten minutes early.",audience_ids:[],person_ids:[],department:"",published_at:starts,status:"published"}],
    calendar_items:[row],
    project_conflict_calendars:[{project_id:project,starts_on:"2027-01-04",ends_on:"2027-02-28",excluded_dates:["2027-01-18"]}],
    project_conflict_windows:[
      {id:"11111111-1111-4111-8111-111111111111",project_id:project,label:"Monday rehearsal",recurrence_type:"weekly",day_of_week:1,event_date:null,starts_at:"18:00:00",ends_at:"22:00:00",active:true,schedule_category:"rehearsal",location:"Black Box",applies_to:"cast"},
      {id:"22222222-2222-4222-8222-222222222222",project_id:project,label:"Tech 1",recurrence_type:"date",day_of_week:null,event_date:"2027-03-01",starts_at:"18:00:00",ends_at:"22:00:00",active:true,schedule_category:"tech",location:"",applies_to:"all"}
    ],
    production_schedule_details:[
      {calendar_item_id:event,event_type:"Rehearsal",rehearsal_objectives:"Block Act I",publication_status:"published",audience_ids:[audience],revision:2,calendar_items:row},
      {calendar_item_id:"restricted",audience_ids:["other-audience"],calendar_items:{ ...row,id:"restricted",title:"Restricted fixture event" }},
    ],
    production_event_calls:[{id:"fixture-call",calendar_item_id:event,target_type:"role_group",target_key:"cast",call_at:starts,release_at:null}],
    production_call_sheets:[{id:sheet,sheet_date:starts.slice(0,10),title:"Daily calls",notes:"Check in at the studio door",revision:1,published_at:starts,audience_ids:[audience],resource_ids:["fixture-handbook"],
      schedule_snapshot:[
        {...row,audience_ids:[audience],calls:[{target_type:"role_group",target_key:"cast",call_at:starts}]},
        {...row,id:"restricted",title:"Restricted fixture event",audience_ids:["other-audience"],calls:[]},
      ],
    }],
  };
  const name = uri.pathname.split("/").at(-1);
  let payload = records[name] ?? [];
  if (uri.pathname.includes("/rpc/")) {
    if (name==="book_pending_participant_actions") payload = fixtureAcknowledged ? [] : [{request_id:requestId,title:"Bring your script",subject_type:"announcement",due_at:starts}];
    else if (name==="acknowledge_book_item_from_link") {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      const input = JSON.parse(raw);
      payload = input.credential_hash===individualHash && input.target_request===requestId && !fixtureAcknowledged;
      if (payload) fixtureAcknowledged=true;
    }
    else if (name==="book_event_sign_in") payload = [
      {person_id:"p1",full_name:"Ana Example",status:null,is_called:true,call_at:starts},
      {person_id:"p2",full_name:"Ben Example",status:null,is_called:true,call_at:starts},
      {person_id:"p3",full_name:"Cy Example",status:null,is_called:true,call_at:starts},
    ];
    else if (name==="book_schedule_call_filter") payload = {event_ids:[event],people:[],departments:[]};
    else if (name==="book_schedule_call_review") {
      // Fake data: Ana reported being unavailable all day; Ben is also called to another event at the same time.
      const localDate = new Date(starts).toLocaleDateString("en-CA",{timeZone:"America/New_York"});
      payload = {
        roster:[["p1","Ana Example"],["p2","Ben Example"],["p3","Cy Example"]].map(([id,name])=>({person_id:id,full_name:name,call_at:starts,ends_at:ends})),
        overlaps:[{person_id:"p2",event_id:"other-event",title:"Fight call (fake)",call_at:starts}],
        availability:[{person_id:"p1",windows:[{id:"w1",recurrence_type:"date",event_date:localDate,day_of_week:null,starts_at:"00:00",ends_at:"23:59"}],
          answers:[{window_id:"w1",availability:"unavailable",unavailable:[]}],one_off:[]}],
        calendar:null,
      };
    }
    else if (["get_user_role","has_production_book_permission"].includes(name)) {
      payload = request.headers.authorization==="Bearer fixture-access" ? (name==="get_user_role" ? "admin" : true) : false;
    } else payload = name==="book_acknowledgment_reminders_enabled" ? false : [];
  }
  response.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify(payload));
});
server.listen(54390,"127.0.0.1",()=>console.log("Production Book fixture ready at http://127.0.0.1:54390"));
