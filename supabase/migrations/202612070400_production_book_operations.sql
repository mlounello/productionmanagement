begin;
set local lock_timeout = '5s';

alter table app_production_management.production_book_settings
  add column report_types text[] not null default array['rehearsal','performance','meeting']
  check (report_types <@ array['rehearsal','performance','meeting']),
  add column email_updates_enabled boolean not null default false;

alter table app_production_management.projects
  add column production_book_onboarding boolean not null default false,
  add constraint project_native_onboarding_needs_book check (not production_book_onboarding or production_book_enabled);

alter table app_production_management.production_book_audiences
  alter column sections set default array['overview','directory','resources','schedule','announcements','call-sheets'],
  add column departments text[] not null default '{}';
update app_production_management.production_book_audiences
set sections = array_append(sections,'call-sheets')
where sections=array['overview','directory','resources','schedule','announcements'];

create policy "operations editor settings read" on app_production_management.production_book_settings
for select to authenticated using (
  app_production_management.has_production_book_permission(project_id,'manage_reports')
  or app_production_management.has_production_book_permission(project_id,'publish')
  or app_production_management.has_production_book_permission(project_id,'manage_templates')
);
create policy "operations editor audience read" on app_production_management.production_book_audiences
for select to authenticated using (
  app_production_management.has_production_book_permission(project_id,'manage_schedule')
  or app_production_management.has_production_book_permission(project_id,'manage_access_links')
  or app_production_management.has_production_book_permission(project_id,'manage_calls')
);

create function app_production_management.set_book_audience_members(target_project uuid,target_audience uuid,members uuid[])
returns void language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
begin
  if auth.uid() is null or not has_production_book_permission(target_project,'manage_audiences') then
    raise exception 'Audience permission required' using errcode='42501';
  end if;
  perform 1 from production_book_audiences where id=target_audience and project_id=target_project for update;
  if not found then raise exception 'Choose an audience in this production'; end if;
  if cardinality(members)>250 or exists (select 1 from unnest(members) member(person_id)
    where not exists(select 1 from role_assignments a
      where a.project_id=target_project and a.person_id=member.person_id and a.status='accepted')) then
    raise exception 'Choose accepted participants in this production';
  end if;
  delete from production_book_audience_people where audience_id=target_audience and not (person_id=any(coalesce(members,'{}')));
  insert into production_book_audience_people(audience_id,person_id)
  select target_audience, person_id from unnest(members) member(person_id) on conflict do nothing;
end $$;
revoke all on function app_production_management.set_book_audience_members(uuid,uuid,uuid[]) from public,anon;
grant execute on function app_production_management.set_book_audience_members(uuid,uuid,uuid[]) to authenticated;

create table app_production_management.production_book_contact_sharing (
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  person_id uuid not null references app_production_management.people(id) on delete cascade,
  share_email boolean not null default false,
  share_phone boolean not null default false,
  audience_ids uuid[] not null default '{}',
  updated_at timestamptz not null default now(),
  primary key(project_id,person_id)
);
alter table app_production_management.production_book_contact_sharing enable row level security;
revoke all on app_production_management.production_book_contact_sharing from public,anon;
grant select,insert,update on app_production_management.production_book_contact_sharing to authenticated,service_role;
create policy "book contact sharing editors" on app_production_management.production_book_contact_sharing for all to authenticated
using (app_production_management.has_production_book_permission(project_id,'manage_audiences'))
with check (app_production_management.has_production_book_permission(project_id,'manage_audiences')
  and exists (select 1 from app_production_management.role_assignments a
    where a.project_id=production_book_contact_sharing.project_id and a.person_id=production_book_contact_sharing.person_id and a.status='accepted'));
create trigger book_contact_updated before update on app_production_management.production_book_contact_sharing
for each row execute function app_production_management.set_updated_at();

