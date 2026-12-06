begin;

-- Normal audit writers cannot forge or rewrite reschedule records used to send notices.
create policy "protect audition reschedule audit inserts" on app_production_management.audit_log
  as restrictive for insert to authenticated with check (action<>'audition_rescheduled');
create policy "protect audition reschedule audit updates" on app_production_management.audit_log
  as restrictive for update to authenticated using (action<>'audition_rescheduled') with check (action<>'audition_rescheduled');
create policy "protect audition reschedule audit deletes" on app_production_management.audit_log
  as restrictive for delete to authenticated using (action<>'audition_rescheduled');

create function app_production_management.reschedule_audition_registration(
  target_project uuid, target_submission uuid, requested_moves jsonb,
  change_reason text, allow_over_capacity boolean, notify_participant boolean
) returns jsonb language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
declare
  applicant audition_submissions;
  move record;
  old_slot audition_slots;
  new_slot audition_slots;
  old_session audition_sessions;
  new_session audition_sessions;
  primary_slot uuid;
  prior jsonb;
  revised jsonb;
  event_id uuid;
  overrides uuid[] := '{}';
  occupied int;
begin
  if auth.uid() is null or not coalesce(can_manage_auditions(target_project),false) then
    raise exception 'You do not have permission to reschedule this audition.';
  end if;
  if coalesce(allow_over_capacity,false) and not coalesce(has_project_role(target_project,array['project_manager','producer']) or has_app_role(array['admin','producer']),false) then
    raise exception 'Only production management can override capacity.';
  end if;
  if coalesce(jsonb_typeof(requested_moves),'') <> 'object' or requested_moves='{}'::jsonb or length(requested_moves::text)>12000 or length(coalesce(change_reason,''))>1000 then
    raise exception 'Choose at least one new audition time and keep the reason under 1,000 characters.';
  end if;
  perform 1 from projects where id=target_project and status not in ('completed','archived') and not operations_suspended for share;
  if not found then raise exception 'This production is not open for audition changes.'; end if;
  select * into applicant from audition_submissions where id=target_submission and project_id=target_project for update;
  if not found or applicant.status <> 'submitted' or applicant.cancelled_at is not null or applicant.audition_status <> 'registered' then
    raise exception 'Only active registrations that haven’t checked in can be rescheduled.';
  end if;
  -- Serialize across active registrations for the same associated person, when present.
  if applicant.person_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(target_project::text||':'||applicant.person_id::text,0));
  end if;
  -- Use the same slot rows locked by the public capacity trigger. Always lock in slot-ID order.
  perform sl.id from audition_slots sl join audition_sessions se on se.id=sl.session_id
    where se.project_id=target_project and (
      sl.id in (select b.slot_id from audition_submission_slots b where b.submission_id=applicant.id)
      or sl.id in (select (m.value->>'to')::uuid from jsonb_each(requested_moves) m)
      or se.id in (select sx.auto_assign_session_id from audition_sessions sx join audition_slots dest on dest.session_id=sx.id
        where dest.id in (select (m.value->>'to')::uuid from jsonb_each(requested_moves) m)))
    order by sl.id for update of sl for share of se;

  select coalesce(jsonb_agg(to_jsonb(b) order by b.starts_at,b.field_key),'[]') into prior from (
    select bk.field_key, sl.id as slot_id, se.id as session_id,se.title,se.location,se.instructions,sl.starts_at,sl.ends_at
    from audition_submission_slots bk join audition_slots sl on sl.id=bk.slot_id join audition_sessions se on se.id=sl.session_id
    where bk.submission_id=applicant.id and se.session_type<>'callback'
  ) b;
  primary_slot:=applicant.slot_id;
  for move in select key,value from jsonb_each(requested_moves) order by key loop
    if right(move.key,6)='__auto' then raise exception 'Change the booking that assigns this linked slot.'; end if;
    select sl.* into old_slot from audition_slots sl join audition_submission_slots b on b.slot_id=sl.id
      where b.submission_id=applicant.id and b.field_key=move.key;
    if not found or old_slot.id is distinct from (move.value->>'from')::uuid then
      raise exception 'The booking changed. Refresh and check the current times before trying again.';
    end if;
    select * into new_slot from audition_slots where id=(move.value->>'to')::uuid;
    if not found or new_slot.id=old_slot.id or new_slot.status<>'open' or new_slot.starts_at<=now() then
      raise exception 'Choose a different, upcoming audition slot that is open.';
    end if;
    select * into old_session from audition_sessions where id=old_slot.session_id;
    select * into new_session from audition_sessions where id=new_slot.session_id;
    if old_session.project_id<>target_project or new_session.project_id<>target_project
       or old_session.session_type='callback' or new_session.session_type='callback'
       or not new_session.is_published or coalesce(new_session.booking_category,'general')<>coalesce(old_session.booking_category,'general') then
      raise exception 'Choose a published slot in the same production and audition category.';
    end if;
    select count(*) into occupied from audition_submission_slots b join audition_submissions a on a.id=b.submission_id
      where b.slot_id=new_slot.id and a.id<>applicant.id and a.cancelled_at is null;
    if occupied>=new_slot.capacity then
      if not coalesce(allow_over_capacity,false) then raise exception 'The destination is full. Choose another time or confirm a capacity override.'; end if;
      -- Enlarge capacity only inside this transaction and while holding the slot lock;
      -- the existing trigger still checks the move and all independently linked bookings.
      update audition_slots set capacity=occupied+1 where id=new_slot.id;
      overrides:=array_append(overrides,new_slot.id);
    end if;
    update audition_submission_slots set slot_id=new_slot.id where submission_id=applicant.id and field_key=move.key;
    if occupied>=new_slot.capacity then update audition_slots set capacity=new_slot.capacity where id=new_slot.id; end if;
    if applicant.slot_id=old_slot.id then primary_slot:=new_slot.id; end if;
  end loop;

  -- Validate final paired bookings, including automatically assigned group calls.
  if exists (
    select 1 from audition_submission_slots b join audition_slots sl on sl.id=b.slot_id
    where b.submission_id=applicant.id and right(b.field_key,6)='__auto' and sl.starts_at<=now()
      and not exists (select 1 from jsonb_array_elements(prior) old
        where old->>'field_key'=b.field_key and old->>'slot_id'=b.slot_id::text)
  ) then raise exception 'The linked group call is already past. Choose another audition slot.'; end if;
  if exists (
    select 1 from audition_submission_slots b
    join audition_form_fields f on f.form_id=applicant.form_id and f.field_key=b.field_key
    join audition_slots ds on ds.id=b.slot_id
    left join audition_submission_slots dep on dep.submission_id=b.submission_id and dep.field_key=f.settings->>'same_day_as'
    left join audition_slots src on src.id=dep.slot_id
    where b.submission_id=applicant.id and coalesce(f.settings->>'same_day_as','')<>''
      and (src.id is null or case when f.settings->>'dependency_filter'='mapped_sessions'
        then not coalesce((f.settings->'session_map'->(src.session_id::text)) ? ds.session_id::text,false)
        else (src.starts_at at time zone 'America/New_York')::date<>(ds.starts_at at time zone 'America/New_York')::date end)
  ) then raise exception 'The linked audition times don’t match. Change the paired bookings together.'; end if;
  if exists (
    select 1 from audition_submission_slots a join audition_slots sa on sa.id=a.slot_id
    join audition_submission_slots b on b.submission_id=a.submission_id and b.field_key>a.field_key
    join audition_slots sb on sb.id=b.slot_id
    where a.submission_id=applicant.id and (sa.id=sb.id or (
      sa.starts_at<coalesce(sb.ends_at,sb.starts_at+interval '5 minutes')
      and sb.starts_at<coalesce(sa.ends_at,sa.starts_at+interval '5 minutes')))
  ) then raise exception 'The resulting audition bookings overlap. Choose times that don’t conflict.'; end if;
  if applicant.person_id is not null and exists (
    select 1 from audition_submission_slots a join audition_slots sa on sa.id=a.slot_id
    join audition_submissions other on other.project_id=target_project and other.person_id=applicant.person_id
      and other.id<>applicant.id and other.cancelled_at is null and other.status='submitted'
    join audition_submission_slots b on b.submission_id=other.id join audition_slots sb on sb.id=b.slot_id
    where a.submission_id=applicant.id
      and sa.starts_at<coalesce(sb.ends_at,sb.starts_at+interval '5 minutes')
      and sb.starts_at<coalesce(sa.ends_at,sa.starts_at+interval '5 minutes')
  ) then raise exception 'This participant already has an overlapping registration for this production.'; end if;
  update audition_submissions set slot_id=primary_slot,updated_at=now(),
    scheduled_starts_at=case when primary_slot is distinct from applicant.slot_id and applicant.scheduled_starts_at is not null then (select starts_at from audition_slots where id=primary_slot) else applicant.scheduled_starts_at end,
    scheduled_ends_at=case when primary_slot is distinct from applicant.slot_id and applicant.scheduled_ends_at is not null then (select ends_at from audition_slots where id=primary_slot) else applicant.scheduled_ends_at end
    where id=applicant.id;

  select coalesce(jsonb_agg(to_jsonb(b) order by b.starts_at,b.field_key),'[]') into revised from (
    select bk.field_key,sl.id as slot_id,se.id as session_id,se.title,se.location,se.instructions,sl.starts_at,sl.ends_at
    from audition_submission_slots bk join audition_slots sl on sl.id=bk.slot_id join audition_sessions se on se.id=sl.session_id
    where bk.submission_id=applicant.id and se.session_type<>'callback'
  ) b;
  update outbound_email_jobs set status='cancelled',last_error='Superseded by a newer appointment.',updated_at=now()
    where status='queued' and idempotency_key in (
      select 'pm-audition-reschedule-'||id from audit_log where entity_id=applicant.id and action='audition_rescheduled');
  insert into audit_log(entity_type,entity_id,action,before_value,after_value,changed_by,reason,created_at)
    values('audition_submission',applicant.id,'audition_rescheduled',jsonb_build_object('bookings',prior),
      jsonb_build_object('project_id',target_project,'person_id',applicant.person_id,'bookings',revised,
        'overridden_slot_ids',overrides,'notification_status',case when notify_participant then 'requested' else 'not_requested' end),
      auth.uid(),trim(coalesce(change_reason,'')),clock_timestamp()) returning id into event_id;
  return jsonb_build_object('audit_id',event_id,'before',prior,'after',revised);
