begin;
set local lock_timeout = '5s';

create or replace function app_production_management.book_event_attendance(target_project uuid,target_event uuid)
returns table(person_id uuid,full_name text,status text,currently_assigned boolean)
language plpgsql stable security definer
set search_path=app_production_management,pg_temp as $$
begin
  if auth.uid() is null or not has_production_book_permission(target_project,'manage_reports')
    or not exists(select 1 from calendar_items event where event.id=target_event and event.project_id=target_project) then
    raise exception 'Stage management permission for this event is required' using errcode='42501';
  end if;
  return query
    with roster as (
      select distinct assignment.person_id
      from role_assignments assignment where assignment.project_id=target_project and assignment.status='accepted'
    ), marks as (
      select mark.person_id,mark.status from production_attendance mark
      where mark.project_id=target_project and mark.calendar_item_id=target_event
    )
    select person.id,coalesce(nullif(person.display_name,''),'Name pending · ' || right(person.id::text,6)),marks.status,roster.person_id is not null
    from roster full join marks on roster.person_id=marks.person_id
    join people person on person.id=coalesce(roster.person_id,marks.person_id)
    order by coalesce(nullif(person.display_name,''),'Name pending · ' || right(person.id::text,6)),person.id;
end $$;
revoke all on function app_production_management.book_event_attendance(uuid,uuid) from public,anon;
grant execute on function app_production_management.book_event_attendance(uuid,uuid) to authenticated;

create or replace function app_production_management.book_schedule_call_review(target_project uuid,target_event uuid)
returns jsonb language plpgsql stable security definer
set search_path=app_production_management,pg_temp as $$
declare planned calendar_items%rowtype;
begin
  if auth.uid() is null or not has_production_book_permission(target_project,'manage_schedule') then
    raise exception 'Schedule permission required' using errcode='42501';
  end if;
  select event.* into planned from calendar_items event
  join production_schedule_details detail on detail.calendar_item_id=event.id and detail.project_id=event.project_id
  where event.project_id=target_project and event.id=target_event and event.starts_at is not null
    and event.status<>'cancelled' and detail.publication_status in ('draft','published');
  if not found then raise exception 'Select a current schedule event in this production'; end if;

  return (
    with roster as materialized (
      select person.id as person_id,coalesce(nullif(person.display_name,''),'Name pending · ' || right(person.id::text,6)) as full_name,call.call_at,
        greatest(call.call_at + interval '1 microsecond',coalesce(call.release_at,planned.ends_at)) as ends_at
      from book_event_call_roster(target_project,target_event) call join people person on person.id=call.person_id
    ), candidates as (
      select event.id,event.title,event.ends_at
      from calendar_items event join production_schedule_details detail
        on detail.calendar_item_id=event.id and detail.project_id=event.project_id
      where event.project_id=target_project and event.id<>target_event and event.status<>'cancelled'
        and detail.publication_status in ('draft','published')
        and exists(select 1 from production_event_calls call where call.project_id=target_project and call.calendar_item_id=event.id
          and call.call_at<(select max(roster.ends_at) from roster)
          and greatest(call.call_at + interval '1 microsecond',coalesce(call.release_at,event.ends_at))>(select min(roster.call_at) from roster))
    ), competing_calls as (
      select roster.person_id,other.id as event_id,other.title,competing.call_at
      from candidates other cross join lateral book_event_call_roster(target_project,other.id) competing
      join roster on roster.person_id=competing.person_id
      where competing.call_at<roster.ends_at
        and greatest(competing.call_at+interval '1 microsecond',coalesce(competing.release_at,other.ends_at))>roster.call_at
    ), latest as (
      select distinct on (response.person_id) response.person_id,response.windows_snapshot,response.responses,response.one_off_conflicts
      from rehearsal_conflict_responses response join roster on roster.person_id=response.person_id
      where response.project_id=target_project and (response.source_type<>'casting_offer' or exists(
        select 1 from casting_offers offer where offer.id=response.source_id and offer.project_id=target_project and offer.status<>'superseded'
      ))
      order by response.person_id,response.submitted_at desc,response.id desc
    ), availability as (
      select latest.person_id,
        (select coalesce(jsonb_agg(jsonb_build_object('id',entry->'id','recurrence_type',entry->'recurrence_type',
          'day_of_week',entry->'day_of_week','event_date',entry->'event_date','starts_at',entry->'starts_at','ends_at',entry->'ends_at')),'[]')
          from jsonb_array_elements(latest.windows_snapshot) entry) as windows,
        (select coalesce(jsonb_agg(jsonb_build_object('window_id',entry->'window_id','availability',entry->'availability',
          'unavailable',(select coalesce(jsonb_agg(jsonb_build_object('starts_at',slot->'starts_at','ends_at',slot->'ends_at')),'[]')
            from jsonb_array_elements(case when jsonb_typeof(entry->'unavailable')='array' then entry->'unavailable' else '[]' end) slot))),'[]')
          from jsonb_array_elements(latest.responses) entry) as answers,
        (select coalesce(jsonb_agg(jsonb_build_object('window_id',entry->'window_id','availability',entry->'availability',
          'occurrence_date',entry->'occurrence_date','unavailable',
          (select coalesce(jsonb_agg(jsonb_build_object('starts_at',slot->'starts_at','ends_at',slot->'ends_at')),'[]')
            from jsonb_array_elements(case when jsonb_typeof(entry->'unavailable')='array' then entry->'unavailable' else '[]' end) slot))),'[]')
          from jsonb_array_elements(latest.one_off_conflicts) entry) as one_off
      from latest
    )
    select jsonb_build_object(
      'roster',(select coalesce(jsonb_agg(to_jsonb(roster) order by roster.call_at,roster.full_name),'[]') from roster),
      'overlaps',(select coalesce(jsonb_agg(to_jsonb(competing_calls) order by competing_calls.call_at,competing_calls.event_id),'[]') from competing_calls),
      'availability',(select coalesce(jsonb_agg(to_jsonb(availability)),'[]') from availability),
      'calendar',(select jsonb_build_object('starts_on',calendar.starts_on,'ends_on',calendar.ends_on,'excluded_dates',calendar.excluded_dates)
        from project_conflict_calendars calendar where calendar.project_id=target_project)
    )
  );
