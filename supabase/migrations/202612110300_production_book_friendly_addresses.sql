begin;
set local lock_timeout = '5s';

alter table app_production_management.projects
  add column production_book_year smallint,
  add column production_book_slug text;

create unique index projects_production_book_address
  on app_production_management.projects(production_book_year,production_book_slug);

create function app_production_management.assign_production_book_address()
returns trigger language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
declare
  address_year smallint;
  base text;
  candidate text;
  suffix integer := 1;
begin
  if tg_op='UPDATE' then
    if old.production_book_slug is not null then
      new.production_book_year := old.production_book_year;
      new.production_book_slug := old.production_book_slug;
      return new;
    end if;
  end if;
  address_year := extract(year from new.created_at at time zone 'America/New_York')::smallint;
  base := trim(both '-' from left(regexp_replace(lower(new.title),'[^a-z0-9]+','-','g'),90));
  if base='' then base := 'production'; end if;
  candidate := base;
  perform pg_advisory_xact_lock(19650217,address_year::integer);
  while exists (
    select 1 from projects
    where production_book_year=address_year and production_book_slug=candidate
  ) loop
    suffix := suffix+1;
    candidate := base || '-' || suffix;
  end loop;
  new.production_book_year := address_year;
  new.production_book_slug := candidate;
  return new;
end $$;
revoke all on function app_production_management.assign_production_book_address() from public,anon,authenticated;

create trigger assign_production_book_address
before insert or update of production_book_year,production_book_slug on app_production_management.projects
for each row execute function app_production_management.assign_production_book_address();

-- Reserve the plain address for the oldest project when titles repeat in the same year.
do $$
declare project_id uuid;
begin
  for project_id in select id from app_production_management.projects order by created_at,id loop
    update app_production_management.projects set production_book_slug=null where id=project_id;
  end loop;
end $$;

alter table app_production_management.projects
  alter column production_book_year set not null,
  alter column production_book_slug set not null;

notify pgrst,'reload schema';
commit;
