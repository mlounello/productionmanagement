begin;
set local lock_timeout = '5s';

alter table app_production_management.production_book_settings
  add column participant_modules text[] not null default array['overview','directory','resources','schedule','announcements','call-sheets'],
  add constraint book_participant_modules_valid check (participant_modules <@ array['overview','directory','resources','schedule','announcements','call-sheets']);
alter table app_production_management.production_book_resources
  add column staff_only boolean not null default false;
alter table app_production_management.google_group_welcome_deliveries
  add column includes_production_book boolean not null default false;

-- Public agreement completion runs on the server without a staff browser session.
grant select on app_production_management.project_roles to service_role;
grant select (id,project_id,role_group,google_group_sync_enabled,active_google_group_email,welcome_email_enabled,welcome_email_template_id),
  update (last_sync_status,last_sync_error,last_synced_at)
  on app_production_management.project_role_group_google_settings to service_role;
grant select,insert,update on app_production_management.google_group_welcome_deliveries to service_role;
grant insert on app_production_management.google_group_action_log to service_role;

-- Catch existing Drive links that are explicitly labeled as staff reports or minutes.
update app_production_management.production_book_resources
set staff_only=true where (name || ' ' || category) ~* 'meeting[[:space:]_/-]+minutes|rehearsal[[:space:]_/-]+reports?';
alter table app_production_management.production_book_resources
  add constraint book_private_staff_material check (
    staff_only or (name || ' ' || category) !~* 'meeting[[:space:]_/-]+minutes|rehearsal[[:space:]_/-]+reports?'
  );

-- Give Crew a distinct audience without sharing existing Production Team resources.
insert into app_production_management.production_book_audiences(project_id,slug,name,role_groups,sort_order)
select id,'crew','Crew',array['crew'],15
from app_production_management.projects where production_book_enabled
on conflict(project_id,slug) do nothing;

update app_production_management.production_book_audiences
set role_groups=array_remove(role_groups,'crew')
where slug='production-team' and 'crew'=any(role_groups);

create or replace function app_production_management.seed_production_book_audiences()
returns trigger language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
begin
  if not new.production_book_enabled then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.production_book_enabled then
    return new;
  end if;

  insert into production_book_settings(project_id) values(new.id) on conflict do nothing;
  insert into production_book_audiences(project_id,slug,name,role_groups,sort_order) values
    (new.id,'general','General Production','{}',0),
    (new.id,'cast','Cast',array['cast'],10),
    (new.id,'crew','Crew',array['crew'],15),
    (new.id,'stage-management','Stage Management',array['stage_management'],20),
    (new.id,'production-team','Production Team',array['production_team','designer','department_head','staff'],30),
    (new.id,'creative-team','Creative Team',array['creative_team','directorial_team'],40),
    (new.id,'administration','Administration',array['administrative'],50)
  on conflict(project_id,slug) do nothing;
  return new;
end $$;

create or replace function app_production_management.book_pending_participant_actions(credential_hash text)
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
    and not exists (
      select 1 from production_book_settings settings where settings.project_id=access.project_id
        and not (item.section=any(settings.participant_modules))
    )
    and (cardinality(item.audience_ids)=0 or item.audience_ids && membership.ids)
    and (cardinality(item.people)=0 or access.person_id=any(item.people))
    and (item.department='' or item.department=any(access.departments))
  order by request.due_at nulls last,request.created_at desc,request.id;
$$;
revoke all on function app_production_management.book_pending_participant_actions(text) from public,anon,authenticated;
grant execute on function app_production_management.book_pending_participant_actions(text) to service_role;

create or replace function app_production_management.save_book_resource_template(source_project uuid,source_resource uuid)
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
    and not resource.staff_only and cardinality(resource.audience_ids)=0 and cardinality(resource.person_ids)=0 and resource.department=''
    and resource.url ~ '^https://[^/?#@]+(/[^?#]*)?$'
  returning id into result;
  if result is null then raise exception 'Choose a production-wide HTTPS resource without query or fragment credentials'; end if;
  return result;
end $$;
revoke all on function app_production_management.save_book_resource_template(uuid,uuid) from public,anon;
grant execute on function app_production_management.save_book_resource_template(uuid,uuid) to authenticated;

notify pgrst,'reload schema';
commit;
