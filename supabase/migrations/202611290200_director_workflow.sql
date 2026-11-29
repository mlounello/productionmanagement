begin;

alter table app_production_management.audition_reviews
  add column callback_notes text not null default '',
  add column callback_recommendation text not null default ''
    check (callback_recommendation in ('','callback','consider','cast','not_cast','discuss'));
alter table app_production_management.audition_submissions
  add column callback_attendance text not null default 'registered'
    check (callback_attendance in ('registered','checked_in','auditioned','no_show'));

-- Allows assigned audition managers to draft for an active applicant and a cast
-- role in the same project. Delivery and release permissions are not changed here.
create function app_production_management.director_casting_draft_access(project_id_arg uuid, person_id_arg uuid, role_id_arg uuid)
returns boolean language sql stable security definer set search_path=app_production_management,pg_temp as $$
  select auth.uid() is not null and coalesce(can_manage_auditions(project_id_arg),false)
    and exists(select 1 from audition_submissions where project_id=project_id_arg and person_id=person_id_arg and cancelled_at is null and status<>'cancelled')
    and exists(select 1 from project_roles where id=role_id_arg and project_id=project_id_arg and role_group='cast')
    and not exists (
      select 1 from casting_drafts d join casting_offers o on o.draft_id=d.id
      where d.project_id=project_id_arg and d.person_id=person_id_arg and d.role_id=role_id_arg
      and o.status<>'superseded' and (o.delivery_status<>'not_sent' or o.status<>'prepared')
    );
$$;
revoke all on function app_production_management.director_casting_draft_access(uuid,uuid,uuid) from public,anon;
grant execute on function app_production_management.director_casting_draft_access(uuid,uuid,uuid) to authenticated;

create policy "directors read eligible casting drafts" on app_production_management.casting_drafts for select to authenticated
using (status in ('draft','withdrawn') and app_production_management.director_casting_draft_access(project_id,person_id,role_id));
create policy "directors add eligible casting drafts" on app_production_management.casting_drafts for insert to authenticated
with check (status='draft' and app_production_management.director_casting_draft_access(project_id,person_id,role_id));
create policy "directors edit eligible casting drafts" on app_production_management.casting_drafts for update to authenticated
using (status in ('draft','withdrawn') and app_production_management.director_casting_draft_access(project_id,person_id,role_id))
with check (status in ('draft','withdrawn') and app_production_management.director_casting_draft_access(project_id,person_id,role_id));

create function app_production_management.protect_issued_director_offer()
returns trigger language plpgsql security definer set search_path=app_production_management,pg_temp as $$
begin
  if auth.uid() is not null
    and not coalesce(has_app_role(array['admin','producer']) or has_project_role(old.project_id,array['project_manager','producer']),false)
    and exists(select 1 from casting_offers where draft_id=old.id and status<>'superseded'
      and (status<>'prepared' or delivery_status<>'not_sent')) then
    raise exception 'An offer was already issued for this role. Ask production management before changing it.';
  end if;
  return new;
end $$;
revoke all on function app_production_management.protect_issued_director_offer() from public;
-- Trigger names run alphabetically; this guard must precede invalidation.
create trigger aa_protect_issued_director_offer before update on app_production_management.casting_drafts
for each row execute function app_production_management.protect_issued_director_offer();

create or replace function app_production_management.prepare_casting_offer(target_draft uuid, expected_revision integer)
returns uuid language plpgsql security definer set search_path=app_production_management,pg_temp as $$
declare
  d casting_drafts; r project_roles; t role_acceptance_templates; s project_role_acceptance_settings;
  offer_id uuid; agreement_type text; sections jsonb; actor_name text; project_title text; conflict_windows jsonb; conflict_calendar jsonb;
