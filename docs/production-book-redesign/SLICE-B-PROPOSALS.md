# Slice B: migration proposals (NOT APPLIED)

**Status: proposals only.** Nothing in this file has been run against the shared live database. The SQL is also **not syntax-checked**: no Postgres server was run for this draft, so treat every statement as unvalidated until it has run against a disposable local database. The SQL lives here, not in `supabase/migrations/`, so no deploy or `db push` can pick it up by accident.

Why a migration is needed at all is stated per proposal. Each one follows the structure your brief requires: reason, exact SQL, production impact, backward compatibility, execution risk, rollback, and what can be tested first.

## Ground rules used for all three

- **Additive only.** New tables, new nullable or defaulted columns, new functions. No renames, drops, or changed policies on existing objects.
- The deployed app keeps working unchanged against every one of these. It never reads the new objects.
- New functions follow the repo's existing pattern: `security definer` with a pinned `search_path`, `revoke ... from public, anon`, grant only to the role that needs it.
- **Order if all three are approved:** B1, then B2, then B3. They don't depend on each other, so you can approve any subset.
- **Authorization needed per proposal.** Approving one does not approve the others.

---

## B1. Module modes (Use Prodmind / Use external / Use both / Do not use)

### Why a database change is necessary
Today a module is only on or off: the text array `production_book_settings.participant_modules`. There is no place to store "external" or "both", and no per-module audience. Resources have a free-text `category` but no link to a module, so a Drive folder can't appear inside Rehearsal Reports.

### Design choices that keep this small
- **The old array stays the source of truth for the six existing modules.** The new table only adds the mode. For a legacy module: not in the array means Off, whatever the table says; in the array means the table's mode, defaulting to "Use Prodmind" when no row exists. So there is **no backfill and no write to any existing row**.
- **New modules (reports, meetings, attendance) are governed only by the new table.** That avoids widening the existing `book_participant_modules_valid` check constraint on a live table.
- **No new "editors" column.** Per-module editors already exist as `production_book_permissions` (`manage_schedule`, `manage_reports`, and so on). The redesign UI will present those permissions per module instead of inventing a second system.
- Disabling a module changes only its mode. No content is deleted.

### Proposed SQL
```sql
create table app_production_management.production_book_module_settings (
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  module text not null check (module in
    ('overview','directory','resources','schedule','announcements','call-sheets','reports','meetings','attendance')),
  mode text not null default 'prodmind' check (mode in ('prodmind','external','both','off')),
  -- empty array = who can see it is decided by audience section lists, exactly as today
  view_audience_ids uuid[] not null default '{}',
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (project_id, module)
);
alter table app_production_management.production_book_module_settings enable row level security;
revoke all on app_production_management.production_book_module_settings from public, anon;
grant select, insert, update, delete on app_production_management.production_book_module_settings to authenticated, service_role;
create policy "book module settings manage" on app_production_management.production_book_module_settings
  for all to authenticated
  using (app_production_management.has_production_book_permission(project_id, 'manage_book'))
  with check (app_production_management.has_production_book_permission(project_id, 'manage_book'));

-- Lets a Drive folder or link live inside a module. Nullable, no default: no table rewrite.
alter table app_production_management.production_book_resources
  add column module text
  check (module is null or module in
    ('overview','directory','resources','schedule','announcements','call-sheets','reports','meetings','attendance'));
```
The app will also use one small function, so the array and the table never disagree for the six legacy modules:
```sql
create function app_production_management.set_book_module_mode(target_project uuid, target_module text, new_mode text)
returns void language plpgsql security invoker
set search_path = app_production_management, pg_temp as $$
begin
  if auth.uid() is null or not has_production_book_permission(target_project, 'manage_book') then
    raise exception 'Production Book manager permission required' using errcode = '42501';
  end if;
  insert into production_book_module_settings(project_id, module, mode, updated_by)
    values (target_project, target_module, new_mode, auth.uid())
  on conflict (project_id, module) do update set mode = excluded.mode, updated_by = auth.uid(), updated_at = now();
  if target_module in ('overview','directory','resources','schedule','announcements','call-sheets') then
    update production_book_settings set
      participant_modules = case
        when new_mode = 'off' then array_remove(participant_modules, target_module)
        when target_module = any(participant_modules) then participant_modules
        else participant_modules || target_module end,
      updated_by = auth.uid()
    where project_id = target_project;
  end if;
end $$;
revoke all on function app_production_management.set_book_module_mode(uuid, text, text) from public, anon;
grant execute on function app_production_management.set_book_module_mode(uuid, text, text) to authenticated;
```

