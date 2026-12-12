# Slice A report: Production Book usability (no database changes)

Branch `experimental/production-book-redesign`, local only. **No migration was written or run. Nothing was pushed or deployed.** Nothing here touched the live database; all rendered checks ran against the mock-Supabase fixture.

## What changed

| Area | Change | Where |
| --- | --- | --- |
| A3 Preview as a participant | A read-only "View as" page that renders the **real participant Book** for General, a group, or one person. Yellow banner, view switcher, Exit preview. Staff don't need to belong to the group. | `app/projects/[projectId]/production-book/preview/page.tsx` |
| | The participant view gained an optional preview mode. In preview it disables everything tied to a credential: acknowledging, the calendar feed, PDF downloads. | `app/production-book/[token]/book-view.tsx` |
| | The data loader was split so preview and real links share **one** set of visibility rules (no copy to drift). Preview uses no token and records no "last used". | `lib/production-book-access.ts` |
| | The group-address dead end for staff is replaced with a "Preview as this group" button. Non-managers still see the original message. | `app/[year]/[show]/production-book/[group]/page.tsx` |
| A4 Audiences for every group | A notice on Participant access lists production groups that have roles but no audience (e.g. Music / Band, Front of House) with an **Add audiences** button. | `lib/production-book-audience-sync.ts`, `actions.ts`, `workspace.tsx` |
| A2 Navigation | Book tabs grouped by task: Today · Plan & tell people · Records · Access & setup. | `workspace.tsx` |
| | Overview opens with a **setup checklist** (what's done, what's left, why, and a button to go there). The ten duplicate tiles became five daily shortcuts. | `lib/production-book-checklist.ts`, `workspace.tsx` |
| A1 Help | "How this page works" panel on every staff page, "?" hints on three jargon terms, empty states on Calls, Resources, Updates and Call sheets. | `components/ui/hint.tsx`, `lib/production-book-help.ts` |
| | In-app **How-to guides** page and a generated written guide covering all 11 required topics. | `docs/production-book-redesign/HOW-TO.md` |
| | Participant resource cards now say "Opens another site". | `book-view.tsx` |

## Safety properties (and how each was checked)

- **Preview cannot leak or act.** In the rendered preview there were zero forms and zero links containing a participant token, calendar feed or PDF. Verified in the browser.
- **Preview cannot cross productions.** A person ID or audience ID that isn't in this production renders "Nothing to preview" (the loader filters by project). Verified in the browser with unrelated IDs.
- **Preview is manager-only.** The page calls `has_production_book_permission(manage_book)` and returns 404 for anyone without it (same response as "no such production"). Signed-out requests redirect to login (verified). **The negative case for a signed-in non-manager is not verified at runtime**, because the mock always answers "allowed". It is covered by code review only.
- **Existing participant links are unchanged.** Individual, audience, invalid-token and calendar-feed routes returned the same results before and after the loader split (verified against the fixture). I did not have a "before" run for the audience link; that route crashed on a fixture data gap unrelated to my change (the mock lacked `departments`), which I fixed in the fixture.
- **New audiences cannot widen access.** They require an accepted role in that group, never re-create an audience a manager switched off, never reuse a slug, and exclude the face sheet and call sheets by default. Unit-tested. The insert goes through the same user session and permission (`manage_audiences`) as the existing audience editor. **Not run against a real database.**

## Verification results

| Check | Result |
| --- | --- |
| `tsc --noEmit` | pass |
| ESLint on source folders | pass |
| All unit tests | **46 of 46 pass** (43 baseline + 3 new files with 12 new tests) |
| `next build` (dummy env, no network) | pass; new `/preview` route compiled |
| Rendered: Overview, Participant access, Book settings, How-to guides, Preview (person, group, General, invalid) | works, desktop and 375 px |
| Horizontal overflow at 375 px on Overview, Access, Preview, Help | none |
| Hint: opens on click and hover, closes on Escape | works (after fixing a bug where hover then click closed it) |

## Not verified

- Anything against the live database or real Supabase auth, including the Add audiences button and the non-manager preview refusal.
- Screen readers; a formal WCAG 2.2 AA audit; color-contrast measurement. Keyboard checks were limited to the hint and existing focus styles.
- Tablet width.
- Screenshots for the how-to guide are not included yet.
- The Preview dropdown labels people "Name pending · xxxxxx" when they haven't confirmed a name. That is the app's existing, deliberate convention, so I left it. It is hard to tell people apart in a large cast; adding email to the label would help but exposes more data in a dropdown, so it needs a decision.

## Decisions I made without explicit direction

1. New group audiences grant overview, schedule, announcements and resources only.
2. Preview uses a query string (`?as=person:<id>`) rather than a path so one page serves every view.
3. The Overview shows five shortcuts instead of ten, because the tab bar already covers the rest.
4. Edited `scripts/production-book-browser-fixture.mjs` (test-only) to add a missing `departments` field.
