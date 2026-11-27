begin;

create function app_production_management.save_audition_form_definition(
  target_project_id uuid, target_form_id uuid, expected_revision timestamptz,
  section_rows jsonb, field_rows jsonb
)
returns void
language plpgsql
security invoker
set search_path = pg_catalog, app_production_management
as $$
declare
  form audition_forms%rowtype;
begin
  if not coalesce(can_manage_auditions(target_project_id), false) then
    raise exception 'You do not have permission to edit this audition form.';
  end if;
  select * into form from audition_forms
    where id = target_form_id and project_id = target_project_id for update;
  if not found then raise exception 'Audition form not found.'; end if;
  if form.status = 'published' then
    raise exception 'Create a new version before changing a published form.';
  end if;
  if form.updated_at is distinct from expected_revision then
    raise exception 'This form changed since you opened it. Review the latest version in another tab before replacing your edits.';
  end if;

  if jsonb_typeof(section_rows) is distinct from 'array'
     or jsonb_typeof(field_rows) is distinct from 'array' then
    raise exception 'The submitted form definition is invalid.';
  end if;
  if jsonb_array_length(section_rows) = 0 then raise exception 'Add at least one section.'; end if;
  if exists (
    select 1 from jsonb_array_elements(section_rows) s group by s->>'section_key' having count(*) > 1
  ) or exists (
    select 1 from jsonb_array_elements(field_rows) f group by f->>'field_key' having count(*) > 1
  ) then
    raise exception 'Section keys and question keys must be unique.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(field_rows) f
    where not exists (
      select 1 from jsonb_array_elements(section_rows) s where s->>'section_key' = f->>'section_key'
    )
    or (nullif(f#>>'{settings,same_day_as}', '') is not null and not exists (
      select 1 from jsonb_array_elements(field_rows) source
      where source->>'field_key' = f#>>'{settings,same_day_as}' and source->>'field_type' = 'slot_selector'
        and source->>'field_key' <> f->>'field_key'
    ))
    or (nullif(f#>>'{conditional_logic,field_key}', '') is not null and not exists (
      select 1 from jsonb_array_elements(field_rows) source
      where source->>'field_key' = f#>>'{conditional_logic,field_key}' and source->>'field_key' <> f->>'field_key'
    ))
  ) then
    raise exception 'A question refers to a missing section or prerequisite. Review booking and answer rules before saving.';
  end if;

  insert into audition_form_sections (form_id, section_key, title, description, section_type, sort_order)
  select target_form_id, s.section_key, s.title, s.description, s.section_type, s.sort_order
  from jsonb_to_recordset(section_rows) s(section_key text, title text, description text, section_type text, sort_order int)
  on conflict (form_id, section_key) do update set
    title = excluded.title, description = excluded.description, section_type = excluded.section_type,
    sort_order = excluded.sort_order, updated_at = now();

  insert into audition_form_fields
    (form_id, section_key, field_key, label, field_type, required, options, sort_order,
     help_text, placeholder, sensitivity, profile_field, conditional_logic, export_group, settings)
  select target_form_id, f.section_key, f.field_key, f.label, f.field_type, f.required, f.options, f.sort_order,
    f.help_text, f.placeholder, f.sensitivity, f.profile_field, f.conditional_logic, f.export_group, f.settings
  from jsonb_to_recordset(field_rows) f(
    section_key text, field_key text, label text, field_type text, required boolean, options jsonb, sort_order int,
    help_text text, placeholder text, sensitivity text, profile_field text, conditional_logic jsonb, export_group text, settings jsonb
  )
  on conflict (form_id, field_key) do update set
    section_key = excluded.section_key, label = excluded.label, field_type = excluded.field_type,
    required = excluded.required, options = excluded.options, sort_order = excluded.sort_order,
    help_text = excluded.help_text, placeholder = excluded.placeholder, sensitivity = excluded.sensitivity,
    profile_field = excluded.profile_field, conditional_logic = excluded.conditional_logic,
    export_group = excluded.export_group, settings = excluded.settings;

  delete from audition_form_fields row where row.form_id = target_form_id
    and not exists (select 1 from jsonb_array_elements(field_rows) f where f->>'field_key' = row.field_key);
  delete from audition_form_sections row where row.form_id = target_form_id
    and not exists (select 1 from jsonb_array_elements(section_rows) s where s->>'section_key' = row.section_key);
  update audition_forms set updated_at = now() where id = target_form_id;
end;
$$;

create function app_production_management.copy_audition_form_version(target_project_id uuid, target_form_id uuid)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog, app_production_management
as $$
declare
  source audition_forms%rowtype;
  copy_id uuid;
begin
  if not coalesce(can_manage_auditions(target_project_id), false) then
    raise exception 'You do not have permission to copy this audition form.';
  end if;
  select * into source from audition_forms
    where id = target_form_id and project_id = target_project_id for share;
  if not found then raise exception 'Audition form not found.'; end if;

  insert into audition_forms (project_id, title, description, version, settings, allow_reschedule, allow_cancel, status)
  values (target_project_id, source.title || ' v' || (source.version + 1), source.description, source.version + 1,
          source.settings, source.allow_reschedule, source.allow_cancel, 'draft')
  returning id into copy_id;

  insert into audition_form_sections (form_id, section_key, title, description, section_type, sort_order, settings)
  select copy_id, section_key, title, description, section_type, sort_order, settings
  from audition_form_sections where form_id = source.id;

  insert into audition_form_fields
    (form_id, section_key, field_key, label, field_type, required, options, sort_order,
     help_text, placeholder, sensitivity, profile_field, conditional_logic, export_group, settings)
  select copy_id, section_key, field_key, label, field_type, required, options, sort_order,
     help_text, placeholder, sensitivity, profile_field, conditional_logic, export_group, settings
  from audition_form_fields where form_id = source.id;
  return copy_id;
end;
$$;

revoke all on function app_production_management.save_audition_form_definition(uuid, uuid, timestamptz, jsonb, jsonb) from public, anon;
revoke all on function app_production_management.copy_audition_form_version(uuid, uuid) from public, anon;
grant execute on function app_production_management.save_audition_form_definition(uuid, uuid, timestamptz, jsonb, jsonb) to authenticated;
grant execute on function app_production_management.copy_audition_form_version(uuid, uuid) to authenticated;
notify pgrst, 'reload schema';

commit;