create or replace function app_production_management.has_production_book_permission(target_project_id uuid, requested text)
returns boolean language sql stable security definer
set search_path=app_production_management,core,public as $$
  select app_production_management.has_app_role(array['admin'])
    or app_production_management.has_project_role(target_project_id,array['project_manager','producer'])
    or (app_production_management.is_project_member(target_project_id) and exists(
      select 1 from app_production_management.production_book_permissions p
      where p.project_id=target_project_id and p.user_id=auth.uid() and p.permission in (requested,'manage_book')
    ));
$$;

create function app_production_management.book_local_timestamp(target_project uuid, local_value timestamp)
returns timestamptz language plpgsql stable security definer
set search_path=app_production_management,pg_temp as $$
declare zone text; converted timestamptz;
begin
  if auth.uid() is null or not (has_production_book_permission(target_project,'manage_calls')
    or has_production_book_permission(target_project,'manage_announcements')
    or has_production_book_permission(target_project,'manage_access_links')
    or has_production_book_permission(target_project,'manage_acknowledgments')) then
    raise exception 'Production Book editor permission required' using errcode='42501';
  end if;
  select production_timezone into zone from projects where id=target_project;
  converted := local_value at time zone zone;
  if converted at time zone zone <> local_value then raise exception 'That local time does not exist in the production time zone'; end if;
  return converted;
end $$;
revoke all on function app_production_management.book_local_timestamp(uuid,timestamp) from public,anon;
grant execute on function app_production_management.book_local_timestamp(uuid,timestamp) to authenticated;

create function app_production_management.require_book_publication_permission()
returns trigger language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
declare old_status text; new_status text; production_id uuid;
begin
  if tg_op <> 'INSERT' then
    old_status := to_jsonb(old)->>tg_argv[0];
    production_id := old.project_id;
  end if;
  if tg_op <> 'DELETE' then
    new_status := to_jsonb(new)->>tg_argv[0];
    production_id := new.project_id;
  end if;
  if auth.uid() is not null and (old_status in ('published','canceled') or new_status in ('published','canceled'))
     and not has_production_book_permission(production_id,'publish') then
    raise exception 'Publication permission required' using errcode='42501';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function app_production_management.require_book_publication_permission() from public,anon,authenticated;
create trigger book_event_publication_guard before insert or update or delete on app_production_management.production_schedule_details
for each row execute function app_production_management.require_book_publication_permission('publication_status');
create trigger book_announcement_publication_guard before insert or update or delete on app_production_management.production_announcements
for each row execute function app_production_management.require_book_publication_permission('status');
create trigger book_call_sheet_publication_guard before insert or update or delete on app_production_management.production_call_sheets
for each row execute function app_production_management.require_book_publication_permission('status');

alter table app_production_management.production_announcements add column revision integer not null default 1;
create function app_production_management.bump_book_announcement_revision()
returns trigger language plpgsql set search_path=app_production_management,pg_temp as $$
begin
  if row(old.title,old.body,old.status,old.audience_ids,old.person_ids,old.department,old.expires_at)
     is distinct from row(new.title,new.body,new.status,new.audience_ids,new.person_ids,new.department,new.expires_at) then
    new.revision := old.revision + 1;
  else new.revision := old.revision;
  end if;
  return new;
end $$;
create trigger announce_book_revision before update on app_production_management.production_announcements
for each row execute function app_production_management.bump_book_announcement_revision();

create function app_production_management.check_book_call_target()
returns trigger language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
begin
  if (case new.target_type
    when 'audience' then not exists (select 1 from production_book_audiences a where a.id=new.target_id and a.project_id=new.project_id and a.active)
    when 'role' then not exists (select 1 from project_roles r where r.id=new.target_id and r.project_id=new.project_id)
    when 'person' then not exists (select 1 from role_assignments a where a.person_id=new.target_id and a.project_id=new.project_id and a.status='accepted')
    when 'role_group' then not exists (select 1 from project_roles r where r.role_group=new.target_key and r.project_id=new.project_id)
    when 'department' then not exists (select 1 from project_roles r where r.department=new.target_key and r.project_id=new.project_id)
    else false end)
  then raise exception 'Choose a call target that belongs to this production' using errcode='23514'; end if;
  return new;
