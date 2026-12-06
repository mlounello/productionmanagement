-- Run from the repository root in an empty, disposable local PostgreSQL database.
\set ON_ERROR_STOP on
\i scripts/audition-rescheduling-db-test.sql
alter table audition_forms add column project_id uuid,add column status text default 'published';
create table callback_invitations(slot_id uuid,submission_id uuid,status text);
create table audition_calendar_change_reviews(project_id uuid,slot_id uuid,status text,reviewed_at timestamptz,reviewed_by uuid,error_message text);
alter table audition_slots add column google_calendar_event_id text;
\i supabase/migrations/202612060200_retire_audition_blocks.sql
insert into audition_calendar_change_reviews(project_id,slot_id,status) values (u(100),u(123),'pending');
update audition_slots set google_calendar_event_id='old-sunday-event' where id=u(123);
set test.actor='00000000-0000-4000-8000-000000000099';
do $$begin
  begin perform retire_audition_block(u(100),u(105)); raise exception 'Unauthorized removal was allowed';
  exception when others then if sqlerrm not like 'You do not have permission%' then raise; end if; end;
end$$;
set test.actor='00000000-0000-4000-8000-000000000001';
do $$begin
  begin perform retire_audition_block(u(200),u(105)); raise exception 'Cross-project removal was allowed';
  exception when others then if sqlerrm <> 'Audition block not found.' then raise; end if; end;
  begin perform retire_audition_block(u(100),u(106)); raise exception 'Occupied block was removed';
  exception when others then if sqlerrm not like 'Move the remaining%' then raise; end if; end;
  insert into audition_forms(id,project_id) values(u(570),u(100));
  insert into audition_form_fields values(u(570),'acting',jsonb_build_object('session_map',jsonb_build_object(u(105)::text,jsonb_build_array(u(106)))));
  begin perform retire_audition_block(u(100),u(105)); raise exception 'Block referenced by an active form was removed';
  exception when others then if sqlerrm not like 'This block is used in a booking rule%' then raise; end if; end;
  update audition_forms set status='archived' where id=u(570);
  begin perform retire_audition_block(u(100),u(107)); raise exception 'Automatically linked block was removed';
  exception when others then if sqlerrm not like 'Another block automatically reserves%' then raise; end if; end;
  perform retire_audition_block(u(100),u(105));
  perform retire_audition_block(u(100),u(105));
  if not exists(select 1 from audition_sessions where id=u(105) and archived_at is not null and not is_published) then raise exception 'Block not archived'; end if;
  if not exists(select 1 from audition_slots where id=u(123) and status='closed' and google_calendar_event_id='old-sunday-event') then raise exception 'History or cleanup ID lost'; end if;
  if not exists(select 1 from audition_submission_slots where submission_id=u(6) and slot_id=u(124)) then raise exception 'Applicant lost their new booking'; end if;
  if (select count(*) from audit_log where action='audition_block_retired' and entity_id=u(105))<>1 then raise exception 'Retry duplicated the audit'; end if;
  if not exists(select 1 from audition_calendar_change_reviews where slot_id=u(123) and status='stale') then raise exception 'Pending Calendar change was not retired'; end if;
  begin insert into audition_submission_slots values(u(1),u(123),'test'); raise exception 'Someone could rebook a retired slot';
  exception when others then if sqlerrm not like 'This audition block was removed%' then raise; end if; end;
  begin update audition_sessions set is_published=true where id=u(105); raise exception 'Someone could republish a retired block';
  exception when others then if sqlerrm not like 'A removed audition block cannot be edited%' then raise; end if; end;
end$$;
