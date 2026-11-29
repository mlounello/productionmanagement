-- Run only in an empty disposable PostgreSQL database.
\set ON_ERROR_STOP on
\ir audition-handoff-migration.test.sql
set search_path=app_production_management,public;
create function get_user_role() returns text language sql as $$ select coalesce(current_setting('test.role',true),'') $$;
create or replace function has_app_role(text[]) returns boolean language sql as $$ select get_user_role()='owner' $$;
create function has_project_role(uuid,text[]) returns boolean language sql as $$ select false $$;
create or replace function can_manage_auditions(uuid) returns boolean language sql as $$
  select $1::text=coalesce(current_setting('test.director_project',true),'') and auth.uid() is not null $$;
create table projects(id uuid primary key,title text);
create table people(id uuid primary key,full_name text);
create table project_roles(id uuid primary key,project_id uuid,role_group text,name text);
create table role_acceptance_templates(id uuid primary key,template_type text,active boolean,version integer,name text,introduction text,sections jsonb);
create table project_role_acceptance_settings(project_id uuid,tech_schedule text,performance_schedule text,rehearsal_schedule text,cast_sections jsonb,crew_sections jsonb,cast_introduction text,crew_introduction text,expires_days integer);
create table role_assignments(project_id uuid,person_id uuid,role_id uuid,status text);
create table audition_reviews(submission_id uuid,reviewer_user_id uuid,notes text default '',recommendation text default '',unique(submission_id,reviewer_user_id));
create table audition_character_reads(submission_id uuid,project_role_id uuid,marked_by uuid,unique(submission_id,project_role_id));
create table audition_submission_slots(submission_id uuid,slot_id uuid);
create table callback_invitations(project_id uuid,submission_id uuid,slot_id uuid,status text,expires_at timestamptz,updated_at timestamptz);
create table outbound_email_jobs(idempotency_key text,project_id uuid,status text,last_error text,updated_at timestamptz);
create table communication_campaigns(id uuid primary key,project_id uuid,message_type text,status text);
create table communication_recipients(campaign_id uuid,audition_submission_id uuid,status text);
alter table audition_submissions add column slot_id uuid,add column audition_status text default 'registered',add column room_recommendation text default '',add column casting_status text default 'not_reviewed';
alter table casting_drafts add column status text default 'draft',add column revision integer default 1,
  add column role_id uuid,
  add column coverage_type text default 'none',add column covered_role_ids uuid[] default '{}',
  add column additional_duties text default '',add column actor_notes text default '';
alter table casting_offers alter column id type uuid using gen_random_uuid(),alter column id set default gen_random_uuid(),
  add column draft_revision integer,add column template_id uuid,add column created_by uuid,add column expires_at timestamptz,
  add column status text default 'prepared',add column delivery_status text default 'not_sent';
grant usage on schema app_production_management to authenticated;
grant select,insert,update on casting_drafts to authenticated;
alter table casting_drafts enable row level security;
\ir ../supabase/migrations/202611290200_director_workflow.sql
grant execute on function prepare_casting_offer(uuid,integer) to authenticated;

do $$
declare
  project uuid:=gen_random_uuid();
  actor_id uuid:=gen_random_uuid();
  submission uuid:=gen_random_uuid();
  cast_role uuid:=gen_random_uuid();
  draft uuid:=gen_random_uuid();
  audition_slot uuid:=gen_random_uuid();
  callback_slot uuid:=gen_random_uuid();
  reviewer_a uuid:=gen_random_uuid();
  reviewer_b uuid:=gen_random_uuid();
  prepared uuid;
  removed uuid[];
begin
  insert into projects values(project,'Test production');
  insert into people values(actor_id,'Test actor');
  insert into project_roles values(cast_role,project,'cast','The lead');
  insert into role_acceptance_templates values(gen_random_uuid(),'cast',true,1,'Offer','Welcome','[]');
  insert into project_role_acceptance_settings values(project,'Tech','Performance','Rehearsals',null,null,null,null,14);
  insert into audition_submissions(id,project_id,person_id,status,submitted_at,answers,slot_id) values(submission,project,actor_id,'submitted',now(),'{"conflicts":"do not lose"}',audition_slot);
  insert into audition_submission_slots values(submission,audition_slot);
  insert into callback_invitations values(project,submission,callback_slot,'booked',now()+interval '1 day',now());
  insert into outbound_email_jobs values('pm-audition-confirmation-'||submission::text,project,'queued',null,now());
  insert into audition_reviews(submission_id,reviewer_user_id,notes,recommendation) values(submission,reviewer_a,'First director','cast'),(submission,reviewer_b,'Second director','discuss');
  update audition_reviews set callback_notes='Second-round note' where submission_id=submission and reviewer_user_id=reviewer_a;
  perform set_config('test.user_id',reviewer_a::text,true);
  perform set_config('test.director_project',project::text,true);
  perform set_config('test.role','director',true);
  perform sync_audition_room_casting(project,submission,'consider','{}');
  if (select recommendation from audition_reviews where submission_id=submission and reviewer_user_id=reviewer_a)<>'cast'
    or (select room_recommendation from audition_submissions where id=submission)<>'consider'
  then raise exception 'Team decision overwrote independent reviewer recommendation.'; end if;

  set local role authenticated;
  insert into casting_drafts(id,project_id,person_id,role_id,source_audition_submission_id) values(draft,project,actor_id,cast_role,submission);
  prepared:=prepare_casting_offer(draft,1);
  if prepared is null then raise exception 'Director could not prepare the offer.'; end if;
  begin
    perform archive_audition_applicant(project,submission);
    raise exception 'Unexpected director removal';
  exception when raise_exception then
    if sqlerrm not like 'Only production management%' then raise; end if;
  end;
  reset role;
  if (select delivery_status from casting_offers where id=prepared)<>'not_sent' then raise exception 'Preparation opened delivery.'; end if;
  update casting_offers set delivery_status='sent' where id=prepared;
  if director_casting_draft_access(project,actor_id,cast_role) then raise exception 'Director kept issued offer editing access.'; end if;
  begin
    update casting_drafts set status='withdrawn' where id=draft;
    raise exception 'Unexpected change to issued offer';
  exception when raise_exception then
    if sqlerrm not like 'An offer was already issued%' then raise; end if;
  end;
  perform set_config('test.role','owner',true);
  begin
    perform archive_audition_applicant(project,submission);
    raise exception 'Unexpected removal of issued offer';
  exception when raise_exception then
    if sqlerrm not like 'This applicant has an issued offer%' then raise; end if;
  end;
  update casting_offers set delivery_status='not_sent' where id=prepared;
  removed:=archive_audition_applicant(project,submission);
  if cardinality(removed)<>2 or not (audition_slot=any(removed) and callback_slot=any(removed))
    or (select status from callback_invitations where submission_id=submission)<>'expired'
    or (select status from audition_submissions where id=submission)<>'cancelled'
    or (select answers->>'conflicts' from audition_submissions where id=submission)<>'do not lose'
    or (select status from outbound_email_jobs where project_id=project)<>'cancelled'
    or (select status from casting_drafts where id=draft)<>'withdrawn'
    or (select count(*) from audition_reviews where submission_id=submission)<>2
    or (select notes from audition_reviews where submission_id=submission and reviewer_user_id=reviewer_a)<>'First director'
  then raise exception 'Archive lost history or failed to invalidate active bookings/drafts.'; end if;
end $$;
