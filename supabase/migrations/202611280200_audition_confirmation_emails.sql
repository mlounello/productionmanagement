begin;

alter table app_production_management.project_google_calendar_settings
  add column audition_confirmation_enabled boolean not null default false,
  add column audition_materials_enabled boolean not null default false,
  add column audition_materials_url text not null default '',
  add constraint audition_materials_url_configured
    check (char_length(audition_materials_url) <= 2048 and
           (not audition_materials_enabled or audition_materials_url like 'https://%'));

alter table app_production_management.audition_submissions
  add column confirmation_requested boolean not null default false;

-- Opt in only new registrations. Project calendar maintenance never backfills emails.
create function app_production_management.mark_audition_confirmation_requested()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.confirmation_requested := exists (
    select 1 from app_production_management.project_google_calendar_settings s
    where s.project_id = new.project_id and s.enabled and s.audition_confirmation_enabled
  );
  return new;
end;
$$;

revoke all on function app_production_management.mark_audition_confirmation_requested() from public;
create trigger mark_audition_confirmation_requested
before insert on app_production_management.audition_submissions
for each row execute function app_production_management.mark_audition_confirmation_requested();

-- Server-only write. Read the applicant and form again under lock so a stale page
-- cannot overwrite a reviewed submission, bypass closing time, or book half a pair.
create function app_production_management.edit_applicant_audition(
  form_token uuid, access_token uuid, expected_form_revision timestamptz,
  expected_submission_revision timestamptz, answer_patch jsonb, booking_payload jsonb
)
returns jsonb language plpgsql set search_path = app_production_management, pg_temp as $$
declare
  f audition_forms;
  sub audition_submissions;
  booking record;
  source record;
  conflicts jsonb := answer_patch->'production_schedule_conflicts';
  previous_bookings jsonb;
  old_slots uuid[];
  new_slots uuid[];
begin
  select * into f from audition_forms where public_token = form_token for share;
  if f.id is null or f.status <> 'published' or f.closes_at <= clock_timestamp() then
    raise exception 'Audition registration is closed for edits.';
  end if;
  select * into sub from audition_submissions where form_id = f.id and applicant_token = access_token for update;
  if sub.id is null or sub.status <> 'submitted' or sub.audition_status <> 'registered' or sub.cancelled_at is not null then
    raise exception 'This registration is no longer editable.';
  end if;
  if f.updated_at is distinct from expected_form_revision or sub.updated_at is distinct from expected_submission_revision then
    raise exception 'The audition was updated while this page was open. Reopen your edit form and try again.';
  end if;
  if jsonb_typeof(answer_patch) is distinct from 'object' or octet_length(answer_patch::text) > 262144
    or jsonb_typeof(booking_payload) is distinct from 'object' or (select count(*) from jsonb_each(booking_payload)) > 12 then
    raise exception 'The audition changes are too large or invalid.';
  end if;

  select coalesce(jsonb_object_agg(b.field_key,b.slot_id) filter (where right(b.field_key,6) <> '__auto'), '{}'),
         coalesce(array_agg(distinct b.slot_id), '{}')
    into previous_bookings, old_slots from audition_submission_slots b where b.submission_id = sub.id;

  if booking_payload <> previous_bookings then
    if not f.allow_reschedule then raise exception 'This production does not allow self-service rescheduling.'; end if;
    if exists (
      select 1 from jsonb_each_text(previous_bookings) previous
      join audition_slots sl on sl.id = previous.value::uuid
      join audition_sessions s on s.id = sl.session_id
      where (booking_payload->>previous.key) is distinct from previous.value
        and (s.reschedule_deadline <= clock_timestamp() or sl.starts_at <= clock_timestamp())
    ) then raise exception 'The rescheduling deadline has passed for one of your bookings.'; end if;

    -- Lock destination slots in a stable order. Existing capacity and automatic
    -- group-call triggers still run inside this same transaction.
    perform sl.id from audition_slots sl
      where sl.id in (select value::uuid from jsonb_each_text(booking_payload))
      order by sl.id for update;

    for booking in
      select b.key, b.value, sl.id as slot_id, sl.starts_at, sl.status, sl.self_bookable,
        s.id as session_id, s.project_id, s.is_published, s.booking_mode, s.booking_category,
        s.booking_opens_at, s.booking_closes_at, ff.id as field_id, ff.settings
      from jsonb_each_text(booking_payload) b
      left join audition_slots sl on sl.id = b.value::uuid
      left join audition_sessions s on s.id = sl.session_id
      left join audition_form_fields ff on ff.form_id = f.id and ff.field_key = b.key and ff.field_type = 'slot_selector'
    loop
      if booking.field_id is null or booking.project_id is distinct from f.project_id
        or booking.booking_category is distinct from coalesce(nullif(booking.settings->>'booking_category',''),'general') then
        raise exception 'An audition time was selected for the wrong booking requirement.';
      end if;
      if (previous_bookings->>booking.key) is distinct from booking.value
        and (not booking.is_published or booking.booking_mode <> 'self_book' or booking.status <> 'open'
          or not booking.self_bookable or booking.starts_at <= clock_timestamp()
          or booking.booking_opens_at > clock_timestamp() or booking.booking_closes_at <= clock_timestamp()) then
        raise exception 'One of the selected audition times is no longer available.';
      end if;
      if coalesce(booking.settings->>'same_day_as','') <> '' then
        select sl.session_id, sl.starts_at into source from audition_slots sl
        where sl.id = (booking_payload->>(booking.settings->>'same_day_as'))::uuid;
        if not found then raise exception 'Choose the prerequisite audition booking first.'; end if;
        if booking.settings->>'dependency_filter' = 'mapped_sessions' then
          if not coalesce((booking.settings->'session_map'->(source.session_id::text)) ? booking.session_id::text, false) then
            raise exception 'That time does not match the prerequisite audition booking.';
          end if;
        elsif (source.starts_at at time zone 'America/New_York')::date <> (booking.starts_at at time zone 'America/New_York')::date then
          raise exception 'Linked auditions must be booked on the same day.';
        end if;
      end if;
    end loop;

    delete from audition_submission_slots b where b.submission_id = sub.id and
      (case when right(b.field_key,6) = '__auto' then left(b.field_key,-6) else b.field_key end)
      in (select key from jsonb_each_text(previous_bookings) old where (booking_payload->>old.key) is distinct from old.value);
    insert into audition_submission_slots (submission_id,slot_id,field_key)
      select sub.id,b.value::uuid,b.key from jsonb_each_text(booking_payload) b
      where (previous_bookings->>b.key) is distinct from b.value order by b.value;
  end if;

  if f.closes_at <= clock_timestamp() then raise exception 'Audition registration is closed for edits.'; end if;
  update audition_submissions set
    answers = (sub.answers || (answer_patch - 'email')) || jsonb_build_object('email',sub.applicant_email),
    slot_id = case when booking_payload = previous_bookings or exists (
      select 1 from jsonb_each_text(booking_payload) b where b.value::uuid = sub.slot_id
    ) then sub.slot_id else (select value::uuid from jsonb_each_text(booking_payload) order by value limit 1) end
    where id = sub.id;

  if jsonb_array_length(coalesce(conflicts->'windows_snapshot','[]')) > 0 then
    insert into rehearsal_conflict_responses(project_id,person_id,source_type,source_id,windows_snapshot,responses,one_off_conflicts,general_notes,submitted_at,updated_at)
    values(sub.project_id,sub.person_id,'audition_submission',sub.id,conflicts->'windows_snapshot',
      conflicts->'responses',conflicts->'one_off_conflicts',coalesce(answer_patch->>'conflicts',''),now(),now())
    on conflict(source_type,source_id) do update set person_id=excluded.person_id,windows_snapshot=excluded.windows_snapshot,
      responses=excluded.responses,one_off_conflicts=excluded.one_off_conflicts,general_notes=excluded.general_notes,
      submitted_at=excluded.submitted_at,updated_at=excluded.updated_at;
  end if;
  select coalesce(array_agg(distinct slot_id), '{}') into new_slots from audition_submission_slots where submission_id = sub.id;
  return jsonb_build_object('booking_changed',booking_payload<>previous_bookings,'old_slots',old_slots,'new_slots',new_slots);