end $$;
revoke all on function app_production_management.check_book_call_target() from public,anon,authenticated;
create trigger check_book_call_target before insert or update on app_production_management.production_event_calls
for each row execute function app_production_management.check_book_call_target();

create function app_production_management.bump_book_call_revision()
returns trigger language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
begin
  if tg_op <> 'INSERT' then
    update production_schedule_details set revision=revision+1
    where calendar_item_id=old.calendar_item_id and project_id=old.project_id and publication_status='published';
  end if;
  if tg_op='INSERT' or (tg_op='UPDATE' and new.calendar_item_id<>old.calendar_item_id) then
    update production_schedule_details set revision=revision+1
    where calendar_item_id=new.calendar_item_id and project_id=new.project_id and publication_status='published';
  end if;
  return null;
end $$;
revoke all on function app_production_management.bump_book_call_revision() from public,anon,authenticated;
create trigger bump_book_call_revision after insert or update or delete on app_production_management.production_event_calls
for each row execute function app_production_management.bump_book_call_revision();

create table app_production_management.production_meetings (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  calendar_item_id uuid references app_production_management.calendar_items(id) on delete set null,
  title text not null check (char_length(title) between 1 and 180),
  meeting_date date not null,
  agenda text not null default '' check (char_length(agenda) <= 20000),
  attendance text not null default '' check (char_length(attendance) <= 4000),
  decisions text not null default '' check (char_length(decisions) <= 20000),
  next_meeting text not null default '' check (char_length(next_meeting) <= 1000),
  status text not null default 'agenda' check (status in ('agenda','minutes','published')),
  prepared_by uuid references auth.users(id) on delete set null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id,id)
);
create table app_production_management.production_meeting_actions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  meeting_id uuid not null,
  action text not null check (char_length(action) between 1 and 4000),
  department text not null default '' check (char_length(department) <= 120),
  owner_person_id uuid references app_production_management.people(id) on delete set null,
  due_on date,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key(project_id,meeting_id) references app_production_management.production_meetings(project_id,id) on delete cascade
);
create index production_meetings_project_date on app_production_management.production_meetings(project_id,meeting_date desc);
create index production_meeting_actions_open on app_production_management.production_meeting_actions(project_id,due_on) where completed_at is null;
alter table app_production_management.production_meetings enable row level security;
alter table app_production_management.production_meeting_actions enable row level security;
revoke all on app_production_management.production_meetings, app_production_management.production_meeting_actions from public,anon;
grant select,insert,update on app_production_management.production_meetings, app_production_management.production_meeting_actions to authenticated,service_role;
create policy "staff meetings" on app_production_management.production_meetings for all to authenticated
using (app_production_management.has_production_book_permission(project_id,'manage_reports'))
with check (app_production_management.has_production_book_permission(project_id,'manage_reports')
  and (status <> 'published' or app_production_management.has_production_book_permission(project_id,'publish')));
create policy "retain published minutes" on app_production_management.production_meetings
as restrictive for update to authenticated using (status <> 'published');
create policy "staff meeting actions" on app_production_management.production_meeting_actions for all to authenticated
using (app_production_management.has_production_book_permission(project_id,'manage_reports'))
with check (app_production_management.has_production_book_permission(project_id,'manage_reports')
  and (owner_person_id is null or exists (
    select 1 from app_production_management.role_assignments assignment
    where assignment.project_id = production_meeting_actions.project_id
      and assignment.person_id = owner_person_id and assignment.status = 'accepted'
  )));
create trigger meeting_updated before update on app_production_management.production_meetings
for each row execute function app_production_management.set_updated_at();
create trigger meeting_calendar_project before insert or update on app_production_management.production_meetings
for each row execute function app_production_management.check_book_calendar_project();

