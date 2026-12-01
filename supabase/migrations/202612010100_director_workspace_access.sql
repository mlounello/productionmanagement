begin;

alter table app_production_management.project_google_calendar_settings
  add column if not exists audition_guests_can_see_guests boolean not null default false;

-- The directory exposes only the caller's explicit, active assignments.
create or replace function app_production_management.list_my_audition_workspaces()
returns table(project_id uuid, project_title text, reviewer_role text)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.title, arp.reviewer_role
  from app_production_management.audition_reviewer_permissions arp
  join app_production_management.projects p on p.id = arp.project_id
  where arp.user_id = auth.uid() and arp.active
  order by p.title, p.id, arp.reviewer_role;
$$;
revoke all on function app_production_management.list_my_audition_workspaces() from public, anon;
grant execute on function app_production_management.list_my_audition_workspaces() to authenticated;

-- Running auditions does not confer the ability to assign or revoke staff access.
drop policy if exists "audition managers permissions" on app_production_management.audition_reviewer_permissions;
create policy "audition staff read reviewers" on app_production_management.audition_reviewer_permissions
  for select to authenticated using (user_id = auth.uid() or app_production_management.can_manage_auditions(project_id));
create policy "project managers assign audition reviewers" on app_production_management.audition_reviewer_permissions
  for all to authenticated using (
    app_production_management.has_project_role(project_id, array['project_manager','producer'])
    or app_production_management.has_app_role(array['admin','producer'])
  ) with check (
    app_production_management.has_project_role(project_id, array['project_manager','producer'])
    or app_production_management.has_app_role(array['admin','producer'])
  );
commit;
