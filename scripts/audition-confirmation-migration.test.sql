-- Run only against an empty, disposable PostgreSQL database.
\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create role service_role;
create schema app_production_management;
set search_path = app_production_management, public;

create table project_google_calendar_settings (project_id uuid primary key, enabled boolean not null);
create table audition_forms (
  id uuid primary key, project_id uuid not null, public_token uuid unique, status text not null,
  closes_at timestamptz, allow_reschedule boolean not null, updated_at timestamptz not null, allow_cancel boolean default true
);
create table audition_form_fields(
  id uuid primary key default gen_random_uuid(), form_id uuid, field_key text, field_type text, settings jsonb,
  required boolean default false, options jsonb default '[]', conditional_logic jsonb default '{}'
);
create table audition_submissions (
  id uuid primary key, project_id uuid not null, person_id uuid not null, form_id uuid not null,
  applicant_token uuid unique not null, applicant_email text not null default 'student@example.com', updated_at timestamptz not null default now(),
  status text not null default 'submitted', audition_status text not null default 'registered', cancelled_at timestamptz,
  slot_id uuid, answers jsonb not null default '{}'
);
create table audition_sessions (
  id uuid primary key, project_id uuid, is_published boolean default true, booking_mode text default 'self_book',
  booking_category text, booking_opens_at timestamptz, booking_closes_at timestamptz, reschedule_deadline timestamptz,
  auto_assign_session_id uuid, cancel_deadline timestamptz, title text, location text
);
create table audition_slots (
  id uuid primary key, session_id uuid, starts_at timestamptz, status text default 'open',
  self_bookable boolean default true, capacity integer default 1, ends_at timestamptz
);
create table audition_submission_slots (
  submission_id uuid references audition_submissions, slot_id uuid references audition_slots,
  field_key text, unique(submission_id,field_key), unique (submission_id,slot_id)
);
create table rehearsal_conflict_responses (
  project_id uuid, person_id uuid, source_type text, source_id uuid, windows_snapshot jsonb, responses jsonb,
  one_off_conflicts jsonb, general_notes text, submitted_at timestamptz, updated_at timestamptz, unique(source_type,source_id)
);
create table audition_files (
  id uuid primary key default gen_random_uuid(), submission_id uuid references audition_submissions, field_key text, file_name text,
  file_data bytea, content_type text, file_size integer, created_at timestamptz not null default now()
);
\ir ../supabase/migrations/202607161000_linked_audition_blocks.sql
\ir ../supabase/migrations/202609140100_audition_capacity_guard.sql

insert into project_google_calendar_settings values ('00000000-0000-0000-0000-000000000001',true);
insert into audition_forms(id,project_id,public_token,status,closes_at,allow_reschedule,updated_at)
  values ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003','published',now()+interval '1 hour',true,'2026-01-01');
insert into audition_submissions(id,project_id,form_id,person_id,applicant_token) values
  ('00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000006');

\ir ../supabase/migrations/202611280200_audition_confirmation_emails.sql
\ir ../supabase/migrations/202611280300_audition_receipt_permissions.sql
\ir ../supabase/migrations/202611280400_audition_edit_field_permissions.sql

-- Match the production role boundary: private attachment metadata works,
-- but the service role cannot read file bytes or write bookings directly.
grant usage on schema app_production_management to service_role;
grant select on audition_submissions to service_role;
set role service_role;
select field_key,field_type,required,options,settings,conditional_logic
from audition_form_fields where form_id='00000000-0000-0000-0000-000000000002';
select af.field_key,af.file_name
from audition_submissions s left join audition_files af on af.submission_id=s.id
limit 0;
reset role;
do $$
begin
  if has_column_privilege('service_role','audition_files','file_data','SELECT')
    or has_table_privilege('service_role','audition_form_fields','SELECT')
    or has_table_privilege('service_role','audition_submission_slots','INSERT,DELETE')
    or has_function_privilege('anon','edit_applicant_audition(uuid,uuid,timestamptz,timestamptz,jsonb,jsonb)','EXECUTE')
    or not has_function_privilege('service_role','edit_applicant_audition(uuid,uuid,timestamptz,timestamptz,jsonb,jsonb)','EXECUTE')
    or not (select prosecdef from pg_proc where oid='edit_applicant_audition(uuid,uuid,timestamptz,timestamptz,jsonb,jsonb)'::regprocedure)
  then
    raise exception 'Applicant receipt or booking privileges are incorrect.';
  end if;
end $$;
update project_google_calendar_settings set audition_confirmation_enabled=true;
insert into audition_submissions(id,project_id,form_id,person_id,applicant_token) values
  ('00000000-0000-0000-0000-000000000007','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000008');

