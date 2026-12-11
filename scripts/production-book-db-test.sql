-- Run only against a fresh disposable PostgreSQL database as its owner.
\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to authenticated;
create schema core;
create table core.apps(app_id text primary key, name text, is_public boolean);
create table core.app_roles(app_id text, role text, description text, primary key(app_id, role));
create table core.app_memberships(app_id text, user_id uuid, role text, is_active boolean);
\ir ../supabase/migrations/202605240001_foundation.sql
\ir ../supabase/migrations/202612070100_production_book_foundation.sql

insert into app_production_management.projects(id,title,slug)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Local fixture','local');
insert into auth.users values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
insert into app_production_management.project_memberships(project_id,user_id,role)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','staff');
insert into app_production_management.production_reports(project_id,report_type,report_date)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','rehearsal',current_date);

set role authenticated;
set request.jwt.claim.sub='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
select 1/(count(*)=0)::int as report_hidden_from_project_staff from app_production_management.production_reports;
reset role;

insert into app_production_management.production_book_permissions(project_id,user_id,permission)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','manage_reports');
set role authenticated;
select 1/(count(*)=1)::int as report_visible_to_report_editor from app_production_management.production_reports;
reset role;

update app_production_management.projects set production_book_enabled=true where slug='local';
select 1/(count(*)=6)::int as seeded_audiences from app_production_management.production_book_audiences;

insert into app_production_management.projects(title,slug) values ('Existing project','existing');
\ir ../supabase/migrations/202612070200_enable_production_books_for_new_projects.sql
insert into app_production_management.projects(title,slug) values ('New project','new');
insert into app_production_management.projects(title,slug,production_book_enabled) values ('Opted out','opted-out',false);

select 1/(not production_book_enabled)::int as existing_project_unchanged
from app_production_management.projects where slug='existing';
select 1/production_book_enabled::int as new_project_enabled
from app_production_management.projects where slug='new';
select 1/(count(*)=6)::int as new_project_audiences
from app_production_management.production_book_audiences a
join app_production_management.projects p on p.id=a.project_id where p.slug='new';
select 1/(count(*)=1)::int as new_project_settings
from app_production_management.production_book_settings s
join app_production_management.projects p on p.id=s.project_id where p.slug='new';
select 1/(count(*)=0)::int as opted_out_project_has_no_audiences
from app_production_management.production_book_audiences a
join app_production_management.projects p on p.id=a.project_id where p.slug='opted-out';

\ir ../supabase/migrations/202612070300_stage_management_report_details.sql
select 1/(count(*)=1)::int as existing_reports_preserved
from app_production_management.production_reports where report_details='{}'::jsonb;

set role authenticated;
update app_production_management.production_reports
set report_details='{"type":"rehearsal","actual":"Worked scene two after the break"}',
    department_notes='{"Props":"Provide a rehearsal letter"}'
where status='draft';
select 1/(count(*)=1)::int as rehearsal_draft_reopened
from app_production_management.production_reports
where status='draft' and report_details->>'actual'='Worked scene two after the break'
  and department_notes->>'Props'='Provide a rehearsal letter';

insert into app_production_management.production_reports(project_id,report_type,report_date,report_details,attendance_figure,intermission_minutes)
values (
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','performance',current_date,
  '{"type":"performance","timings":[{"label":"Act I","kind":"act","up":"19:30","down":"20:15"},{"label":"Intermission","kind":"intermission","up":"20:15","down":"20:30"}]}',
  100,15
);
select 1/(count(*)=1)::int as performance_draft_reopened
from app_production_management.production_reports
where status='draft' and report_type='performance'
  and attendance_figure=100 and report_details #>> '{timings,1,label}'='Intermission';

select 1/(not has_table_privilege('anon', 'app_production_management.production_reports','select'))::int as anonymous_reports_blocked;
do $$ begin
  update app_production_management.production_reports set status='published' where status='draft';
  raise exception 'A report editor without publish permission was allowed to publish';
exception when insufficient_privilege then null;
end $$;
reset role;


insert into app_production_management.production_book_permissions(project_id,user_id,permission)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','publish');
set role authenticated;
update app_production_management.production_reports set status='published' where status='draft';
delete from app_production_management.production_reports where status='published';
select 1/(count(*)=2)::int as published_reports_preserved
from app_production_management.production_reports where status='published';
reset role;

\ir ../supabase/migrations/202612070400_production_book_operations.sql
insert into app_production_management.production_book_permissions(project_id,user_id,permission)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','manage_schedule');
set role authenticated;
select cardinality(app_production_management.save_book_events(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', null,
  '{"title":"Rehearsal","eventType":"Rehearsal","start":"18:00","end":"21:00","status":"published","audiences":[]}',
  array[date '2027-01-10',date '2027-01-17']
)) as scheduled_test_events;
insert into app_production_management.production_call_sheets(project_id,sheet_date,title,status)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','2027-01-10','Local call sheet','published');
select 1/(count(*)=1)::int as published_sheet_snapshot_saved
from app_production_management.production_call_sheets where schedule_snapshot#>>'{0,title}'='Rehearsal';
do $$ begin
  update app_production_management.production_call_sheets set notes='overwrite';
  raise exception 'Expected frozen snapshot';
