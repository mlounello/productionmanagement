begin;

alter table app_production_management.project_roles
  add column public_description text not null default ''
    check (char_length(public_description) <= 2500);

-- Snapshot the student-facing description when an offer is first prepared.
-- Editing a role must never rewrite an existing offer or signed agreement.
create function app_production_management.snapshot_casting_role_description()
returns trigger language plpgsql set search_path = '' as $$
declare
  description text;
begin
  select r.public_description into description
  from app_production_management.casting_drafts d
  join app_production_management.project_roles r
    on r.id = d.role_id and r.project_id = d.project_id
  where d.id = new.draft_id and d.project_id = new.project_id;

  if coalesce(description, '') <> '' then
    new.snapshot := new.snapshot || jsonb_build_object('role_description', description);
  end if;
  return new;
end;
$$;

revoke all on function app_production_management.snapshot_casting_role_description() from public;

create trigger snapshot_casting_role_description
before insert on app_production_management.casting_offers
for each row execute function app_production_management.snapshot_casting_role_description();

commit;
