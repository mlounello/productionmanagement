-- Run only in an empty, disposable PostgreSQL database.
\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create schema app_production_management;
set search_path=app_production_management,public;
create function auth.uid() returns uuid language sql as $$ select '11111111-1111-1111-1111-111111111111'::uuid $$;
create function auth.role() returns text language sql as $$ select current_setting('test.auth_role',true) $$;
create function get_user_role() returns text language sql as $$ select current_setting('test.app_role',true) $$;
create function has_project_role(uuid,text[]) returns boolean language sql as $$ select false $$;
create table projects(id uuid primary key, status text not null);
create table audit_log(entity_type text,entity_id uuid,action text,before_value jsonb,after_value jsonb,changed_by uuid,reason text);
create table outbound_email_jobs(id uuid primary key default gen_random_uuid(),project_id uuid,idempotency_key text,status text default 'queued',attempts integer default 0,next_attempt_at timestamptz default now(),created_at timestamptz default now(),sent_at timestamptz,updated_at timestamptz,locked_at timestamptz,last_error text);
create table audition_forms(id uuid primary key,status text,closes_at timestamptz);
create table audition_submissions(id uuid primary key, project_id uuid,form_id uuid, applicant_token uuid, status text,audition_status text,cancelled_at timestamptz,slot_id uuid,answers jsonb);
create table audition_files(submission_id uuid,file_data bytea);
create table callback_invitations(project_id uuid,status text,slot_id uuid,responded_at timestamptz);
create table casting_offers(project_id uuid,responded_at timestamptz,released_at timestamptz,delivery_status text);
create table role_acceptance_requests(project_id uuid,submitted_at timestamptz,answers jsonb);
create table project_publicity_submissions(id uuid primary key,project_id uuid,bio text,headshot_url text,credited_name text,bio_required boolean,status text);
create function manage_open_audition_booking_internal(uuid,text,uuid) returns jsonb language sql as $$ select '{"ok":true}'::jsonb $$;
grant usage on schema app_production_management to anon,authenticated,service_role;

insert into projects values('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','paused');
insert into project_publicity_submissions(id,project_id,bio) values('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Original bio');
insert into outbound_email_jobs(idempotency_key) values('pm-publicity-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb-2026-11-29'),('availability-access-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa-example');
\ir ../supabase/migrations/202611290400_production_closeout.sql

do $$
declare
  target constant uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  other uuid:=gen_random_uuid();
  form uuid:=gen_random_uuid();
  access uuid:=gen_random_uuid();
  sub uuid:=gen_random_uuid();
  other_job uuid;
  old_job uuid;
  new_job uuid;
  sql_text text;
begin
  insert into projects(id,status) values(other,'active');
  insert into audition_forms values(form,'published',null);
  insert into audition_submissions values(sub,target,form,access,'submitted','registered',null,null,'{"original":true}');
  insert into callback_invitations values(target,'invited',null,null);
  insert into casting_offers values(target,null,null,'sent');
  insert into role_acceptance_requests values(target,now(),'{"signed":true}'),(target,null,null);
  insert into outbound_email_jobs(project_id,status) values(target,'processing') returning id into old_job;
  insert into outbound_email_jobs(project_id) values(other) returning id into other_job;
  if (select count(*) from outbound_email_jobs where project_id=target and status='queued')<>2 then raise exception 'Legacy scoped deliveries were not identified.'; end if;

  perform set_config('test.app_role','staff',true);
  set local role authenticated;
  begin
    perform set_production_closeout(target,'close','');
    raise exception 'Unauthorized closeout allowed.';
  exception when raise_exception then
    if sqlerrm not like 'Only the owner%' then raise; end if;
  end;
  perform set_config('test.app_role','owner',true);
  perform set_production_closeout(target,'close','Strike finished.');
  reset role;
  if not exists(select 1 from projects where id=target and status='archived' and operations_suspended and pre_close_status='paused' and closed_at is not null)
    or not exists(select 1 from audit_log where entity_id=target and action='production_close' and reason='Strike finished.')
    or (select count(*) from outbound_email_jobs where project_id=target and status='cancelled')<>2
    or not exists(select 1 from role_acceptance_requests where project_id=target and answers->>'signed'='true')
    or not exists(select 1 from audition_submissions where id=sub and answers->>'original'='true')
  then raise exception 'Closeout changed history, failed to pause, or missed queued messages.'; end if;

  foreach sql_text in array array[
    format('select manage_public_audition_submission(%L,%L,null)',access,'cancel'),
    format('update audition_submissions set answers=%L where id=%L','{}',sub),
    format('insert into audition_files(submission_id) values(%L)',sub),
    format('update callback_invitations set status=%L where project_id=%L','declined',target),
    format('update casting_offers set responded_at=now() where project_id=%L',target),
    format('update role_acceptance_requests set submitted_at=now() where project_id=%L and submitted_at is null',target),
    format('insert into outbound_email_jobs(project_id) values(%L)',target)
  ] loop
    begin
      execute sql_text;
      raise exception 'Closed workflow was not blocked: %',sql_text;
    exception when raise_exception then
      if sqlerrm not like 'This production is closed%' then raise; end if;
    end;
  end loop;
  update project_publicity_submissions set bio='New profile bio' where project_id=target;
  if not exists(select 1 from project_publicity_submissions where project_id=target and bio='Original bio') then raise exception 'Historical publicity was overwritten.'; end if;

  perform set_production_closeout(target,'reopen','');
  if not exists(select 1 from projects where id=target and status='paused' and operations_suspended) then raise exception 'Reopen restarted live operations.'; end if;
  perform set_config('test.auth_role','service_role',true);
  if (select count(*) from claim_outbound_email_jobs(10,other_job,500))<>1 then raise exception 'Other projects were affected.'; end if;
  update outbound_email_jobs set status='queued',created_at=(select closed_at-interval '1 second' from projects where id=target) where id=old_job;
  if (select count(*) from claim_outbound_email_jobs(10,old_job,500))<>0 then raise exception 'Paused work was claimed.'; end if;
  perform set_production_closeout(target,'resume','');
  if (select count(*) from claim_outbound_email_jobs(10,old_job,500))<>0 then raise exception 'Old project email restarted after resuming.'; end if;
  insert into outbound_email_jobs(project_id,created_at) values(target,clock_timestamp()) returning id into new_job;
  if (select count(*) from claim_outbound_email_jobs(10,new_job,500))<>1 then raise exception 'New mail did not resume.'; end if;
  perform manage_public_audition_submission(access,'cancel',null);
  if (select count(*) from audit_log where entity_id=target)<>3 then raise exception 'Lifecycle audit missing.'; end if;
end $$;
