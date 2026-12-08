begin;
set local lock_timeout = '5s';

alter table app_production_management.production_book_settings
  add column automatic_ack_reminders_since timestamptz,
  add constraint auto_ack_reminders_require_email check (automatic_ack_reminders_since is null or email_updates_enabled);

create function app_production_management.set_book_email_preferences(target_project uuid, enable_email boolean, enable_automatic boolean)
returns void language plpgsql security invoker
set search_path=app_production_management,pg_temp as $$
begin
  if auth.uid() is null or not has_production_book_permission(target_project,'manage_book') then
    raise exception 'Production Book manager permission required' using errcode='42501';
  end if;
  update production_book_settings set
    email_updates_enabled=enable_email,
    automatic_ack_reminders_since=case when enable_email and enable_automatic then coalesce(automatic_ack_reminders_since,now()) end,
    updated_by=auth.uid()
  where project_id=target_project;
  if not found then raise exception 'Production Book settings were not found'; end if;
end $$;
revoke all on function app_production_management.set_book_email_preferences(uuid,boolean,boolean) from public,anon;
grant execute on function app_production_management.set_book_email_preferences(uuid,boolean,boolean) to authenticated;

create index book_pending_ack_deadlines on app_production_management.production_acknowledgment_requests(due_at,project_id)
where acknowledged_at is null and due_at is not null;

create function app_production_management.due_book_acknowledgment_reminders(batch_limit integer)
returns table(project_id uuid,request_id uuid,person_id uuid,email text)
language sql stable security definer
set search_path=app_production_management,pg_temp as $$
  select request.project_id,target.request_id,target.person_id,target.email
  from production_acknowledgment_requests request
  join production_book_settings settings on settings.project_id=request.project_id
  join projects project on project.id=request.project_id and project.status in ('planning','active') and not project.operations_suspended
  cross join lateral book_acknowledgment_reminder_targets(request.project_id,array[request.id]) target
  where request.acknowledged_at is null and request.due_at <= now()
    and request.due_at >= settings.automatic_ack_reminders_since
    and not exists(select 1 from outbound_email_jobs job
      where job.idempotency_key='prod-book-acknowledgment-reminder-'||request.id)
    and target.email ~ '^(?!\.)(?!.*\.\.)[a-z0-9_''+.-]*[a-z0-9_+-]@([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$'
  order by request.due_at,request.id
  limit greatest(0,least(coalesce(batch_limit,20),40));
$$;
revoke all on function app_production_management.due_book_acknowledgment_reminders(integer) from public,anon,authenticated;
grant execute on function app_production_management.due_book_acknowledgment_reminders(integer) to service_role;

create table app_production_management.production_book_pattern_batches (
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  template_id uuid not null references app_production_management.production_book_templates(id) on delete cascade,
  first_date date not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key(project_id,template_id,first_date)
);
alter table app_production_management.production_book_pattern_batches enable row level security;
revoke all on app_production_management.production_book_pattern_batches from public,anon,authenticated;

alter table app_production_management.production_event_calls add column event_offset_minutes integer
  check(event_offset_minutes between -1440 and 1440);

drop trigger check_book_call_target on app_production_management.production_event_calls;
create trigger check_book_call_target before insert or update of project_id,target_type,target_id,target_key
on app_production_management.production_event_calls
for each row execute function app_production_management.check_book_call_target();

create function app_production_management.shift_relative_book_calls()
returns trigger language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
begin
  update production_event_calls
  set call_at=new.starts_at+make_interval(mins=>event_offset_minutes),
    release_at=new.starts_at+make_interval(mins=>event_offset_minutes)+(release_at-call_at)
  where project_id=new.project_id and calendar_item_id=new.id and event_offset_minutes is not null;
  return null;
end $$;
revoke all on function app_production_management.shift_relative_book_calls() from public,anon,authenticated;
create trigger shift_relative_book_calls after update of starts_at on app_production_management.calendar_items
for each row when (new.starts_at is not null and new.starts_at is distinct from old.starts_at)
execute function app_production_management.shift_relative_book_calls();