end $$;
revoke all on function app_production_management.book_schedule_call_review(uuid,uuid) from public,anon;
grant execute on function app_production_management.book_schedule_call_review(uuid,uuid) to authenticated;

create or replace function app_production_management.book_schedule_call_filter(
  target_project uuid,event_ids uuid[],participant uuid,requested_department text
) returns jsonb language plpgsql stable security definer
set search_path=app_production_management,pg_temp as $$
begin
  if auth.uid() is null or not has_production_book_permission(target_project,'manage_schedule') then
    raise exception 'Schedule permission required' using errcode='42501';
  end if;
  if coalesce(cardinality(event_ids),0)>1000 then raise exception 'Select a smaller schedule range'; end if;
  return (
    with assigned as (
      select distinct assignment.person_id,role.department
      from role_assignments assignment join project_roles role on role.id=assignment.role_id and role.project_id=assignment.project_id
      where assignment.project_id=target_project and assignment.status='accepted'
    ), crew as (
      select distinct person.id,coalesce(nullif(person.display_name,''),'Name pending · ' || right(person.id::text,6)) as full_name from assigned join people person on person.id=assigned.person_id
    ), departments as (
      select distinct department from assigned where department<>''
    ), matched as (
      select event.id from calendar_items event where event.project_id=target_project and event.id=any(event_ids)
        and ((participant is null and requested_department is null) or exists(
          select 1 from book_event_call_roster(target_project,event.id) call
          join assigned on assigned.person_id=call.person_id
          where (participant is null or call.person_id=participant)
            and (requested_department is null or assigned.department=requested_department)
        ))
    )
    select jsonb_build_object(
      'people',(select coalesce(jsonb_agg(to_jsonb(crew) order by crew.full_name,crew.id),'[]') from crew),
      'departments',(select coalesce(jsonb_agg(department order by department),'[]') from departments),
      'event_ids',(select coalesce(jsonb_agg(id),'[]') from matched)
    )
  );
end $$;
revoke all on function app_production_management.book_schedule_call_filter(uuid,uuid[],uuid,text) from public,anon;
grant execute on function app_production_management.book_schedule_call_filter(uuid,uuid[],uuid,text) to authenticated;

notify pgrst,'reload schema';
commit;
