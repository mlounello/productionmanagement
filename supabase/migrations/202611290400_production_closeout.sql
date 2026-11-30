begin;

alter table app_production_management.projects
  add column closed_at timestamptz,
  add column pre_close_status text check (pre_close_status in ('planning','active','paused')),
  add column operations_suspended boolean not null default false;

-- Earlier reminder and availability delivery used identifiable queue keys but
-- left project_id empty. Scope only records that can be matched unambiguously.
update app_production_management.outbound_email_jobs j set project_id=s.project_id
  from app_production_management.project_publicity_submissions s
  where j.project_id is null and j.status in ('queued','processing','failed','uncertain')
    and left(j.idempotency_key,50)='pm-publicity-'||s.id::text||'-';
update app_production_management.outbound_email_jobs j set project_id=p.id
  from app_production_management.projects p
  where j.project_id is null and j.status in ('queued','processing','failed','uncertain')
    and left(j.idempotency_key,57)='availability-access-'||p.id::text||'-';

create function app_production_management.set_production_closeout(target_project uuid, operation text, closeout_note text default '')
returns void language plpgsql security definer set search_path=app_production_management,pg_temp as $$
declare
  prior projects;
  next_state projects;
  closed_time timestamptz;
  cancelled_emails integer := 0;
begin
  if auth.uid() is null or not coalesce(get_user_role()='owner' or has_project_role(target_project,array['project_manager','producer']),false) then
    raise exception 'Only the owner or an authorized project manager can change closeout.';
  end if;
  if length(coalesce(closeout_note,'')) > 2000 then raise exception 'Closeout notes may not exceed 2,000 characters.'; end if;
  select * into prior from projects where id=target_project for update;
  if not found then raise exception 'Production was not found.'; end if;

  case operation
    when 'close' then
      if prior.status='archived' then raise exception 'This production is already archived.'; end if;
      closed_time := clock_timestamp();
      update projects set status='archived',closed_at=closed_time,operations_suspended=true,
        pre_close_status=case when prior.status in ('planning','active','paused') then prior.status else 'active' end
        where id=target_project returning * into next_state;
      update outbound_email_jobs set status='cancelled',last_error='Production closed before delivery.',updated_at=closed_time
        where project_id=target_project and status='queued';
      get diagnostics cancelled_emails = row_count;
    when 'reopen' then
      if prior.status not in ('archived','completed') then raise exception 'This production is not closed.'; end if;
      update projects set status=coalesce(prior.pre_close_status,'active'),operations_suspended=true,
        closed_at=coalesce(prior.closed_at,clock_timestamp()) where id=target_project returning * into next_state;
    when 'resume' then
      if prior.status in ('completed','archived') or not prior.operations_suspended then
        raise exception 'Reopen this production before resuming operations.';
      end if;
      update projects set operations_suspended=false where id=target_project returning * into next_state;
    else raise exception 'Unknown closeout action.';
  end case;
  insert into audit_log(entity_type,entity_id,action,before_value,after_value,changed_by,reason)
    values('project',target_project,'production_'||operation,
      jsonb_build_object('status',prior.status,'operations_suspended',prior.operations_suspended),
      jsonb_build_object('status',next_state.status,'operations_suspended',next_state.operations_suspended,'closed_at',next_state.closed_at,'cancelled_queued_emails',cancelled_emails),
      auth.uid(),coalesce(closeout_note,''));
end $$;
revoke all on function app_production_management.set_production_closeout(uuid,text,text) from public,anon,authenticated;
grant execute on function app_production_management.set_production_closeout(uuid,text,text) to authenticated;

-- A response/booking that has already started either finishes before closeout
-- or sees the new state. The roster and existing signed records are not rewritten.
create function app_production_management.require_open_production(target_project uuid)
returns void language plpgsql security definer set search_path=app_production_management,pg_temp as $$
declare available boolean;
begin
  select status not in ('completed','archived') and not operations_suspended into available
    from projects where id=target_project for share;
  if not coalesce(available,false) then raise exception 'This production is closed or its operations are paused.'; end if;
end $$;
revoke all on function app_production_management.require_open_production(uuid) from public,anon,authenticated;

create or replace function app_production_management.manage_public_audition_submission(
  access_token uuid, requested_action text, selected_slot_id uuid default null
)
returns jsonb language plpgsql security definer set search_path=app_production_management,pg_temp as $$
declare target_project uuid;
begin
  select sub.project_id into target_project from audition_forms f join audition_submissions sub on sub.form_id=f.id
  where sub.applicant_token=access_token and f.status='published'
    and (f.closes_at is null or f.closes_at>clock_timestamp())
    and sub.status='submitted' and sub.audition_status='registered' and sub.cancelled_at is null
  for share of f for update of sub;
  if not found then raise exception 'Registration is closed for changes.'; end if;
  perform require_open_production(target_project);
  return manage_open_audition_booking_internal(access_token,requested_action,selected_slot_id);
