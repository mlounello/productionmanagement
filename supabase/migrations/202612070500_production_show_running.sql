begin;
set local lock_timeout = '5s';

-- A show document is a staff record. It links to the production calendar
-- without turning cue calls into participant-facing calendar events.
create table app_production_management.production_show_steps (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  calendar_item_id uuid references app_production_management.calendar_items(id) on delete cascade,
  kind text not null check (kind in ('checklist','cue','blocking')),
  phase text not null check (phase in ('preset','places','show','post_show')),
  position integer not null default 10 check (position between 0 and 100000),
  department text not null default '' check (char_length(department) <= 120),
  reference text not null default '' check (char_length(reference) <= 120),
  title text not null check (char_length(title) between 1 and 180),
  instructions text not null default '' check (char_length(instructions) <= 4000),
  preset_key text,
  active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique(project_id,id),
  unique(project_id,preset_key)
);

create table app_production_management.production_show_progress (
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  calendar_item_id uuid not null references app_production_management.calendar_items(id) on delete cascade,
  step_id uuid not null,
  state text not null check (state in ('pending','complete','issue','skipped')),
  note text not null default '' check (char_length(note) <= 2000),
  marked_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key(calendar_item_id,step_id),
  foreign key(project_id,step_id) references app_production_management.production_show_steps(project_id,id) on delete cascade
);

create index show_steps_project_order on app_production_management.production_show_steps(project_id,phase,position);
create index show_progress_project_event on app_production_management.production_show_progress(project_id,calendar_item_id);

alter table app_production_management.production_show_steps enable row level security;
alter table app_production_management.production_show_progress enable row level security;
revoke all on app_production_management.production_show_steps, app_production_management.production_show_progress from public,anon;
grant select,insert,update on app_production_management.production_show_steps, app_production_management.production_show_progress to authenticated,service_role;

create policy "stage management show steps" on app_production_management.production_show_steps for all to authenticated
using (app_production_management.has_production_book_permission(project_id,'manage_reports'))
with check (app_production_management.has_production_book_permission(project_id,'manage_reports'));

create policy "stage management show progress" on app_production_management.production_show_progress for all to authenticated
using (app_production_management.has_production_book_permission(project_id,'manage_reports'))
with check (app_production_management.has_production_book_permission(project_id,'manage_reports')
  and exists (
    select 1 from app_production_management.production_show_steps step
    where step.project_id=production_show_progress.project_id and step.id=production_show_progress.step_id
      and (step.calendar_item_id is null or step.calendar_item_id=production_show_progress.calendar_item_id)
      and step.active and step.kind in ('checklist','cue')
  ) and exists (
    select 1 from app_production_management.calendar_items event
    where event.id=production_show_progress.calendar_item_id
      and event.project_id=production_show_progress.project_id
      and event.status<>'cancelled' and event.item_type in ('event','run_of_show')
  ));

create trigger show_step_calendar_project before insert or update on app_production_management.production_show_steps
for each row execute function app_production_management.check_book_calendar_project();
create trigger show_progress_calendar_project before insert or update on app_production_management.production_show_progress
for each row execute function app_production_management.check_book_calendar_project();
create trigger show_step_updated before update on app_production_management.production_show_steps
for each row execute function app_production_management.set_updated_at();
create trigger show_progress_updated before update on app_production_management.production_show_progress
for each row execute function app_production_management.set_updated_at();

create function app_production_management.seed_show_checklist(target_project uuid)
returns integer language plpgsql security invoker
set search_path=app_production_management,pg_temp as $$
declare added integer;
begin
  if auth.uid() is null or not has_production_book_permission(target_project,'manage_reports') then
    raise exception 'Stage management permission required' using errcode='42501';
  end if;
  insert into production_show_steps(project_id,kind,phase,position,department,title,instructions,preset_key,created_by) values
    (target_project,'checklist','preset',10,'Stage Management','Confirm crew check-in','Compare the crew in the room with the call sheet. Follow up on missing assignments.','crew-check-in',auth.uid()),
    (target_project,'checklist','preset',20,'Stage Management','Verify show presets','Check the stage, wings, furniture, hand props, and preset list with the assigned departments.','show-presets',auth.uid()),
    (target_project,'checklist','preset',30,'Sound','Confirm communications and sound checks','Confirm headset communications and the agreed sound check with the sound team.','communications-check',auth.uid()),
    (target_project,'checklist','places',10,'Front of House','Confirm house readiness','Get a clear ready or hold from the front-of-house lead.','house-ready',auth.uid()),
    (target_project,'checklist','places',20,'Stage Management','Call places','Check that all needed performers and crew are in position.','places-call',auth.uid()),
    (target_project,'checklist','post_show',10,'Stage Management','Capture show exceptions','Record missed cues, coverage changes, and unresolved notes in the performance report.','show-exceptions',auth.uid()),
    (target_project,'checklist','post_show',20,'Stage Management','Confirm reset and handoff','Confirm the reset and flag anything the next team needs to address.','reset-handoff',auth.uid())
  on conflict(project_id,preset_key) do nothing;
  get diagnostics added = row_count;
  return added;
end $$;
revoke all on function app_production_management.seed_show_checklist(uuid) from public,anon;
grant execute on function app_production_management.seed_show_checklist(uuid) to authenticated;

create function app_production_management.book_event_attendance(target_project uuid,target_event uuid)
returns table(person_id uuid,full_name text,status text,currently_assigned boolean)
language plpgsql stable security definer
set search_path=app_production_management,pg_temp as $$
begin
  if auth.uid() is null or not has_production_book_permission(target_project,'manage_reports')
    or not exists(select 1 from calendar_items event where event.id=target_event and event.project_id=target_project) then
    raise exception 'Stage management permission for this event is required' using errcode='42501';
  end if;
  return query
    with roster as (
      select distinct assignment.person_id
      from role_assignments assignment where assignment.project_id=target_project and assignment.status='accepted'
    ), marks as (
      select mark.person_id,mark.status from production_attendance mark
      where mark.project_id=target_project and mark.calendar_item_id=target_event
    )
    select person.id,person.full_name,marks.status,roster.person_id is not null
    from roster full join marks on roster.person_id=marks.person_id
    join people person on person.id=coalesce(roster.person_id,marks.person_id)
    order by person.full_name,person.id;
end $$;
revoke all on function app_production_management.book_event_attendance(uuid,uuid) from public,anon;
grant execute on function app_production_management.book_event_attendance(uuid,uuid) to authenticated;

notify pgrst,'reload schema';
commit;
