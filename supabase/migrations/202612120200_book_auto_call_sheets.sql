-- NOT APPLIED. Proposal B2 (docs/production-book-redesign/SLICE-B-PROPOSALS.md).
-- Do not run against the shared live database without explicit owner authorization.
-- Default is off for every production; nothing is sent until a manager opts in AND the new code is deployed
-- AND a cron entry exists.
-- Rollback: update app_production_management.production_book_settings set auto_call_sheet_since=null;
--           drop function app_production_management.set_book_auto_call_sheets(uuid,boolean,integer);
--           drop function app_production_management.due_auto_call_sheets(integer);
--           drop table app_production_management.production_call_sheet_runs;
--           alter table app_production_management.production_book_settings
--             drop constraint auto_call_sheet_requires_email,
--             drop column auto_call_sheet_horizon_days, drop column auto_call_sheet_since;

alter table app_production_management.production_book_settings
  add column auto_call_sheet_since timestamptz,
  add column auto_call_sheet_horizon_days smallint not null default 1
    check (auto_call_sheet_horizon_days between 1 and 7),
  add constraint auto_call_sheet_requires_email
    check (auto_call_sheet_since is null or email_updates_enabled) not valid;
alter table app_production_management.production_book_settings
  validate constraint auto_call_sheet_requires_email;

-- One row per production per date: inserting it is the claim that prevents duplicates.
create table app_production_management.production_call_sheet_runs (
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  sheet_date date not null,
  call_sheet_id uuid references app_production_management.production_call_sheets(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (project_id, sheet_date)
);
alter table app_production_management.production_call_sheet_runs enable row level security;
revoke all on app_production_management.production_call_sheet_runs from public, anon, authenticated;
grant select, insert, update, delete on app_production_management.production_call_sheet_runs to service_role;

create function app_production_management.due_auto_call_sheets(batch_limit integer)
returns table(project_id uuid, sheet_date date)
language sql stable security definer
set search_path = app_production_management, pg_temp as $$
  select s.project_id, day.d
  from production_book_settings s
  join projects p on p.id = s.project_id and p.production_book_enabled
  cross join lateral generate_series(1, s.auto_call_sheet_horizon_days) as n
  cross join lateral (select ((now() at time zone p.production_timezone)::date + n) as d) as day
  where s.auto_call_sheet_since is not null and s.email_updates_enabled
    and exists (
      select 1 from calendar_items e
      join production_schedule_details x on x.calendar_item_id = e.id and x.project_id = e.project_id
      where e.project_id = s.project_id and x.publication_status = 'published' and e.status <> 'cancelled'
        and (e.starts_at at time zone p.production_timezone)::date = day.d)
    and not exists (
      select 1 from production_call_sheet_runs r where r.project_id = s.project_id and r.sheet_date = day.d)
  order by s.project_id, day.d
  limit batch_limit;
$$;
revoke all on function app_production_management.due_auto_call_sheets(integer) from public, anon, authenticated;
grant execute on function app_production_management.due_auto_call_sheets(integer) to service_role;

create function app_production_management.set_book_auto_call_sheets(target_project uuid, enable_auto boolean, horizon_days integer)
returns void language plpgsql security invoker
set search_path = app_production_management, pg_temp as $$
begin
  if auth.uid() is null or not has_production_book_permission(target_project, 'publish') then
    raise exception 'Production Book publishing permission required' using errcode = '42501';
  end if;
  if enable_auto and not exists (select 1 from production_book_settings where project_id = target_project and email_updates_enabled) then
    raise exception 'Turn on Production Book email updates first' using errcode = '23514';
  end if;
  update production_book_settings set
    auto_call_sheet_since = case when enable_auto then coalesce(auto_call_sheet_since, now()) end,
    auto_call_sheet_horizon_days = least(greatest(coalesce(horizon_days, 1), 1), 7),
    updated_by = auth.uid()
  where project_id = target_project;
  if not found then raise exception 'Production Book settings were not found'; end if;
end $$;
revoke all on function app_production_management.set_book_auto_call_sheets(uuid, boolean, integer) from public, anon;
grant execute on function app_production_management.set_book_auto_call_sheets(uuid, boolean, integer) to authenticated;
