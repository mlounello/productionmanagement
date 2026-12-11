begin;
set local lock_timeout = '5s';

alter table app_production_management.people
  add column display_first_name text not null default '',
  add column display_last_name text not null default '',
  add column display_name_confirmed_at timestamptz,
  add column display_name text generated always as (
    case when display_name_confirmed_at is not null then
      btrim(display_first_name || ' ' || display_last_name)
    else '' end
  ) stored,
  add constraint people_confirmed_display_name_valid check (
    char_length(display_first_name)<=80 and char_length(display_last_name)<=80
    and (display_name_confirmed_at is null or btrim(display_first_name)<>'')
  );

create function app_production_management.protect_production_display_name()
returns trigger language plpgsql set search_path=app_production_management,pg_temp as $$
begin
  if current_user in ('anon','authenticated','service_role') then
    if tg_op='INSERT' then
      if new.display_name_confirmed_at is not null or new.display_first_name<>'' or new.display_last_name<>'' then
        raise exception 'Confirm your production display name through your profile or agreement.' using errcode='42501';
      end if;
    elsif row(new.display_first_name,new.display_last_name,new.display_name_confirmed_at)
         is distinct from row(old.display_first_name,old.display_last_name,old.display_name_confirmed_at) then
      raise exception 'Confirm your production display name through your profile or agreement.' using errcode='42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function app_production_management.protect_production_display_name() from public,anon,authenticated;
create trigger protect_production_display_name
before insert or update of display_first_name,display_last_name,display_name_confirmed_at
on app_production_management.people for each row execute function app_production_management.protect_production_display_name();

create function app_production_management.confirm_my_production_name(
  target_person uuid, first_given text, last_given text
)
returns void language plpgsql security definer set search_path=app_production_management,pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in to confirm your name.' using errcode='42501'; end if;
  update people set display_first_name=btrim(coalesce(first_given,'')),
    display_last_name=btrim(coalesce(last_given,'')),display_name_confirmed_at=now()
  where id=target_person and auth_user_id=auth.uid();
  if not found then raise exception 'Your person profile is not connected.' using errcode='42501'; end if;
end $$;
revoke all on function app_production_management.confirm_my_production_name(uuid,text,text) from public,anon;
grant execute on function app_production_management.confirm_my_production_name(uuid,text,text) to authenticated;

create function app_production_management.confirm_name_from_agreement()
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
    display_last_name=btrim(coalesce(chosen->>'last','')),display_name_confirmed_at=now()
  where id=participant;
  if not found then raise exception 'The participant profile could not be found.'; end if;
  return new;
end $$;
revoke all on function app_production_management.confirm_name_from_agreement() from public,anon,authenticated;
create trigger confirm_name_on_role_agreement
after update of status on app_production_management.role_acceptance_requests
for each row execute function app_production_management.confirm_name_from_agreement();
create trigger confirm_name_on_casting_offer
after update of status on app_production_management.casting_offers
for each row execute function app_production_management.confirm_name_from_agreement();

create function app_production_management.update_my_profile_contact(
  new_pronouns text, new_vendor_number text, new_phone text, new_publicity_bio text
)
returns uuid language plpgsql security definer set search_path=app_production_management,pg_temp as $$
declare profile people%rowtype;
begin
  if auth.uid() is null then raise exception 'You must be signed in.'; end if;
  select * into profile from people where auth_user_id=auth.uid() limit 1 for update;
  if not found then raise exception 'Your person profile is not connected.'; end if;
  return update_my_person_profile(profile.full_name,profile.first_name,profile.middle_name,profile.last_name,
    profile.preferred_name,new_pronouns,new_vendor_number,new_phone,new_publicity_bio);
end $$;
revoke all on function app_production_management.update_my_profile_contact(text,text,text,text) from public,anon;
grant execute on function app_production_management.update_my_profile_contact(text,text,text,text) to authenticated;

notify pgrst,'reload schema';
commit;
