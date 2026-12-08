begin;
set local lock_timeout = '5s';

-- Internal resolver for the same accepted assignments and call precedence used by My Calls.
create function app_production_management.book_event_call_roster(target_project uuid,target_event uuid)
returns table(person_id uuid,call_at timestamptz,release_at timestamptz)
language sql stable
set search_path=app_production_management,pg_temp as $$
  with assigned as (
    select assignment.person_id,array_agg(role.id) as roles,array_agg(role.role_group) as groups,
      array_agg(role.department) as departments
    from role_assignments assignment
    join project_roles role on role.id=assignment.role_id and role.project_id=assignment.project_id
    where assignment.project_id=target_project and assignment.status='accepted'
    group by assignment.person_id
  ), audiences as (
    select assigned.person_id,audience.id
    from assigned join production_book_audiences audience on audience.project_id=target_project and audience.active
      and (audience.slug='general' or audience.role_groups && assigned.groups or audience.departments && assigned.departments
        or exists(select 1 from production_book_audience_people member
          where member.audience_id=audience.id and member.person_id=assigned.person_id))
  )
  select distinct on (assigned.person_id) assigned.person_id,call.call_at,call.release_at
  from assigned
  join production_event_calls call on call.project_id=target_project and call.calendar_item_id=target_event
    and case call.target_type
      when 'production' then true
      when 'person' then call.target_id=assigned.person_id
      when 'role' then call.target_id=any(assigned.roles)
      when 'role_group' then call.target_key=any(assigned.groups)
      when 'department' then call.target_key=any(assigned.departments)
      when 'audience' then exists(select 1 from audiences
        where audiences.person_id=assigned.person_id and audiences.id=call.target_id)
      else false
    end
  order by assigned.person_id,(call.target_type='person') desc,call.call_at,call.id
$$;
revoke all on function app_production_management.book_event_call_roster(uuid,uuid) from public,anon,authenticated;

create function app_production_management.book_event_sign_in(target_project uuid,target_event uuid)
returns table(person_id uuid,full_name text,status text,is_called boolean,call_at timestamptz)
language sql stable security definer
set search_path=app_production_management,pg_temp as $$
  select attendance.person_id,attendance.full_name,attendance.status,roster.person_id is not null,roster.call_at
  from book_event_attendance(target_project,target_event) attendance
  left join book_event_call_roster(target_project,target_event) roster on roster.person_id=attendance.person_id
  where attendance.currently_assigned
  order by (roster.person_id is not null) desc,roster.call_at,attendance.full_name,attendance.person_id
$$;
revoke all on function app_production_management.book_event_sign_in(uuid,uuid) from public,anon;
grant execute on function app_production_management.book_event_sign_in(uuid,uuid) to authenticated;

create function app_production_management.book_schedule_call_review(target_project uuid,target_event uuid)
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
      select person.id as person_id,person.full_name,call.call_at,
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

create function app_production_management.add_book_person_calls(
  target_project uuid,target_event uuid,person_ids uuid[],report_time timestamptz,release_time timestamptz,call_notes text
) returns integer language plpgsql security definer
set search_path=app_production_management,pg_temp as $$
declare added integer;
begin
  if auth.uid() is null or not has_production_book_permission(target_project,'manage_calls') then
    raise exception 'Call editing permission required' using errcode='42501';
  end if;
  if coalesce(cardinality(person_ids),0) not between 1 and 100 or array_position(person_ids,null) is not null
    or report_time is null or release_time<report_time or coalesce(char_length(call_notes),0)>1000 then
    raise exception 'Choose up to 100 participants and valid call times';
  end if;
  perform 1 from calendar_items event join projects project on project.id=event.project_id
  where event.id=target_event and event.project_id=target_project and project.production_book_enabled and event.status<>'cancelled'
  for update of event;
  if not found then raise exception 'Choose a current event from this production'; end if;
  if exists(select 1 from unnest(person_ids) as selected(person_id)
    where not exists(select 1 from role_assignments assignment where assignment.project_id=target_project
      and assignment.person_id=selected.person_id and assignment.status='accepted')) then
    raise exception 'Every selected participant must have an accepted assignment in this production';
  end if;

  insert into production_event_calls(project_id,calendar_item_id,target_type,target_id,call_at,release_at,notes,created_by)
  select distinct target_project,target_event,'person',selected.person_id,report_time,release_time,coalesce(call_notes,''),auth.uid()
  from unnest(person_ids) selected(person_id)
  where not exists(select 1 from production_event_calls call
    where call.project_id=target_project and call.calendar_item_id=target_event and call.target_type='person'
      and call.target_id=selected.person_id and call.call_at=report_time
      and call.release_at is not distinct from release_time and call.notes=coalesce(call_notes,''));
  get diagnostics added=row_count;
  return added;
end $$;
revoke all on function app_production_management.add_book_person_calls(uuid,uuid,uuid[],timestamptz,timestamptz,text) from public,anon;
grant execute on function app_production_management.add_book_person_calls(uuid,uuid,uuid[],timestamptz,timestamptz,text) to authenticated;

create function app_production_management.book_schedule_call_filter(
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
      select distinct person.id,person.full_name from assigned join people person on person.id=assigned.person_id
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
