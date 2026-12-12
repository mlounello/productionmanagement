# Production Book redesign — Stage 0 (safety baseline) and Stage 1 (audit)

Branch: `experimental/production-book-redesign` (local only, not pushed). Date: 2026-12-11.
No migrations were run. No live data was read or written. Nothing was deployed or pushed.

## 1. Environment protection (Stage 0)

| Item | Finding |
| --- | --- |
| Starting point | `main` @ `2cfd66a`, in sync with `origin/main`. |
| Your uncommitted work | Preserved, **not committed**: `supabase/migrations/202609160700_audition_room_casting_bridge.sql` (diff is whitespace-only; `git diff -w` is empty) and untracked `docs/PRODUCTION_BOOK_IMPLEMENTATION.md`. |
| Production deploy trigger | Vercel production branch is `main` (read via Vercel API, read-only). Pushing `experimental/*` creates a **Preview** build only. |
| Preview access | Vercel SSO protection covers all deployments except custom domains, so preview URLs require a Vercel login. |
| Database | One shared Supabase project. Preview env has `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` **and** `SUPABASE_SECRET_KEY` (service role). **A preview deployment acts on the live database with full privileges.** Values were not read; only variable names. |
| Email from a preview | `PM_GMAIL_*` exist only in Production, so Gmail delivery cannot run from a preview. `DISABLE_OUTBOUND_EMAIL` exists in Preview but its **value is UNKNOWN**. A legacy `RESEND_API_KEY` is also present in Preview; whether any code path still uses it is UNKNOWN. |
| Background jobs | `vercel.json` has one cron (`/api/cron/publicity-reminders`, which now also queues Book reminders and delivers email). Vercel crons run only on production deployments, and `CRON_SECRET` is absent from Preview, so that route returns 503 there. |
| Other integrations in Preview | `ENABLE_PLAYBILL_OUTBOX` plus URL and secrets exist in Preview (value UNKNOWN). Google Groups Apps Script URL and the read-only membership check are enabled in Preview. `ENABLE_PLAYBILL_WRITES` and `ENABLE_BUDGET_WRITES` are **not** in Preview, so they default to off. Theatre Budget is untouched. |
| Local safety | No `.env.local` exists, so local commands cannot reach the live database. |

### Baseline (before any change)

- `npm run typecheck`: pass.
- Source lint (`eslint app lib components middleware.ts scripts`): pass.
- `npm run lint`: **fails on 13 errors, all inside generated `.next/` output**. Pre-existing; `eslint.config.mjs` does not ignore `.next`.
- All 43 `test:*` scripts: pass. These are Node logic and source-boundary tests.
- Not run: the `scripts/*-db-test.sql` files. They require a fresh disposable PostgreSQL and must never point at Supabase. `psql` and `pg_ctl` exist locally, but there is no `postgres` binary on PATH.
- `next build`: not run in this pass.

### Rendered-app inspection method

The existing `scripts/production-book-browser-fixture.mjs` mocks Supabase on `127.0.0.1:54390`. I ran the real Next app against it with dummy credentials passed inline, then stopped both processes. This means nothing here touched the live database. The fixture covers only the sections named below.

### Decisions needed before pushing the branch

1. Scope the preview environment for this branch: `DISABLE_OUTBOUND_EMAIL=true` and `ENABLE_PLAYBILL_OUTBOX=false`, and ideally a branch-specific Supabase key or read-only mode. I have not changed any Vercel setting.
2. Confirm the designated test project and test recipient addresses for write-based testing.

## 2. Important correction to the brief's premise

Much of this brief already exists and is live (per `docs/PRODUCTION_BOOK_IMPLEMENTATION.md`): audiences, per-person private links, scoped ICS feeds, call sheets with frozen snapshots, reports, meetings, attendance, templates, acknowledgments, reminders, activity log, a group preview, and group addresses. This is therefore a targeted improvement of an existing Book, not a rebuild. Redesigning from scratch would risk live productions for little gain.

## 3. Audit against the brief

Legend: **Done** exists and works as described. **Partial** exists with a gap. **Missing** not found.

