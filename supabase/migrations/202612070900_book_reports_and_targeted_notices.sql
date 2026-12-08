begin;
set local lock_timeout = '5s';

alter table app_production_management.production_reports add column supersedes_report_id uuid
  references app_production_management.production_reports(id) on delete restrict unique;
alter table app_production_management.production_announcements add column source_report_id uuid
  references app_production_management.production_reports(id) on delete restrict unique;
alter table app_production_management.production_book_settings add column report_departments text[]
  check (report_departments is null or cardinality(report_departments) between 1 and 24),
  add column report_defaults jsonb not null default '{}'
  check (jsonb_typeof(report_defaults)='object');

create function app_production_management.check_book_report_reference()
returns trigger language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
declare source_id uuid;
begin
  source_id := (to_jsonb(new)->>tg_argv[0])::uuid;
  if source_id is not null and not exists(select 1 from production_reports report
    where report.project_id=new.project_id and report.id=source_id and report.status='published')
  then raise exception 'Choose a published report from this production'; end if;
  return new;
end $$;
revoke all on function app_production_management.check_book_report_reference() from public,anon,authenticated;
create trigger book_report_revision_reference before insert or update of supersedes_report_id,project_id
on app_production_management.production_reports for each row execute function app_production_management.check_book_report_reference('supersedes_report_id');
create trigger book_report_update_reference before insert or update of source_report_id,project_id
on app_production_management.production_announcements for each row execute function app_production_management.check_book_report_reference('source_report_id');

create function app_production_management.start_book_report_revision(target_project uuid,target_report uuid)
returns uuid language plpgsql security invoker
set search_path=app_production_management,pg_temp as $$
declare result uuid;
begin
  if auth.uid() is null or not has_production_book_permission(target_project,'manage_reports') then
    raise exception 'Report editing permission required' using errcode='42501';
  end if;
  insert into production_reports(project_id,calendar_item_id,report_type,report_date,revision,supersedes_report_id,
    scheduled_start,actual_start,actual_end,attendance,material,general_notes,department_notes,follow_up_items,
    performance_number,attendance_figure,intermission_minutes,substitutions,prepared_by,report_details)
  select project_id,calendar_item_id,report_type,report_date,revision+1,id,scheduled_start,actual_start,actual_end,
    attendance,material,general_notes,department_notes,follow_up_items,performance_number,attendance_figure,
    intermission_minutes,substitutions,auth.uid(),report_details
  from production_reports where project_id=target_project and id=target_report and status='published'
  on conflict(supersedes_report_id) do nothing returning id into result;
  if result is null then
    select id into result from production_reports
    where project_id=target_project and supersedes_report_id=target_report and status='draft';
  end if;
  return result;
end $$;
revoke all on function app_production_management.start_book_report_revision(uuid,uuid) from public,anon;
grant execute on function app_production_management.start_book_report_revision(uuid,uuid) to authenticated;

create function app_production_management.book_report_local_timestamp(target_project uuid,local_value timestamp)
returns timestamptz language plpgsql stable security definer
set search_path=app_production_management,pg_temp as $$
declare zone text; converted timestamptz;
begin
  if auth.uid() is null or not has_production_book_permission(target_project,'manage_reports') then
    raise exception 'Report editing permission required' using errcode='42501';
  end if;
  select production_timezone into zone from projects where id=target_project and production_book_enabled;
  converted := local_value at time zone zone;
  if converted is null or converted at time zone zone<>local_value then
    raise exception 'Choose a valid time in the production time zone';
  end if;
  return converted;
end $$;
revoke all on function app_production_management.book_report_local_timestamp(uuid,timestamp) from public,anon;
grant execute on function app_production_management.book_report_local_timestamp(uuid,timestamp) to authenticated;

