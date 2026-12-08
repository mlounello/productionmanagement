begin;
set local lock_timeout = '5s';

alter table app_production_management.production_reports
  add column report_details jsonb not null default '{}'::jsonb
  check (jsonb_typeof(report_details) = 'object');

comment on column app_production_management.production_reports.report_details is
  'Staff-only structured rehearsal breakdown or performance timing and house details. Empty for reports created before detailed forms.';

create policy "report insert publication guard"
on app_production_management.production_reports as restrictive for insert to authenticated
with check (status = 'draft' or (status = 'published' and
  app_production_management.has_production_book_permission(project_id,'publish')));

create policy "report draft revision guard"
on app_production_management.production_reports as restrictive for update to authenticated
using (status = 'draft')
with check (status = 'draft' or (status = 'published' and
  app_production_management.has_production_book_permission(project_id,'publish')));

create policy "preserve published reports"
on app_production_management.production_reports as restrictive for delete to authenticated
using (status = 'draft');

notify pgrst,'reload schema';
commit;
