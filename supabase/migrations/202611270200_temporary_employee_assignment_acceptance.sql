begin;

-- Theatre Budget uses hiring records for both HR payroll and contractor workflows.
create or replace function app_production_management.sync_guest_artist_assignment_from_contract(
  target_assignment_id uuid
)
returns text
language plpgsql
security definer
set search_path = app_production_management, app_theatre_budget, public
as $$
declare
  contract_status text;
  contract_engagement_status text;
  contract_workflow_type text;
  employee_onboarding_status text;
  desired_status text := 'offered';
begin
  select contract.workflow_status, contract.engagement_status, contract.engagement_type, contract.hr_onboarding_status
  into contract_status, contract_engagement_status, contract_workflow_type, employee_onboarding_status
  from app_production_management.role_assignments assignment
  join app_production_management.external_links artist_link
    on artist_link.local_entity_type = 'role_assignment'
    and artist_link.local_entity_id = assignment.id
    and artist_link.external_app = 'theatre_budget'
    and artist_link.external_schema = 'app_theatre_budget'
    and artist_link.external_table = 'guest_artists'
    and artist_link.sync_status <> 'disabled'
  join app_production_management.external_links project_link
    on project_link.local_entity_type = 'project'
    and project_link.local_entity_id = assignment.project_id
    and project_link.external_app = 'theatre_budget'
    and project_link.external_schema = 'app_theatre_budget'
    and project_link.external_table = 'projects'
    and project_link.sync_status <> 'disabled'
  join app_theatre_budget.contracts contract
    on contract.guest_artist_id::text = artist_link.external_id
    and (
      coalesce(contract.production_project_id, contract.project_id)::text = project_link.external_id
      or (contract.engagement_type = 'temporary_employee' and exists (
        select 1 from app_theatre_budget.contract_productions production
        where production.contract_id = contract.id and production.project_id::text = project_link.external_id
      ))
    )
  where assignment.id = target_assignment_id
    and assignment.is_guest_artist
  order by contract.updated_at desc, contract.created_at desc, contract.id
  limit 1;

  if contract_engagement_status = 'terminated' then
    desired_status := 'withdrawn';
  elsif contract_workflow_type = 'temporary_employee' then
    if contract_status is distinct from 'cancelled'
       and (employee_onboarding_status = 'complete' or contract_status = 'siena_signed') then
      desired_status := 'accepted';
    end if;
  elsif contract_status in ('contract_signed_returned', 'siena_signed') then
    desired_status := 'accepted';
  end if;

  update app_production_management.role_assignments assignment
  set
    status = desired_status,
    confirmation_status = 'not_required',
    acceptance_required = false,
    onboarding_status = case
      when desired_status = 'withdrawn' then 'skipped'
      when assignment.onboarding_status = 'acceptance_pending' then 'onboarding'
      else assignment.onboarding_status
    end
  where assignment.id = target_assignment_id
    and assignment.is_guest_artist
    and (
      contract_engagement_status = 'terminated'
      or assignment.status not in ('declined', 'withdrawn')
    )
    and (
      assignment.status is distinct from desired_status
      or assignment.confirmation_status is distinct from 'not_required'
      or assignment.acceptance_required
      or (desired_status = 'withdrawn' and assignment.onboarding_status <> 'skipped')
    );

  return desired_status;
end;
$$;

create or replace function app_production_management.reconcile_assignments_after_contract_status()
returns trigger
language plpgsql
security definer
set search_path = app_production_management, app_theatre_budget, public
as $$
declare
  source_contract record;
  assignment_record record;
begin
  if tg_op = 'DELETE' then
    source_contract := old;
  else
    source_contract := new;
  end if;

  for assignment_record in
    select distinct assignment.id
    from app_production_management.role_assignments assignment
    join app_production_management.external_links artist_link
      on artist_link.local_entity_type = 'role_assignment'
      and artist_link.local_entity_id = assignment.id
      and artist_link.external_app = 'theatre_budget'
      and artist_link.external_schema = 'app_theatre_budget'
      and artist_link.external_table = 'guest_artists'
      and artist_link.external_id = source_contract.guest_artist_id::text
      and artist_link.sync_status <> 'disabled'
    join app_production_management.external_links project_link
      on project_link.local_entity_type = 'project'
      and project_link.local_entity_id = assignment.project_id
      and project_link.external_app = 'theatre_budget'
      and project_link.external_schema = 'app_theatre_budget'
      and project_link.external_table = 'projects'
      and (
        project_link.external_id = coalesce(source_contract.production_project_id, source_contract.project_id)::text
        or (source_contract.engagement_type = 'temporary_employee' and exists (
          select 1 from app_theatre_budget.contract_productions production
          where production.contract_id = source_contract.id and production.project_id::text = project_link.external_id
        ))
      )
      and project_link.sync_status <> 'disabled'
    where assignment.is_guest_artist
  loop
    perform app_production_management.sync_guest_artist_assignment_from_contract(assignment_record.id);
  end loop;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists reconcile_assignments_after_contract_status on app_theatre_budget.contracts;
