begin;

create or replace function app_production_management.enforce_audition_slot_capacity()
returns trigger
language plpgsql
security definer
set search_path = app_production_management, public
as $$
declare
  allowed_capacity integer;
  is_group_callback boolean;
  occupied integer;
begin
  select slot.capacity, slot.slot_type = 'callback' and session.session_type = 'callback'
  into allowed_capacity, is_group_callback
  from audition_slots slot
  join audition_sessions session on session.id = slot.session_id
  where slot.id = new.slot_id
  for update of slot;

  if allowed_capacity is null then
    raise exception 'That audition slot is unavailable.';
  end if;

  -- The callback invitation is checked by the response function before it writes this booking.
  if is_group_callback and new.field_key = 'callback_booking' then
    return new;
  end if;

  select count(*) into occupied
  from audition_submission_slots booking
  join audition_submissions submission on submission.id = booking.submission_id
  where booking.slot_id = new.slot_id
    and booking.submission_id <> new.submission_id
    and submission.cancelled_at is null;

  if occupied >= allowed_capacity then
    raise exception 'That audition slot has just filled. Choose another time.';
  end if;
  return new;
end;
$$;

commit;