create function app_production_management.apply_book_schedule_pattern(
  target_project uuid, template_id uuid, reviewed_config jsonb, first_date date, event_location text, occurrence_count integer
) returns integer language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
declare config jsonb; pattern jsonb; call_rows jsonb;
  event_ids uuid[]; spacing integer;
begin
  if auth.uid() is null or not has_production_book_permission(target_project,'manage_schedule')
    or not has_app_role(array['admin','producer','staff','faculty']) then
    raise exception 'Production Book schedule permission required' using errcode='42501';
  end if;
  select configuration into config from production_book_templates
  where id=template_id and active;
  if config is null or config is distinct from reviewed_config then raise exception 'Review the current pattern before applying'; end if;
  pattern := config->'schedule_pattern';
  call_rows := coalesce(pattern->'calls','[]'::jsonb);
  spacing := case pattern->>'repeat' when 'once' then 0 when 'daily' then 1 when 'weekly' then 7 end;
  if first_date is null or spacing is null or coalesce(occurrence_count,0) not between 1 and 52
    or (spacing=0 and occurrence_count<>1) or coalesce(char_length(event_location),0)>500
    or jsonb_typeof(call_rows)<>'array' or jsonb_array_length(call_rows)>8 then
    raise exception 'Choose a start date and a valid number of occurrences';
  end if;
  if jsonb_array_length(call_rows)>0 and not has_production_book_permission(target_project,'manage_calls') then
    raise exception 'Call editing permission is required for this pattern' using errcode='42501';
  end if;
  if exists(select 1 from jsonb_to_recordset(call_rows) as call_row(kind text,target text,offset_minutes integer)
    where call_row.kind is null or call_row.kind not in ('production','role_group','department')
      or coalesce(call_row.offset_minutes,1441) not between -1440 and 1440
      or (call_row.kind<>'production' and coalesce(length(btrim(call_row.target)),0) not between 1 and 120)
  ) then raise exception 'The template has an invalid group call'; end if;
  if exists(select 1 from jsonb_to_recordset(call_rows) as call_row(kind text,target text)
    where (call_row.kind='department' and not exists(select 1 from project_roles role
      where role.project_id=target_project and role.department=call_row.target))
      or (call_row.kind='role_group' and not exists(select 1 from project_roles role
      where role.project_id=target_project and role.role_group=call_row.target))
  ) then raise exception 'Add the listed role groups and departments to this production before applying the pattern'; end if;

  insert into production_book_pattern_batches(project_id,template_id,first_date,created_by)
  values(target_project,template_id,first_date,auth.uid())
  on conflict do nothing;
  if not found then return 0; end if;
  event_ids := save_book_events(target_project,null,jsonb_build_object(
    'title',pattern->>'title','eventType',pattern->>'event_type','start',pattern->>'start','end',pattern->>'end',
    'endDays',pattern->'end_days','location',coalesce(event_location,''),'status','draft'
  ),array(select first_date+spacing*occurrence from generate_series(0,occurrence_count-1) occurrence));
  insert into production_event_calls(project_id,calendar_item_id,target_type,target_key,call_at,event_offset_minutes,created_by)
  select target_project,event.id,call_row.kind,case when call_row.kind='production' then '' else call_row.target end,
    event.starts_at+make_interval(mins=>call_row.offset_minutes),call_row.offset_minutes,auth.uid()
  from calendar_items event cross join jsonb_to_recordset(call_rows) as call_row(kind text,target text,offset_minutes integer)
  where event.project_id=target_project and event.id=any(event_ids);
  return cardinality(event_ids);
end $$;
revoke all on function app_production_management.apply_book_schedule_pattern(uuid,uuid,jsonb,date,text,integer) from public,anon;
grant execute on function app_production_management.apply_book_schedule_pattern(uuid,uuid,jsonb,date,text,integer) to authenticated;

notify pgrst,'reload schema';
commit;
