begin;

update app_production_management.projects
set production_timezone = 'America/New_York'
where production_timezone <> 'America/New_York';

alter table app_production_management.projects
  add constraint projects_production_timezone_eastern
  check (production_timezone = 'America/New_York');

commit;