end;
$$;
revoke all on function app_production_management.reschedule_audition_registration(uuid,uuid,jsonb,text,boolean,boolean) from public,anon;
grant execute on function app_production_management.reschedule_audition_registration(uuid,uuid,jsonb,text,boolean,boolean) to authenticated;

-- Keep the legacy entry point safe during rolling deployment and for older tabs.
create or replace function app_production_management.staff_move_audition_booking(
  target_project_id uuid,target_submission_id uuid,target_field_key text,target_slot_id uuid
) returns jsonb language plpgsql security definer set search_path=app_production_management,pg_temp as $$
declare current_slot uuid;
begin
  if not coalesce(can_manage_auditions(target_project_id),false) then raise exception 'Audition management access required.'; end if;
  select slot_id into current_slot from audition_submission_slots where submission_id=target_submission_id and field_key=target_field_key;
  perform reschedule_audition_registration(target_project_id,target_submission_id,
    jsonb_build_object(target_field_key,jsonb_build_object('from',current_slot,'to',target_slot_id)),'',false,false);
  return jsonb_build_object('ok',true,'old_slot_id',current_slot,'new_slot_id',target_slot_id);
end;
$$;

create function app_production_management.list_audition_reschedules(target_project uuid)
returns table(id uuid,submission_id uuid,created_at timestamptz,reason text,changed_by uuid,
  original_bookings jsonb,updated_bookings jsonb,overridden boolean,notice_status text)
