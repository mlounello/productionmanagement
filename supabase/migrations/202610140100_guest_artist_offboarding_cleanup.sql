begin;

-- A Theatre Budget guest-artist profile is reusable across productions. When
-- the owner chose to mark the person inactive during offboarding, deactivate
-- that reusable payee profile only if it has no other active engagements.
create or replace function app_production_management.deactivate_offboarded_budget_guest_artist()
returns trigger
language plpgsql
security definer
set search_path = app_production_management, app_theatre_budget, public
as $$
declare
  target_guest_artist_id uuid;
begin
  if new.status <> 'completed' or not new.mark_person_inactive then
    return new;
  end if;

  select contract.guest_artist_id
  into target_guest_artist_id
  from app_theatre_budget.contracts contract
  where contract.id = new.budget_contract_id;

  if target_guest_artist_id is not null
    and not exists (
      select 1
      from app_theatre_budget.contracts other_contract
      where other_contract.guest_artist_id = target_guest_artist_id
        and other_contract.engagement_status = 'active'
    )
  then
    update app_theatre_budget.guest_artists
    set active = false,
        updated_at = now()
    where id = target_guest_artist_id
      and active = true;
  end if;

  return new;
end;
$$;

drop trigger if exists deactivate_budget_guest_artist_after_offboarding
  on app_production_management.guest_artist_offboardings;
create trigger deactivate_budget_guest_artist_after_offboarding
after insert or update of status, mark_person_inactive
on app_production_management.guest_artist_offboardings
for each row execute function app_production_management.deactivate_offboarded_budget_guest_artist();

-- Repair previously completed offboardings, including records created before
-- the Theatre Budget profile-state reconciliation existed.
update app_theatre_budget.guest_artists artist
set active = false,
    updated_at = now()
where artist.active = true
  and exists (
    select 1
    from app_production_management.guest_artist_offboardings offboarding
    join app_theatre_budget.contracts contract
      on contract.id = offboarding.budget_contract_id
    where contract.guest_artist_id = artist.id
      and offboarding.status = 'completed'
      and offboarding.mark_person_inactive = true
  )
  and not exists (
    select 1
    from app_theatre_budget.contracts active_contract
    where active_contract.guest_artist_id = artist.id
      and active_contract.engagement_status = 'active'
  );

-- Reassert publicity exemptions for completed offboardings. This is safe for
-- historical records and never changes a Playbill-locked submission.
update app_production_management.project_publicity_submissions submission
set bio_required = false,
    status = 'draft',
    playbill_sync_status = 'disabled',
    playbill_sync_error = '',
    last_reminder_sent_at = null,
    updated_at = now()
from app_production_management.guest_artist_offboardings offboarding
where offboarding.status = 'completed'
  and submission.project_id = offboarding.project_id
  and submission.person_id = offboarding.person_id
  and submission.playbill_submission_status <> 'locked';

commit;