### Production impact and backward compatibility
- The deployed app never reads the new table or column. Its settings form keeps writing `participant_modules`, and the new app honors that (see "design choices").
- Existing rows, policies, and permissions are untouched.
- **Edge case to know about:** if someone uses the old settings form to turn a module back on while the new table says Off, the old form wins for the six legacy modules. That is intentional, so the old app can never be locked out of its own setting.

### Execution risk
- `create table` and a nullable `add column` with no default are metadata-only operations in Postgres 11+. I can't confirm the live Postgres version from here (UNKNOWN), though Supabase projects are far newer than 11.
- A brief lock on `production_book_resources` while the column is added; the table is small. Low.

### Rollback
`drop function ...set_book_module_mode; drop table ...production_book_module_settings; alter table ...production_book_resources drop column module;`. This discards only the new configuration. Nothing the old app uses is touched. If the function has already flipped a legacy module out of `participant_modules`, that change persists; it is an ordinary setting the old app can re-enable.

### What can be tested before running it
Run the SQL against a **disposable local Postgres** with the repo's migrations replayed (the existing `scripts/*-db-test.sql` use this approach) and test: manager allowed, non-manager refused, legacy sync, no change to unrelated rows. **None of this has been done.**

---

## B2. Automatic call sheets

### Why a database change is necessary
Auto-sending needs (a) a per-production opt-in, (b) a way to guarantee one send per production per date even if the job runs twice or overlaps, and (c) a query that finds which productions are due. None of that exists. Today every call sheet is created and sent by a person.

### Constraint you should know about first (Vercel plan)
The Vercel team is on the **Hobby** plan (read from the API). As I understand Vercel's documented limits, Hobby cron jobs can run at most once per day and may fire anywhere within that hour, so **a per-production "send at 5:00 pm" setting can't be honored precisely.** I have not re-verified those limits against Vercel's current docs.
- **Recommended for v1:** one daily run; each production opts in and chooses how many days ahead (1 to 7). No send-time column, because it would promise precision we can't deliver.
- **Alternative:** upgrade to Pro for hourly runs, then add a send-hour column later. That's a billing decision for you.
- **Not recommended without separate approval:** database-side scheduling (`pg_cron`). Whether it's enabled on this project is UNKNOWN, and enabling it changes shared database configuration.
- Vercel crons run only for production deployments, so a preview deployment of this branch should not run them. That is how I understand it; verify before relying on it. `CRON_SECRET` is also absent in Preview, so the route will refuse calls there.

