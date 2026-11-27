# ProdMind: next combined release

## One design pass, staged rollout

Combine the **audition builder pilot, shared UI patterns, and accessibility work**. Use the builder to prove the patterns before moving them across the app. Fold the visual and keyboard tests into each slice rather than saving them for a separate accessibility phase.

### First combined implementation

- Builder: outline, one question at a time, read-only preview of the selected unsaved section, and separate Reporting, Privacy, and Booking rules. The existing saved staff preview still renders project-specific options; neither preview submits an audition.
- Shared project UI: grouped navigation with the existing URLs, reusable section headers in Overview and Roles, and error messages that remain visible until dismissed. The People directory keeps its editing and filtering actions with named keyboard controls and focus return.
- Check before release with a seeded staff account: add and move a question by keyboard, switch sections with unsaved edits, preview an Other write-in, open reporting and privacy, save/reopen, and trigger a stale-edit error. Then confirm project links, People drawer focus and bulk assignment at desktop and narrow viewport sizes. Do not run a write test on a live audition form.
- Not included in this pass: full visual rewrites of Casting, Onboarding, Publicity, or Settings, provider or integration changes, migrations, or any production data changes.

| Slice | Build together | Release checkpoint |
|---|---|---|
| 1. Audition builder pilot | Section outline, focused question editor, preview, draft/save feedback, labeled choices and responsive layout. Establish shared field, page header, status and form-message patterns in the same pass. | Review desktop and mobile against a synthetic form with a restricted question, a custom packet section, an Other write-in and paired dance/acting bookings. Prove draft/save/reopen, error recovery, version copy and preview/publish parity. |
| 2. Project navigation and people | Apply the proven page header, navigation, status and list/detail patterns to Overview, People and Roles. Keep readiness and integration links discoverable. | Verify role-specific navigation, bulk assignment, deep links and browser back, and keyboard focus after opening or closing details. No changes to staffing or sync rules. |
| 3. Workflow screens | Reuse those patterns for Audition Room, Casting/Onboarding, Publicity/Communications, then Settings. Combine only screens sharing the same workflow and regression fixture. | Review and merge one workflow at a time. Confirm offer snapshots and release, drafts and previews, publicity approval, and manual vs. automatic sends; use provider stubs. |

## Work that can run alongside the UI

- Build synthetic, isolated fixtures and smoke tests once for all slices. Cover staff, applicant, authorized reviewer and restricted reviewer; run keyboard and responsive checks while implementing each slice. Include 320 CSS px, desktop, zoom and screen-reader checks before promoting the shared patterns.
- Add read-only or stubbed integration contract checks now: preserve Playbill role and request IDs, preferred-name behavior, standalone/hybrid modes, Budget guest artist links and contract visibility. No credentials copied from production and no writes to the live companion apps.
- Count requests and measure payload and latency with the same small and large fixtures. Tune only the paths shown to be expensive. Targeted query or export changes should be independently reviewable.

## Keep out of the combined release

- Next.js major-version changes, dependency overrides, database permissions/migrations, and cross-app write or retry policy changes. Each has a different failure and rollback path.
- Any change to how published Playbill credits can be corrected. Keep the existing behavior until that policy has been decided explicitly.
- New scheduling or communication behavior, changes to public URLs, or reactivation of paused calendar and run-of-show screens.

## Definition of ready for the first implementation slice

1. Agree on the outline/editor/preview direction in [the builder proposal](audition-builder-rollout.md).
2. Have nonproduction fixtures for booking dependencies, restricted exports, saved historical responses, and multiple/single-choice Other answers. Use existing safe preview behavior; never submit or send from the staff preview.
3. Verify row IDs, answer keys, exports, sensitive visibility and booking outcomes are unchanged as UI moves. Keep Save and Publish distinct and preserve unsaved edits after a recoverable failure.
4. Review the pilot before applying shared styling and interaction patterns to other workflows. Stage production rollouts independently, so the pilot can be reverted without rolling back unrelated work.
