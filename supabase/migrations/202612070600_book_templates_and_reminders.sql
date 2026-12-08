begin;
set local lock_timeout = '5s';

create function app_production_management.save_production_book_template(
  source_project uuid, template_name text, template_description text, audience_selection uuid[], step_selection uuid[]
) returns uuid language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
declare config jsonb; template_id uuid;
begin
  if auth.uid() is null or not has_app_role(array['admin','producer'])
    or not has_production_book_permission(source_project,'manage_templates') then
    raise exception 'Production Book template access required' using errcode='42501';
  end if;
  if coalesce(char_length(btrim(template_name)),0) not between 1 and 120
    or coalesce(char_length(template_description),0)>300
    or coalesce(cardinality(audience_selection),0)>40 or coalesce(cardinality(step_selection),0)>100 then
    raise exception 'Check the template name and selected entries';
  end if;
  select jsonb_build_object('report_types',settings.report_types,
    'audiences',coalesce((
      select jsonb_agg(jsonb_build_object('slug',audience.slug,'name',audience.name,'sections',audience.sections,
        'role_groups',audience.role_groups,'departments',audience.departments) order by audience.sort_order,audience.slug)
      from production_book_audiences audience
      where audience.project_id=source_project and audience.active and audience.id=any(audience_selection)
    ),'[]'::jsonb),
    'show_steps',coalesce((
      select jsonb_agg(jsonb_build_object('kind',step.kind,'phase',step.phase,'position',step.position,
        'department',step.department,'reference',step.reference,'title',step.title,'instructions',step.instructions)
        order by step.phase,step.position,step.id)
      from production_show_steps step where step.project_id=source_project and step.active
        and step.calendar_item_id is null and step.id=any(step_selection)
    ),'[]'::jsonb)
  ) into config
  from production_book_settings settings join projects project on project.id=settings.project_id
  where settings.project_id=source_project and project.production_book_enabled;
  if config is null then raise exception 'Open an active Production Book'; end if;
  if jsonb_array_length(config->'audiences')<>coalesce(cardinality(audience_selection),0)
    or jsonb_array_length(config->'show_steps')<>coalesce(cardinality(step_selection),0) then
    raise exception 'The selected entries changed. Review the source production again.';
  end if;
  insert into production_book_templates(name,description,configuration,created_by)
  values (btrim(template_name),coalesce(template_description,''),config,auth.uid())
  returning id into template_id;
  return template_id;
end $$;
revoke all on function app_production_management.save_production_book_template(uuid,text,text,uuid[],uuid[]) from public,anon;
grant execute on function app_production_management.save_production_book_template(uuid,text,text,uuid[],uuid[]) to authenticated;

create function app_production_management.apply_production_book_template(
  target_project uuid, template_id uuid, reviewed_config jsonb, copy_reports boolean, copy_audiences boolean, copy_steps boolean
) returns jsonb language plpgsql security invoker
set search_path=app_production_management,pg_temp as $$
declare config jsonb; added_audiences integer := 0; added_steps integer := 0;
begin
  if auth.uid() is null or not has_production_book_permission(target_project,'manage_book') then
    raise exception 'Production Book manager permission required' using errcode='42501';
  end if;
  if not exists(select 1 from projects where id=target_project and production_book_enabled) then
    raise exception 'Open an active Production Book';
  end if;
  select configuration into config from production_book_templates where id=template_id and active;
  if config is null or config is distinct from reviewed_config then raise exception 'Review the current template before applying'; end if;
  if copy_reports then
    update production_book_settings
    set report_types=array(select distinct jsonb_array_elements_text(config->'report_types')), updated_by=auth.uid()
    where project_id=target_project;
  end if;
  if copy_audiences then
    insert into production_book_audiences(project_id,slug,name,sections,role_groups,departments)
    select target_project,audience.slug,audience.name,audience.sections,audience.role_groups,audience.departments
    from jsonb_to_recordset(coalesce(config->'audiences','[]')) as audience(slug text,name text,sections text[],role_groups text[],departments text[])
    on conflict(project_id,slug) do nothing;
    get diagnostics added_audiences = row_count;
  end if;
  if copy_steps then
    insert into production_show_steps(project_id,kind,phase,position,department,reference,title,instructions,preset_key,created_by)
    select target_project,step.kind,step.phase,step.position,step.department,step.reference,step.title,step.instructions,
      'template:'||template_id||':'||entry.position_in_template,auth.uid()
    from jsonb_array_elements(coalesce(config->'show_steps','[]')) with ordinality as entry(value,position_in_template)
    cross join lateral jsonb_to_record(entry.value) as step(kind text,phase text,position integer,department text,reference text,title text,instructions text)
    on conflict(project_id,preset_key) do nothing;
    get diagnostics added_steps = row_count;
  end if;
  return jsonb_build_object('audiences',added_audiences,'showSteps',added_steps);