create function app_production_management.share_book_report_summary(
  target_project uuid,target_report uuid,summary_title text,summary_body text,recipient_audiences uuid[],whole_production boolean
) returns uuid language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
declare result uuid;
begin
  if auth.uid() is null or not (
    has_production_book_permission(target_project,'manage_reports') and has_production_book_permission(target_project,'publish')
  ) then raise exception 'Report and publication permissions are required' using errcode='42501'; end if;
  if coalesce(length(btrim(summary_title)),0) not between 1 and 180
    or coalesce(length(btrim(summary_body)),0) not between 1 and 6000
    or coalesce(cardinality(recipient_audiences),0)>40
    or (coalesce(whole_production,false) and coalesce(cardinality(recipient_audiences),0)>0)
    or (not coalesce(whole_production,false) and coalesce(cardinality(recipient_audiences),0)=0)
    or exists(select 1 from unnest(recipient_audiences) selected(id) where not exists(
      select 1 from production_book_audiences audience where audience.project_id=target_project and audience.id=selected.id and audience.active
    )) then raise exception 'Enter a summary and choose its audience'; end if;
  insert into production_announcements(project_id,source_report_id,title,body,status,audience_ids,published_at,created_by,updated_by)
  values(target_project,target_report,btrim(summary_title),btrim(summary_body),'published',
    coalesce(recipient_audiences,'{}'),now(),auth.uid(),auth.uid())
  on conflict(source_report_id) do nothing returning id into result;
  return result;
end $$;
revoke all on function app_production_management.share_book_report_summary(uuid,uuid,text,text,uuid[],boolean) from public,anon;
grant execute on function app_production_management.share_book_report_summary(uuid,uuid,text,text,uuid[],boolean) to authenticated;

create function app_production_management.book_notice_recipients(
  target_project uuid,notice_kind text,item_id uuid,expected_revision integer,requested_people uuid[]
) returns table(person_id uuid,full_name text,email text,revision integer)
language sql stable security definer
set search_path=app_production_management,pg_temp as $$
  with item as (
    select event.revision,event.audience_ids,'{}'::uuid[] as person_ids,''::text as department,'schedule'::text as section
    from production_schedule_details event
    where notice_kind='event' and event.project_id=target_project and event.calendar_item_id=item_id
      and event.publication_status in ('published','canceled')
    union all
    select announcement.revision,announcement.audience_ids,announcement.person_ids,announcement.department,'announcements'
    from production_announcements announcement
    where notice_kind='announcement' and announcement.project_id=target_project and announcement.id=item_id and announcement.status='published'
      and (announcement.expires_at is null or announcement.expires_at>now())
    union all
    select sheet.revision,sheet.audience_ids,'{}'::uuid[],''::text,'call-sheets'
    from production_call_sheets sheet
    where notice_kind='sheet' and sheet.project_id=target_project and sheet.id=item_id and sheet.status='published'
      and not exists(select 1 from production_call_sheets newer where newer.project_id=sheet.project_id
        and newer.sheet_date=sheet.sheet_date and newer.revision>sheet.revision and newer.status='published')
  ), roster as (
    select assignment.person_id,array_agg(role.role_group) as groups,array_agg(role.department) as departments
    from role_assignments assignment join project_roles role on role.id=assignment.role_id and role.project_id=assignment.project_id
    where assignment.project_id=target_project and assignment.status='accepted'
      and (requested_people is null or assignment.person_id=any(requested_people))
    group by assignment.person_id
  )
  select roster.person_id,person.full_name,lower(btrim(person.email)),item.revision
  from item cross join roster join people person on person.id=roster.person_id
  join projects project on project.id=target_project and project.production_book_enabled
  join production_book_settings settings on settings.project_id=target_project and settings.email_updates_enabled
  cross join lateral (
    select array_agg(audience.id) as ids,
      bool_or(item.section=any(audience.sections)) as has_section
    from production_book_audiences audience where audience.project_id=target_project and audience.active
      and (audience.slug='general' or audience.role_groups && roster.groups or audience.departments && roster.departments
        or exists(select 1 from production_book_audience_people member
          where member.audience_id=audience.id and member.person_id=roster.person_id))
  ) membership
  where (expected_revision is null or item.revision=expected_revision)
    and membership.has_section and (cardinality(item.audience_ids)=0 or item.audience_ids && membership.ids)
    and (cardinality(item.person_ids)=0 or roster.person_id=any(item.person_ids))
    and (item.department='' or item.department=any(roster.departments))
    and nullif(btrim(person.email),'') is not null
  order by person.full_name,roster.person_id;