begin
  select * into d from casting_drafts where id=target_draft for update;
  if d.id is null or not coalesce(has_app_role(array['admin','producer']) or has_project_role(d.project_id,array['project_manager','producer']) or director_casting_draft_access(d.project_id,d.person_id,d.role_id),false) then raise exception 'Casting draft access required.'; end if;
  if d.status <> 'draft' or d.revision <> expected_revision then raise exception 'The draft changed. Reload before preparing the offer.'; end if;
  select id into offer_id from casting_offers where draft_id=d.id and draft_revision=d.revision;
  if offer_id is not null then return offer_id; end if;
  select * into r from project_roles where id=d.role_id;
  if exists(select 1 from role_assignments where role_id=d.role_id and person_id=d.person_id and status not in ('declined','withdrawn')) then raise exception 'This person already has this role. Review their existing assignment.'; end if;
  agreement_type := case when r.role_group='cast' then 'cast' else 'crew' end;
  select * into t from role_acceptance_templates where template_type=agreement_type and active order by version desc limit 1;
  if t.id is null then raise exception 'Configure an active acceptance template first.'; end if;
  select * into s from project_role_acceptance_settings where project_id=d.project_id;
  if coalesce(trim(s.tech_schedule),'')='' or coalesce(trim(s.performance_schedule),'')='' or (agreement_type='cast' and coalesce(trim(s.rehearsal_schedule),'')='') then raise exception 'Complete the project agreement schedules before preparing offers.'; end if;
  sections := coalesce(case when agreement_type='cast' then s.cast_sections else s.crew_sections end,t.sections,'[]'::jsonb);
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',id,'label',label,'recurrence_type',recurrence_type,'day_of_week',day_of_week,'event_date',event_date,
    'starts_at',starts_at,'ends_at',ends_at,'call_type',call_type,'max_call_minutes',max_call_minutes,
    'collect_preferences',collect_preferences,'applies_to',applies_to,'required',required,'instructions',instructions
  ) order by case when recurrence_type='weekly' then 0 else 1 end,day_of_week,event_date,starts_at,sort_order,label),'[]'::jsonb) into conflict_windows
  from project_conflict_windows where project_id=d.project_id and active and applies_to in (agreement_type,'all');
  select jsonb_build_object('starts_on',starts_on,'ends_on',ends_on,'excluded_dates',to_jsonb(excluded_dates)) into conflict_calendar from project_conflict_calendars where project_id=d.project_id;
  select full_name into actor_name from people where id=d.person_id;select title into project_title from projects where id=d.project_id;
  insert into casting_offers(draft_id,project_id,draft_revision,template_id,created_by,expires_at,snapshot)
  values(d.id,d.project_id,d.revision,t.id,auth.uid(),now()+make_interval(days=>coalesce(s.expires_days,14)),jsonb_build_object(
    'name',t.name,'type',agreement_type,'version',t.version,'person_name',actor_name,'project_title',project_title,'role_name',r.name,
    'introduction',coalesce(nullif(case when agreement_type='cast' then s.cast_introduction else s.crew_introduction end,''),t.introduction),
    'sections',sections,'credit_options',jsonb_build_array('0 credits','1 credit','2 credits','3 credits','Not sure yet — I would like guidance'),
    'coverage_type',d.coverage_type,'covered_roles',coalesce((select jsonb_agg(name order by name) from project_roles where id=any(d.covered_role_ids)),'[]'::jsonb),
    'additional_duties',d.additional_duties,'actor_notes',d.actor_notes,'conflict_windows',conflict_windows,'conflict_calendar',conflict_calendar,
    'schedule',jsonb_build_object('rehearsals',case when agreement_type='cast' then s.rehearsal_schedule else '' end,'tech_and_dress',s.tech_schedule,'performances_and_strike',s.performance_schedule))) returning id into offer_id;
  return offer_id;
end $$;

-- Team decisions must never overwrite a reviewer's independent recommendation.
create or replace function app_production_management.sync_audition_room_casting(
  target_project_id uuid,
  target_submission_id uuid,
  target_recommendation text,
  target_role_ids uuid[] default '{}'
) returns jsonb
language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
declare
  submission audition_submissions;
  draft casting_drafts;
  active_draft casting_drafts;
  selected_role_id uuid;
  next_casting_status text;