### Proposed SQL
```sql
alter table app_production_management.production_book_settings
  add column auto_call_sheet_since timestamptz,
  add column auto_call_sheet_horizon_days smallint not null default 1
    check (auto_call_sheet_horizon_days between 1 and 7),
  add constraint auto_call_sheet_requires_email
    check (auto_call_sheet_since is null or email_updates_enabled) not valid;
alter table app_production_management.production_book_settings
  validate constraint auto_call_sheet_requires_email;

-- One row per production per date: inserting it is the claim that prevents duplicates.
create table app_production_management.production_call_sheet_runs (
  project_id uuid not null references app_production_management.projects(id) on delete cascade,
  sheet_date date not null,
  call_sheet_id uuid references app_production_management.production_call_sheets(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (project_id, sheet_date)
);
alter table app_production_management.production_call_sheet_runs enable row level security;
revoke all on app_production_management.production_call_sheet_runs from public, anon, authenticated;
grant select, insert, update, delete on app_production_management.production_call_sheet_runs to service_role;

create function app_production_management.due_auto_call_sheets(batch_limit integer)
returns table(project_id uuid, sheet_date date)
language sql stable security definer
set search_path = app_production_management, pg_temp as $$
  select s.project_id, day.d
  from production_book_settings s
  join projects p on p.id = s.project_id and p.production_book_enabled
  cross join lateral generate_series(1, s.auto_call_sheet_horizon_days) as n
  cross join lateral (select ((now() at time zone p.production_timezone)::date + n) as d) as day
  where s.auto_call_sheet_since is not null and s.email_updates_enabled
    and exists (
      select 1 from calendar_items e
      join production_schedule_details x on x.calendar_item_id = e.id and x.project_id = e.project_id
      where e.project_id = s.project_id and x.publication_status = 'published' and e.status <> 'cancelled'
        and (e.starts_at at time zone p.production_timezone)::date = day.d)
    and not exists (
      select 1 from production_call_sheet_runs r where r.project_id = s.project_id and r.sheet_date = day.d)
  order by s.project_id, day.d
  limit batch_limit;
$$;
revoke all on function app_production_management.due_auto_call_sheets(integer) from public, anon, authenticated;
grant execute on function app_production_management.due_auto_call_sheets(integer) to service_role;
```
The opt-in function mirrors the existing `set_book_email_preferences` pattern (manager-only, and requires email updates to be on). It is omitted here for brevity and will be included in the final migration file.

### Application behavior (code only, on this branch)
1. A new cron route, guarded like `/api/cron/publicity-reminders`: it requires `CRON_SECRET` and refuses if `DISABLE_OUTBOUND_EMAIL` is true.
2. For each due `(project, date)`, it first **claims** the date by inserting into `production_call_sheet_runs` (`on conflict do nothing`). Only the caller whose insert succeeds proceeds. A failure after the claim releases it.
3. It creates a published call sheet through the service role. The existing freeze trigger snapshots the schedule, and a null `auth.uid()` already passes its permission check.
4. It queues emails through the existing `book_notice_recipients` and `queueHtmlEmail` path, using the **same idempotency key format as the manual send**. A person who gets the automatic email won't get a second one if a manager then sends the same revision by hand.
5. A code-level project allowlist environment variable (a new variable, set only when you authorize it) limits which productions the job may touch during testing.

### Production impact and backward compatibility
- Default is off for every production (`auto_call_sheet_since` is null). No existing production changes behavior.
- The deployed app ignores the new columns and table.
- Nothing is sent until a manager opts in **and** the new code is deployed to production **and** a cron entry exists. Merging the migration alone sends nothing.

### Execution risk
- Adding the check constraint takes a brief lock on a small table. It is added `not valid` and then validated, which is the lighter-weight order. Low.
- The real risk is the application, not the SQL: **a mistake could email real participants.** That's why it's opt-in per production, deduplicated twice (the run ledger and the email idempotency key), refused when email is disabled, and tested only against a designated test production and test recipients.

### Rollback
Turn the feature off by setting `auto_call_sheet_since = null` (per production), or remove the cron entry. To remove the objects: drop the function, the run table, the two columns, and the constraint. Emails already sent can't be recalled.

### What can be tested before running it
Local disposable Postgres: due-selection across time zones and the date boundary, the claim conflict under two simultaneous callers, and the opt-in function's permission check. Application tests with mocked email. **None of this has been done.** Real delivery would need your designated test address.

### Decisions I need from you
- Daily run only (Hobby), or upgrade for hourly?
- When a schedule changes after the automatic send: send a "revised" notice automatically, or only mark the sheet as changed and let a manager decide? I recommend the second for v1.

---

## B3. Persistent sign-in for participants (no repeated email entry)