$$;
revoke all on function app_production_management.book_notice_recipients(uuid,text,uuid,integer,uuid[]) from public,anon,authenticated;
grant execute on function app_production_management.book_notice_recipients(uuid,text,uuid,integer,uuid[]) to service_role;

create function app_production_management.preview_book_notice_recipients(target_project uuid,notice_kind text,item_id uuid)
returns table(person_id uuid,full_name text,revision integer)
language sql stable security definer
set search_path=app_production_management,pg_temp as $$
  select person.person_id,person.full_name,person.revision
  from book_notice_recipients(target_project,notice_kind,item_id,null,null) person
  where auth.uid() is not null and has_production_book_permission(target_project,'publish');
$$;
revoke all on function app_production_management.preview_book_notice_recipients(uuid,text,uuid) from public,anon;
grant execute on function app_production_management.preview_book_notice_recipients(uuid,text,uuid) to authenticated;

create function app_production_management.book_pending_participant_actions(credential_hash text)
returns table(request_id uuid,title text,due_at timestamptz,subject_type text)
language sql stable security definer
set search_path=app_production_management,pg_temp as $$
  with access as (
    select link.project_id,link.person_id,array_agg(role.role_group) as groups,array_agg(role.department) as departments
    from production_book_access_links link
    join projects project on project.id=link.project_id and project.production_book_enabled
    join role_assignments assignment on assignment.project_id=link.project_id and assignment.person_id=link.person_id and assignment.status='accepted'
    join project_roles role on role.id=assignment.role_id and role.project_id=assignment.project_id
    where link.token_hash=credential_hash and link.scope_type='person' and link.revoked_at is null
      and (link.expires_at is null or link.expires_at>now())
    group by link.project_id,link.person_id
  )
  select request.id,item.title,request.due_at,request.subject_type
  from access
  join production_acknowledgment_requests request on request.project_id=access.project_id and request.person_id=access.person_id
  cross join lateral (
    select event.title,detail.audience_ids,'{}'::uuid[] as people,''::text as department,'schedule'::text as section
    from production_schedule_details detail join calendar_items event
      on event.id=detail.calendar_item_id and event.project_id=detail.project_id
    where request.subject_type='calendar_item' and detail.project_id=request.project_id and detail.calendar_item_id=request.subject_id
      and detail.publication_status='published' and detail.revision=request.subject_revision and event.status<>'cancelled'
    union all
    select announcement.title,announcement.audience_ids,announcement.person_ids,announcement.department,'announcements'
    from production_announcements announcement
    where request.subject_type='announcement' and announcement.project_id=request.project_id and announcement.id=request.subject_id
      and announcement.status='published' and announcement.revision=request.subject_revision
      and (announcement.expires_at is null or announcement.expires_at>now())
    union all
    select sheet.title,sheet.audience_ids,'{}'::uuid[],''::text,'call-sheets'
    from production_call_sheets sheet
    where request.subject_type='call_sheet' and sheet.project_id=request.project_id and sheet.id=request.subject_id
      and sheet.status='published' and sheet.revision=request.subject_revision
      and not exists(select 1 from production_call_sheets newer where newer.project_id=sheet.project_id
        and newer.sheet_date=sheet.sheet_date and newer.revision>sheet.revision and newer.status='published')
  ) item
  cross join lateral (
    select array_agg(audience.id) as ids,bool_or(item.section=any(audience.sections)) as has_section
    from production_book_audiences audience where audience.project_id=access.project_id and audience.active
      and (audience.slug='general' or audience.role_groups && access.groups or audience.departments && access.departments
        or exists(select 1 from production_book_audience_people member
          where member.audience_id=audience.id and member.person_id=access.person_id))
  ) membership
  where request.acknowledged_at is null and membership.has_section
    and (cardinality(item.audience_ids)=0 or item.audience_ids && membership.ids)
    and (cardinality(item.people)=0 or access.person_id=any(item.people))
    and (item.department='' or item.department=any(access.departments))
  order by request.due_at nulls last,request.created_at desc,request.id;
