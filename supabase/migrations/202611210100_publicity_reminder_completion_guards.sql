begin;

-- Keep reusable headshots and still-inherited show copies together. A customized
-- project copy is never overwritten, and locked Playbill records remain frozen.
create or replace function app_production_management.set_person_headshot(
  target_person_id uuid,
  new_headshot_url text
)
returns uuid
language plpgsql
security definer
set search_path = app_production_management, auth, public
as $$
declare
  is_owner boolean;
  previous_headshot_url text;
  clean_headshot_url text := trim(coalesce(new_headshot_url, ''));
  new_profile_version integer;
begin
  select auth_user_id = auth.uid(), publicity_headshot_url
  into is_owner, previous_headshot_url
  from app_production_management.people
  where id = target_person_id
  for update;

  if not coalesce(is_owner, false)
     and not app_production_management.has_app_role(array['admin', 'producer', 'staff', 'faculty']) then
    raise exception 'You do not have permission to update this headshot.';
  end if;

  update app_production_management.people
  set publicity_headshot_url = clean_headshot_url,
      publicity_profile_version = publicity_profile_version
        + case when publicity_headshot_url is distinct from clean_headshot_url then 1 else 0 end,
      publicity_profile_updated_at = case
        when publicity_headshot_url is distinct from clean_headshot_url then now()
        else publicity_profile_updated_at
      end,
      profile_headshot_updated_at = now()
  where id = target_person_id
  returning publicity_profile_version into new_profile_version;

  if not found then
    raise exception 'Person profile not found.';
  end if;

  update app_production_management.project_publicity_submissions
  set headshot_url = clean_headshot_url,
      source_profile_version = greatest(source_profile_version, new_profile_version),
      playbill_sync_status = case when status in ('person_approved', 'approved') then 'pending' else playbill_sync_status end,
      playbill_sync_error = ''
  where person_id = target_person_id
    and bio_required
    and playbill_submission_status <> 'locked'
    and (
      trim(coalesce(headshot_url, '')) = ''
      or headshot_url = previous_headshot_url
    );

  return target_person_id;
end;
$$;

grant execute on function app_production_management.set_person_headshot(uuid, text) to authenticated;

-- Repair existing empty project copies from reusable profiles without touching
-- customized content or final locked Playbill material.
update app_production_management.project_publicity_submissions submission
set bio = case
      when trim(coalesce(submission.bio, '')) = '' then person.publicity_bio
      else submission.bio
    end,
    headshot_url = case
      when trim(coalesce(submission.headshot_url, '')) = '' then person.publicity_headshot_url
      else submission.headshot_url
    end,
    source_profile_version = greatest(submission.source_profile_version, person.publicity_profile_version),
    playbill_sync_status = case
      when submission.status in ('person_approved', 'approved') then 'pending'
      else submission.playbill_sync_status
    end,
    playbill_sync_error = ''
from app_production_management.people person
where person.id = submission.person_id
  and submission.bio_required
  and submission.playbill_submission_status <> 'locked'
  and (
    (trim(coalesce(submission.bio, '')) = '' and trim(coalesce(person.publicity_bio, '')) <> '')
    or (trim(coalesce(submission.headshot_url, '')) = '' and trim(coalesce(person.publicity_headshot_url, '')) <> '')
  );

commit;
