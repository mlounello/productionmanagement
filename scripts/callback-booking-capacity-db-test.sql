-- Run with psql from the repository root against a fresh disposable database.
\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create schema app_production_management;
set search_path = app_production_management, public;
grant usage on schema app_production_management to anon, authenticated;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create function can_manage_auditions(target_project uuid) returns boolean language sql stable as $$
  select auth.uid() = md5('manager')::uuid and target_project = md5('show')::uuid
$$;
create table projects (id uuid primary key, title text);
create table people (id uuid primary key, preferred_name text, full_name text, email text);
create table audition_submissions (
  id uuid primary key, person_id uuid references people(id), cancelled_at timestamptz, callback_status text
);
create table audition_sessions (
  id uuid primary key, project_id uuid references projects(id), session_type text, booking_mode text, is_published boolean,
  starts_at timestamptz, booking_opens_at timestamptz, booking_closes_at timestamptz,
  capacity int, slots_per_interval int, archived_at timestamptz
);
create table audition_slots (
  id uuid primary key, session_id uuid references audition_sessions(id), starts_at timestamptz,
  capacity int, slot_type text, status text
);
create table audition_submission_slots (
  submission_id uuid references audition_submissions(id), slot_id uuid references audition_slots(id),
  field_key text, primary key(submission_id,slot_id)
);
create table callback_invitations (
  id uuid primary key, project_id uuid references projects(id), submission_id uuid references audition_submissions(id),
  public_token uuid unique, status text, expires_at timestamptz, slot_id uuid references audition_slots(id),
  responded_at timestamptz, updated_at timestamptz
);
\i supabase/migrations/202607241300_callback_booking_mode.sql
\i supabase/migrations/202609140100_audition_capacity_guard.sql

insert into projects values (md5('show')::uuid, 'Fixture Show'), (md5('other')::uuid, 'Other Show');
insert into people select md5('person-'||n)::uuid, '', 'Applicant '||n, n||'@example.test' from generate_series(1,20) n;
insert into audition_submissions select md5('submission-'||n)::uuid, md5('person-'||n)::uuid, null, 'invited' from generate_series(1,20) n;
insert into audition_sessions (id,project_id,session_type,booking_mode,is_published,starts_at,capacity,slots_per_interval) values
  (md5('group')::uuid, md5('show')::uuid, 'callback', 'self_book', true, now()+interval '1 day', 10, 10),
  (md5('individual')::uuid, md5('show')::uuid, 'callback', 'self_book', true, now()+interval '2 days', 1, 1);
insert into audition_slots values
  (md5('slot')::uuid, md5('group')::uuid, now()+interval '1 day', 10, 'callback', 'open'),
  (md5('appointment')::uuid, md5('individual')::uuid, now()+interval '2 days', 1, 'individual', 'open');
insert into audition_submission_slots select md5('submission-'||n)::uuid, md5('slot')::uuid, 'callback_booking' from generate_series(1,10) n;
insert into callback_invitations (id,project_id,submission_id,public_token,status,slot_id)
select md5('invite-'||n)::uuid, md5('show')::uuid, md5('submission-'||n)::uuid, md5('token-'||n)::uuid,
  case when n<=10 then 'booked' else 'invited' end, case when n<=10 then md5('slot')::uuid end
from generate_series(1,20) n;

do $$
begin
  begin
    perform respond_to_callback_invitation(md5('token-11')::uuid, 'book', md5('slot')::uuid);
    raise exception 'Expected the old limit to block the eleventh callback RSVP';
  exception when raise_exception then
    if sqlerrm not like 'That callback time has just filled.%' then raise; end if;
  end;
end $$;

\i supabase/migrations/202612090100_uncap_group_callback_rsvps.sql

do $$
begin
  begin
    perform respond_to_callback_invitation(md5('token-11')::uuid, 'book', md5('slot')::uuid);
    raise exception 'Expected the original trigger to reject the eleventh callback RSVP';
  exception when raise_exception then
    if sqlerrm not like 'That audition slot has just filled.%' then raise; end if;
  end;
end $$;

\i supabase/migrations/202612090200_uncap_group_callback_booking_trigger.sql

set role anon;
do $$
declare n integer;
begin
  for n in 11..20 loop
    perform respond_to_callback_invitation(md5('token-'||n)::uuid, 'book', md5('slot')::uuid);
  end loop;
  perform respond_to_callback_invitation(md5('token-20')::uuid, 'book', md5('slot')::uuid);
  perform respond_to_callback_invitation(md5('token-20')::uuid, 'book', md5('appointment')::uuid);
  begin
    perform respond_to_callback_invitation(md5('token-19')::uuid, 'book', md5('appointment')::uuid);
    raise exception 'Expected a full appointment to reject another RSVP';
  exception when raise_exception then
    if sqlerrm not like 'That callback time has just filled.%' then raise; end if;
  end;
  begin
    perform respond_to_callback_invitation(md5('never invited')::uuid, 'book', md5('slot')::uuid);
    raise exception 'Expected an invitation to be required';
  exception when raise_exception then
    if sqlerrm not like 'This callback invitation is unavailable or expired.%' then raise; end if;
  end;
end $$;
reset role;

do $$
begin
  begin
    insert into audition_submission_slots values (md5('submission-19')::uuid, md5('appointment')::uuid, 'callback_booking');
    raise exception 'Expected the trigger to enforce individual appointment capacity on a direct write';
  exception when raise_exception then
    if sqlerrm not like 'That audition slot has just filled.%' then raise; end if;
  end;
  begin
    update audition_submission_slots set slot_id = md5('slot')::uuid, field_key = 'audition_time'
    where submission_id = md5('submission-20')::uuid and slot_id = md5('appointment')::uuid;
    raise exception 'Expected a non-callback booking to keep the existing capacity rule';
  exception when raise_exception then
    if sqlerrm not like 'That audition slot has just filled.%' then raise; end if;
  end;
  if (select count(*) from audition_submission_slots where slot_id=md5('slot')::uuid) <> 19
     or (select count(*) from audition_submission_slots where slot_id=md5('appointment')::uuid) <> 1
     or (select count(*) from callback_invitations where status='booked') <> 20 then
    raise exception 'Expected all invitations confirmed, with original group bookings preserved';
  end if;
end $$;