exception when raise_exception then
  if sqlerrm <> 'Publish a new call sheet revision instead of changing an existing one' then raise; end if;
end $$;
insert into app_production_management.production_meetings(project_id,title,meeting_date,agenda,decisions,status)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Production check-in','2027-01-09','Props and schedule','Source rehearsal props','published');
insert into app_production_management.production_meeting_actions(project_id,meeting_id,action,due_on)
select project_id,id,'Prepare rehearsal props','2027-01-10' from app_production_management.production_meetings;
select 1/(count(*)=1)::int as meeting_action_saved
from app_production_management.production_meeting_actions where completed_at is null;
reset role;
insert into app_production_management.people(id,full_name)
values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','Fixture Participant');
with role_row as (
  insert into app_production_management.project_roles(project_id,name)
  values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Fixture Cast') returning id,project_id
)
insert into app_production_management.role_assignments(project_id,role_id,person_id,status)
select project_id,id,'cccccccc-cccc-4ccc-8ccc-cccccccccccc','accepted' from role_row;
set role authenticated;
insert into app_production_management.production_attendance(project_id,calendar_item_id,person_id,status)
select project_id,calendar_item_id,'cccccccc-cccc-4ccc-8ccc-cccccccccccc','late'
from app_production_management.production_schedule_details order by calendar_item_id limit 1;
select 1/(count(*)=1)::int as staff_attendance_saved
from app_production_management.production_attendance where status='late';
select 1/(not has_table_privilege('anon','app_production_management.production_attendance','select'))::int as attendance_private;
reset role;