begin
  if not coalesce(can_manage_auditions(target_project_id),false) then raise exception 'Audition-room access required.'; end if;
  if target_recommendation not in ('','callback','consider','cast','not_cast','discuss') then raise exception 'Choose a valid next step.'; end if;
  select * into submission from audition_submissions where id=target_submission_id and project_id=target_project_id and cancelled_at is null and status<>'cancelled' for update;
  if submission.id is null then raise exception 'Applicant submission not found.'; end if;
  if submission.person_id is null then raise exception 'Link this audition submission to a person before casting them.'; end if;

  if target_recommendation='cast' then
    target_role_ids:=array(select distinct unnest(coalesce(target_role_ids,'{}'::uuid[])));
    if cardinality(target_role_ids)=0 then raise exception 'Select at least one role before marking this applicant Cast.'; end if;
    if exists(select 1 from unnest(target_role_ids) selected where not exists(select 1 from project_roles where id=selected and project_id=target_project_id and role_group='cast')) then raise exception 'Every selected role must be a cast role from this project.'; end if;
    for draft in select * from casting_drafts where source_audition_submission_id=target_submission_id and not(role_id=any(target_role_ids)) for update loop
      if exists(select 1 from casting_offers where draft_id=draft.id and status<>'superseded') then raise exception 'A removed role already has a prepared or answered offer. Update it from Casting & Offers.'; end if;
      update casting_drafts set status='withdrawn' where id=draft.id;
    end loop;
    foreach selected_role_id in array target_role_ids loop
      select * into draft from casting_drafts where source_audition_submission_id=target_submission_id and role_id=selected_role_id for update;
      if draft.id is null then
        select * into active_draft from casting_drafts where project_id=target_project_id and person_id=submission.person_id and role_id=selected_role_id and status='draft' limit 1 for update;
        if active_draft.id is not null then update casting_drafts set source_audition_submission_id=target_submission_id where id=active_draft.id returning * into draft;
        else insert into casting_drafts(project_id,person_id,role_id,source_audition_submission_id,coverage_type,covered_role_ids,additional_duties,actor_notes,status) values(target_project_id,submission.person_id,selected_role_id,target_submission_id,'none','{}','','','draft') returning * into draft;end if;
      elsif draft.status<>'draft' then
        if exists(select 1 from casting_offers where draft_id=draft.id and status<>'superseded') then raise exception 'This role already has a prepared or answered offer. Update it from Casting & Offers.';end if;
        update casting_drafts set status='draft' where id=draft.id;
      end if;
    end loop;
    delete from audition_character_reads where submission_id=target_submission_id and not(project_role_id=any(target_role_ids));
    insert into audition_character_reads(submission_id,project_role_id,marked_by) select target_submission_id,selected,auth.uid() from unnest(target_role_ids) selected on conflict(submission_id,project_role_id) do nothing;
    update audition_submissions set casting_status='cast',room_recommendation=target_recommendation where id=submission.id;
  else
    for draft in select * from casting_drafts where source_audition_submission_id=target_submission_id and status='draft' for update loop
      if exists(select 1 from casting_offers where draft_id=draft.id and status<>'superseded') then raise exception 'This applicant has a prepared or answered offer. Change it from Casting & Offers before removing the Cast decision.'; end if;
      update casting_drafts set status='withdrawn' where id=draft.id;
    end loop;
    next_casting_status:=case target_recommendation when 'not_cast' then 'not_cast' when '' then 'not_reviewed' else 'considering' end;
    update audition_submissions set casting_status=next_casting_status,room_recommendation=target_recommendation where id=submission.id;
  end if;

  return jsonb_build_object('casting_status',case when target_recommendation='cast' then 'cast' else next_casting_status end,'draft_count',(select count(*) from casting_drafts where source_audition_submission_id=target_submission_id and status='draft'));
end $$;

-- Removal is an archive transaction. People, answers, files, reviews and
-- booking history remain intact. Issued/accepted offers need separate handling.
create function app_production_management.archive_audition_applicant(target_project uuid, target_submission uuid)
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
  -- Same order as offer preparation: lock draft rows before checking offers.
  perform id from casting_drafts where project_id=target_project and person_id=applicant.person_id order by id for update;
  if exists(select 1 from casting_drafts d join casting_offers o on o.draft_id=d.id
    where d.project_id=target_project and d.person_id=applicant.person_id and o.status<>'superseded'
      and (o.status<>'prepared' or o.delivery_status<>'not_sent'))
    or exists(select 1 from role_assignments where project_id=target_project and person_id=applicant.person_id and status not in ('declined','withdrawn'))
  then raise exception 'This applicant has an issued offer or an active assignment. Resolve it in Casting & Offers before removing the application.'; end if;
  if exists(select 1 from communication_recipients r join communication_campaigns c on c.id=r.campaign_id
    where r.audition_submission_id=target_submission and c.project_id=target_project
      and c.message_type='audition_callback' and c.status in ('sending','partial') and r.status in ('sending','failed'))
  then raise exception 'A callback email may be in progress. Review its delivery before removing this applicant.'; end if;
  select coalesce(array_agg(distinct slot_id),'{}') into booked_slots
    from (select slot_id from audition_submission_slots where submission_id=target_submission
          union select slot_id from callback_invitations where submission_id=target_submission
          union select applicant.slot_id) affected where slot_id is not null;
  update casting_drafts set status='withdrawn'
    where project_id=target_project and person_id=applicant.person_id and status='draft'
      and (to_jsonb(casting_drafts)->>'source_audition_submission_id'=target_submission::text
        or ((to_jsonb(casting_drafts)->>'source_audition_submission_id') is null and not exists (
          select 1 from audition_submissions a where a.project_id=target_project and a.person_id=applicant.person_id
          and a.id<>target_submission and a.cancelled_at is null and a.status<>'cancelled')));
  update callback_invitations set status='expired', expires_at=now(), updated_at=now()
    where project_id=target_project and submission_id=target_submission and status in ('draft','invited','booked');
  update outbound_email_jobs set status='cancelled',last_error='Applicant removed before delivery.',updated_at=now()
    where idempotency_key='pm-audition-confirmation-'||target_submission::text and project_id=target_project and status='queued';
  update audition_submissions set status='cancelled',audition_status='cancelled',cancelled_at=now(),room_recommendation=''
    where id=target_submission;
  return booked_slots;
end $$;
revoke all on function app_production_management.archive_audition_applicant(uuid,uuid) from public,anon;
grant execute on function app_production_management.archive_audition_applicant(uuid,uuid) to authenticated;

commit;