end $$;
revoke all on function app_production_management.apply_production_book_template(uuid,uuid,jsonb,boolean,boolean,boolean) from public,anon;
grant execute on function app_production_management.apply_production_book_template(uuid,uuid,jsonb,boolean,boolean,boolean) to authenticated;

create function app_production_management.book_acknowledgment_reminders_enabled(target_project uuid)
returns boolean language sql stable security definer
set search_path=app_production_management,pg_temp as $$
  select auth.uid() is not null and has_production_book_permission(target_project,'manage_acknowledgments')
    and exists(select 1 from projects project join production_book_settings settings on settings.project_id=project.id
      where project.id=target_project and project.production_book_enabled and settings.email_updates_enabled);
$$;
revoke all on function app_production_management.book_acknowledgment_reminders_enabled(uuid) from public,anon;
grant execute on function app_production_management.book_acknowledgment_reminders_enabled(uuid) to authenticated;

create function app_production_management.book_acknowledgment_reminder_targets(target_project uuid,target_requests uuid[])
returns table(request_id uuid,person_id uuid,email text)
language sql stable security definer
set search_path=app_production_management,pg_temp as $$
  select request.id,request.person_id,lower(btrim(person.email))
  from production_acknowledgment_requests request
  join projects project on project.id=request.project_id and project.production_book_enabled
  join production_book_settings settings on settings.project_id=request.project_id and settings.email_updates_enabled
  join people person on person.id=request.person_id
  where request.project_id=target_project and request.id=any(target_requests)
    and request.acknowledged_at is null and nullif(btrim(person.email),'') is not null
    and exists(select 1 from role_assignments assignment where assignment.project_id=request.project_id
      and assignment.person_id=request.person_id and assignment.status='accepted')
    and case request.subject_type
      when 'calendar_item' then exists(
        select 1 from production_schedule_details event join calendar_items calendar on calendar.id=event.calendar_item_id
        where event.project_id=request.project_id and event.calendar_item_id=request.subject_id
          and event.publication_status='published' and event.revision=request.subject_revision and calendar.status<>'cancelled'
      )
      when 'announcement' then exists(
        select 1 from production_announcements announcement where announcement.project_id=request.project_id
          and announcement.id=request.subject_id and announcement.status='published' and announcement.revision=request.subject_revision
          and (announcement.expires_at is null or announcement.expires_at>now())
      )
      when 'call_sheet' then exists(
        select 1 from production_call_sheets sheet where sheet.project_id=request.project_id
          and sheet.id=request.subject_id and sheet.status='published' and sheet.revision=request.subject_revision
          and not exists(select 1 from production_call_sheets newer where newer.project_id=sheet.project_id
            and newer.sheet_date=sheet.sheet_date and newer.status='published' and newer.revision>sheet.revision)
      )
      else false
    end;
$$;
revoke all on function app_production_management.book_acknowledgment_reminder_targets(uuid,uuid[]) from public,anon,authenticated;
grant execute on function app_production_management.book_acknowledgment_reminder_targets(uuid,uuid[]) to service_role;

notify pgrst,'reload schema';
commit;