language sql stable security definer set search_path=app_production_management,pg_temp as $$
  select a.id,a.entity_id,a.created_at,a.reason,a.changed_by,a.before_value->'bookings',a.after_value->'bookings',
    jsonb_array_length(a.after_value->'overridden_slot_ids')>0,
    coalesce(j.status,a.after_value->>'notification_attempt',a.after_value->>'notification_status')
  from audit_log a join audition_submissions s on s.id=a.entity_id
  left join outbound_email_jobs j on j.idempotency_key='pm-audition-reschedule-'||a.id
  where a.action='audition_rescheduled' and s.project_id=target_project
    and can_manage_auditions(target_project) and auth.uid() is not null
  order by a.created_at desc,a.id desc;
$$;
revoke all on function app_production_management.list_audition_reschedules(uuid) from public,anon;
grant execute on function app_production_management.list_audition_reschedules(uuid) to authenticated;

create function app_production_management.list_audition_reschedule_slot_usage(target_project uuid)
returns table(slot_id uuid, occupied bigint)
language sql stable security definer set search_path=app_production_management,pg_temp as $$
  select sl.id,count(s.id)
  from audition_slots sl join audition_sessions se on se.id=sl.session_id
  left join audition_submission_slots b on b.slot_id=sl.id
  left join audition_submissions s on s.id=b.submission_id and s.cancelled_at is null
  where se.project_id=target_project and auth.uid() is not null and can_manage_auditions(target_project)
  group by sl.id;