### Why a database change is necessary
Participants reach the Book only by a private link, and the staff dead end asked for "the email you used". The cleaner path is signing in once with their ProdMind account and returning to a stable page. The app already links accounts to people (`people.auth_user_id`, set by the existing `claim_my_person_profile`), but there's no safe way to ask "which person is this signed-in user in this production?".

### Design
The signed-in user's person is resolved **on the server by a database function from their authenticated session**. It never comes from the URL or a form field, so one person can't ask for another's Book. The page then builds the same synthetic person-scoped view the new staff preview already uses, so visibility rules are the single shared code path. Entering an email address is never treated as proof of identity.

### Proposed SQL
```sql
create function app_production_management.my_book_person(target_project uuid)
returns uuid language sql stable security definer
set search_path = app_production_management, pg_temp as $$
  select p.id
  from people p
  where auth.uid() is not null
    and p.auth_user_id = auth.uid()
    and exists (select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null)
    and exists (
      select 1 from role_assignments a
      join projects pr on pr.id = a.project_id and pr.production_book_enabled
      where a.person_id = p.id and a.project_id = target_project and a.status = 'accepted')
  limit 1;
$$;
revoke all on function app_production_management.my_book_person(uuid) from public, anon;
grant execute on function app_production_management.my_book_person(uuid) to authenticated;

create function app_production_management.my_book_projects()
returns table(project_id uuid)
language sql stable security definer
set search_path = app_production_management, pg_temp as $$
  select distinct a.project_id
  from people p
  join role_assignments a on a.person_id = p.id and a.status = 'accepted'
  join projects pr on pr.id = a.project_id and pr.production_book_enabled
  where auth.uid() is not null and p.auth_user_id = auth.uid()
    and exists (select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null);
$$;
revoke all on function app_production_management.my_book_projects() from public, anon;
grant execute on function app_production_management.my_book_projects() to authenticated;
```

### Production impact and backward compatibility
- Pure addition: two read-only functions, no table or column changes. Existing links, sessions, and sign-in are untouched.
- Private links keep working exactly as now. They're still needed for calendar subscriptions, because a calendar app can't carry a login.
- Session length and cookie behavior are existing Supabase and app settings. This proposal changes none of them, and I'd need your authorization to change any.

### Execution risk
- Functions only: effectively zero lock risk.
- **Security questions to answer before approving:** (1) Is `people.auth_user_id` unique per person, and could one account be linked to the wrong person? I did not find a uniqueness constraint in what I read (UNKNOWN). (2) Does this Supabase project require email confirmation on sign-up? The function requires a confirmed email regardless, but I can't see the project's auth settings. Both can be checked read-only before you approve.
- Acknowledging a call from a signed-in session needs a separate function (the existing one takes a link credential). **Left out of v1 on purpose:** a signed-in participant would see everything but acknowledge through their private link until a follow-up.

### Rollback
`drop function` both. No data is involved.

### What can be tested before running it
Local disposable Postgres: confirmed versus unconfirmed email, unlinked account, accepted versus pending role, a different production, and a user with no person row, each should return nothing except the correct case. **Not done.**

---

## Owner decisions recorded (2026-12-11)

- **B2 cadence:** daily run only. No send-time column. Stay on the current Vercel plan.
- **B2 schedule changes after sending:** flag the sheet as changed and let a manager decide. The app will not send a "revised" notice automatically.
- **B3 read-only checks (from the repo only; the live project was not queried):**
  - `people.auth_user_id` has **no unique constraint or index** in any migration (it is only a foreign key to `auth.users`). So two people rows could in principle point at one account. `my_book_person` already returns at most one row (`limit 1`), but with duplicates the choice would be arbitrary. Before approving B3, a read-only count of duplicate `auth_user_id` values in the live table is needed. I have not run it.
  - Email confirmation: `supabase/config.toml` shows `enable_confirmations = false`, but that file configures the **local** development stack, not the hosted project. The hosted setting is UNKNOWN from here; it is visible only in the Supabase dashboard. The function's `email_confirmed_at` check protects either way, but if confirmation is off there, confirmed-email status may not prove inbox ownership.

