-- Run only in an empty disposable PostgreSQL database.
\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create schema app_production_management;
set search_path = app_production_management, public;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.user_id',true),'')::uuid $$;
create function can_manage_auditions(uuid) returns boolean language sql as $$ select false $$;
create function has_app_role(text[]) returns boolean language sql as $$ select false $$;
create table project_memberships(project_id uuid,user_id uuid,active boolean);
create table audition_reviewer_permissions(project_id uuid,user_id uuid,active boolean,
  reviewer_role text check(reviewer_role in ('director','production_manager','intimacy_staff')));
create table audition_submissions(id uuid primary key,project_id uuid,person_id uuid,cancelled_at timestamptz,status text,submitted_at timestamptz,answers jsonb);
create table casting_drafts(id uuid primary key,project_id uuid,person_id uuid,source_audition_submission_id uuid);
create table casting_offers(id integer primary key,draft_id uuid,project_id uuid,snapshot jsonb);
create table rehearsal_conflict_responses(project_id uuid,person_id uuid,source_type text,source_id uuid,
  windows_snapshot jsonb,responses jsonb,one_off_conflicts jsonb,general_notes text);
create table project_conflict_windows(id uuid primary key,project_id uuid,label text,recurrence_type text,day_of_week integer,event_date date,
  starts_at time,ends_at time,call_type text,max_call_minutes integer,collect_preferences boolean,applies_to text,required boolean,
  instructions text,schedule_category text,location text,sort_order integer,active boolean);
create table project_conflict_calendars(project_id uuid primary key,starts_on date,ends_on date,excluded_dates date[]);

insert into casting_offers values(1,gen_random_uuid(),gen_random_uuid(),'{"type":"cast","original":true}');
\ir ../supabase/migrations/202611290100_audition_handoff.sql

do $$
declare
  project uuid:=gen_random_uuid();
  other_project uuid:=gen_random_uuid();
  person uuid:=gen_random_uuid();
  stage_manager uuid:=gen_random_uuid();
  matched uuid:=gen_random_uuid();
  other_sub uuid:=gen_random_uuid();
  legacy uuid:=gen_random_uuid();
  draft_id uuid:=gen_random_uuid();
  legacy_draft_id uuid:=gen_random_uuid();
  window_id uuid:=gen_random_uuid();
  changed_window uuid:=gen_random_uuid();
  saved jsonb;
begin
  insert into project_memberships values(project,stage_manager,true);
  insert into audition_reviewer_permissions values(project,stage_manager,true,'stage_manager');
  perform set_config('test.user_id',stage_manager::text,true);
  if not can_draft_audition_messages(project) or can_draft_audition_messages(other_project)
    or has_table_privilege('authenticated','audition_applicant_messages','SELECT,INSERT,UPDATE') then
    raise exception 'Message drafting access is not properly scoped.';
  end if;
  update project_memberships set active=false;
  if can_draft_audition_messages(project) then raise exception 'Inactive staff kept drafting access.'; end if;
  insert into project_conflict_windows values
    (window_id,project,'Monday','weekly',1,null,'18:00','22:00','flexible',240,true,'cast',true,'','rehearsal','Studio',1,true),
    (changed_window,project,'Changed','weekly',2,null,'18:00','22:00','flexible',240,true,'cast',true,'','rehearsal','Studio',2,true);
  insert into project_conflict_calendars values(project,'2027-01-04','2027-01-15',array['2027-01-11']::date[]);
  insert into audition_submissions values(matched,project,person,null,'submitted',now()-interval '1 day',
    jsonb_build_object('conflicts','Lab on Mondays','production_schedule_conflicts',jsonb_build_object(
      'windows_snapshot',jsonb_build_array(
        jsonb_build_object('id',window_id,'recurrence_type','weekly','day_of_week',1,'starts_at','18:00:00','ends_at','22:00:00','call_type','flexible','collect_preferences',true),
        jsonb_build_object('id',changed_window,'recurrence_type','weekly','day_of_week',2,'starts_at','17:00:00','ends_at','22:00:00','call_type','flexible','collect_preferences',true)),
      'responses',jsonb_build_array(jsonb_build_object('window_id',window_id,'availability','partially_available'),
        jsonb_build_object('window_id',changed_window,'availability','fully_available')),
      'one_off_conflicts',jsonb_build_array(
        jsonb_build_object('window_id',window_id,'occurrence_date','2027-01-04'),
        jsonb_build_object('window_id',window_id,'occurrence_date','2027-01-11')))));
  insert into audition_submissions values
    (other_sub,project,person,null,'submitted',now(),'{"conflicts":"Wrong submission"}'),
    (legacy,other_project,person,null,'submitted',now(),'{"conflicts":"Legacy free-text conflict"}');
  insert into casting_drafts values(draft_id,project,person,matched),(legacy_draft_id,other_project,person,null);
  insert into audition_applicant_messages(submission_id,callback_note,offer_note) values(matched,'Callback only','Offer only');
  insert into casting_offers values(2,draft_id,project,'{"type":"cast","role_name":"Lead"}'),(3,legacy_draft_id,other_project,'{"type":"cast"}');
  select snapshot into saved from casting_offers where id=2;
  if saved->>'personal_message' is distinct from 'Offer only' or saved->>'role_name' is distinct from 'Lead'
    or saved#>>'{conflict_prefill,general_notes}' is distinct from 'Lab on Mondays'
    or jsonb_array_length(saved#>'{conflict_prefill,responses}') is distinct from 1
    or jsonb_array_length(saved#>'{conflict_prefill,one_off_conflicts}') is distinct from 1
    or saved#>>'{conflict_prefill,one_off_conflicts,0,occurrence_date}' is distinct from '2027-01-04' then
    raise exception 'Incorrect snapshot: %',saved;
  end if;
  if (select snapshot#>>'{conflict_prefill,general_notes}' from casting_offers where id=3) is distinct from 'Legacy free-text conflict'
    or (select snapshot from casting_offers where id=1) is distinct from '{"type":"cast","original":true}'::jsonb then
    raise exception 'Lost legacy conflicts or rewrote an existing offer.';
  end if;
end $$;
