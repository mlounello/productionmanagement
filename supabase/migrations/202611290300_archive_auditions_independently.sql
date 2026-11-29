begin;

-- Archiving an audition must not require changing the person's staffing or
-- casting. Only this submission and its own unsent work are cleaned up.
create or replace function app_production_management.archive_audition_applicant(target_project uuid, target_submission uuid)
returns uuid[] language plpgsql security definer set search_path=app_production_management,pg_temp as $$
declare
  applicant audition_submissions;
  booked_slots uuid[];
begin
  if auth.uid() is null or not coalesce(get_user_role()='owner' or has_project_role(target_project,array['project_manager','producer']),false)
  then raise exception 'Only production management can remove applicants.'; end if;
  select * into applicant from audition_submissions where id=target_submission and project_id=target_project for update;
  if applicant.id is null then raise exception 'Applicant not found in this project.'; end if;
  if applicant.cancelled_at is not null then raise exception 'This applicant has already been removed.'; end if;

  -- Serialize against offer preparation/delivery reservation before deciding
  -- whether an audition-sourced draft can safely be withdrawn.
  perform id from casting_drafts where project_id=target_project and source_audition_submission_id=target_submission order by id for update;
  perform o.id from casting_offers o join casting_drafts d on d.id=o.draft_id
    where d.project_id=target_project and d.source_audition_submission_id=target_submission order by o.id for update of o;
  select coalesce(array_agg(distinct slot_id),'{}') into booked_slots
    from (select slot_id from audition_submission_slots where submission_id=target_submission
          union select slot_id from callback_invitations where submission_id=target_submission
          union select applicant.slot_id) affected where slot_id is not null;

  update casting_drafts d set status='withdrawn'
    where d.project_id=target_project and d.source_audition_submission_id=target_submission and d.status='draft'
      and not exists(select 1 from casting_offers o where o.draft_id=d.id and o.status<>'superseded'
        and (o.status<>'prepared' or o.delivery_status<>'not_sent'));
  update callback_invitations set status='expired', expires_at=now(), updated_at=now()
    where project_id=target_project and submission_id=target_submission and status in ('draft','invited','booked');
  update outbound_email_jobs set status='cancelled',last_error='Applicant removed before delivery.',updated_at=now()
    where idempotency_key='pm-audition-confirmation-'||target_submission::text and project_id=target_project and status='queued';
  update audition_submissions set status='cancelled',audition_status='cancelled',cancelled_at=now(),room_recommendation=''
    where id=target_submission;
  return booked_slots;
end $$;

commit;
