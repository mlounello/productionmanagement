begin;

alter table app_production_management.project_publicity_submissions
  add column playbill_bio_baseline text,
  add column playbill_headshot_baseline text,
  add column playbill_bio_baseline_person_id uuid,
  add column playbill_review_reason text not null default '',
  add column playbill_bio_checked_at timestamptz;

create index project_publicity_playbill_check_order
  on app_production_management.project_publicity_submissions(playbill_bio_checked_at nulls first,id) where bio_required;

create function app_production_management.cancel_stale_publicity_reminders(target_submission_id uuid, target_project_id uuid)
returns void language sql security definer set search_path=app_production_management,pg_temp as $$
  update outbound_email_jobs set status='cancelled',last_error='Publicity approval was reconciled or placed on hold before sending.',updated_at=now()
  where project_id=target_project_id and status='queued' and (
    idempotency_key like 'pm-publicity-'||target_submission_id::text||'-%'
    or idempotency_key like 'publicity-approval-request-'||target_submission_id::text||'-%'
    or idempotency_key like 'publicity-reminder-'||target_submission_id::text||'-%');
$$;
revoke all on function app_production_management.cancel_stale_publicity_reminders(uuid,uuid) from public,anon,authenticated,service_role;

-- The approval pointer is not identity. Verify the pre-existing project/show
-- and person/Playbill-person links independently, including the program.
create function app_production_management.resolve_publicity_playbill_pair(target_submission_id uuid)
returns jsonb language plpgsql stable security definer
set search_path=app_production_management,app_playbill,pg_temp as $$
declare
  s app_production_management.project_publicity_submissions;
  sh app_playbill.shows;
  pb app_playbill.people;
  ids text[];
begin
  select * into s from app_production_management.project_publicity_submissions where id=target_submission_id;
  if not found then return jsonb_build_object('state','missing'); end if;
  if not s.bio_required then return jsonb_build_object('state','not_required'); end if;
  if not exists(select 1 from app_production_management.projects p where p.id=s.project_id
    and p.status not in ('completed','archived') and not p.operations_suspended) then
    return jsonb_build_object('state','inactive'); end if;
  select array_agg(distinct external_id) into ids from app_production_management.external_links
    where local_entity_type='project' and local_entity_id=s.project_id and external_app='playbill'
      and external_schema='app_playbill' and external_table='shows';
  if ids is null then return jsonb_build_object('state','unlinked'); end if;
  if cardinality(ids)<>1 then return jsonb_build_object('state','review','reason','More than one Playbill show is linked to this project.'); end if;
  select * into sh from app_playbill.shows where id::text=ids[1];
  if not found then return jsonb_build_object('state','review','reason','The linked Playbill show could not be found.'); end if;
  select array_agg(distinct external_id) into ids from app_production_management.external_links
    where local_entity_type='person' and local_entity_id=s.person_id and external_app='playbill'
      and external_schema='app_playbill' and external_table='people' and metadata->>'show_id'=sh.id::text;
  if ids is null then return jsonb_build_object('state','missing_person_link','show_id',sh.id,
    'reason','This production has a linked Playbill show, but this person has not been linked. Verify the assignment before sending a reminder.'); end if;
  if cardinality(ids)<>1 then return jsonb_build_object('state','review','reason','More than one Playbill person is linked on this show.'); end if;
  select * into pb from app_playbill.people where id::text=ids[1];
  if not found or sh.program_id is null or pb.program_id is distinct from sh.program_id then
    return jsonb_build_object('state','review','reason','The linked Playbill person is missing or belongs to a different program.'); end if;
  if (pb.production_management_person_id is not null and pb.production_management_person_id<>s.person_id)
    or (pb.production_management_approval_id is not null and pb.production_management_approval_id<>s.id)
    or exists(select 1 from app_production_management.external_links l
      join app_production_management.external_links sl on sl.external_id=l.metadata->>'show_id'
        and sl.external_app='playbill' and sl.external_schema='app_playbill' and sl.external_table='shows' and sl.local_entity_type='project'
      join app_production_management.project_publicity_submissions other on other.project_id=sl.local_entity_id and other.person_id=l.local_entity_id
      where l.external_app='playbill' and l.external_schema='app_playbill' and l.external_table='people'
        and l.local_entity_type='person' and l.external_id=pb.id::text and other.id<>s.id)
  then return jsonb_build_object('state','review','reason','The Playbill person is linked to another Production Management record.'); end if;
  return jsonb_build_object('state','linked','show_id',sh.id,'person_id',pb.id);