$$;
revoke all on function app_production_management.list_audition_reschedule_slot_usage(uuid) from public,anon;
grant execute on function app_production_management.list_audition_reschedule_slot_usage(uuid) to authenticated;

-- A paced Gmail job may run well after it was queued. Skip notices overtaken by
-- a later reschedule, cancellation, or participant self-service edit.
create function app_production_management.audition_reschedule_notice_is_current(event_id uuid)
returns boolean language sql stable security definer set search_path=app_production_management,pg_temp as $$
  select exists (
    select 1 from audit_log a join audition_submissions s on s.id=a.entity_id
    where a.id=event_id and a.entity_type='audition_submission' and a.action='audition_rescheduled'
      and a.after_value->>'notification_status'='requested' and s.status='submitted' and s.cancelled_at is null
      and not exists (select 1 from audit_log newer where newer.entity_id=a.entity_id and newer.action=a.action
        and (newer.created_at,newer.id)>(a.created_at,a.id))
      and jsonb_array_length(a.after_value->'bookings')=(
        select count(*) from audition_submission_slots b join audition_slots sl on sl.id=b.slot_id
        join audition_sessions se on se.id=sl.session_id where b.submission_id=s.id and se.session_type<>'callback')
      and not exists (
        select 1 from jsonb_array_elements(a.after_value->'bookings') b
        where not exists (
          select 1 from audition_submission_slots booked join audition_slots sl on sl.id=booked.slot_id
          where booked.submission_id=s.id and booked.field_key=b->>'field_key' and sl.id::text=b->>'slot_id'
            and sl.starts_at=(b->>'starts_at')::timestamptz and sl.ends_at is not distinct from (b->>'ends_at')::timestamptz
        ))
  );
$$;
revoke all on function app_production_management.audition_reschedule_notice_is_current(uuid) from public,anon,authenticated;
grant execute on function app_production_management.audition_reschedule_notice_is_current(uuid) to service_role;
commit;
