begin;
set local lock_timeout = '5s';

alter table app_production_management.projects
  add column if not exists production_book_enabled boolean not null default false,
  add column if not exists production_timezone text not null default 'America/New_York';

-- Deploy the book without changing existing project onboarding settings.

create table if not exists app_production_management.production_book_settings (
  project_id uuid primary key references app_production_management.projects(id) on delete cascade,
  overview text not null default '',
  venue_details text not null default '',
  contact_email text not null default '',
  default_contact_visibility text not null default 'none'
    check (default_contact_visibility in ('none','email','phone','email_phone')),
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists app_production_management.production_book_audiences (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  slug text not null,
  name text not null,
  description text not null default '',
  sections text[] not null default array['overview','directory','resources','schedule','announcements'],
  role_groups text[] not null default '{}',
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(project_id, slug)
);

create table if not exists app_production_management.production_book_audience_people (
  audience_id uuid not null references app_production_management.production_book_audiences(id) on delete cascade,
  person_id uuid not null references app_production_management.people(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key(audience_id, person_id)
);

create table if not exists app_production_management.production_book_permissions (
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  permission text not null check (permission in (
    'manage_book','manage_schedule','manage_calls','manage_resources','manage_announcements',
    'manage_reports','publish','manage_acknowledgments','manage_audiences','manage_access_links',
    'manage_templates','export_restricted'
  )),
  granted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key(project_id,user_id,permission)
);

create table if not exists app_production_management.production_book_access_links (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  label text not null,
  token_hash text not null unique,
  scope_type text not null check (scope_type in ('general','audience','person','calendar')),
  audience_id uuid references app_production_management.production_book_audiences(id) on delete cascade,
  person_id uuid references app_production_management.people(id) on delete cascade,
  expires_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check ((scope_type='audience')=(audience_id is not null)),
  check ((scope_type in ('person','calendar'))=(person_id is not null))
);

create table if not exists app_production_management.production_book_resources (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  name text not null,
  url text not null,
  description text not null default '',
  category text not null default 'General',
  audience_ids uuid[] not null default '{}',
  department text not null default '',
  person_ids uuid[] not null default '{}',
  sort_order integer not null default 0,
  active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists app_production_management.production_schedule_details (
  calendar_item_id uuid primary key references app_production_management.calendar_items(id) on delete cascade,
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  event_type text not null default 'custom',
  rehearsal_objectives text not null default '',
  material text not null default '',
  publication_status text not null default 'draft' check (publication_status in ('draft','published','canceled')),
  published_at timestamptz,
  published_by uuid references auth.users(id) on delete set null,
  audience_ids uuid[] not null default '{}',
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists app_production_management.production_event_calls (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  calendar_item_id uuid not null references app_production_management.calendar_items(id) on delete cascade,
  target_type text not null check (target_type in ('production','audience','role_group','department','role','person')),
  target_id uuid,
  target_key text not null default '',
  call_at timestamptz not null,
  release_at timestamptz,
  notes text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (release_at is null or release_at >= call_at)
);

create table if not exists app_production_management.production_announcements (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  title text not null,
  body text not null,
  status text not null default 'draft' check(status in ('draft','published','archived')),
  pinned boolean not null default false,
  audience_ids uuid[] not null default '{}',
  department text not null default '',
  person_ids uuid[] not null default '{}',
  published_at timestamptz,
  expires_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists app_production_management.production_acknowledgment_requests (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  subject_type text not null check(subject_type in ('calendar_item','announcement','call_sheet')),
  subject_id uuid not null,
  person_id uuid not null references app_production_management.people(id) on delete cascade,
  subject_revision integer not null default 1,
  due_at timestamptz,
  acknowledged_at timestamptz,
  acknowledgment_token_hash text not null unique,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique(subject_type,subject_id,person_id,subject_revision)
);

create table if not exists app_production_management.production_call_sheets (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  sheet_date date not null,
  title text not null,
  notes text not null default '',
  announcement_ids uuid[] not null default '{}',
  resource_ids uuid[] not null default '{}',
  audience_ids uuid[] not null default '{}',
  status text not null default 'draft' check(status in ('draft','published','archived')),
  revision integer not null default 1,
  published_at timestamptz,
  published_by uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(project_id,sheet_date,revision)
);

create table if not exists app_production_management.production_reports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  calendar_item_id uuid references app_production_management.calendar_items(id) on delete set null,
  report_type text not null check(report_type in ('rehearsal','performance')),
  report_date date not null,
  status text not null default 'draft' check(status in ('draft','published','archived')),
  revision integer not null default 1,
  scheduled_start timestamptz,
  actual_start timestamptz,
  actual_end timestamptz,
  attendance jsonb not null default '{}',
  material text not null default '',
  general_notes text not null default '',
  department_notes jsonb not null default '{}',
  follow_up_items jsonb not null default '[]',
  performance_number integer,
  attendance_figure integer,
  intermission_minutes integer,
  substitutions text not null default '',
  prepared_by uuid references auth.users(id) on delete set null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists app_production_management.production_book_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text not null default '',
  configuration jsonb not null default '{}',
  active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function app_production_management.has_production_book_permission(target_project_id uuid, requested text)
returns boolean language sql stable security definer
set search_path=app_production_management,core,public as $$
  select app_production_management.has_app_role(array['admin'])
    or app_production_management.has_project_role(target_project_id,array['project_manager','producer'])
    or exists(select 1 from app_production_management.production_book_permissions p
      where p.project_id=target_project_id and p.user_id=auth.uid() and p.permission in (requested,'manage_book'));
$$;

create or replace function app_production_management.check_book_calendar_project()
returns trigger language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
begin
  if new.calendar_item_id is not null and not exists (
    select 1 from calendar_items where id = new.calendar_item_id and project_id = new.project_id
  ) then
    raise exception 'Calendar item must belong to this production' using errcode = '23514';
  end if;
  return new;
end $$;

do $$ declare table_name text; begin
  foreach table_name in array array['production_schedule_details','production_event_calls','production_reports'] loop
    execute format('create trigger check_book_calendar_project before insert or update on app_production_management.%I for each row execute function app_production_management.check_book_calendar_project()',table_name);
  end loop;
end $$;
revoke all on function app_production_management.check_book_calendar_project() from public,anon,authenticated;

create or replace function app_production_management.seed_production_book_audiences()
returns trigger language plpgsql security definer set search_path=app_production_management,pg_temp as $$
begin
  if new.production_book_enabled and not old.production_book_enabled then
    insert into production_book_settings(project_id) values(new.id) on conflict do nothing;
    insert into production_book_audiences(project_id,slug,name,role_groups,sort_order) values
      (new.id,'general','General Production','{}',0),
      (new.id,'cast','Cast',array['cast'],10),
      (new.id,'stage-management','Stage Management',array['stage_management'],20),
      (new.id,'production-team','Production Team',array['production_team','crew','designer','department_head','staff'],30),
      (new.id,'creative-team','Creative Team',array['creative_team','directorial_team'],40),
      (new.id,'administration','Administration',array['administrative'],50)
    on conflict(project_id,slug) do nothing;
  end if;
  return new;
end $$;
drop trigger if exists seed_production_book_audiences on app_production_management.projects;
create trigger seed_production_book_audiences after update of production_book_enabled on app_production_management.projects
for each row execute function app_production_management.seed_production_book_audiences();

do $$ declare t regclass; begin foreach t in array array[
  'app_production_management.production_book_settings'::regclass,
  'app_production_management.production_book_audiences'::regclass,
  'app_production_management.production_book_resources'::regclass,
  'app_production_management.production_schedule_details'::regclass,
  'app_production_management.production_event_calls'::regclass,
  'app_production_management.production_announcements'::regclass,
  'app_production_management.production_call_sheets'::regclass,
  'app_production_management.production_reports'::regclass,
  'app_production_management.production_book_templates'::regclass
] loop execute format('drop trigger if exists set_updated_at on %s',t); execute format('create trigger set_updated_at before update on %s for each row execute function app_production_management.set_updated_at()',t); end loop; end $$;

do $$ declare t regclass; begin foreach t in array array[
  'app_production_management.production_book_settings'::regclass,
  'app_production_management.production_book_audiences'::regclass,
  'app_production_management.production_book_audience_people'::regclass,
  'app_production_management.production_book_permissions'::regclass,
  'app_production_management.production_book_access_links'::regclass,
  'app_production_management.production_book_resources'::regclass,
  'app_production_management.production_schedule_details'::regclass,
  'app_production_management.production_event_calls'::regclass,
  'app_production_management.production_announcements'::regclass,
  'app_production_management.production_acknowledgment_requests'::regclass,
  'app_production_management.production_call_sheets'::regclass,
  'app_production_management.production_reports'::regclass,
  'app_production_management.production_book_templates'::regclass
] loop execute format('alter table %s enable row level security',t); end loop; end $$;

do $$ declare names text[]:=array['production_book_settings','production_book_audiences','production_book_permissions','production_book_access_links','production_book_resources','production_schedule_details','production_event_calls','production_announcements','production_acknowledgment_requests','production_call_sheets','production_reports']; perms text[]:=array['manage_book','manage_audiences','manage_book','manage_access_links','manage_resources','manage_schedule','manage_calls','manage_announcements','manage_acknowledgments','manage_schedule','manage_reports']; i integer; begin
  for i in 1..array_length(names,1) loop
    execute format('revoke all on app_production_management.%I from public, anon',names[i]);
    execute format('grant select,insert,update,delete on app_production_management.%I to authenticated,service_role',names[i]);
    execute format('create policy %I on app_production_management.%I for all to authenticated using (app_production_management.has_production_book_permission(project_id,%L)) with check (app_production_management.has_production_book_permission(project_id,%L))','book manage '||names[i],names[i],perms[i],perms[i]);
  end loop;
end $$;

create policy "book audience people read" on app_production_management.production_book_audience_people for select to authenticated using (exists(select 1 from app_production_management.production_book_audiences a where a.id=audience_id and app_production_management.is_project_member(a.project_id)));
create policy "book audience people manage" on app_production_management.production_book_audience_people for all to authenticated using (exists(select 1 from app_production_management.production_book_audiences a where a.id=audience_id and app_production_management.has_production_book_permission(a.project_id,'manage_audiences'))) with check (exists(select 1 from app_production_management.production_book_audiences a where a.id=audience_id and app_production_management.has_production_book_permission(a.project_id,'manage_audiences')));
create policy "book templates read" on app_production_management.production_book_templates for select to authenticated using (app_production_management.has_app_role(array['admin','producer','staff','faculty']));
create policy "book templates manage" on app_production_management.production_book_templates for all to authenticated using (app_production_management.has_app_role(array['admin','producer'])) with check (app_production_management.has_app_role(array['admin','producer']));

grant select,insert,update,delete on app_production_management.production_book_audience_people, app_production_management.production_book_templates to authenticated,service_role;
revoke all on app_production_management.production_book_audience_people, app_production_management.production_book_templates from public,anon;
grant execute on function app_production_management.has_production_book_permission(uuid,text) to authenticated;
create index if not exists idx_book_links_project on app_production_management.production_book_access_links(project_id,scope_type) where revoked_at is null;
create index if not exists idx_book_calls_event on app_production_management.production_event_calls(calendar_item_id,call_at);
create index if not exists idx_book_announcements_project on app_production_management.production_announcements(project_id,status,published_at desc);
create index if not exists idx_book_reports_project on app_production_management.production_reports(project_id,report_date desc);
notify pgrst,'reload schema';
commit;
