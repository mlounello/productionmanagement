-- Run only in an empty disposable PostgreSQL instance as postgres.
\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create role service_role;
create schema app_production_management;
create schema app_playbill;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.user_id',true),'')::uuid $$;
set search_path=app_production_management,public;
create table projects(id uuid primary key,status text,operations_suspended boolean not null default false);
create table people(id uuid primary key, auth_user_id uuid);
create table project_publicity_submissions(
  id uuid primary key,project_id uuid,person_id uuid,bio text not null default '',headshot_url text not null default '',
  credited_name text not null default '',status text not null default 'draft',bio_required boolean not null default true,
  playbill_submission_status text not null default 'pending',playbill_sync_status text not null default 'not_ready',playbill_sync_error text not null default '',
  person_approved_at timestamptz,person_approved_by uuid,editorial_approved_at timestamptz,editorial_approved_by uuid,
  playbill_locked_at timestamptz,playbill_last_reconciled_at timestamptz,playbill_synced_at timestamptz,source_profile_version int not null default 1
);
create table external_links(local_entity_type text,local_entity_id uuid,external_app text,external_schema text,external_table text,external_id text,metadata jsonb default '{}',created_at timestamptz default now());
create table role_assignments(id uuid primary key,project_id uuid,person_id uuid,status text);
create table audit_log(entity_type text,entity_id uuid,action text,after_value jsonb,reason text);
create table outbound_email_jobs(project_id uuid,idempotency_key text,status text,last_error text,updated_at timestamptz);
create table app_playbill.shows(id uuid primary key,program_id uuid not null,status text not null default 'draft',is_published boolean not null default false);
create table app_playbill.people(
  id uuid primary key,program_id uuid not null,bio text default '',headshot_url text default '',full_name text default '',
  submission_status text not null default 'pending',production_management_approval_id uuid,production_management_person_id uuid,
  submitted_at timestamptz,submission_source text,source_profile_version int
);
create table app_playbill.submission_requests(id uuid primary key,status text,request_type text,submission_source text);
create function receive_playbill_publicity_change() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger sync_publicity_to_production_management after insert or update of bio,headshot_url,submission_status,production_management_approval_id on app_playbill.people
  for each row execute function receive_playbill_publicity_change();
\ir ../supabase/migrations/202607132359_phase1_playbill_publicity_safety.sql
\ir ../supabase/migrations/202611290500_bidirectional_playbill_bios.sql

do $$
declare
  project uuid:=gen_random_uuid();
  sh uuid:=gen_random_uuid();
  program uuid:=gen_random_uuid();
  pm_person uuid:=gen_random_uuid();
  pb_person uuid:=gen_random_uuid();
  sub_id uuid:=gen_random_uuid();
  newcomer uuid:=gen_random_uuid();
  newcomer_pb uuid:=gen_random_uuid();
  newcomer_sub uuid:=gen_random_uuid();
  assignment uuid:=gen_random_uuid();
  request uuid:=gen_random_uuid();
  duplicate_pb uuid:=gen_random_uuid();
  direct_person uuid:=gen_random_uuid();
  direct_pb uuid:=gen_random_uuid();
  direct_sub uuid:=gen_random_uuid();
  actor_user uuid:=gen_random_uuid();
  r jsonb;
  rich_bio text:='<p>Meet <a href="https://example.com">the team</a>.</p>';