## Implementation status on the branch (2026-12-11)

B1 and B2 are built; B3 is not started (waiting on the duplicate-link check in `B3-READONLY-CHECKS.sql`).

- **Migration files exist but are NOT applied:** `supabase/migrations/202612120100_book_module_modes.sql` and `202612120200_book_auto_call_sheets.sql`. If anyone runs `supabase db push` or any "apply pending migrations" command from this branch, they would be applied. Do not do that without the authorization described below.
- **Tested against a disposable local Postgres 17 with a minimal stand-in schema (not your real schema and not the live database):** both files apply; 14 behavior checks pass (manager and publisher permission refusals, legacy list sync, invalid values rejected, horizon clamp, due-date selection ignoring cancelled events and non-opted productions, duplicate claim blocked, ledger and due function hidden from signed-in users); the rollback statements run and remove everything. **Not tested:** against the real table definitions, existing rows, the real `has_production_book_permission`, or Supabase's PostgREST layer. One piece of application code depends on PostgREST behavior I could not test: the "claim" step uses an insert that ignores duplicates and returns only newly inserted rows.
- **The new code works with or without the migrations.** The Book loader, the staff settings form, the resource form and the Calls page each detect a missing table and fall back to today's behavior (checkboxes instead of four-way modes; no automatic call sheet panel). The fallback paths are by code reading only; the browser check ran against a mock that behaves as if the tables exist.
- **Automatic call sheets do nothing unless `ENABLE_AUTO_CALL_SHEETS=true`** is set in the environment, and email is blocked unless `DISABLE_OUTBOUND_EMAIL=false` (the repo's existing default is blocked). An optional `AUTO_CALL_SHEET_PROJECT_ALLOWLIST` restricts it to listed productions. With the switch unset, the existing cron makes no database calls for this feature. I have not set any of these variables anywhere.
- **Schedule-changed flag** is computed in the app by comparing a published sheet's recorded schedule with the current published schedule; it needs no migration. It is covered by unit tests, not yet by a rendered check with real data.

## B4. Attendance status "Conflict" (migration `202612120300_attendance_conflict_status.sql`, NOT APPLIED)

- **Why:** the sign-in sheet needs a "Conflict" status next to Present, Late, Excused absence and Unexcused absence. Today the database accepts only unmarked, present, late, excused, absent and released_early. "Excused absence" and "Unexcused absence" are only new labels for the existing `excused` and `absent` values.
- **Change:** one allowed-values rule on `production_attendance.status` is widened by one value, in a single atomic statement, added `not valid` and then validated. It touches no other table: **not role acceptance, conflict submissions, or availability.**
- **Compatibility:** the currently deployed app doesn't know "conflict". If a "conflict" row exists while the old app is live, the old sign-in sheet would show that person as Unmarked, and saving the sheet there would overwrite it. Reports that already captured a "conflict" mark would also not render its label in the old app. Apply the migration and deploy the new code close together, and avoid saving sheets from the old app in between.
- **Without the migration:** the new code still works. "Conflict" marks fail with a plain message, and every other mark on the sheet saves normally.
- **Tested** on the disposable local Postgres against a stand-in table with the same definition (constraint swap, existing row kept, bogus values still rejected, rollback). The constraint name `production_attendance_status_check` is Postgres's default for the original inline definition; **not verified on the live table.**
- **Rollback:** re-label any "conflict" rows to `excused`, then restore the six-value rule (statements are in the file header).

## Authorization checklist

For each proposal you approve, I'd still ask you to confirm: (1) the exact file I will create under `supabase/migrations/`, (2) that you run it, or explicitly tell me to, and (3) which project it runs against. I will not push the branch, run a migration, change Vercel settings, or add environment variables without that.
