begin;
set local lock_timeout = '5s';

alter table app_production_management.people
  add column display_name_staff_entered boolean not null default false;

create or replace function app_production_management.protect_production_display_name()
returns trigger language plpgsql set search_path=app_production_management,pg_temp as $$
begin
  if current_user in ('anon','authenticated','service_role') then
    if tg_op='INSERT' then
      if new.display_name_staff_entered or new.display_name_confirmed_at is not null or new.display_first_name<>'' or new.display_last_name<>'' then
        raise exception 'Confirm your production display name through your profile or agreement.' using errcode='42501';
      end if;
    elsif row(new.display_first_name,new.display_last_name,new.display_name_confirmed_at,new.display_name_staff_entered)
         is distinct from row(old.display_first_name,old.display_last_name,old.display_name_confirmed_at,old.display_name_staff_entered) then
      raise exception 'Confirm your production display name through your profile or agreement.' using errcode='42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function app_production_management.protect_production_display_name() from public,anon,authenticated;
create or replace trigger protect_production_display_name
before insert or update of display_first_name,display_last_name,display_name_confirmed_at,display_name_staff_entered
on app_production_management.people for each row execute function app_production_management.protect_production_display_name();

create or replace function app_production_management.confirm_my_production_name(
  target_person uuid, first_given text, last_given text
)
returns void language plpgsql security definer set search_path=app_production_management,pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in to confirm your name.' using errcode='42501'; end if;
  update people set display_first_name=btrim(coalesce(first_given,'')),
    display_last_name=btrim(coalesce(last_given,'')),display_name_confirmed_at=now(),display_name_staff_entered=false
  where id=target_person and auth_user_id=auth.uid();
  if not found then raise exception 'Your person profile is not connected.' using errcode='42501'; end if;
end $$;
revoke all on function app_production_management.confirm_my_production_name(uuid,text,text) from public,anon;
grant execute on function app_production_management.confirm_my_production_name(uuid,text,text) to authenticated;

create or replace function app_production_management.confirm_name_from_agreement()
returns trigger language plpgsql security definer set search_path=app_production_management,pg_temp as $$
declare
  participant uuid;
  chosen jsonb := new.answers->'confirmed_display_name';
begin
  if old.status='accepted' or new.status<>'accepted' or chosen is null then return new; end if;
  if current_setting('role',true) in ('authenticated','anon') then
    raise exception 'Only the participant agreement can confirm a production name.' using errcode='42501';
  end if;
  if tg_table_name='casting_offers' then
    select person_id into participant from casting_drafts where id=new.draft_id and project_id=new.project_id;
  else
    participant := new.person_id;
  end if;
  update people set display_first_name=btrim(coalesce(chosen->>'first','')),
    display_last_name=btrim(coalesce(chosen->>'last','')),display_name_confirmed_at=now(),display_name_staff_entered=false
  where id=participant;
  if not found then raise exception 'The participant profile could not be found.'; end if;
  return new;
end $$;
revoke all on function app_production_management.confirm_name_from_agreement() from public,anon,authenticated;
create function app_production_management.staff_set_production_name(
  target_project uuid, target_person uuid, first_given text, last_given text, expected_version timestamptz
)
returns void language plpgsql security definer set search_path=app_production_management,pg_temp as $$
declare actor uuid := auth.uid();
begin
  if actor is null or not coalesce(has_production_book_permission(target_project,'manage_book'),false) then
    raise exception 'Production Book management permission is required.' using errcode='42501';
  end if;

  perform 1 from role_assignments assignment
  join projects project on project.id=assignment.project_id and project.production_book_enabled
  where assignment.project_id=target_project and assignment.person_id=target_person and assignment.status='accepted'
  limit 1 for share of assignment;
  if not found then
    raise exception 'Choose someone with an accepted assignment in this production.' using errcode='42501';
  end if;

  update people set display_first_name=btrim(coalesce(first_given,'')),
    display_last_name=btrim(coalesce(last_given,'')),
    display_name_confirmed_at=clock_timestamp(),display_name_staff_entered=true
  where id=target_person
    and display_name_confirmed_at is not distinct from expected_version
    and (display_name_confirmed_at is null or display_name_staff_entered);
  if not found then
    raise exception 'This name has changed or the participant has confirmed it. Refresh the face sheet.' using errcode='40001';
  end if;

  insert into audit_log(entity_type,entity_id,action,changed_by,after_value)
  values('production_display_name',target_person,'staff_set',actor,jsonb_build_object('project_id',target_project));
end $$;
revoke all on function app_production_management.staff_set_production_name(uuid,uuid,text,text,timestamptz) from public,anon;
grant execute on function app_production_management.staff_set_production_name(uuid,uuid,text,text,timestamptz) to authenticated;

notify pgrst,'reload schema';
commit;