$$;
revoke all on function app_production_management.book_pending_participant_actions(text) from public,anon,authenticated;
grant execute on function app_production_management.book_pending_participant_actions(text) to service_role;

create function app_production_management.acknowledge_book_item_from_link(credential_hash text,target_request uuid)
returns boolean language sql volatile security definer
set search_path=app_production_management,pg_temp as $$
  with recorded as (
    update production_acknowledgment_requests request set acknowledged_at=now()
    where request.id=target_request and request.acknowledged_at is null
      and exists(select 1 from book_pending_participant_actions(credential_hash) action where action.request_id=request.id)
    returning request.id
  )
  select exists(select 1 from recorded);
$$;
revoke all on function app_production_management.acknowledge_book_item_from_link(text,uuid) from public,anon,authenticated;
grant execute on function app_production_management.acknowledge_book_item_from_link(text,uuid) to service_role;

alter table app_production_management.production_book_resources add column template_source_id uuid
  references app_production_management.production_book_templates(id) on delete set null;
alter table app_production_management.production_book_resources add unique(project_id,template_source_id);

create function app_production_management.save_book_resource_template(source_project uuid,source_resource uuid)
returns uuid language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
declare result uuid;
begin
  if auth.uid() is null or not has_app_role(array['admin','producer'])
    or not has_production_book_permission(source_project,'manage_resources') then
    raise exception 'Resource and template library permissions are required' using errcode='42501';
  end if;
  insert into production_book_templates(name,configuration,created_by)
  select resource.name,jsonb_build_object('resource',jsonb_build_object(
    'name',resource.name,'url',resource.url,'description',resource.description,'category',resource.category
  )),auth.uid()
  from production_book_resources resource where resource.project_id=source_project and resource.id=source_resource
    and cardinality(resource.audience_ids)=0 and cardinality(resource.person_ids)=0 and resource.department=''
    and resource.url ~ '^https://[^/?#@]+(/[^?#]*)?$'
  returning id into result;
  if result is null then raise exception 'Choose a production-wide HTTPS resource without query or fragment credentials'; end if;
  return result;
end $$;
revoke all on function app_production_management.save_book_resource_template(uuid,uuid) from public,anon;
grant execute on function app_production_management.save_book_resource_template(uuid,uuid) to authenticated;

