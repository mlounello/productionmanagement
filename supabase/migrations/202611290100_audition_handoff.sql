begin;

alter table app_production_management.audition_reviewer_permissions
  drop constraint audition_reviewer_permissions_reviewer_role_check,
  add constraint audition_reviewer_permissions_reviewer_role_check
    check (reviewer_role in ('director','production_manager','intimacy_staff','stage_manager'));

-- Delegation permits the callbacks roster and applicant message drafts only.
-- It does not grant sensitive audition review, offer sending, or release.
create function app_production_management.can_draft_audition_messages(target_project_id uuid)
returns boolean language sql stable security definer set search_path = app_production_management, pg_temp as $$
  select auth.uid() is not null and (
    coalesce(can_manage_auditions(target_project_id),false)
    or coalesce(has_app_role(array['producer']),false)
    or exists (
      select 1 from audition_reviewer_permissions
      where project_id=target_project_id and user_id=auth.uid() and active and reviewer_role='stage_manager'
        and exists (select 1 from project_memberships where project_id=target_project_id and user_id=auth.uid() and active)
    )
  );
$$;
revoke all on function app_production_management.can_draft_audition_messages(uuid) from public,anon;
grant execute on function app_production_management.can_draft_audition_messages(uuid) to authenticated;

create table app_production_management.audition_applicant_messages (
  submission_id uuid primary key references app_production_management.audition_submissions(id) on delete cascade,
  callback_note text not null default '' check (char_length(callback_note)<=2000),
  offer_note text not null default '' check (char_length(offer_note)<=2000),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table app_production_management.audition_applicant_messages enable row level security;
grant select,insert,update on app_production_management.audition_applicant_messages to service_role;

create function app_production_management.snapshot_audition_offer_handoff()
returns trigger language plpgsql set search_path = app_production_management, pg_temp as $$
declare
  draft casting_drafts;
  applicant audition_submissions;
  indexed rehearsal_conflict_responses;
  cal project_conflict_calendars;
  source_data jsonb;
  windows jsonb;
  source_windows jsonb;
  source_responses jsonb;
  source_one_off jsonb;
  kept_responses jsonb;
  kept_one_off jsonb;
  notes text;
  personal_note text;
begin
  select * into draft from casting_drafts d where d.id=new.draft_id and d.project_id=new.project_id;
  if draft.id is null then return new; end if;

  -- Prefer the exact submission selected in the room. A manually created
  -- draft can fall back to the person's latest active audition in this show.
  select * into applicant from audition_submissions a
  where a.project_id=new.project_id and a.person_id=draft.person_id and a.cancelled_at is null and a.status<>'cancelled'
    and ((to_jsonb(draft)->>'source_audition_submission_id') is null or a.id::text=to_jsonb(draft)->>'source_audition_submission_id')
  order by a.submitted_at desc,a.id desc limit 1;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',w.id,'label',w.label,'recurrence_type',w.recurrence_type,'day_of_week',w.day_of_week,'event_date',w.event_date,
    'starts_at',w.starts_at,'ends_at',w.ends_at,'call_type',w.call_type,'max_call_minutes',w.max_call_minutes,
    'collect_preferences',w.collect_preferences,'applies_to',w.applies_to,'required',w.required,'instructions',w.instructions,
    'schedule_category',w.schedule_category,'location',w.location
  ) order by w.sort_order,w.event_date,w.starts_at),'[]') into windows
    from project_conflict_windows w where w.project_id=new.project_id and w.active and w.applies_to in ('all',new.snapshot->>'type');
  new.snapshot := new.snapshot || jsonb_build_object('conflict_windows',windows);
  if applicant.id is null then return new; end if;

  select offer_note into personal_note from audition_applicant_messages where submission_id=applicant.id;
  if nullif(btrim(personal_note),'') is not null then
    new.snapshot := new.snapshot || jsonb_build_object('personal_message',personal_note);
  end if;

  select * into indexed from rehearsal_conflict_responses
    where project_id=new.project_id and person_id=draft.person_id and source_type='audition_submission' and source_id=applicant.id;
  source_data := applicant.answers->'production_schedule_conflicts';
  source_windows := coalesce(source_data->'windows_snapshot',indexed.windows_snapshot,'[]');
  source_responses := coalesce(source_data->'responses',indexed.responses,'[]');
  source_one_off := coalesce(source_data->'one_off_conflicts',indexed.one_off_conflicts,'[]');
  notes := left(concat_ws(E'\n\n',
    nullif(btrim(coalesce(applicant.answers->>'conflicts',indexed.general_notes,'')),''),
    case when nullif(btrim(applicant.answers->>'schedule_changes'),'') is not null then
      'Anticipated schedule changes: ' || btrim(applicant.answers->>'schedule_changes') end),6000);
  select * into cal from project_conflict_calendars where project_id=new.project_id;

  with current_windows as (select value as w from jsonb_array_elements(windows)),
    original_windows as (select value as w from jsonb_array_elements(case when jsonb_typeof(source_windows)='array' then source_windows else '[]' end))
  select coalesce(jsonb_agg(answer),'[]') into kept_responses
  from jsonb_array_elements(case when jsonb_typeof(source_responses)='array' then source_responses else '[]' end) a(answer)
  join current_windows c on c.w->>'id'=answer->>'window_id'
  join original_windows o on o.w->>'id'=c.w->>'id'
    and (o.w->>'recurrence_type',o.w->>'day_of_week',o.w->>'event_date',o.w->>'starts_at',o.w->>'ends_at',o.w->>'call_type',o.w->>'collect_preferences')
      is not distinct from (c.w->>'recurrence_type',c.w->>'day_of_week',c.w->>'event_date',c.w->>'starts_at',c.w->>'ends_at',c.w->>'call_type',c.w->>'collect_preferences');

  select coalesce(jsonb_agg(answer),'[]') into kept_one_off
  from jsonb_array_elements(case when jsonb_typeof(source_one_off)='array' then source_one_off else '[]' end) a(answer)
  join jsonb_array_elements(windows) c(w) on c.w->>'id'=answer->>'window_id' and c.w->>'recurrence_type'='weekly'
  where exists (
    select 1 from generate_series(cal.starts_on::timestamp,cal.ends_on::timestamp,interval '1 day') dates(day)
    where dates.day::date::text=answer->>'occurrence_date' and extract(dow from dates.day)::text=c.w->>'day_of_week'
      and not (dates.day::date=any(coalesce(cal.excluded_dates,'{}')))
  );
  if kept_responses<>'[]' or kept_one_off<>'[]' or notes<>'' then
    new.snapshot := new.snapshot || jsonb_build_object('conflict_prefill',jsonb_build_object(
      'responses',kept_responses,'one_off_conflicts',kept_one_off,'general_notes',notes,
      'source','audition_submission','submitted_at',applicant.submitted_at));
  end if;
  return new;
end;
$$;
revoke all on function app_production_management.snapshot_audition_offer_handoff() from public;
create trigger snapshot_audition_offer_handoff before insert on app_production_management.casting_offers
for each row execute function app_production_management.snapshot_audition_offer_handoff();

commit;