end;
$$;

revoke all on function app_production_management.edit_applicant_audition(uuid,uuid,timestamptz,timestamptz,jsonb,jsonb) from public,anon,authenticated;
grant execute on function app_production_management.edit_applicant_audition(uuid,uuid,timestamptz,timestamptz,jsonb,jsonb) to service_role;

-- Older clients can still use the original RPC, but not after registration
-- closes or against a cancelled/checked-in submission.
alter function app_production_management.manage_public_audition_submission(uuid,text,uuid)
  rename to manage_open_audition_booking_internal;
revoke all on function app_production_management.manage_open_audition_booking_internal(uuid,text,uuid)
  from public,anon,authenticated;

create function app_production_management.manage_public_audition_submission(
  access_token uuid, requested_action text, selected_slot_id uuid default null
)
returns jsonb language plpgsql security definer set search_path = app_production_management, pg_temp as $$
begin
  perform 1 from audition_forms f join audition_submissions sub on sub.form_id=f.id
  where sub.applicant_token=access_token and f.status='published'
    and (f.closes_at is null or f.closes_at>clock_timestamp())
    and sub.status='submitted' and sub.audition_status='registered' and sub.cancelled_at is null
  for share of f for update of sub;
  if not found then raise exception 'Registration is closed for changes.'; end if;
  return manage_open_audition_booking_internal(access_token,requested_action,selected_slot_id);
end;
$$;
revoke all on function app_production_management.manage_public_audition_submission(uuid,text,uuid) from public;
grant execute on function app_production_management.manage_public_audition_submission(uuid,text,uuid) to anon,authenticated;

create or replace function app_production_management.upload_public_audition_file(
  access_token uuid, target_field_key text, upload_name text, upload_type text, upload_data bytea
)
returns uuid language plpgsql security definer set search_path = app_production_management, pg_temp as $$
declare target_submission uuid; saved_id uuid;
begin
  select sub.id into target_submission from audition_forms f join audition_submissions sub on sub.form_id=f.id
  where sub.applicant_token=access_token and f.status='published'
    and (f.closes_at is null or f.closes_at>clock_timestamp())
    and sub.status='submitted' and sub.audition_status='registered' and sub.cancelled_at is null
    and exists (select 1 from audition_form_fields ff where ff.form_id=f.id and ff.field_key=target_field_key and ff.field_type='file')
    for share of f for update of sub;
  if target_submission is null then raise exception 'This registration is closed for uploads or the file field is no longer available.'; end if;
  if octet_length(upload_data) > 5242880 then raise exception 'File exceeds 5 MB.'; end if;
  select id into saved_id from audition_files where submission_id=target_submission and field_key=target_field_key
    order by created_at,id limit 1;
  if saved_id is not null then
    update audition_files set file_name=upload_name,content_type=upload_type,file_size=octet_length(upload_data),file_data=upload_data where id=saved_id;
  else
    insert into audition_files (submission_id,field_key,file_name,content_type,file_size,file_data)
    values (target_submission,target_field_key,upload_name,upload_type,octet_length(upload_data),upload_data)
    returning id into saved_id;
  end if;
  return saved_id;
end;
$$;

commit;