create table app_production_management.production_attendance (
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  calendar_item_id uuid not null references app_production_management.calendar_items(id) on delete cascade,
  person_id uuid not null references app_production_management.people(id) on delete cascade,
  status text not null check (status in ('unmarked','present','late','excused','absent','released_early')),
  recorded_by uuid references auth.users(id) on delete set null,
  recorded_at timestamptz not null default now(),
  primary key (calendar_item_id,person_id)
);
alter table app_production_management.production_attendance enable row level security;
revoke all on app_production_management.production_attendance from public,anon;
grant select,insert,update on app_production_management.production_attendance to authenticated,service_role;
create policy "stage management attendance" on app_production_management.production_attendance for all to authenticated
using (app_production_management.has_production_book_permission(project_id,'manage_reports'))
with check (app_production_management.has_production_book_permission(project_id,'manage_reports') and exists (
  select 1 from app_production_management.role_assignments a
  where a.project_id=production_attendance.project_id and a.person_id=production_attendance.person_id and a.status='accepted'
));
create trigger attendance_calendar_project before insert or update on app_production_management.production_attendance
for each row execute function app_production_management.check_book_calendar_project();

-- Both calendar and publication rows are saved in one transaction.
create function app_production_management.save_book_events(
  target_project uuid, target_event uuid, payload jsonb, local_dates date[]
) returns uuid[] language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
declare
  result uuid[] := '{}';
  book_zone text;
  event_date date;
  event_id uuid;
  start_local timestamp;
  end_local timestamp;
  event_start timestamptz;
  event_end timestamptz;
  publication text := payload->>'status';
  audience_ids uuid[];
  old_publication text;