end $$;
revoke all on function app_production_management.resolve_publicity_playbill_pair(uuid) from public,anon,authenticated,service_role;

-- All automatic and manual checks use the same conflict rules. Lock the
-- Playbill row before the Production Management row, including on outbound.
create function app_production_management.reconcile_playbill_bio(target_submission_id uuid, include_comparison boolean default false, allow_link_repair boolean default false)
returns jsonb language plpgsql security definer
set search_path=app_production_management,app_playbill,pg_temp as $$
declare
  pair jsonb;
  s app_production_management.project_publicity_submissions;
  sh app_playbill.shows;
  pb app_playbill.people;
  baseline text;
  remote_bio text;
  remote_status text;
  next_status text;
  next_sync text;
  reason text := '';
  outcome text;
  comparison jsonb := '{}'::jsonb;
  had_link boolean;
  remote_final boolean;
  photo text;
  shared_photo text;
begin
  pair:=app_production_management.resolve_publicity_playbill_pair(target_submission_id);
  if pair->>'state'<>'linked' then
    if pair->>'state'='review' then
      update app_production_management.project_publicity_submissions set playbill_review_reason=pair->>'reason'
        where id=target_submission_id and playbill_review_reason is distinct from pair->>'reason';
      if found then
        perform app_production_management.cancel_stale_publicity_reminders(target.id,target.project_id)
          from app_production_management.project_publicity_submissions target where target.id=target_submission_id;
      end if;
    elsif pair->>'state'='unlinked' then
      update app_production_management.project_publicity_submissions set playbill_review_reason=''
        where id=target_submission_id and playbill_review_reason<>'';
    end if;
    return pair;
  end if;
  select * into sh from app_playbill.shows where id=(pair->>'show_id')::uuid for share;
  select * into pb from app_playbill.people where id=(pair->>'person_id')::uuid for update;
  perform 1 from app_production_management.projects p join app_production_management.project_publicity_submissions target on target.project_id=p.id
    where target.id=target_submission_id and p.status not in ('completed','archived') and not p.operations_suspended for share of p;
  if not found then return jsonb_build_object('state','inactive'); end if;
  select * into s from app_production_management.project_publicity_submissions where id=target_submission_id for update;
  if pair is distinct from app_production_management.resolve_publicity_playbill_pair(target_submission_id) then
    return jsonb_build_object('state','review','reason','The publicity link changed during the check. Try again.');
  end if;
  if include_comparison then comparison:=jsonb_build_object('playbill_bio',coalesce(pb.bio,''),'playbill_status',pb.submission_status); end if;
  baseline:=case when s.playbill_bio_baseline_person_id=pb.id then s.playbill_bio_baseline else null end;
  remote_bio:=coalesce(pb.bio,'');
  remote_status:=pb.submission_status;
  remote_final:=remote_status in ('approved','locked') or coalesce(sh.is_published,false) or sh.status::text<>'draft';
  had_link:=coalesce(pb.production_management_approval_id=s.id,false);

  if remote_status is null or remote_status not in ('pending','draft','submitted','returned','approved','locked') then
    reason:='Playbill reported an unrecognized bio status. Review both copies.';
  elsif btrim(remote_bio)='' and (remote_status in ('approved','locked') or nullif(btrim(baseline),'') is not null) then
    reason:='The linked Playbill bio is empty after approval or after a previous sync. Both records were kept.';
  elsif btrim(remote_bio)='' then
    outcome:='ready';
  elsif s.bio=remote_bio then
    outcome:='matched';
  elsif (baseline is not null and s.bio=baseline) or (baseline is null and btrim(s.bio)='') then
    outcome:='imported';
  elsif baseline is not null and remote_bio=baseline and not remote_final then
    outcome:='ready'; -- Only the local copy changed; normal person approval still applies.
  else
    reason:='Production Management and Playbill have different bios. Both copies were kept; review them before sending.';
  end if;
  if reason='' and (outcome='ready' or (outcome='matched' and remote_status in ('pending','draft')))
    and btrim(coalesce(pb.headshot_url,''))<>'' and btrim(s.headshot_url)<>'' and s.headshot_url<>pb.headshot_url
    and (s.playbill_bio_baseline_person_id is distinct from pb.id or s.playbill_headshot_baseline is distinct from pb.headshot_url) then
    reason:='The Playbill and Production Management headshots differ. Review them before sending this bio.';
  end if;
  if reason<>'' then
    update app_production_management.project_publicity_submissions set playbill_review_reason=reason
      where id=s.id and playbill_review_reason is distinct from reason;
    if found then perform app_production_management.cancel_stale_publicity_reminders(s.id,s.project_id); end if;
    return jsonb_build_object('state','review','reason',reason)||comparison;
  end if;
  if outcome='ready' then
    update app_production_management.project_publicity_submissions set playbill_review_reason=''
      where id=s.id and playbill_review_reason<>'';
    return jsonb_build_object('state','ready','playbill_status',remote_status)||comparison;
  end if;

  -- Metadata-only repair must not copy a different headshot or change what
  -- Playbill displays. For an actual inbound edit, fill a missing photo only.
  shared_photo:=case when s.playbill_bio_baseline_person_id=pb.id then s.playbill_headshot_baseline else null end;
  photo:=case when (outcome='imported' and btrim(s.headshot_url)='')
      or (shared_photo is not null and s.headshot_url=shared_photo and btrim(coalesce(pb.headshot_url,''))<>'')
    then coalesce(pb.headshot_url,'') else s.headshot_url end;
  next_status:=case
    when remote_status in ('approved','locked') then 'approved'
    when remote_status='submitted' then 'person_approved'
    when remote_status='returned' then 'changes_requested'
    when outcome='imported' or s.playbill_submission_status in ('submitted','approved','locked','returned') then 'draft'
    else s.status end;
  next_sync:=case
    when remote_status in ('pending','draft') and next_status in ('person_approved','approved') then 'pending'
    else 'synced' end;
  if photo=coalesce(pb.headshot_url,'') then shared_photo:=photo; end if;
  update app_production_management.project_publicity_submissions set
    bio=remote_bio, headshot_url=photo, status=next_status,
    playbill_submission_status=remote_status,
    playbill_bio_baseline=remote_bio, playbill_bio_baseline_person_id=pb.id, playbill_review_reason='',
    playbill_headshot_baseline=shared_photo, playbill_sync_status=next_sync,
    playbill_sync_error='',
    person_approved_at=case when next_status in ('person_approved','approved') then person_approved_at else null end,
    person_approved_by=case when next_status in ('person_approved','approved') then person_approved_by else null end,
    editorial_approved_at=case when remote_status in ('approved','locked') then coalesce(editorial_approved_at,now()) else null end,
    editorial_approved_by=case when remote_status in ('approved','locked') then editorial_approved_by else null end,
    playbill_locked_at=case when remote_status='locked' then coalesce(playbill_locked_at,now()) else null end,
    playbill_last_reconciled_at=now()
  where id=s.id and (bio is distinct from remote_bio or headshot_url is distinct from photo or status is distinct from next_status
    or playbill_submission_status is distinct from remote_status or playbill_bio_baseline is distinct from remote_bio
    or playbill_bio_baseline_person_id is distinct from pb.id or playbill_review_reason<>''
    or playbill_headshot_baseline is distinct from shared_photo
    or playbill_sync_status is distinct from next_sync or playbill_sync_error<>'');
  if remote_status in ('approved','locked','submitted') and (s.status not in ('approved','person_approved')
    or (remote_status='locked' and s.playbill_submission_status<>'locked')) then
    perform app_production_management.cancel_stale_publicity_reminders(s.id,s.project_id);
  end if;
  if allow_link_repair and not had_link and sh.status::text='draft' and not sh.is_published and remote_status<>'locked' then
    update app_playbill.people set production_management_approval_id=s.id
      where id=pb.id and production_management_approval_id is null;
  end if;
  return jsonb_build_object('state',outcome,'playbill_status',remote_status,'production_status',next_status)||comparison;
