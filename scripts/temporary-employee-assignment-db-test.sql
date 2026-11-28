-- Run only against an empty disposable PostgreSQL database with the Supabase role names.
create schema app_production_management;
create schema app_theatre_budget;
create table app_production_management.role_assignments (
  id uuid primary key, project_id uuid not null, is_guest_artist boolean not null default true,
  status text not null default 'offered', confirmation_status text not null default 'not_required',
  acceptance_required boolean not null default false, onboarding_status text not null default 'onboarding'
);
create table app_production_management.external_links (
  local_entity_type text, local_entity_id uuid, external_app text not null default 'theatre_budget',
  external_schema text not null default 'app_theatre_budget', external_table text, external_id text,
  sync_status text not null default 'linked'
);
create table app_theatre_budget.contracts (
  id uuid primary key, guest_artist_id uuid, project_id uuid, production_project_id uuid,
  workflow_status text, engagement_status text not null default 'active',
  engagement_type text, hr_onboarding_status text, updated_at timestamptz default now(), created_at timestamptz default now()
);
create table app_theatre_budget.contract_productions (
  contract_id uuid references app_theatre_budget.contracts(id) on delete cascade, project_id uuid
);

insert into app_production_management.role_assignments (id, project_id, status)
select md5('assignment' || i)::uuid, md5('project')::uuid, case when i = 5 then 'withdrawn' else 'offered' end
from generate_series(1, 6) i;
insert into app_production_management.external_links (local_entity_type, local_entity_id, external_table, external_id, sync_status)
select 'role_assignment', md5('assignment' || i)::uuid, 'guest_artists', (md5('artist' || i)::uuid)::text,
  case when i = 6 then 'disabled' else 'linked' end
from generate_series(1, 6) i;
insert into app_production_management.external_links (local_entity_type, local_entity_id, external_table, external_id)
values ('project', md5('project')::uuid, 'projects', (md5('budget-production')::uuid)::text);

insert into app_theatre_budget.contracts (id, guest_artist_id, project_id, production_project_id, workflow_status, engagement_type, hr_onboarding_status)
select md5('hiring' || i)::uuid, md5('artist' || i)::uuid, md5('accounting')::uuid,
  md5(case when i = 1 then 'another-production' else 'budget-production' end)::uuid,
  'contract_signed_returned', case when i = 3 then 'independent_contractor' else 'temporary_employee' end,
  case when i = 2 then 'onboarding' else 'complete' end
from generate_series(1, 6) i;
insert into app_theatre_budget.contract_productions values (md5('hiring1')::uuid, md5('budget-production')::uuid);
update app_theatre_budget.contracts set workflow_status = 'cancelled' where id = md5('hiring4')::uuid;

\ir ../supabase/migrations/202611270200_temporary_employee_assignment_acceptance.sql

create function pg_temp.assert_status(i integer, expected text) returns void language plpgsql as $$
declare actual text;
begin
  select status into actual from app_production_management.role_assignments where id = md5('assignment' || i)::uuid;
  if actual is distinct from expected then raise exception 'Assignment %: expected %, got %', i, expected, actual; end if;
end;
$$;

select pg_temp.assert_status(1, 'accepted');
select pg_temp.assert_status(2, 'offered');
select pg_temp.assert_status(4, 'offered');
select pg_temp.assert_status(5, 'withdrawn');
select pg_temp.assert_status(6, 'offered');
update app_theatre_budget.contracts set hr_onboarding_status = 'complete' where id = md5('hiring2')::uuid;
select pg_temp.assert_status(2, 'accepted');
update app_theatre_budget.contracts set workflow_status = 'siena_signed' where id = md5('hiring3')::uuid;
select pg_temp.assert_status(3, 'accepted');
update app_theatre_budget.contracts set engagement_status = 'terminated' where id = md5('hiring2')::uuid;
select pg_temp.assert_status(2, 'withdrawn');
delete from app_theatre_budget.contract_productions where contract_id = md5('hiring1')::uuid;
select pg_temp.assert_status(1, 'offered');
insert into app_theatre_budget.contract_productions values (md5('hiring1')::uuid, md5('budget-production')::uuid);
select pg_temp.assert_status(1, 'accepted');