\ir ../supabase/migrations/202612070500_production_show_running.sql
set role authenticated;
select 1/(app_production_management.seed_show_checklist('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=7)::int as show_checklist_seeded;
select 1/(app_production_management.seed_show_checklist('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=0)::int as show_checklist_seed_is_repeatable;
insert into app_production_management.production_show_progress(project_id,calendar_item_id,step_id,state)
select attendance.project_id,attendance.calendar_item_id,step.id,'complete'
from app_production_management.production_attendance attendance
join app_production_management.production_show_steps step using(project_id)
where step.preset_key='crew-check-in';
select 1/(count(*)=1)::int as master_progress_is_per_event
from app_production_management.production_show_progress where state='complete';
insert into app_production_management.production_show_steps(project_id,calendar_item_id,kind,phase,title)
select project_id,calendar_item_id,'cue','show','Rehearsal-only cue'
from app_production_management.production_attendance;
do $$ begin
  insert into app_production_management.production_show_progress(project_id,calendar_item_id,step_id,state)
  select event.project_id,event.calendar_item_id,step.id,'issue'
  from app_production_management.production_schedule_details event
  join app_production_management.production_show_steps step using(project_id)
  where step.title='Rehearsal-only cue' and event.calendar_item_id<>step.calendar_item_id;
  raise exception 'The event-specific cue must be rejected on another run';
exception when insufficient_privilege then null;
end $$;
select 1/(not has_table_privilege('anon','app_production_management.production_show_steps','select')
  and not has_table_privilege('anon','app_production_management.production_show_progress','select'))::int as show_controls_private;
insert into app_production_management.production_reports(project_id,calendar_item_id,report_type,report_date,attendance,status)
select mark.project_id,mark.calendar_item_id,'rehearsal','2027-01-10',jsonb_build_object(
  'eventId',mark.calendar_item_id,'capturedAt',now(),
  'entries',jsonb_build_array(jsonb_build_object('name',person.full_name,'status',person.status))
),'published'
from app_production_management.production_attendance mark
join lateral app_production_management.book_event_attendance(mark.project_id,mark.calendar_item_id) person
  on person.person_id=mark.person_id;
update app_production_management.production_attendance set status='present';
select 1/(count(*)=1)::int as report_sign_in_preserved
from app_production_management.production_reports
where status='published' and attendance#>>'{entries,0,status}'='late'
  and attendance#>>'{entries,0,name}'='Fixture Participant';
reset role;
delete from app_production_management.production_book_permissions where permission='manage_reports';
set role authenticated;
select 1/(count(*)=0)::int as show_staff_grant_required from app_production_management.production_show_steps;
do $$ begin
  perform app_production_management.book_event_attendance(project_id,calendar_item_id)
    from app_production_management.production_schedule_details limit 1;
  raise exception 'Sign-in must require a report grant';
exception when insufficient_privilege then null;
end $$;
reset role;

\ir ../supabase/migrations/202612070600_book_templates_and_reminders.sql
insert into core.app_memberships(app_id,user_id,role,is_active)
values ('production_management','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','admin',true);
insert into app_production_management.production_book_audiences(project_id,slug,name,sections)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','wardrobe','Wardrobe',array['schedule']);
update app_production_management.production_book_settings set report_types=array['rehearsal']
where project_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
set role authenticated;
select app_production_management.save_production_book_template(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Fixture template','',
  array(select id from app_production_management.production_book_audiences where slug='wardrobe'),
  array(select id from app_production_management.production_show_steps where preset_key='crew-check-in')
) as template_id \gset
select 1/(configuration#>>'{audiences,0,name}'='Wardrobe'
  and configuration#>>'{show_steps,0,title}'='Confirm crew check-in'
  and jsonb_array_length(configuration->'show_steps')=1
  and not (configuration#>'{show_steps,0}') ? 'calendar_item_id')::int as template_contains_only_reviewed_configuration
from app_production_management.production_book_templates where id=:'template_id';
select 1/((app_production_management.apply_production_book_template(
  project.id,template.id,template.configuration,true,true,true
)->>'showSteps')::int=1)::int as template_applied
from app_production_management.projects project cross join app_production_management.production_book_templates template
where project.slug='new' and template.id=:'template_id';
select 1/((app_production_management.apply_production_book_template(
  project.id,template.id,template.configuration,true,true,true
)->>'showSteps')::int=0)::int as template_reapply_is_idempotent
from app_production_management.projects project cross join app_production_management.production_book_templates template
where project.slug='new' and template.id=:'template_id';
select 1/(settings.report_types=array['rehearsal'] and not settings.email_updates_enabled
  and exists(select 1 from app_production_management.production_book_audiences audience where audience.project_id=project.id and audience.slug='wardrobe')
  and not exists(select 1 from app_production_management.production_show_progress where project_id=project.id)
  and not exists(select 1 from app_production_management.calendar_items where project_id=project.id))::int as template_excludes_previous_production_records
from app_production_management.projects project join app_production_management.production_book_settings settings on settings.project_id=project.id
where project.slug='new';
do $$ begin
  perform app_production_management.apply_production_book_template(project.id,template.id,'{}',true,true,true)
  from app_production_management.projects project cross join app_production_management.production_book_templates template
  where project.slug='new' and template.name='Fixture template';
  raise exception 'Expected stale template rejection';
exception when raise_exception then
  if sqlerrm<>'Review the current template before applying' then raise; end if;
end $$;
reset role;

update app_production_management.people set email='FIXTURE@example.test' where id='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
update app_production_management.production_book_settings set email_updates_enabled=true
where project_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
set role authenticated;
select 1/app_production_management.book_acknowledgment_reminders_enabled('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')::int as opted_in_project_reminders_enabled;
select 1/(not app_production_management.book_acknowledgment_reminders_enabled(
  (select id from app_production_management.projects where slug='new')
))::int as reminders_disabled_by_default;
reset role;
insert into app_production_management.production_acknowledgment_requests(
  id,project_id,subject_type,subject_id,subject_revision,person_id,acknowledgment_token_hash
)
select 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',project_id,'calendar_item',calendar_item_id,revision,
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc','fixture-hash'
from app_production_management.production_schedule_details order by calendar_item_id limit 1;
select 1/(not has_function_privilege('authenticated','app_production_management.book_acknowledgment_reminder_targets(uuid,uuid[])','execute')
  and not has_function_privilege('anon','app_production_management.book_acknowledgment_reminder_targets(uuid,uuid[])','execute'))::int as reminder_addresses_service_only;
set role service_role;
select 1/(count(*)=1)::int as current_unacknowledged_request_eligible
from app_production_management.book_acknowledgment_reminder_targets(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',array['dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid]
) where email='fixture@example.test';
select 1/(count(*)=0)::int as wrong_project_request_ineligible
from app_production_management.book_acknowledgment_reminder_targets(
  '11111111-1111-4111-8111-111111111111',array['dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid]
);
reset role;
update app_production_management.production_schedule_details set revision=revision+1;
set role service_role;
select 1/(count(*)=0)::int as superseded_request_ineligible
from app_production_management.book_acknowledgment_reminder_targets(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',array['dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid]
);
reset role;
update app_production_management.production_acknowledgment_requests request
set acknowledged_at=now(),subject_revision=event.revision
from app_production_management.production_schedule_details event where event.calendar_item_id=request.subject_id;
set role service_role;
select 1/(count(*)=0)::int as acknowledged_request_ineligible
from app_production_management.book_acknowledgment_reminder_targets(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',array['dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid]
);
reset role;

-- Existing closeout and mail queue fields used to select reminder candidates.
alter table app_production_management.projects add column operations_suspended boolean not null default false;
create table app_production_management.outbound_email_jobs(idempotency_key text primary key);
\ir ../supabase/migrations/202612070700_book_call_patterns_and_scheduled_reminders.sql
insert into app_production_management.production_book_templates(id,name,configuration)
values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','Weekly dress run',
  '{"schedule_pattern":{"title":"Weekly dress run","event_type":"Dress","start":"18:00","end":"22:00","end_days":0,"repeat":"weekly",
  "calls":[{"kind":"department","target":"Wardrobe","offset_minutes":-45},{"kind":"production","target":"","offset_minutes":0}]}}');
set role authenticated;
do $$ begin
  perform app_production_management.apply_book_schedule_pattern(project.id,template.id,template.configuration,'2027-03-07','Studio',2)
  from app_production_management.projects project cross join app_production_management.production_book_templates template
  where project.slug='new' and template.name='Weekly dress run';
  raise exception 'Missing target department accepted';
exception when raise_exception then
  if sqlerrm<>'Add the listed role groups and departments to this production before applying the pattern' then raise; end if;
end $$;
reset role;
insert into app_production_management.project_roles(project_id,name,department)
select id,'Wardrobe Lead','Wardrobe' from app_production_management.projects where slug='new';
set role authenticated;
select 1/(app_production_management.apply_book_schedule_pattern(project.id,template.id,template.configuration,'2027-03-07','Studio',2)=2)::int as draft_pattern_applied
from app_production_management.projects project cross join app_production_management.production_book_templates template
where project.slug='new' and template.name='Weekly dress run';
select 1/(app_production_management.apply_book_schedule_pattern(project.id,template.id,template.configuration,'2027-03-07','Studio',2)=0)::int as pattern_repeat_is_idempotent
from app_production_management.projects project cross join app_production_management.production_book_templates template
where project.slug='new' and template.name='Weekly dress run';
select 1/(count(*)=2 and bool_and(detail.publication_status='draft') and bool_and(event.location='Studio')
  and array_agg(event.starts_at order by event.starts_at)=array['2027-03-07 23:00+00'::timestamptz,'2027-03-14 22:00+00'::timestamptz])::int
  as pattern_respects_local_time_across_dst
from app_production_management.calendar_items event
join app_production_management.production_schedule_details detail on detail.calendar_item_id=event.id
where event.title='Weekly dress run';
select 1/(count(*)=4 and bool_and(call.call_at=event.starts_at-
  case when call.target_type='department' then interval '45 minutes' else interval '0 minutes' end))::int as group_calls_follow_each_event
from app_production_management.production_event_calls call
join app_production_management.calendar_items event on event.id=call.calendar_item_id
where event.title='Weekly dress run';
insert into app_production_management.production_event_calls(project_id,calendar_item_id,target_type,call_at)
select project_id,id,'production','2027-03-07 21:30+00' from app_production_management.calendar_items
where title='Weekly dress run' and starts_at='2027-03-07 23:00+00';
select app_production_management.save_book_events(project_id,id,
  '{"title":"Weekly dress run","eventType":"Dress","start":"19:00","end":"22:00","status":"draft","location":"Studio"}',
  array[date '2027-03-07'])
from app_production_management.calendar_items where title='Weekly dress run' and starts_at='2027-03-07 23:00+00';
select 1/(count(*)=3 and bool_and(call.call_at=case when call.event_offset_minutes is null
  then '2027-03-07 21:30+00'::timestamptz else event.starts_at+make_interval(mins=>call.event_offset_minutes) end))::int
  as reschedule_shifts_relative_calls_and_preserves_fixed_call
from app_production_management.production_event_calls call
join app_production_management.calendar_items event on event.id=call.calendar_item_id
where event.title='Weekly dress run' and event.starts_at='2027-03-08 00:00+00';
reset role;

update app_production_management.production_acknowledgment_requests set acknowledged_at=null,due_at=now()-interval '10 minutes';
set role service_role;
select 1/(count(*)=0)::int as automatic_reminders_off_by_default
from app_production_management.due_book_acknowledgment_reminders(20);
reset role;
set role authenticated;
select app_production_management.set_book_email_preferences('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true,true);
reset role;
set role service_role;
select 1/(count(*)=0)::int as automatic_reminders_skip_old_deadlines
from app_production_management.due_book_acknowledgment_reminders(20);
reset role;
update app_production_management.production_book_settings set automatic_ack_reminders_since=now()-interval '1 hour'
where project_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
set role service_role;
select 1/(count(*)=1)::int as overdue_current_request_selected
from app_production_management.due_book_acknowledgment_reminders(20)
where request_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
reset role;
insert into app_production_management.outbound_email_jobs values ('prod-book-acknowledgment-reminder-dddddddd-dddd-4ddd-8ddd-dddddddddddd');
set role service_role;
select 1/(count(*)=0)::int as existing_reminder_not_requeued
from app_production_management.due_book_acknowledgment_reminders(20);
reset role;
select 1/(not has_function_privilege('authenticated','app_production_management.due_book_acknowledgment_reminders(integer)','execute')
  and not has_function_privilege('anon','app_production_management.due_book_acknowledgment_reminders(integer)','execute'))::int
  as automatic_reminder_targets_service_only;

-- Minimal existing casting and availability tables consulted by the Book review.
create table app_production_management.casting_offers(id uuid primary key,project_id uuid,status text);
create table app_production_management.project_conflict_calendars(project_id uuid primary key,starts_on date,ends_on date,excluded_dates date[]);
create table app_production_management.rehearsal_conflict_responses(
  id uuid primary key default gen_random_uuid(),project_id uuid,person_id uuid,source_type text,source_id uuid,
  windows_snapshot jsonb,responses jsonb,one_off_conflicts jsonb,submitted_at timestamptz default now()
);
\ir ../supabase/migrations/202612070800_book_call_roster_and_conflicts.sql
insert into app_production_management.people(id,full_name)
values ('ffffffff-ffff-4fff-8fff-ffffffffffff','Fixture Guest');
with role_row as (
  insert into app_production_management.project_roles(project_id,name,role_group)
  values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Sound Op','crew') returning id,project_id
)
insert into app_production_management.role_assignments(project_id,role_id,person_id,status)
select project_id,id,'ffffffff-ffff-4fff-8fff-ffffffffffff','accepted' from role_row;
select calendar_item_id as review_event from app_production_management.production_attendance limit 1 \gset
select event.starts_at as review_start,event.ends_at as review_end,
  (event.starts_at at time zone 'America/New_York')::date as review_date
from app_production_management.calendar_items event where event.id=:'review_event' \gset
update app_production_management.project_roles set role_group='cast',department='Performance' where name='Fixture Cast';
insert into app_production_management.production_event_calls(project_id,calendar_item_id,target_type,target_key,call_at)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',:'review_event','role_group','cast',:'review_start'::timestamptz-interval '30 minutes');
set role authenticated;
select 1/(app_production_management.add_book_person_calls(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',:'review_event',array['cccccccc-cccc-4ccc-8ccc-cccccccccccc'::uuid],
  :'review_start',:'review_end','Personal override'
)=1)::int as bulk_call_added;
select 1/(app_production_management.add_book_person_calls(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',:'review_event',array['cccccccc-cccc-4ccc-8ccc-cccccccccccc'::uuid],
  :'review_start',:'review_end','Personal override'
)=0)::int as bulk_call_retry_deduplicated;
select 1/(count(*)=2 and count(*) filter(where is_called and call_at=:'review_start'::timestamptz)=1
  and count(*) filter(where not is_called and full_name='Fixture Guest')=1)::int as sign_in_uses_personal_call_override
from app_production_management.book_event_sign_in('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',:'review_event');
reset role;
insert into app_production_management.production_event_calls(project_id,calendar_item_id,target_type,target_id,call_at,release_at)
select project_id,id,'person','cccccccc-cccc-4ccc-8ccc-cccccccccccc',:'review_start'::timestamptz+interval '15 minutes',:'review_end'
from app_production_management.calendar_items where project_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and id<>:'review_event' limit 1;
insert into app_production_management.rehearsal_conflict_responses(project_id,person_id,source_type,source_id,windows_snapshot,responses,one_off_conflicts)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc','manual',gen_random_uuid(),
  jsonb_build_array(jsonb_build_object('id','fixture-window','recurrence_type','date','event_date',:'review_date','starts_at','18:00','ends_at','21:00')),
  '[{"window_id":"fixture-window","availability":"unavailable","unavailable_reason":"fixture private reason","unavailable":[]}]','[]');
set role authenticated;
select 1/(jsonb_array_length(review->'roster')=1 and jsonb_array_length(review->'overlaps')=1
  and jsonb_array_length(review->'availability')=1 and review::text not like '%fixture private reason%')::int as planning_flags_overlap_without_private_notes
from app_production_management.book_schedule_call_review('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',:'review_event') review;
select 1/(jsonb_array_length(filtered->'event_ids')=1 and jsonb_array_length(filtered->'people')=2)::int as schedule_filters_on_called_participant_and_department
from app_production_management.book_schedule_call_filter('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',array[:'review_event'::uuid],
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc','Performance') filtered;
select 1/(jsonb_array_length(filtered->'event_ids')=0)::int as schedule_filter_excludes_uncalled_participant
from app_production_management.book_schedule_call_filter('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',array[:'review_event'::uuid],
  'ffffffff-ffff-4fff-8fff-ffffffffffff',null) filtered;
select 1/(app_production_management.add_book_person_calls(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',:'review_event',
  array['cccccccc-cccc-4ccc-8ccc-cccccccccccc'::uuid,'ffffffff-ffff-4fff-8fff-ffffffffffff'::uuid],
  :'review_start',:'review_end','Shared fitting'
)=2)::int as group_of_individuals_called_in_one_submission;
reset role;
select 1/(not has_function_privilege('authenticated','app_production_management.book_event_call_roster(uuid,uuid)','execute')
  and not has_function_privilege('anon','app_production_management.book_schedule_call_review(uuid,uuid)','execute'))::int as call_review_scope_is_private;
select set_config('fixture.review_event',:'review_event',false);
set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
do $$ begin
  perform app_production_management.book_event_sign_in(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',current_setting('fixture.review_event')::uuid);
  raise exception 'Sign-in requires a production report grant';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  perform app_production_management.book_schedule_call_filter('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','{}',null,null);
  raise exception 'Schedule filters require a production schedule grant';
exception when insufficient_privilege then null;
end $$;
reset role;

\ir ../supabase/migrations/202612070900_book_reports_and_targeted_notices.sql
set request.jwt.claim.sub='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
set role authenticated;
select id as original_report from app_production_management.production_reports
where status='published' and report_type='rehearsal' and calendar_item_id is not null limit 1 \gset
select app_production_management.start_book_report_revision(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',:'original_report'
) as report_draft \gset
select 1/(app_production_management.start_book_report_revision(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',:'original_report'
)=:'report_draft')::int as report_revision_retry_reopens_draft;
update app_production_management.production_reports set general_notes='Corrected staff note',status='published'
where id=:'report_draft';
select 1/(count(*)=2 and bool_and(status='published')
  and count(*) filter(where revision=2 and general_notes='Corrected staff note')=1)::int as publication_keeps_previous_report
from app_production_management.production_reports where id in (:'original_report',:'report_draft');
select app_production_management.share_book_report_summary(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',:'report_draft','Rehearsal update','Bring act two materials.',
  array(select id from app_production_management.production_book_audiences
    where project_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and slug='cast'),false
) as summary_id \gset
select 1/(body='Bring act two materials.' and status='published')::int as only_reviewed_report_summary_published
from app_production_management.production_announcements where id=:'summary_id';
select 1/(count(*)=1)::int as report_update_activity_logged
from app_production_management.production_book_activity where record_id=:'summary_id' and record_type='Announcement' and action='insert';
reset role;
update app_production_management.people set email='other-fixture@example.test' where id='ffffffff-ffff-4fff-8fff-ffffffffffff';
set role service_role;
select 1/(count(*)=1 and bool_and(person_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc'))::int as targeted_notice_excludes_unrelated_department
from app_production_management.book_notice_recipients('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','announcement',:'summary_id',null,null);
select 1/(count(*)=0)::int as stale_notice_revision_rejected
from app_production_management.book_notice_recipients('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','announcement',:'summary_id',999,null);
reset role;
select 1/(not has_function_privilege('authenticated','app_production_management.book_notice_recipients(uuid,text,uuid,integer,uuid[])','execute')
  and not has_table_privilege('anon','app_production_management.production_book_activity','select'))::int as notice_addresses_and_audit_private;

insert into app_production_management.production_book_access_links(project_id,label,token_hash,scope_type,person_id)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Fixture personal Book','fixture-person-book','person','cccccccc-cccc-4ccc-8ccc-cccccccccccc');
insert into app_production_management.production_book_access_links(project_id,label,token_hash,scope_type,audience_id)
select project_id,'Fixture shared Book','fixture-shared-book','audience',id from app_production_management.production_book_audiences
where project_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and slug='cast';
insert into app_production_management.production_acknowledgment_requests(
  project_id,subject_type,subject_id,person_id,subject_revision,acknowledgment_token_hash
)
select project_id,'announcement',id,'cccccccc-cccc-4ccc-8ccc-cccccccccccc',revision,'fixture-new-ack-hash'
from app_production_management.production_announcements where id=:'summary_id'
returning id as summary_request \gset
set role service_role;
select 1/(count(*)=1)::int as personal_book_shows_pending_request
from app_production_management.book_pending_participant_actions('fixture-person-book') where request_id=:'summary_request';
select 1/(not app_production_management.acknowledge_book_item_from_link('fixture-shared-book',:'summary_request'))::int
  as shared_book_cannot_acknowledge_for_participant;
select 1/app_production_management.acknowledge_book_item_from_link('fixture-person-book',:'summary_request')::int as personal_book_records_acknowledgment;
reset role;
set role authenticated;
insert into app_production_management.production_book_resources(project_id,name,url,category)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Fixture handbook','https://example.test/handbook','Handbooks')
returning id as shared_resource \gset
select app_production_management.save_book_resource_template(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',:'shared_resource'
) as resource_template \gset
select 1/app_production_management.apply_book_resource_template(project.id,template.id,template.configuration)::int as reusable_resource_imported
from app_production_management.projects project cross join app_production_management.production_book_templates template
where project.slug='new' and template.id=:'resource_template';
select 1/(count(*)=1 and bool_and(not active))::int as imported_resource_inactive_until_reviewed
from app_production_management.production_book_resources where template_source_id=:'resource_template';
insert into app_production_management.production_call_sheets(project_id,sheet_date,title,resource_ids,announcement_ids)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','2027-02-20','Fixture attachments',array[:'shared_resource'::uuid],array[:'summary_id'::uuid]);
select 1/(count(*)=1)::int as call_sheet_keeps_references
from app_production_management.production_call_sheets where title='Fixture attachments' and
  resource_ids=array[:'shared_resource'::uuid] and announcement_ids=array[:'summary_id'::uuid];
reset role;

\ir ../supabase/migrations/202607122200_google_group_automation.sql
insert into app_production_management.production_book_resources(project_id,name,url)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Production meeting minutes','https://example.test/minutes');

\ir ../supabase/migrations/202612110200_book_onboarding_and_visibility.sql
select 1/(count(*)=2)::int as separate_crew_audience_on_existing_enabled_books
from app_production_management.production_book_audiences where slug='crew' and role_groups=array['crew'];
select 1/(count(*)=0)::int as crew_no_longer_inherits_production_team
from app_production_management.production_book_audiences where slug='production-team' and 'crew'=any(role_groups);
select 1/staff_only::int as existing_minutes_marked_staff_only
from app_production_management.production_book_resources where name='Production meeting minutes';
insert into app_production_management.projects(title,slug) values ('Future show','future-show');
select 1/(count(*)=1)::int as future_show_has_separate_crew
from app_production_management.production_book_audiences audience
join app_production_management.projects project on project.id=audience.project_id
where project.slug='future-show' and audience.slug='crew';

update app_production_management.production_acknowledgment_requests set acknowledged_at=null where id=:'summary_request';
update app_production_management.production_book_settings
set participant_modules=array_remove(participant_modules,'announcements')
where project_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
set role service_role;
select 1/(count(*)=0)::int as disabled_module_hides_pending_subject
from app_production_management.book_pending_participant_actions('fixture-person-book') where request_id=:'summary_request';
select 1/(not app_production_management.acknowledge_book_item_from_link('fixture-person-book',:'summary_request'))::int
  as disabled_module_cannot_be_acknowledged_from_book;
reset role;

\ir ../supabase/migrations/202612110210_book_calendar_read_columns.sql
set role service_role;
select 1/(count(*)>0)::int as service_can_read_calendar_fields_used_in_book
from (select id,project_id,title,starts_at,ends_at,location,status,updated_at
      from app_production_management.calendar_items) calendar;
reset role;

\ir ../supabase/migrations/202612110300_production_book_friendly_addresses.sql
select 1/(production_book_slug='local-fixture')::int as existing_book_received_friendly_address
from app_production_management.projects where slug='local';

insert into app_production_management.projects(title,slug,created_at)
values ('The Country Wife','country-wife-book-test','2027-01-01T01:00:00Z');
insert into app_production_management.projects(title,slug,created_at)
values ('The Country Wife','country-wife-duplicate-test','2027-01-01T02:00:00Z');
select 1/(production_book_year=2026 and production_book_slug='the-country-wife')::int as book_year_is_eastern
from app_production_management.projects where slug='country-wife-book-test';
select 1/(production_book_slug='the-country-wife-2')::int as repeated_titles_have_distinct_addresses
from app_production_management.projects where slug='country-wife-duplicate-test';
update app_production_management.projects set title='New title' where slug='country-wife-book-test';
select 1/(production_book_slug='the-country-wife')::int as book_address_survives_title_changes
from app_production_management.projects where slug='country-wife-book-test';

-- Only the fields read by the confirmation triggers are needed for these agreement fixtures.
create table app_production_management.role_acceptance_requests (
  id uuid primary key, person_id uuid, status text, answers jsonb
);
create table app_production_management.casting_drafts (
  id uuid primary key, project_id uuid, person_id uuid
);
alter table app_production_management.casting_offers add column draft_id uuid, add column answers jsonb;
grant select,update on app_production_management.role_acceptance_requests, app_production_management.casting_offers to service_role;
grant select,update on app_production_management.role_acceptance_requests to authenticated;

\ir ../supabase/migrations/202612110400_confirm_production_display_names.sql
\ir ../supabase/migrations/202612110410_use_confirmed_names_in_book_rosters.sql

select 1/(count(*)=0)::int as legacy_records_remain_unconfirmed
from app_production_management.people where display_name<>'';

insert into app_production_management.role_acceptance_requests values
('aaeeeeee-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc','sent','{}');
set role authenticated;
do $$ begin
  update app_production_management.role_acceptance_requests set status='accepted',
    answers='{"confirmed_display_name":{"first":"Staff impersonation","last":""}}'
    where id='aaeeeeee-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  raise exception 'Staff was able to confirm someone else’s production name';
exception when insufficient_privilege then null;
end $$;
reset role;

set role service_role;
update app_production_management.role_acceptance_requests set status='accepted',
  answers='{"typed_name":"Private Agreement Signature","confirmed_display_name":{"first":"Jenn","last":"Rivera"}}'
  where id='aaeeeeee-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
reset role;
select 1/(display_name='Jenn Rivera' and full_name<>'Private Agreement Signature')::int as agreement_signature_not_copied_to_profile
from app_production_management.people where id='cccccccc-cccc-4ccc-8ccc-cccccccccccc';

update app_production_management.people set auth_user_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' where id='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
set role authenticated;
set request.jwt.claim.sub='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
select app_production_management.confirm_my_production_name('cccccccc-cccc-4ccc-8ccc-cccccccccccc','Jenn','');
do $$ begin
  perform app_production_management.confirm_my_production_name('ffffffff-ffff-4fff-8fff-ffffffffffff','Different','Participant');
  raise exception 'A participant could change another profile';
exception when insufficient_privilege then null;
end $$;
select 1/(count(*)=1)::int as confirmed_name_shown_on_call_roster
from jsonb_array_elements(app_production_management.book_schedule_call_review('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',:'review_event')->'roster') row
where row->>'person_id'='cccccccc-cccc-4ccc-8ccc-cccccccccccc' and row->>'full_name'='Jenn';
reset role;

insert into app_production_management.casting_drafts values
('bbaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','ffffffff-ffff-4fff-8fff-ffffffffffff');
insert into app_production_management.casting_offers(id,project_id,status,draft_id,answers) values
('aacccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','sent','bbaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','{}');
set role service_role;
update app_production_management.casting_offers set status='accepted',
  answers='{"typed_name":"Another Private Signature","confirmed_display_name":{"first":"Alex","last":"Santos"}}'
  where id='aacccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
reset role;
select 1/(display_name='Alex Santos' and full_name<>'Another Private Signature')::int as casting_offer_confirms_only_the_shared_name
from app_production_management.people where id='ffffffff-ffff-4fff-8fff-ffffffffffff';

\ir ../supabase/migrations/202612110500_staff_entered_production_names.sql
-- Reset one synthetic participant to exercise staff entry before self-confirmation.
update app_production_management.people
set display_first_name='',display_last_name='',display_name_confirmed_at=null
where id='ffffffff-ffff-4fff-8fff-ffffffffffff';

set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
do $$ begin
  perform app_production_management.staff_set_production_name(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','ffffffff-ffff-4fff-8fff-ffffffffffff','Unauthorized','Change',null);
  raise exception 'A non-manager was able to set the production name';
exception when insufficient_privilege then null;
end $$;
reset role;

set role authenticated;
set request.jwt.claim.sub='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
do $$ begin
  perform app_production_management.staff_set_production_name(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Outside','Roster',null);
  raise exception 'A manager could edit a person outside the accepted roster';
exception when insufficient_privilege then null;
end $$;
select app_production_management.staff_set_production_name(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','ffffffff-ffff-4fff-8fff-ffffffffffff','Alex','Rivera',null);
do $$ begin
  perform app_production_management.staff_set_production_name(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','ffffffff-ffff-4fff-8fff-ffffffffffff','Stale','Editor',null);
  raise exception 'A stale editor overwrote a more recent name';
exception when serialization_failure then null;
end $$;
reset role;
select 1/(display_name='Alex Rivera' and display_name_staff_entered)::int as staff_name_is_available_immediately
from app_production_management.people where id='ffffffff-ffff-4fff-8fff-ffffffffffff';
select 1/(count(*)=1 and bool_and(changed_by='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'))::int as staff_editor_is_audited
from app_production_management.audit_log where entity_id='ffffffff-ffff-4fff-8fff-ffffffffffff' and action='staff_set';

insert into auth.users values ('11111111-1111-4111-8111-111111111111');
update app_production_management.people set auth_user_id='11111111-1111-4111-8111-111111111111'
where id='ffffffff-ffff-4fff-8fff-ffffffffffff';
set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select app_production_management.confirm_my_production_name('ffffffff-ffff-4fff-8fff-ffffffffffff','Alex','Santos');
reset role;
select 1/(display_name='Alex Santos' and not display_name_staff_entered)::int as participant_can_replace_staff_name
from app_production_management.people where id='ffffffff-ffff-4fff-8fff-ffffffffffff';

set role authenticated;
set request.jwt.claim.sub='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
do $$ begin
  perform app_production_management.staff_set_production_name(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','ffffffff-ffff-4fff-8fff-ffffffffffff','Staff','Overwrite',
    (select display_name_confirmed_at from app_production_management.people where id='ffffffff-ffff-4fff-8fff-ffffffffffff'));
  raise exception 'Staff was able to overwrite a participant-confirmed name';
exception when serialization_failure then null;
end $$;
reset role;
