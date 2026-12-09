begin;

create or replace function app_production_management.respond_to_callback_invitation(
  invitation_token uuid, requested_action text, selected_slot_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = app_production_management, public
as $$
declare
  invitation callback_invitations;
  callback_slot audition_slots;
  occupied integer;
begin
  select * into invitation
  from callback_invitations
  where public_token = invitation_token and status in ('invited', 'booked')
    and (expires_at is null or expires_at > now())
  for update;
  if not found then raise exception 'This callback invitation is unavailable or expired.'; end if;

  if requested_action = 'decline' then
    delete from audition_submission_slots
    where submission_id = invitation.submission_id and field_key = 'callback_booking';
    update callback_invitations
    set status = 'declined', slot_id = null, responded_at = now(), updated_at = now()
    where id = invitation.id;
    update audition_submissions set callback_status = 'declined' where id = invitation.submission_id;
    return jsonb_build_object('ok', true, 'status', 'declined');
  end if;

  if requested_action is distinct from 'book' or selected_slot_id is null then
    raise exception 'Choose a callback time.';
  end if;
  select slot.* into callback_slot
  from audition_slots slot
  join audition_sessions session on session.id = slot.session_id
  where slot.id = selected_slot_id and session.project_id = invitation.project_id
    and session.session_type = 'callback' and session.is_published
    and session.booking_mode = 'self_book' and slot.status = 'open'
    and (session.booking_opens_at is null or session.booking_opens_at <= now())
    and (session.booking_closes_at is null or session.booking_closes_at > now())
  for update;
  if not found then raise exception 'That callback time is unavailable.'; end if;

  -- Shared callbacks use the director's invitation list. Appointment slots still enforce capacity.
  if callback_slot.slot_type is distinct from 'callback' then
    select count(*) into occupied
    from audition_submission_slots booking
    join audition_submissions submission on submission.id = booking.submission_id
    where booking.slot_id = callback_slot.id and submission.cancelled_at is null
      and submission.id <> invitation.submission_id;
    if occupied >= callback_slot.capacity then
      raise exception 'That callback time has just filled. Choose another time.';
    end if;
  end if;

  delete from audition_submission_slots
  where submission_id = invitation.submission_id and field_key = 'callback_booking';
  insert into audition_submission_slots (submission_id, slot_id, field_key)
  values (invitation.submission_id, callback_slot.id, 'callback_booking')
  on conflict (submission_id, slot_id) do update set field_key = 'callback_booking';
  update callback_invitations
  set status = 'booked', slot_id = callback_slot.id, responded_at = now(), updated_at = now()
  where id = invitation.id;
  update audition_submissions set callback_status = 'invited' where id = invitation.submission_id;
  return jsonb_build_object('ok', true, 'status', 'booked', 'slot_id', callback_slot.id);
end;
$$;

commit;
