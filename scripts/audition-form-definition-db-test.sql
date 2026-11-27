-- Run with psql -X -v ON_ERROR_STOP=1 against a disposable, empty PostgreSQL database.
-- Deliberately uses a minimal schema to verify the function transactions apart from Supabase.
create role anon;
create role authenticated;
create schema app_production_management;
set search_path = app_production_management, public;

create function can_manage_auditions(uuid) returns boolean language sql stable as $$
  select $1 = 'a0000000-0000-4000-8000-000000000001'::uuid
    and current_setting('app.fixture_manager', true) = 'on'
$$;

create table audition_forms (
  id uuid primary key default gen_random_uuid(), project_id uuid not null, title text not null,
  description text not null default '', version int not null default 1,
  settings jsonb not null default '{}', allow_reschedule boolean not null default true,
  allow_cancel boolean not null default true, status text not null default 'draft',
  updated_at timestamptz not null default clock_timestamp()
);
create table audition_form_sections (
  id uuid primary key default gen_random_uuid(), form_id uuid not null references audition_forms(id),
  section_key text not null, title text not null, description text, section_type text, sort_order int,
  settings jsonb not null default '{}', updated_at timestamptz not null default now(), unique(form_id,section_key)
);
create table audition_form_fields (
  id uuid primary key default gen_random_uuid(), form_id uuid not null references audition_forms(id),
  section_key text not null, field_key text not null, label text not null, field_type text, required boolean,
  options jsonb, sort_order int, help_text text, placeholder text, sensitivity text, profile_field text,
  conditional_logic jsonb, export_group text, settings jsonb, unique(form_id,field_key)
);
grant usage on schema app_production_management to authenticated, anon;
grant select, insert, update, delete on all tables in schema app_production_management to authenticated;

\ir ../supabase/migrations/202611270100_atomic_audition_form_edits.sql

do $$
begin
  if has_function_privilege('anon', 'save_audition_form_definition(uuid,uuid,timestamptz,jsonb,jsonb)', 'EXECUTE') then
    raise exception 'Anonymous role should not have execute permission';
  end if;
end;
$$;

set role authenticated;
set app.fixture_manager = 'on';
insert into audition_forms(id, project_id, title) values
  ('a0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','Auditions');
insert into audition_form_sections (form_id, section_key, title, settings) values
  ('a0000000-0000-4000-8000-000000000002','contact','Contact','{"retained":true}');
insert into audition_form_fields (form_id, section_key, field_key, label) values
  ('a0000000-0000-4000-8000-000000000002','contact','name','Name');

do $$
declare
  p constant uuid := 'a0000000-0000-4000-8000-000000000001';
  f constant uuid := 'a0000000-0000-4000-8000-000000000002';
  sections constant jsonb := '[{"section_key":"contact","title":"Edited","description":"","section_type":"standard","sort_order":10}]';
  questions constant jsonb := '[{"section_key":"contact","field_key":"name","label":"New wording","field_type":"short_text","required":true,"options":[],"sort_order":10,"help_text":"","placeholder":"","sensitivity":"standard","profile_field":"","conditional_logic":{},"export_group":"identity","settings":{}}]';
  revision timestamptz;
  original_id uuid;
  copied uuid;
begin
  select updated_at into revision from audition_forms where id = f;
  select id into original_id from audition_form_fields where form_id = f;
  begin
    perform save_audition_form_definition(p,f,revision,sections,jsonb_set(questions,'{0,label}','null'));
    raise exception 'Expected field write failure';
  exception when not_null_violation then null;
  end;
  if (select title from audition_form_sections where form_id = f) <> 'Contact' then
    raise exception 'Earlier section write was not rolled back';
  end if;
  perform save_audition_form_definition(p,f,revision,sections,questions);
  if not exists(select 1 from audition_form_fields where form_id = f and id = original_id and label = 'New wording') then
    raise exception 'Stable field identity or saved wording lost';
  end if;
  begin
    perform save_audition_form_definition(p,f,revision,sections,questions);
    raise exception 'Expected stale revision rejection';
  exception when raise_exception then
    if sqlerrm not like 'This form changed%' then raise; end if;
  end;
  update audition_forms set status = 'published' where id = f returning updated_at into revision;
  begin
    perform save_audition_form_definition(p,f,revision,sections,questions);
    raise exception 'Expected published rejection';
  exception when raise_exception then
    if sqlerrm not like 'Create a new version%' then raise; end if;
  end;
  copied := copy_audition_form_version(p,f);
  if not exists(select 1 from audition_forms where id = copied and status = 'draft' and version = 2)
     or not exists(select 1 from audition_form_fields where form_id = copied and field_key = 'name' and label = 'New wording')
     or not exists(select 1 from audition_form_sections where form_id = copied and settings = '{"retained":true}') then
    raise exception 'Copy did not preserve definition metadata';
  end if;
  perform set_config('app.fixture_manager','off',true);
  begin
    perform copy_audition_form_version(p,f);
    raise exception 'Expected permission rejection';
  exception when raise_exception then
    if sqlerrm not like 'You do not have permission%' then raise; end if;
  end;
end;
$$;