| Brief section | Status | Evidence and gap |
| --- | --- | --- |
| §7 Audiences from show groups | **Partial** | Audiences are seeded rows (`seed_production_book_audiences`), not derived. Live role groups include `music_band` and `front_of_house`, but neither is seeded, so a Band member sees only General until a manager creates an audience by hand. The seed also references `crew`, `stage_management`, `designer`, `department_head` and `staff`, which are not among the seven live role-group values; whether these audiences match anyone is **UNKNOWN** (needs a read-only data check). |
| §8 Configurable modules | **Partial** | Six participant sections are plain on/off checkboxes. There is no Use Prodmind / external / both / do-not-use choice, and no per-module audience or editor setting. Reports, meetings and attendance are staff-only workflows, not configurable modules. |
| §9 Permissions | **Done (enforcement), Partial (UX)** | Granular `production_book_permissions`, RLS, server-side filtering and hashed tokens. Enforcement is solid. Plain-language "who will see this before I publish" is not confirmed everywhere. |
| §10 Calendar and conflicts | **Partial** | `calendar_items` is canonical; per-person ICS exists. Conflict review covers saved calls within one production plus submitted availability. External-client refresh is unverified. |
| §11 Call sheets | **Partial** | Draft, publish and snapshot exist, and distribution is manual and explicit. **No automatic or scheduled distribution and no "disabled mode"** setting. |
| §12 Reports, attendance, meetings | **Done** | Implemented; mobile attendance usability not yet verified. |
| §13 External resources | **Partial** | Resources have audience and category. They appear in a generic Resources section rather than inside the module they belong to. |
| §14 Authentication | **Partial** | Bearer links hashed at rest, revocable, expiring. A signed-in user clicking "Open my Production Book" gets a **new 7-day link minted each time**. Staff who are not in the audience hit a dead end that tells them to use "the email address you used to accept your role" (`app/[year]/[show]/production-book/[group]/page.tsx`). |
| §14 Admin preview | **Partial** | Preview is a text summary panel under Participant access. It does not render the participant Book, so staff cannot see exactly what a student sees. Participant labels show a UUID fragment ("Name pending · eeeeee") when no confirmed name exists. |
| §15 Management UI | **Partial** | Two rows of project tabs (about 17 links) sit above 9 Book tabs, with the overview repeating the same links as tiles. Heavy for a first-time stage manager. |
| §15 Participant UI | **Done** | At 375 px the next call is the first card; navigation is simple. |
| §16 Embedded help | **Missing** | Zero `title=`, `aria-describedby`, hint or help components in Book UI. 32 `<details>` disclosures exist. The only how-to material is operational notes in the implementation doc. |
| Accessibility | **UNKNOWN** | Skip link and phone-width nav were checked previously. No WCAG 2.2 AA audit, contrast, focus or screen-reader checks exist. |

## 4. Proposed Stage 2/3 slices

### Slice A: no database migration (safe to build and test now)

- **A1 Help layer.** Shared hint/tooltip and empty-state components, plain-language descriptions on every setting, and the 11 how-to guides.
- **A2 Management navigation.** Group Book tabs by task (Today, Schedule, Communicate, Records, Resources, Settings) and add a "needs attention" checklist on Overview built from existing data.
- **A3 Preview as a participant.** Reuse the participant Book view with a staff session, an unmistakable read-only banner, and an audience switcher. Replace the staff dead end with a redirect to preview.
- **A4 Audience sync.** An explicit manager action that adds audiences for role groups in use (including Band and Front of House), inserting rows through the existing table, with duplicate-safe slugs. Remove UUID fragments from labels.

### Slice B: needs an additive migration (proposal only, **not executed**)

- **B1 Module mode** (Prodmind / external / both / off) with per-module audience and editors.
- **B2 Automatic call sheets** (time zone, delivery time, horizon, dedupe key) wired into the existing cron.
- **B3 Persistent-session participant route** that uses the signed-in account rather than minting a link per visit. Needs a security review before building.

Each B item will get a written proposal (reason, exact SQL, production impact, backward compatibility, risks, rollback, pre-execution tests) before anything is applied.

## 5. Open items I could not verify

- Live values of preview env vars noted above.
- Whether the `crew` and `stage-management` audiences match anyone in live data.
- Behavior of Google, Apple and Outlook calendar refresh.
- Gmail delivery of Book notices and reminders.
- Any WCAG 2.2 AA conformance.