-- Two acting slots and two linked dance slots, with each pair on a different day.
insert into audition_sessions(id,project_id,booking_category) values
  ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000001','dance'),
  ('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001','dance'),
  ('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000001','acting'),
  ('00000000-0000-0000-0000-000000000013','00000000-0000-0000-0000-000000000001','acting');
insert into audition_slots(id,session_id,starts_at) values
  ('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000010',now()+interval '2 days'),
  ('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000011',now()+interval '3 days'),
  ('00000000-0000-0000-0000-000000000022','00000000-0000-0000-0000-000000000012',now()+interval '2 days'),
  ('00000000-0000-0000-0000-000000000023','00000000-0000-0000-0000-000000000013',now()+interval '3 days');
insert into audition_form_fields(form_id,field_key,field_type,settings) values
  ('00000000-0000-0000-0000-000000000002','dance','slot_selector','{"booking_category":"dance"}'),
  ('00000000-0000-0000-0000-000000000002','acting','slot_selector','{"booking_category":"acting","same_day_as":"dance"}'),
  ('00000000-0000-0000-0000-000000000002','headshot','file','{}');
insert into audition_submission_slots values
  ('00000000-0000-0000-0000-000000000007','00000000-0000-0000-0000-000000000020','dance'),
  ('00000000-0000-0000-0000-000000000007','00000000-0000-0000-0000-000000000022','acting'),
  ('00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000023','acting');

do $$
declare
  form_token uuid := '00000000-0000-0000-0000-000000000003';
  access_token uuid := '00000000-0000-0000-0000-000000000008';
  sub audition_submissions;
  result jsonb;
  new_pair jsonb := '{"dance":"00000000-0000-0000-0000-000000000021","acting":"00000000-0000-0000-0000-000000000023"}';
begin
  select * into sub from audition_submissions where applicant_token=access_token;
  if not sub.confirmation_requested or (select confirmation_requested from audition_submissions where id='00000000-0000-0000-0000-000000000004') then
    raise exception 'The opt-in must apply only to new registrations.';
  end if;
  if has_function_privilege('anon','edit_applicant_audition(uuid,uuid,timestamptz,timestamptz,jsonb,jsonb)','EXECUTE') then
    raise exception 'The applicant write RPC must be server-only.';
  end if;
  begin
    perform edit_applicant_audition(form_token,access_token,'2026-01-01',sub.updated_at,'{}',new_pair);
    raise exception 'UNEXPECTED: booked a full slot';
  exception when raise_exception then
    if sqlerrm not like '%filled%' then raise; end if;
  end;
  if (select count(*) from audition_submission_slots where submission_id=sub.id and slot_id in ('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000022')) <> 2 then
    raise exception 'An unsuccessful edit removed the original booking.';
  end if;
  delete from audition_submission_slots where submission_id<>sub.id;
  begin
    perform edit_applicant_audition(form_token,access_token,'2026-01-01',sub.updated_at,'{}',jsonb_set(new_pair,'{dance}','"00000000-0000-0000-0000-000000000020"'));
    raise exception 'UNEXPECTED: allowed a mismatched pair';
  exception when raise_exception then
    if sqlerrm not like '%same day%' then raise; end if;
  end;
  set local role service_role;
  result := edit_applicant_audition(form_token,access_token,'2026-01-01',sub.updated_at,'{"experience":"New experience","email":"not-my-email@example.com"}',new_pair);
  reset role;
  if result->>'booking_changed' <> 'true' or (select answers->>'email' from audition_submissions where id=sub.id) <> sub.applicant_email then
    raise exception 'The edit must preserve the booking identity and report the move.';
  end if;
  perform upload_public_audition_file(access_token,'headshot','first.jpg','image/jpeg','\x01');
  perform upload_public_audition_file(access_token,'headshot','second.jpg','image/jpeg','\x02');
  if (select count(*) from audition_files where submission_id=sub.id) <> 1 or (select file_name from audition_files where submission_id=sub.id) <> 'second.jpg' then
    raise exception 'A file replacement must update the existing attachment.';
  end if;
  update audition_forms set closes_at=now()-interval '1 minute';
  begin
    perform edit_applicant_audition(form_token,access_token,'2026-01-01',sub.updated_at,'{}',new_pair);
    raise exception 'UNEXPECTED: edited a closed registration';
  exception when raise_exception then
    if sqlerrm not like '%closed%' then raise; end if;
  end;
  begin
    perform manage_public_audition_submission(access_token,'reschedule','00000000-0000-0000-0000-000000000022');
    raise exception 'UNEXPECTED: rescheduled a closed registration via the older endpoint';
  exception when raise_exception then
    if sqlerrm not like '%closed%' then raise; end if;
  end;
  begin
    perform upload_public_audition_file(access_token,'headshot','late.jpg','image/jpeg','\x03');
    raise exception 'UNEXPECTED: uploaded after closing';
  exception when raise_exception then
    if sqlerrm not like '%closed%' then raise; end if;
  end;
end $$;