end $$;
revoke all on function app_production_management.reconcile_playbill_bio(uuid,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function app_production_management.reconcile_playbill_bio(uuid,boolean,boolean) to service_role;

-- The existing AFTER trigger now finds the production record even when the
-- approval pointer is missing. Ignore our metadata-only repair and outbound
-- writes (the latter commit their baseline in the same transaction).
create or replace function app_production_management.receive_playbill_publicity_change()
returns trigger language plpgsql security definer
set search_path=app_production_management,app_playbill,pg_temp as $$
declare candidate uuid;
begin
  if current_setting('app_production_management.publicity_push',true)=new.id::text then return new; end if;
  if tg_op='UPDATE' and new.bio is not distinct from old.bio
    and new.headshot_url is not distinct from old.headshot_url and new.submission_status is not distinct from old.submission_status then
    return new;
  end if;
  for candidate in
    select distinct s.id from app_production_management.external_links pl
    join app_production_management.external_links sl on sl.external_id=pl.metadata->>'show_id'
      and sl.external_app='playbill' and sl.external_schema='app_playbill' and sl.external_table='shows' and sl.local_entity_type='project'
    join app_production_management.project_publicity_submissions s on s.project_id=sl.local_entity_id and s.person_id=pl.local_entity_id
    where pl.external_app='playbill' and pl.external_schema='app_playbill' and pl.external_table='people'
      and pl.local_entity_type='person' and pl.external_id=new.id::text
    order by s.id
  loop
    begin
      perform app_production_management.reconcile_playbill_bio(candidate,false);
    exception when others then
      -- Do not roll back a valid Playbill save because its mirror is briefly
      -- unavailable. The scheduled pass rechecks the committed source copy.
      raise log 'Playbill bio mirror deferred (%).', sqlstate;
    end;
  end loop;
  return new;
end $$;

-- Retain the existing show locks, request updates, and audit trail. The old
-- writer is private and only reachable after this transaction's comparison.
alter function app_production_management.push_publicity_to_playbill(uuid) rename to push_publicity_to_playbill_after_bio_check;
revoke all on function app_production_management.push_publicity_to_playbill_after_bio_check(uuid) from public,anon,authenticated,service_role;
create function app_production_management.push_publicity_to_playbill(target_submission_id uuid)
returns jsonb language plpgsql security definer
set search_path=app_production_management,app_playbill,pg_temp as $$
declare
  pair jsonb;
  check_result jsonb;
  result jsonb;
  previous_setting text;
  s app_production_management.project_publicity_submissions;
  sh app_playbill.shows;
  pb app_playbill.people;
begin
  check_result:=app_production_management.reconcile_playbill_bio(target_submission_id,false,true);
  if check_result->>'state' not in ('matched','imported','ready') then return check_result; end if;
  pair:=app_production_management.resolve_publicity_playbill_pair(target_submission_id);
  if pair->>'state'<>'linked' then return pair; end if;
  select * into s from app_production_management.project_publicity_submissions where id=target_submission_id;
  select * into sh from app_playbill.shows where id=(pair->>'show_id')::uuid;
  select * into pb from app_playbill.people where id=(pair->>'person_id')::uuid;
  if check_result->>'state'='imported' or (check_result->>'state'='matched' and check_result->>'playbill_status' not in ('pending','draft')) then
    -- An ordinary local headshot update on a known shared photo may still
    -- travel without putting an already approved bio back into Submitted.
    if check_result->>'state'='matched' and s.status in ('person_approved','approved') and sh.status::text='draft' and not sh.is_published
      and pb.submission_status<>'locked' and btrim(s.headshot_url)<>'' and s.headshot_url is distinct from coalesce(pb.headshot_url,'')
      and (btrim(coalesce(pb.headshot_url,''))='' or s.playbill_headshot_baseline=pb.headshot_url) then
      update app_playbill.people set headshot_url=s.headshot_url where id=pb.id;
      update app_production_management.project_publicity_submissions set playbill_headshot_baseline=s.headshot_url where id=s.id;
    end if;
    return check_result;
  end if;
  if btrim(coalesce(pb.headshot_url,''))<>'' and s.headshot_url is distinct from pb.headshot_url
    and (btrim(s.headshot_url)='' or s.playbill_bio_baseline_person_id is distinct from pb.id
      or s.playbill_headshot_baseline is distinct from pb.headshot_url) then
    -- The bio may still be sent. Keep the remote photo rather than clearing or
    -- overwriting an independently saved one.
    update app_production_management.project_publicity_submissions set headshot_url=pb.headshot_url
      where id=s.id and btrim(headshot_url)='';
    if btrim(s.headshot_url)<>'' then
      update app_production_management.project_publicity_submissions set
        playbill_review_reason='The Playbill and Production Management headshots differ. Review them before sending this bio.'
        where id=s.id;
      return jsonb_build_object('state','review','reason','The Playbill and Production Management headshots differ. Review them before sending this bio.');
    end if;
  end if;
  previous_setting:=current_setting('app_production_management.publicity_push',true);
  perform set_config('app_production_management.publicity_push',pair->>'person_id',true);
  result:=app_production_management.push_publicity_to_playbill_after_bio_check(target_submission_id);
  perform set_config('app_production_management.publicity_push',coalesce(previous_setting,''),true);
  update app_production_management.project_publicity_submissions set
    playbill_bio_baseline=bio, playbill_headshot_baseline=headshot_url,
    playbill_bio_baseline_person_id=(pair->>'person_id')::uuid, playbill_review_reason=''
  where id=target_submission_id;
  return result||jsonb_build_object('state','pushed');
end $$;
revoke all on function app_production_management.push_publicity_to_playbill(uuid) from public,anon,authenticated,service_role;
grant execute on function app_production_management.push_publicity_to_playbill(uuid) to service_role;

-- Catch older records and edits made before the identity was linked, even on
-- projects that have reminders switched off.
create function app_production_management.reconcile_playbill_bios_batch(batch_limit integer default 100, allow_link_repair boolean default false)
returns jsonb language plpgsql security definer
set search_path=app_production_management,app_playbill,pg_temp as $$
declare
  candidate uuid;
  result jsonb;
  inspected integer := 0;
  review_count integer := 0;
  failed integer := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('app_production_management.playbill_bios_batch')) then
    return jsonb_build_object('inspected',0,'review_count',0,'failed',0);
  end if;
  for candidate in select s.id from app_production_management.project_publicity_submissions s
    join app_production_management.projects p on p.id=s.project_id
    where s.bio_required and p.status not in ('completed','archived') and not p.operations_suspended
      and exists(select 1 from app_production_management.external_links l where l.local_entity_id=s.project_id
        and l.local_entity_type='project' and l.external_app='playbill' and l.external_schema='app_playbill' and l.external_table='shows')
    order by s.playbill_bio_checked_at nulls first,s.id limit least(500,greatest(1,batch_limit))
  loop
    inspected:=inspected+1;
    begin
      result:=app_production_management.reconcile_playbill_bio(candidate,false,allow_link_repair);
      if result->>'state' in ('review','missing_person_link') then review_count:=review_count+1; end if;
      update app_production_management.project_publicity_submissions set playbill_bio_checked_at=now() where id=candidate;
    exception when others then
      failed:=failed+1;
    end;
  end loop;
  return jsonb_build_object('inspected',inspected,'review_count',review_count,'failed',failed);
