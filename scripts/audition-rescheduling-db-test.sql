-- Run only in an empty, disposable PostgreSQL database, from the repository root.
\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable
as $$ select nullif(current_setting('test.actor',true),'')::uuid $$;
create schema app_production_management;
set search_path=app_production_management,public;
create function can_manage_auditions(uuid) returns boolean language sql stable
as $$ select right(auth.uid()::text,2) in ('01','02') $$;
create function has_project_role(uuid,text[]) returns boolean language sql stable
as $$ select right(auth.uid()::text,2)='02' $$;
create function has_app_role(text[]) returns boolean language sql stable as $$select false$$;
create table projects(id uuid primary key,status text default 'active',operations_suspended boolean default false);
create table audition_sessions(id uuid primary key, project_id uuid, booking_category text default 'general',
  session_type text default 'appointments', is_published boolean default true, title text default 'Auditions',
  location text default 'Main Stage', instructions text default '', auto_assign_session_id uuid);
create table audition_slots(id uuid primary key,session_id uuid,capacity int default 1,status text default 'open',starts_at timestamptz,ends_at timestamptz);
create table audition_submissions(id uuid primary key,project_id uuid,person_id uuid,form_id uuid,slot_id uuid,
  status text default 'submitted',cancelled_at timestamptz,audition_status text default 'registered',
  scheduled_starts_at timestamptz,scheduled_ends_at timestamptz,submitted_at timestamptz default now(),updated_at timestamptz default now(),
  answers jsonb default '{"name":"Original answer"}',original_attachment text default 'resume.pdf');
create table audition_form_fields(form_id uuid,field_key text,settings jsonb);
create table audition_forms(id uuid primary key,allow_cancel boolean,allow_reschedule boolean,closes_at timestamptz);
alter table audition_submissions add column applicant_token uuid;
create table audition_submission_slots(submission_id uuid,slot_id uuid,field_key text,primary key(submission_id,field_key));
create table audit_log(id uuid primary key default gen_random_uuid(),entity_type text,entity_id uuid,
  action text,before_value jsonb,after_value jsonb,changed_by uuid,reason text,created_at timestamptz default now());
alter table audit_log enable row level security;
grant usage on schema app_production_management,auth to authenticated,service_role;
grant insert on audit_log to authenticated;
create policy "usual audit writes" on audit_log for insert to authenticated with check (true);
create table outbound_email_jobs(idempotency_key text primary key,status text,last_error text,updated_at timestamptz);
\i supabase/migrations/202609140100_audition_capacity_guard.sql
\i supabase/migrations/202607161000_linked_audition_blocks.sql
\i supabase/migrations/202612060100_admin_audition_rescheduling.sql

create function u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function move_test(sub int, source int, dest int, override_capacity boolean default false, field text default 'acting')
returns jsonb language sql as $$
  select reschedule_audition_registration(u(100),u(sub),jsonb_build_object(field,jsonb_build_object('from',u(source),'to',u(dest))),
    'Test reason',override_capacity,true)
$$;
insert into projects(id) values(u(100)),(u(200));
insert into audition_sessions(id,project_id,booking_category,session_type)
 values (u(101),u(100),'general','appointments'),(u(102),u(100),'general','appointments'),
 (u(103),u(100),'dance','group_call'),(u(104),u(100),'general','callback'),(u(201),u(200),'general','appointments');
insert into audition_slots(id,session_id,starts_at,ends_at) values
  (u(111),u(101),'2090-01-02 18:00-05','2090-01-02 18:05-05'),
  (u(112),u(101),'2090-01-02 18:05-05','2090-01-02 18:10-05'),
  (u(113),u(102),'2090-01-03 18:00-05','2090-01-03 18:05-05'),
  (u(114),u(102),'2090-01-03 18:05-05','2090-01-03 18:10-05'),
  (u(115),u(102),'2090-01-03 18:10-05','2090-01-03 18:15-05'),
  (u(116),u(103),'2090-01-02 17:00-05','2090-01-02 17:05-05'),
  (u(117),u(103),'2090-01-03 17:00-05','2090-01-03 17:05-05'),
  (u(118),u(104),'2090-01-03 19:00-05','2090-01-03 19:05-05'),
  (u(119),u(101),'2090-01-02 18:10-05','2090-01-02 18:15-05'),
  (u(120),u(101),'2090-01-02 18:15-05','2090-01-02 18:20-05'),
  (u(121),u(102),'2090-01-03 18:15-05','2090-01-03 18:20-05'),
  (u(122),u(102),'2090-01-03 18:20-05','2090-01-03 18:25-05'),
  (u(211),u(201),'2090-01-03 18:00-05','2090-01-03 18:05-05');
insert into audition_submissions(id,project_id,person_id,form_id,slot_id,submitted_at)
 values (u(1),u(100),u(301),u(500),u(111),'2026-01-02'),
 (u(2),u(100),u(302),u(500),u(112),'2026-01-02'),
 (u(3),u(100),u(303),u(503),u(119),'2026-01-02'),
 (u(4),u(100),u(304),u(500),u(120),'2026-01-02'),
 (u(5),u(100),u(305),u(500),u(114),'2026-01-02');
insert into audition_submission_slots values (u(1),u(111),'acting'),(u(2),u(112),'acting'),
  (u(3),u(119),'acting'),(u(3),u(116),'dance'),(u(4),u(120),'acting'),(u(5),u(114),'acting');
