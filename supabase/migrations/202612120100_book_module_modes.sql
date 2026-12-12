-- NOT APPLIED. Proposal B1 (docs/production-book-redesign/SLICE-B-PROPOSALS.md).
-- Do not run against the shared live database without explicit owner authorization.
-- Additive only: the deployed app never reads these objects.
-- Rollback: drop function app_production_management.set_book_module_mode(uuid,text,text);
--           drop table app_production_management.production_book_module_settings;
--           alter table app_production_management.production_book_resources drop column module;

create table app_production_management.production_book_module_settings (
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  module text not null check (module in
    ('overview','directory','resources','schedule','announcements','call-sheets','reports','meetings','attendance')),
  mode text not null default 'prodmind' check (mode in ('prodmind','external','both','off')),
  -- empty array = who can see it is decided by audience section lists, exactly as today
  view_audience_ids uuid[] not null default '{}',
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (project_id, module)
);
alter table app_production_management.production_book_module_settings enable row level security;
revoke all on app_production_management.production_book_module_settings from public, anon;
grant select, insert, update, delete on app_production_management.production_book_module_settings to authenticated, service_role;
create policy "book module settings manage" on app_production_management.production_book_module_settings
  for all to authenticated
  using (app_production_management.has_production_book_permission(project_id, 'manage_book'))
  with check (app_production_management.has_production_book_permission(project_id, 'manage_book'));

-- Lets a Drive folder or link live inside a module. Nullable, no default: no table rewrite.
alter table app_production_management.production_book_resources
  add column module text
  check (module is null or module in
    ('overview','directory','resources','schedule','announcements','call-sheets','reports','meetings','attendance'));

create function app_production_management.set_book_module_mode(target_project uuid, target_module text, new_mode text)
returns void language plpgsql security invoker
set search_path = app_production_management, pg_temp as $$
begin
  if auth.uid() is null or not has_production_book_permission(target_project, 'manage_book') then
    raise exception 'Production Book manager permission required' using errcode = '42501';
  end if;
  insert into production_book_module_settings(project_id, module, mode, updated_by)
    values (target_project, target_module, new_mode, auth.uid())
  on conflict (project_id, module) do update set mode = excluded.mode, updated_by = auth.uid(), updated_at = now();
  if target_module in ('overview','directory','resources','schedule','announcements','call-sheets') then
    update production_book_settings set
      participant_modules = case
        when new_mode = 'off' then array_remove(participant_modules, target_module)
        when target_module = any(participant_modules) then participant_modules
        else participant_modules || target_module end,
      updated_by = auth.uid()
    where project_id = target_project;
  end if;
end $$;
revoke all on function app_production_management.set_book_module_mode(uuid, text, text) from public, anon;
grant execute on function app_production_management.set_book_module_mode(uuid, text, text) to authenticated;