end $$;
revoke all on function app_production_management.reconcile_playbill_bios_batch(integer,boolean) from public,anon,authenticated,service_role;
grant execute on function app_production_management.reconcile_playbill_bios_batch(integer,boolean) to service_role;

-- Stale open browser tabs cannot turn a mirrored approval back into a new
-- person approval or bypass a conflict while posting directly to the RPC.
create or replace function app_production_management.approve_my_project_publicity(target_submission_id uuid)
returns uuid language plpgsql security definer set search_path=app_production_management,auth,pg_temp as $$
declare approved_id uuid;
begin
  update app_production_management.project_publicity_submissions submission set
    status='person_approved',person_approved_at=now(),person_approved_by=auth.uid(),
    editorial_approved_at=null,editorial_approved_by=null,playbill_sync_status='pending',playbill_sync_error=''
  from app_production_management.people person
  where submission.id=target_submission_id and person.id=submission.person_id and person.auth_user_id=auth.uid()
    and submission.bio_required and submission.playbill_review_reason=''
    and submission.status in ('draft','awaiting_person_approval','changes_requested')
    and submission.playbill_submission_status<>'locked'
    and btrim(regexp_replace(regexp_replace(replace(coalesce(submission.bio,''),'&nbsp;',' '),'<[^>]*>',' ','gi'),'[[:space:]]+',' ','g'))<>''
  returning submission.id into approved_id;
  if approved_id is null then
    raise exception 'This production bio is not ready for approval. Refresh the page to review its current status.';
  end if;
  return approved_id;
end $$;
revoke all on function app_production_management.approve_my_project_publicity(uuid) from public,anon;
grant execute on function app_production_management.approve_my_project_publicity(uuid) to authenticated;

commit;
