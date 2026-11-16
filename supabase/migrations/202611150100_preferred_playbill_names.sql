begin;

create or replace function app_production_management.public_person_name(
  preferred_name text,
  first_name text,
  last_name text,
  full_name text
)
returns text
language sql
immutable
set search_path = app_production_management, public
as $$
  select coalesce(
    nullif(trim(concat_ws(' ',
      coalesce(nullif(trim(preferred_name), ''), nullif(trim(first_name), '')),
      nullif(trim(last_name), '')
    )), ''),
    nullif(trim(full_name), ''),
    'Production participant'
  );
$$;

create or replace function app_production_management.prepare_assignment_publicity()
returns trigger
language plpgsql
security definer
set search_path = app_production_management, public
as $$
begin
  if new.status in ('declined', 'withdrawn') then
    return new;
  end if;

  insert into app_production_management.project_publicity_submissions (
    project_id,
    person_id,
    credited_name,
    bio,
    headshot_url,
    source_profile_version,
    status,
    playbill_sync_status,
    playbill_submission_status,
    bio_required
  )
  select
    new.project_id,
    person.id,
    app_production_management.public_person_name(
      person.preferred_name,
      person.first_name,
      person.last_name,
      person.full_name
    ),
    coalesce(person.publicity_bio, ''),
    coalesce(person.publicity_headshot_url, ''),
    coalesce(person.publicity_profile_version, 1),
    'draft',
    'not_ready',
    'pending',
    true
  from app_production_management.people person
  where person.id = new.person_id
  on conflict (project_id, person_id) do nothing;

  new.onboarding_checklist :=
    coalesce(new.onboarding_checklist, '{}'::jsonb)
    || jsonb_build_object('publicity_prepared', true);

  return new;
end;
$$;

create or replace function app_production_management.sync_preferred_name_to_public_surfaces()
returns trigger
language plpgsql
security definer
set search_path = app_production_management, app_playbill, public
as $$
declare
  public_name text;
  public_first_name text;
begin
  public_name := app_production_management.public_person_name(
    new.preferred_name,
    new.first_name,
    new.last_name,
    new.full_name
  );
  public_first_name := coalesce(
    nullif(trim(new.preferred_name), ''),
    nullif(trim(new.first_name), ''),
    ''
  );

  update app_production_management.project_publicity_submissions
  set credited_name = public_name,
      updated_at = now()
  where person_id = new.id
    and playbill_submission_status <> 'locked'
    and credited_name is distinct from public_name;

  update app_playbill.people playbill_person
  set full_name = public_name,
      first_name = public_first_name,
      last_name = coalesce(new.last_name, ''),
      preferred_name = coalesce(new.preferred_name, '')
  from app_production_management.external_links link
  where link.local_entity_type = 'person'
    and link.local_entity_id = new.id
    and link.external_app = 'playbill'
    and link.external_schema = 'app_playbill'
    and link.external_table = 'people'
    and link.sync_status <> 'disabled'
    and playbill_person.id::text = link.external_id
    and (
      playbill_person.full_name is distinct from public_name
      or playbill_person.first_name is distinct from public_first_name
      or playbill_person.last_name is distinct from coalesce(new.last_name, '')
      or playbill_person.preferred_name is distinct from coalesce(new.preferred_name, '')
    );

  return new;
end;
$$;

drop trigger if exists sync_preferred_name_to_public_surfaces
  on app_production_management.people;
create trigger sync_preferred_name_to_public_surfaces
after insert or update of preferred_name, first_name, last_name, full_name
on app_production_management.people
for each row execute function app_production_management.sync_preferred_name_to_public_surfaces();

update app_production_management.project_publicity_submissions submission
set credited_name = app_production_management.public_person_name(
      person.preferred_name,
      person.first_name,
      person.last_name,
      person.full_name
    ),
    updated_at = now()
from app_production_management.people person
where person.id = submission.person_id
  and submission.playbill_submission_status <> 'locked'
  and submission.credited_name is distinct from app_production_management.public_person_name(
    person.preferred_name,
    person.first_name,
    person.last_name,
    person.full_name
  );

update app_playbill.people playbill_person
set full_name = app_production_management.public_person_name(
      person.preferred_name,
      person.first_name,
      person.last_name,
      person.full_name
    ),
    first_name = coalesce(nullif(trim(person.preferred_name), ''), nullif(trim(person.first_name), ''), ''),
    last_name = coalesce(person.last_name, ''),
    preferred_name = coalesce(person.preferred_name, '')
from app_production_management.external_links link
join app_production_management.people person
  on person.id = link.local_entity_id
where link.local_entity_type = 'person'
  and link.external_app = 'playbill'
  and link.external_schema = 'app_playbill'
  and link.external_table = 'people'
  and link.sync_status <> 'disabled'
  and playbill_person.id::text = link.external_id;

commit;