insert into audition_form_fields values (u(503),'acting','{"same_day_as":"dance"}');
insert into audition_forms values(u(500),false,false,'2020-01-01');
set test.actor='00000000-0000-4000-8000-000000000099';
do $$begin
  begin perform move_test(1,111,113); raise exception 'Accepted unauthorized request';
  exception when others then if sqlerrm not like 'You do not have permission%' then raise; end if; end;
end$$;
set test.actor='00000000-0000-4000-8000-000000000001';
do $$begin
  begin perform move_test(1,111,211); raise exception 'Accepted cross-production request';
  exception when others then if sqlerrm not like 'Choose a published slot%' then raise; end if; end;
  begin perform move_test(1,111,111); raise exception 'Accepted same-slot move';
  exception when others then if sqlerrm not like 'Choose a different%' then raise; end if; end;
  begin perform move_test(1,111,118); raise exception 'Accepted callback destination';
  exception when others then if sqlerrm not like 'Choose a published slot%' then raise; end if; end;
  begin perform move_test(1,111,114,true); raise exception 'Accepted unauthorized override';
  exception when others then if sqlerrm not like 'Only production management%' then raise; end if; end;
  begin perform move_test(1,111,114); raise exception 'Accepted full destination';
  exception when others then if sqlerrm not like 'The destination is full%' then raise; end if; end;
  begin perform move_test(1,111,114,null); raise exception 'Null flag bypassed capacity';
  exception when others then if sqlerrm not like 'The destination is full%' then raise; end if; end;
  begin perform move_test(3,119,115); raise exception 'Accepted dependency mismatch';
  exception when others then if sqlerrm not like 'The linked audition times%' then raise; end if; end;
  if not exists(select 1 from audition_submission_slots where submission_id=u(3) and slot_id=u(119)) then raise exception 'Failed move lost original booking'; end if;
  perform reschedule_audition_registration(u(100),u(3),jsonb_build_object(
    'acting',jsonb_build_object('from',u(119),'to',u(115)),'dance',jsonb_build_object('from',u(116),'to',u(117))),'',false,false);
  if not exists(select 1 from audition_submission_slots where submission_id=u(3) and slot_id=u(117)) then raise exception 'Paired move failed'; end if;
end$$;
set test.actor='00000000-0000-4000-8000-000000000002';
do $$
declare event_id uuid;
begin
  event_id:=(move_test(1,111,114,true)->>'audit_id')::uuid;
  if (select capacity from audition_slots where id=u(114))<>1 then raise exception 'Override permanently changed capacity'; end if;
  if (select count(*) from audition_submission_slots where slot_id=u(114))<>2 then raise exception 'Override did not reserve seat'; end if;
  if (select occupied from list_audition_reschedule_slot_usage(u(100)) where slot_id=u(114))<>2 then raise exception 'Availability failed to update'; end if;
  if exists(select 1 from audition_submission_slots where slot_id=u(111)) then raise exception 'Old reservation was not released'; end if;
  if not exists(select 1 from audition_submissions where id=u(1) and slot_id=u(114) and answers='{"name":"Original answer"}' and original_attachment='resume.pdf' and submitted_at='2026-01-02')
    then raise exception 'Original record was not preserved'; end if;
  if not exists(select 1 from list_audition_reschedules(u(100)) where id=event_id and overridden and reason='Test reason' and notice_status='requested') then
    raise exception 'Missing audit history'; end if;
  if not audition_reschedule_notice_is_current(event_id) then raise exception 'Latest notice was not eligible'; end if;
  perform move_test(1,114,113);
  if audition_reschedule_notice_is_current(event_id) then raise exception 'Superseded notice remains eligible'; end if;
end$$;

insert into audition_sessions(id,project_id,booking_category,session_type)
 values(u(105),u(100),'auto_acting','appointments'),(u(106),u(100),'auto_acting','appointments'),
 (u(107),u(100),'dance','group_call'),(u(108),u(100),'dance','group_call');
update audition_sessions set auto_assign_session_id=u(107) where id=u(105);
update audition_sessions set auto_assign_session_id=u(108) where id=u(106);
insert into audition_slots(id,session_id,starts_at,ends_at) values
  (u(123),u(105),'2090-01-02 19:00-05','2090-01-02 19:05-05'),
  (u(124),u(106),'2090-01-03 19:00-05','2090-01-03 19:05-05'),
  (u(125),u(107),'2090-01-02 17:00-05','2090-01-02 17:05-05'),
  (u(126),u(108),'2090-01-03 17:00-05','2090-01-03 17:05-05');
insert into audition_submissions(id,project_id,person_id,form_id,slot_id) values(u(6),u(100),u(306),u(500),u(123));
insert into audition_submission_slots values(u(6),u(123),'acting');
do $$begin
  if not exists(select 1 from audition_submission_slots where submission_id=u(6) and slot_id=u(125) and field_key='acting__auto') then raise exception 'Fixture did not reserve linked call'; end if;
  perform move_test(6,123,124);
  if exists(select 1 from audition_submission_slots where slot_id=u(125)) or not exists(select 1 from audition_submission_slots where submission_id=u(6) and slot_id=u(126) and field_key='acting__auto')
    then raise exception 'Move did not release and reserve linked group call'; end if;
end$$;

set role authenticated;
do $$begin
  begin
    insert into audit_log(action) values('audition_rescheduled');
    raise exception 'A client forged a reschedule audit record';
  exception when insufficient_privilege then null; end;
end$$;
reset role;

-- Run the competing connections in scripts/audition-rescheduling-concurrency.test.mjs afterward.