create function app_production_management.apply_book_resource_template(target_project uuid,target_template uuid,reviewed_config jsonb)
returns boolean language plpgsql security invoker
set search_path=app_production_management,pg_temp as $$
declare config jsonb;
begin
  if auth.uid() is null or not has_production_book_permission(target_project,'manage_resources') then
    raise exception 'Resource editing permission required' using errcode='42501';
  end if;
  select configuration into config from production_book_templates where id=target_template and active;
  if config is null or config is distinct from reviewed_config or coalesce(config#>>'{resource,url}','') !~ '^https://[^/?#@]+(/[^?#]*)?$'
    then raise exception 'Review the current resource template before applying'; end if;
  insert into production_book_resources(project_id,name,url,description,category,active,template_source_id,created_by)
  values(target_project,config#>>'{resource,name}',config#>>'{resource,url}',config#>>'{resource,description}',
    config#>>'{resource,category}',false,target_template,auth.uid())
  on conflict(project_id,template_source_id) do nothing;
  return found;
end $$;
revoke all on function app_production_management.apply_book_resource_template(uuid,uuid,jsonb) from public,anon;
grant execute on function app_production_management.apply_book_resource_template(uuid,uuid,jsonb) to authenticated;

create function app_production_management.validate_book_item_targets()
returns trigger language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
begin
  if exists(select 1 from unnest(new.audience_ids) selected(id) where not exists(
    select 1 from production_book_audiences audience where audience.project_id=new.project_id and audience.id=selected.id
  )) then raise exception 'Choose audiences from this production'; end if;
  if tg_table_name='production_book_resources' then
    if exists(select 1 from unnest(new.person_ids) selected(id) where not exists(
      select 1 from role_assignments assignment where assignment.project_id=new.project_id and assignment.person_id=selected.id
        and assignment.status='accepted'
    )) then raise exception 'Choose accepted participants from this production'; end if;
  elsif exists(select 1 from unnest(new.resource_ids) selected(id) where not exists(
    select 1 from production_book_resources resource where resource.project_id=new.project_id and resource.id=selected.id and resource.active
  )) or exists(select 1 from unnest(new.announcement_ids) selected(id) where not exists(
    select 1 from production_announcements announcement where announcement.project_id=new.project_id
      and announcement.id=selected.id and announcement.status='published'
  )) then raise exception 'Choose active resources and published announcements from this production'; end if;
  return new;
end $$;
revoke all on function app_production_management.validate_book_item_targets() from public,anon,authenticated;
create trigger validate_book_resource_targets before insert or update of project_id,audience_ids,person_ids
on app_production_management.production_book_resources for each row execute function app_production_management.validate_book_item_targets();
create trigger validate_book_sheet_targets before insert or update of project_id,audience_ids,resource_ids,announcement_ids
on app_production_management.production_call_sheets for each row execute function app_production_management.validate_book_item_targets();

create table app_production_management.production_book_activity (
  id bigint generated always as identity primary key,
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  record_type text not null,
  record_id uuid,
  action text not null check(action in ('insert','update','delete')),
  status text,
  occurred_at timestamptz not null default now()
);
create index production_book_activity_project on app_production_management.production_book_activity(project_id,occurred_at desc,id desc);
alter table app_production_management.production_book_activity enable row level security;
revoke all on app_production_management.production_book_activity from public,anon,authenticated;
grant select on app_production_management.production_book_activity to authenticated;
create policy "managers read Production Book activity" on app_production_management.production_book_activity for select to authenticated
using(app_production_management.has_production_book_permission(project_id,'manage_book'));

create function app_production_management.log_production_book_activity()
returns trigger language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
declare changed jsonb; project_key uuid;
begin
  changed := case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
  if tg_op='UPDATE' and (to_jsonb(old)-array['updated_at','last_used_at'])=(changed-array['updated_at','last_used_at']) then
    return null;
  end if;
  if tg_table_name='projects' then
    if row(old.production_book_enabled,old.production_book_onboarding,old.production_timezone)
      is not distinct from row(new.production_book_enabled,new.production_book_onboarding,new.production_timezone) then return null; end if;
    project_key := new.id;
  else
    project_key := (changed->>'project_id')::uuid;
  end if;
  if not exists(select 1 from projects where id=project_key) then return null; end if;
  insert into production_book_activity(project_id,actor_id,record_type,record_id,action,status)
  values(project_key,auth.uid(),tg_argv[0],coalesce(changed->>'id',changed->>'calendar_item_id',changed->>'person_id')::uuid,
    lower(tg_op),coalesce(changed->>'publication_status',changed->>'status',changed->>'state'));
  return null;
end $$;
revoke all on function app_production_management.log_production_book_activity() from public,anon,authenticated;
do $$
declare source record;
begin
  for source in select * from (values
    ('production_book_settings','Book settings'),('production_book_audiences','Audience'),
    ('production_book_permissions','Staff permissions'),('production_book_access_links','Access link'),
    ('production_book_resources','Resource'),('production_schedule_details','Schedule event'),
    ('production_event_calls','Call'),('production_announcements','Announcement'),
    ('production_acknowledgment_requests','Acknowledgment'),('production_call_sheets','Call sheet'),
    ('production_reports','Report'),('production_attendance','Sign-in'),
    ('production_meetings','Meeting'),('production_meeting_actions','Meeting action'),
    ('production_book_contact_sharing','Contact sharing'),('production_show_steps','Show entry'),
    ('production_show_progress','Run progress')
  ) as source(table_name,label) loop
    execute format('create trigger book_activity after insert or update or delete on app_production_management.%I
      for each row execute function app_production_management.log_production_book_activity(%L)',source.table_name,source.label);
  end loop;
end $$;
create trigger book_activation_activity after update of production_book_enabled,production_book_onboarding,production_timezone
on app_production_management.projects for each row execute function app_production_management.log_production_book_activity('Project setup');

notify pgrst,'reload schema';
commit;