end $$;
revoke all on function app_production_management.manage_public_audition_submission(uuid,text,uuid) from public;
grant execute on function app_production_management.manage_public_audition_submission(uuid,text,uuid) to anon,authenticated;

create function app_production_management.guard_closed_production_write()
returns trigger language plpgsql security definer set search_path=app_production_management,pg_temp as $$
begin
  if new.project_id is not null then perform require_open_production(new.project_id); end if;
  return new;
end $$;
revoke all on function app_production_management.guard_closed_production_write() from public,anon,authenticated;

create trigger guard_closed_new_auditions before insert on app_production_management.audition_submissions
  for each row execute function app_production_management.guard_closed_production_write();
create trigger guard_closed_audition_edits before update on app_production_management.audition_submissions
  for each row when (new.answers is distinct from old.answers or new.slot_id is distinct from old.slot_id)
  execute function app_production_management.guard_closed_production_write();
create function app_production_management.guard_closed_audition_upload()
returns trigger language plpgsql security definer set search_path=app_production_management,pg_temp as $$
begin
  perform require_open_production((select project_id from audition_submissions where id=new.submission_id));
  return new;
end $$;
revoke all on function app_production_management.guard_closed_audition_upload() from public,anon,authenticated;
create trigger guard_closed_audition_upload before insert or update of file_data on app_production_management.audition_files
  for each row execute function app_production_management.guard_closed_audition_upload();
create trigger guard_closed_callback_responses before update on app_production_management.callback_invitations
  for each row when (new.status in ('booked','declined') and
    (new.status is distinct from old.status or new.slot_id is distinct from old.slot_id or new.responded_at is distinct from old.responded_at))
  execute function app_production_management.guard_closed_production_write();
create trigger guard_closed_casting_responses before update on app_production_management.casting_offers
  for each row when (new.responded_at is distinct from old.responded_at or
    (new.delivery_status='queued' and old.delivery_status='not_sent') or
    (new.released_at is not null and new.released_at is distinct from old.released_at))
  execute function app_production_management.guard_closed_production_write();
create trigger guard_closed_agreement_responses before update on app_production_management.role_acceptance_requests
  for each row when (new.submitted_at is distinct from old.submitted_at)
  execute function app_production_management.guard_closed_production_write();
create trigger guard_closed_project_emails before insert on app_production_management.outbound_email_jobs
  for each row execute function app_production_management.guard_closed_production_write();

-- Reusable profile edits must not rewrite show-specific materials on the shelf.
-- Skip those row updates, not the contributor's entire reusable profile edit.
create function app_production_management.preserve_closed_publicity_copy()
returns trigger language plpgsql security definer set search_path=app_production_management,pg_temp as $$
declare available boolean;
begin
  select status not in ('completed','archived') and not operations_suspended into available
    from projects where id=new.project_id for share;
  if not coalesce(available,false) then return null; end if;
  return new;
end $$;
revoke all on function app_production_management.preserve_closed_publicity_copy() from public,anon,authenticated;
create trigger preserve_closed_publicity_copy before update on app_production_management.project_publicity_submissions
  for each row when (new.bio is distinct from old.bio or new.headshot_url is distinct from old.headshot_url
    or new.credited_name is distinct from old.credited_name or new.bio_required is distinct from old.bio_required
    or new.status is distinct from old.status)
  execute function app_production_management.preserve_closed_publicity_copy();

create or replace function app_production_management.claim_outbound_email_jobs(
  batch_limit integer default 10, target_job uuid default null, daily_limit integer default 500
) returns setof app_production_management.outbound_email_jobs
language plpgsql security definer set search_path=app_production_management,pg_temp as $$
declare remaining integer;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Service role required.'; end if;
  remaining := greatest(0,least(batch_limit,daily_limit-(select count(*)::integer from outbound_email_jobs where status='sent' and sent_at>now()-interval '24 hours')));
  if remaining=0 then return; end if;
  return query
    with candidates as (
      select j.id from outbound_email_jobs j
      where j.status='queued' and j.next_attempt_at<=now() and j.attempts<6 and (target_job is null or j.id=target_job)
        and (j.project_id is null or exists(select 1 from projects p where p.id=j.project_id
          and p.status not in ('completed','archived') and not p.operations_suspended
          and (p.closed_at is null or j.created_at>p.closed_at)))
      order by j.created_at,j.id for update of j skip locked limit remaining
    )
    update outbound_email_jobs j set status='processing',attempts=j.attempts+1,locked_at=now(),updated_at=now()
    from candidates c where j.id=c.id returning j.*;
end $$;
revoke all on function app_production_management.claim_outbound_email_jobs(integer,uuid,integer) from public,anon,authenticated;
grant execute on function app_production_management.claim_outbound_email_jobs(integer,uuid,integer) to service_role;

commit;