begin
  insert into projects(id,status) values(project,'active');
  insert into app_playbill.shows(id,program_id) values(sh,program);
  insert into app_playbill.people(id,program_id,bio,headshot_url,submission_status)
    values(pb_person,program,rich_bio,'playbill-photo','approved'),(newcomer_pb,program,'','','pending'),(direct_pb,program,'','','draft');
  insert into project_publicity_submissions(id,project_id,person_id,bio,headshot_url)
    values(sub_id,project,pm_person,rich_bio,'production-photo'),(newcomer_sub,project,newcomer,'A new bio',''),(direct_sub,project,direct_person,'','');
  insert into external_links(local_entity_type,local_entity_id,external_app,external_schema,external_table,external_id,metadata)
    values ('project',project,'playbill','app_playbill','shows',sh::text,'{}'),
      ('person',pm_person,'playbill','app_playbill','people',pb_person::text,jsonb_build_object('show_id',sh)),
      ('person',newcomer,'playbill','app_playbill','people',newcomer_pb::text,jsonb_build_object('show_id',sh)),
      ('person',direct_person,'playbill','app_playbill','people',direct_pb::text,jsonb_build_object('show_id',sh));

  update app_playbill.people set bio='<em>A Playbill-first draft</em>' where id=direct_pb;
  if not exists(select 1 from project_publicity_submissions where id=direct_sub and bio='<em>A Playbill-first draft</em>' and status='draft')
    or (select production_management_approval_id from app_playbill.people where id=direct_pb) is not null
  then raise exception 'A Playbill-first draft was not imported before the approval pointer existed.'; end if;

  insert into outbound_email_jobs(project_id,idempotency_key,status) values
    (project,'pm-publicity-'||sub_id||'-test','queued'),(project,'pm-publicity-'||newcomer_sub||'-test','queued');
  if has_function_privilege('authenticated','app_production_management.reconcile_playbill_bio(uuid,boolean,boolean)','EXECUTE')
    or has_function_privilege('anon','app_production_management.reconcile_playbill_bios_batch(integer,boolean)','EXECUTE')
    or has_function_privilege('service_role','app_production_management.push_publicity_to_playbill_after_bio_check(uuid)','EXECUTE')
  then raise exception 'A private bridge function is exposed.'; end if;
  r:=reconcile_playbill_bio(sub_id,false,false);
  if r->>'state' is distinct from 'matched' or (select production_management_approval_id from app_playbill.people where id=pb_person) is not null
  then raise exception 'Read-side reconcile wrote to Playbill with writes disabled.'; end if;
  r:=reconcile_playbill_bio(sub_id,false,true);
  if r->>'playbill_status' is distinct from 'approved'
    or not exists(select 1 from app_playbill.people where id=pb_person and production_management_approval_id=sub_id and submission_status='approved' and bio=rich_bio and headshot_url='playbill-photo')
    or not exists(select 1 from project_publicity_submissions where id=sub_id and status='approved' and bio=rich_bio and headshot_url='production-photo')
    or not exists(select 1 from outbound_email_jobs where idempotency_key='pm-publicity-'||sub_id||'-test' and status='cancelled')
    or not exists(select 1 from outbound_email_jobs where idempotency_key='pm-publicity-'||newcomer_sub||'-test' and status='queued')
  then raise exception 'Matching approval repair changed copy or status.'; end if;
  insert into people(id,auth_user_id) values(pm_person,actor_user);
  perform set_config('test.user_id',actor_user::text,true);
  begin
    perform approve_my_project_publicity(sub_id);
    raise exception 'Stale person approval reopened an approved record.';
  exception when raise_exception then
    if sqlerrm not like 'This production bio is not ready%' then raise; end if;
  end;

  update app_playbill.people set bio='<em>Playbill edit</em>' where id=pb_person;
  if not exists(select 1 from project_publicity_submissions where id=sub_id and bio='<em>Playbill edit</em>' and status='approved') then
    raise exception 'A one-sided rich Playbill edit did not mirror immediately.'; end if;
  update project_publicity_submissions set bio='Local draft',status='draft' where id=sub_id;
  update app_playbill.people set bio='Independent Playbill edit' where id=pb_person;
  r:=push_publicity_to_playbill(sub_id);
  if r->>'state' is distinct from 'review'
    or not exists(select 1 from project_publicity_submissions where id=sub_id and bio='Local draft' and playbill_review_reason<>'')
    or not exists(select 1 from app_playbill.people where id=pb_person and bio='Independent Playbill edit' and submission_status='approved')
  then raise exception 'Diverging edits were not protected.'; end if;
  update app_playbill.people set submission_status='locked' where id=pb_person;
  if (push_publicity_to_playbill(sub_id))->>'state' is distinct from 'review' then raise exception 'A differing locked Playbill bio could be pushed.'; end if;
  update project_publicity_submissions set bio='Independent Playbill edit' where id=sub_id;
  r:=reconcile_playbill_bio(sub_id,false,true);
  if r->>'playbill_status' is distinct from 'locked'
    or not exists(select 1 from project_publicity_submissions where id=sub_id and playbill_submission_status='locked' and playbill_review_reason='')
  then raise exception 'Lock did not reconcile once the bios matched.'; end if;

  r:=reconcile_playbill_bio(newcomer_sub,false,true);
  if r->>'state' is distinct from 'ready' or (select status from project_publicity_submissions where id=newcomer_sub)<>'draft'
  then raise exception 'A saved local draft was not left waiting for person approval.'; end if;
  insert into role_assignments values(assignment,project,newcomer,'accepted');
  insert into app_playbill.submission_requests values(request,'pending','bio',null);
  insert into external_links(local_entity_type,local_entity_id,external_app,external_schema,external_table,external_id)
    values('role_assignment',assignment,'playbill','app_playbill','submission_requests',request::text);
  update project_publicity_submissions set status='person_approved' where id=newcomer_sub;
  r:=push_publicity_to_playbill(newcomer_sub);
  if r->>'state' is distinct from 'pushed'
    or not exists(select 1 from app_playbill.people where id=newcomer_pb and submission_status='submitted' and bio='A new bio')
    or not exists(select 1 from app_playbill.submission_requests where id=request and status='submitted')
  then raise exception 'Normal approved outbound submission regressed.'; end if;
  update app_playbill.people set submission_status='approved' where id=newcomer_pb;
  r:=push_publicity_to_playbill(newcomer_sub);
  if r->>'state' is distinct from 'matched' or (select submission_status from app_playbill.people where id=newcomer_pb)<>'approved'
  then raise exception 'An approved copy was resubmitted.'; end if;

  insert into app_playbill.people(id,program_id) values(duplicate_pb,program);
  insert into external_links(local_entity_type,local_entity_id,external_app,external_schema,external_table,external_id,metadata)
    values('person',newcomer,'playbill','app_playbill','people',duplicate_pb::text,jsonb_build_object('show_id',sh));
  if (reconcile_playbill_bio(newcomer_sub,false,true))->>'state' is distinct from 'review' then raise exception 'Ambiguous identity was not held.'; end if;
  update projects set operations_suspended=true where id=project;
  if (reconcile_playbill_bio(newcomer_sub,false,true))->>'state' is distinct from 'inactive' then raise exception 'Paused project was changed.'; end if;
  if (reconcile_playbill_bios_batch(100,true))->>'inspected' is distinct from '0' then raise exception 'Paused project was included in the batch.'; end if;
end $$;