create trigger reconcile_assignments_after_contract_status
after insert or delete or update of workflow_status, engagement_type, engagement_status, hr_onboarding_status, guest_artist_id, project_id, production_project_id
on app_theatre_budget.contracts
for each row execute function app_production_management.reconcile_assignments_after_contract_status();

create function app_production_management.reconcile_temporary_assignment_after_production_link()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, app_production_management, app_theatre_budget
as $$
declare
  association record;
  assignment_id uuid;
begin
  for association in
    select distinct value->>'contract_id' as contract_id, value->>'project_id' as project_id
    from jsonb_array_elements(jsonb_build_array(
      case when tg_op <> 'INSERT' then to_jsonb(old) end,
      case when tg_op <> 'DELETE' then to_jsonb(new) end
    ))
    where value <> 'null'::jsonb
  loop
    for assignment_id in
      select assignment.id
      from app_theatre_budget.contracts contract
      join app_production_management.external_links artist_link
        on artist_link.external_id = contract.guest_artist_id::text
        and artist_link.local_entity_type = 'role_assignment'
        and artist_link.external_app = 'theatre_budget'
        and artist_link.external_schema = 'app_theatre_budget'
        and artist_link.external_table = 'guest_artists'
        and artist_link.sync_status <> 'disabled'
      join app_production_management.role_assignments assignment
        on assignment.id = artist_link.local_entity_id and assignment.is_guest_artist
      join app_production_management.external_links project_link
        on project_link.local_entity_id = assignment.project_id
        and project_link.external_id = association.project_id
        and project_link.local_entity_type = 'project'
        and project_link.external_app = 'theatre_budget'
        and project_link.external_schema = 'app_theatre_budget'
        and project_link.external_table = 'projects'
        and project_link.sync_status <> 'disabled'
      where contract.id = association.contract_id::uuid
        and contract.engagement_type = 'temporary_employee'
    loop
      perform app_production_management.sync_guest_artist_assignment_from_contract(assignment_id);
    end loop;
  end loop;
  return null;
end;
$$;

revoke all on function app_production_management.reconcile_temporary_assignment_after_production_link()
from public, anon, authenticated;

create trigger reconcile_temporary_assignment_after_production_link
after insert or update or delete on app_theatre_budget.contract_productions
for each row execute function app_production_management.reconcile_temporary_assignment_after_production_link();

-- Only recheck offered assignments with an explicitly linked completed HR engagement.
do $$
declare
  assignment_id uuid;
begin
  for assignment_id in
    select distinct assignment.id
    from app_production_management.role_assignments assignment
    join app_production_management.external_links artist_link
      on artist_link.local_entity_id = assignment.id and artist_link.local_entity_type = 'role_assignment'
      and artist_link.external_app = 'theatre_budget' and artist_link.external_schema = 'app_theatre_budget'
      and artist_link.external_table = 'guest_artists' and artist_link.sync_status <> 'disabled'
    join app_production_management.external_links project_link
      on project_link.local_entity_id = assignment.project_id and project_link.local_entity_type = 'project'
      and project_link.external_app = 'theatre_budget' and project_link.external_schema = 'app_theatre_budget'
      and project_link.external_table = 'projects' and project_link.sync_status <> 'disabled'
    join app_theatre_budget.contracts contract
      on contract.guest_artist_id::text = artist_link.external_id
      and (coalesce(contract.production_project_id, contract.project_id)::text = project_link.external_id
        or exists (select 1 from app_theatre_budget.contract_productions production
          where production.contract_id = contract.id and production.project_id::text = project_link.external_id))
    where assignment.is_guest_artist and assignment.status = 'offered'
      and contract.engagement_type = 'temporary_employee'
      and contract.engagement_status is distinct from 'terminated'
      and contract.workflow_status is distinct from 'cancelled'
      and (contract.hr_onboarding_status = 'complete' or contract.workflow_status = 'siena_signed')
  loop
    perform app_production_management.sync_guest_artist_assignment_from_contract(assignment_id);
  end loop;
end;
$$;

-- The existing server-only integration reads association IDs, not HR documents.
grant select (contract_id, project_id) on app_theatre_budget.contract_productions to service_role;
notify pgrst, 'reload schema';

commit;
