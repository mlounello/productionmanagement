begin;
set local lock_timeout = '5s';

alter table app_production_management.projects
  alter column production_book_enabled set default true;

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
    (new.id,'stage-management','Stage Management',array['stage_management'],20),
    (new.id,'production-team','Production Team',array['production_team','crew','designer','department_head','staff'],30),
    (new.id,'creative-team','Creative Team',array['creative_team','directorial_team'],40),
    (new.id,'administration','Administration',array['administrative'],50)
  on conflict(project_id,slug) do nothing;
  return new;
end $$;

create trigger seed_production_book_on_project_insert
after insert on app_production_management.projects
for each row execute function app_production_management.seed_production_book_audiences();

notify pgrst,'reload schema';
commit;
