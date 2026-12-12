# Production Book redesign — release report

*Branch `experimental/production-book-redesign` (pushed, not merged). Date: 2026-12-12.*

## 1. Summary
A usability and capability pass on the Production Book. No change to role acceptance, sign-in, middleware, or Theatre Budget. Production Management only.

## 2. Environment protection
- All work on the experimental branch; `main` untouched; nothing deployed to production.
- Branch pushed on owner instruction. Preview deployments use the shared live database (owner decision: no separate test production).
- Preview env confirmed by owner: outbound email off, Playbill connection off. `ENABLE_AUTO_CALL_SHEETS` is not set anywhere.
- Three migrations were run on the live project **by the owner** on 2026-12-11 (see §6). Nothing else touched the live database.

## 3. UX audit findings (before)
Long staff navigation; no checklist or status; no help text; audiences not tied to role groups; participant preview was a text summary; staff hit "accepted role" email wall; calls form used database words (target type/key/record); production schedule had to be re-entered for the Book.

## 4. What was built
| Area | Change |
|---|---|
| Staff UX | Grouped navigation, setup checklist, help panels, hints, empty states, 11 in-app how-to guides |
| Preview | Read-only "view as" for any group or person; staff-only; no tokens, forms, or notifications |
| Audiences | One-click add of groups that have roles but no audience |
| Schedule | Reads the Setup production schedule; one-click draft event per day; one-offs separate |
| Calendar | Outlined = no calls, filled = calls added; green / gold / red from submitted availability; conflict counts per day |
| Calls | Slide-out on the calendar; multi-group; start and end; edit; delete; live conflict warning |
| Conflicts | Warning before first publish; Conflict attendance status; live conflict check inside the one-off event form (date and group level) |
| Events | Publish and Delete-draft buttons in the day panel; one-off event button and empty-day click on the calendar; all-day events (stored 00:00-23:59 in the production time zone, shown as All day, emitted as all-day calendar entries) |
| Visibility | An event with calls shows only to the people called; an event with no calls shows only to the audiences ticked on it. Announcements, resources and call sheets with no audience (and no person or department) show to nobody |
| Face sheet | Lists everyone working on the production (confirmed names only); email and phone still require each person's consent |
| Audiences | Role groups and departments are tick-lists, address ending optional |
| Editors | Add or remove per-section editors inline in Settings |
| Notices | Red banner when published events changed since last emailed; sending stays manual |
| Modules | Four-way mode per section; per-section visibility matrix |
| Settings | Copy setup from a previous production (config only); setup wizard panel |
| Participants | "Remember this device" (opt-in, signed cookie, no password); module modes honored in PDF and calendar feed |
| Docs | HOW-TO.md (11 guides), LINK-SHARING-REVIEW.md, this report, UAT-GUIDE.md |

## 5. Before and after
- **Make a call:** was Schedule → Calls module → 4 jargon fields → report time. Now: click a day → tick groups → times → Add.
- **See conflicts:** was save, then open a review. Now: colors on the calendar, counts per day, live warning while choosing.
- **Return as a participant:** was email every visit. Now: once, then remembered if they choose.

## 6. Database changes (all additive)
| Migration | Purpose | Status |
|---|---|---|
| `202612120100_book_module_modes.sql` | Module modes, resource module tag | **Applied by owner 2026-12-11**; existence verified |
| `202612120200_book_auto_call_sheets.sql` | Opt-in automatic call sheets + ledger | **Applied**; feature stays off |
| `202612120300_attendance_conflict_status.sql` | Allow `conflict` attendance | **Applied** |

Tested only on a disposable local Postgres with stand-in tables. Not run in a test copy of the real schema. Rollback statements are in each migration header and in `SLICE-B-PROPOSALS.md`. If rolling back `…0300`, first move any `conflict` rows to another status.
Not built, no migration: persistent *account* sign-in (B3).

## 7. Authentication and permissions
Participants: private bearer links (hashed at rest; expire; revocable). New: optional remembered device — HMAC-signed, 120 days, issued only after a valid personal link, never from a typed email; roster re-checked on each use; revoking a person's links after the device was remembered ends the shortcut. Staff: unchanged permission functions (`has_production_book_permission`); all new writes use them. Staff preview and the availability read use the manager's own access.

## 8. End-user guide
See `HOW-TO.md` (also in the app under How-to guides).

## 9. Testing
**Passed:** TypeScript, ESLint, 54 unit-test scripts, production build, repeated browser checks against a fake-data fixture (preview, calendar colors, call panel, conflict warning, remember endpoint, mobile width).
**Code review:** an independent review of the branch found 5 important and 4 minor issues; all fixed (revocation bypass, always-on device cookie, module modes missing from PDF and calendar feed, auto-sheet allowlist/revision/email edge cases, email-off rule). The unrelated whitespace edit in `202609160700…sql` is the owner's and is not part of this branch.
**Not verified (cannot be, safely, without real accounts):** saving, editing, deleting calls on real data; publish-conflict gate on a real draft; "Conflict" attendance save; non-manager refusal of preview; copy-settings; visibility matrix save; unsent-changes banner with real notices; full return-visit remember flow; real Google Calendar refresh/cancel behavior; real email delivery; WCAG audit and screen-reader testing; tablet width; migrations against real data.
**Blocked:** none.

## 10. Regression
Files changed outside the Book itself: the project setup page (adds a panel only), the shared hint component, and the existing reminders cron route (now also calls the automatic call-sheet job, which does nothing unless `ENABLE_AUTO_CALL_SHEETS=true`). No change to auditions, casting, role acceptance, onboarding, auth, middleware, or Theatre Budget. Full regression with real accounts has **not** been run.

## 11. Outstanding issues
- The one-off conflict check compares the date only (not the time), covers production-schedule dates only, and cannot resolve audiences made of hand-picked people.
- Items published earlier with no audience stop showing to participants after the merge. Run the read-only query in the pull request before merging and assign each result.
- Persistent account sign-in (B3), blocked on the duplicate-account query and hosted "Confirm email" setting.
- Conflict counts cover accepted Cast only; "Calls added" matches on date and start time.
- If an automatic call-sheet email batch fails after the sheet is created, staff must send the notice manually (off by default).
- No how-to screenshots; no formal accessibility audit.

## 12. Acceptance testing
`UAT-GUIDE.md`.

## 13. Deployment
1. Run the UAT guide on the preview; fix anything found.
2. Open a pull request `experimental/production-book-redesign` → `main`; owner reviews the diff.
3. Merge only with owner approval. Vercel deploys `main`.
4. Environment: no new variables required. Confirm `PROFILE_INTAKE_HMAC_SECRET` is set in Production (needed for Remember this device; without it that feature quietly stays off). Leave `ENABLE_AUTO_CALL_SHEETS` unset.
5. Migrations are already applied; deploy order is not an issue because the old app ignores the new tables.

## 14. Rollback
- **App:** revert the merge commit (or redeploy the previous Vercel production deployment). The old app runs fine against the extra tables and columns.
- **Database:** leave the additive objects in place (harmless). Per-migration rollback SQL exists if ever needed; see §6.
- **Remembered devices:** deleting `PROFILE_INTAKE_HMAC_SECRET`'s use or rotating it invalidates every remembered device immediately.

## 15. Recommendation
**Ready for owner testing on the preview. Not yet ready to merge to production** until the owner has run UAT parts 1–3 on real data and decided on the open items above.