begin
  if auth.uid() is null or not has_production_book_permission(target_project,'manage_schedule') then
    raise exception 'Schedule permission required' using errcode='42501';
  end if;
  select production_timezone into book_zone from projects where id=target_project and production_book_enabled;
  if not found then raise exception 'Production Book is inactive'; end if;
  if local_dates is null or cardinality(local_dates) not between 1 and 52
    or (target_event is not null and cardinality(local_dates) <> 1)
    or array_position(local_dates,null) is not null
    or cardinality(local_dates) <> (select count(distinct value) from unnest(local_dates) value)
    or coalesce(length(btrim(payload->>'title')),0) not between 1 and 180
    or coalesce(length(btrim(payload->>'eventType')),0) not between 1 and 80
    or coalesce(length(payload->>'location'),0) > 500
    or coalesce(length(payload->>'objectives'),0) > 4000
    or coalesce(length(payload->>'material'),0) > 2000
    or publication is null or publication not in ('draft','published','canceled')
    or coalesce(payload->>'start','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or coalesce(payload->>'end','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Invalid schedule entry';
  end if;
  if target_event is not null then
    select d.publication_status into old_publication from production_schedule_details d
    where d.project_id=target_project and d.calendar_item_id=target_event for update;
    if not found then raise exception 'Choose an event from this Production Book'; end if;
  end if;
  if (publication <> 'draft' or coalesce(old_publication,'draft') <> 'draft')
    and not has_production_book_permission(target_project,'publish') then
    raise exception 'Publication permission required' using errcode='42501';
  end if;
  if coalesce(old_publication,'draft') <> 'draft' and publication = 'draft' then
    raise exception 'Cancel a published event instead of reverting it to draft';
  end if;
  select coalesce(array_agg(value::uuid),'{}') into audience_ids
    from jsonb_array_elements_text(coalesce(payload->'audiences','[]')) value;
  if exists(select 1 from unnest(audience_ids) selected(audience_id) where not exists (
      select 1 from production_book_audiences a where a.id=selected.audience_id and a.project_id=target_project
  )) then raise exception 'Choose audiences from this production'; end if;

  foreach event_date in array local_dates loop
    start_local := event_date + (payload->>'start')::time;
    end_local := event_date + (payload->>'end')::time + make_interval(days => coalesce((payload->>'endDays')::integer,0));
    event_start := start_local at time zone book_zone;
    event_end := end_local at time zone book_zone;
    if coalesce((payload->>'endDays')::integer,0) not between 0 and 14
       or event_start >= event_end or event_start at time zone book_zone <> start_local
       or event_end at time zone book_zone <> end_local then
      raise exception 'Check the start and end in the production time zone';
    end if;
    if target_event is null then
      insert into calendar_items(project_id,title,item_type,status,location,starts_at,ends_at,created_by)
      values(target_project,btrim(payload->>'title'),'event',case when publication='canceled' then 'cancelled' else 'planned' end,
        coalesce(payload->>'location',''),event_start,event_end,auth.uid()) returning id into event_id;
    else
      update calendar_items set title=btrim(payload->>'title'),location=coalesce(payload->>'location',''),
        starts_at=event_start,ends_at=event_end,
        status=case when publication='canceled' then 'cancelled' when status='cancelled' then 'planned' else status end
      where id=target_event and project_id=target_project returning id into event_id;
      if not found then raise exception 'Schedule event no longer exists'; end if;
    end if;
    insert into production_schedule_details as current_event(calendar_item_id,project_id,event_type,rehearsal_objectives,
      material,publication_status,audience_ids,published_at,published_by)
    values(event_id,target_project,payload->>'eventType',coalesce(payload->>'objectives',''),coalesce(payload->>'material',''),
      publication,audience_ids,case when publication<>'draft' then now() end,case when publication<>'draft' then auth.uid() end)
    on conflict(calendar_item_id) do update set event_type=excluded.event_type,rehearsal_objectives=excluded.rehearsal_objectives,
      material=excluded.material,publication_status=excluded.publication_status,audience_ids=excluded.audience_ids,
      published_at=excluded.published_at,published_by=excluded.published_by,revision=current_event.revision+1;
    result := array_append(result,event_id);
  end loop;
  return result;
end $$;
revoke all on function app_production_management.save_book_events(uuid,uuid,jsonb,date[]) from public,anon;
grant execute on function app_production_management.save_book_events(uuid,uuid,jsonb,date[]) to authenticated;

alter table app_production_management.production_call_sheets add column schedule_snapshot jsonb;
create function app_production_management.freeze_call_sheet_schedule()
returns trigger language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
declare book_zone text;
begin
  if new.status <> 'published' then return new; end if;
  if tg_op='UPDATE' and old.status='published' then
    raise exception 'Publish a new call sheet revision instead of changing an existing one';
  end if;
  if auth.uid() is not null and not has_production_book_permission(new.project_id,'publish') then
    raise exception 'Publication permission required' using errcode='42501';
  end if;
  select production_timezone into book_zone from projects where id=new.project_id;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id, 'title', e.title, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'location', e.location,
    'event_type', d.event_type, 'objectives', d.rehearsal_objectives, 'material', d.material,
    'audience_ids', d.audience_ids, 'calls', (select coalesce(jsonb_agg(jsonb_build_object(
      'target_type',c.target_type,'target_id',c.target_id,'target_key',c.target_key,
      'call_at',c.call_at,'release_at',c.release_at) order by c.call_at),'[]')
      from production_event_calls c where c.project_id=new.project_id and c.calendar_item_id=e.id)
  ) order by e.starts_at), '[]') into new.schedule_snapshot
  from calendar_items e join production_schedule_details d on d.calendar_item_id=e.id and d.project_id=e.project_id
  where e.project_id=new.project_id and d.publication_status='published' and e.status<>'cancelled'
    and (e.starts_at at time zone book_zone)::date=new.sheet_date;
  return new;
end $$;
revoke all on function app_production_management.freeze_call_sheet_schedule() from public,anon,authenticated;
create trigger freeze_call_sheet_schedule before insert or update on app_production_management.production_call_sheets
for each row execute function app_production_management.freeze_call_sheet_schedule();

notify pgrst,'reload schema';
commit;
