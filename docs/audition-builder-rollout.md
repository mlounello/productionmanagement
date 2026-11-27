# Audition builder: first release and proposed redesign

## First release: editing and save safety

- Editor identity is independent of question name, internal key, and display order. Text fields retain what staff type; choices and renamed identifiers are normalized only when saving. An explicitly renamed draft key updates references from other questions in that draft. Existing stable keys and stored responses are unaffected by wording edits.
- A single PostgreSQL transaction updates the definition. Unchanged section and question keys retain their row IDs. A stale editor or published form is rejected before any mutation; failed inserts roll back prior steps. Copying an existing version preserves section settings and question rules in one transaction.
- The unpublished editor still exposes the existing capabilities. “Director packet section” replaces the ambiguous “Export category” label; it describes export grouping, not permissions.
- No changes to public applicant routes, slot allocation, export rules, casting and onboarding, or the Theatre Budget and Playbill adapters.

## Proposed desktop and mobile design

Desktop:

```text
Auditions / Forms / Fall audition          Draft · Last saved 2:14 PM
                                            Preview   Save draft
Sections                 Selected question                 Applicant preview
  Contact & Basics       Prompt                             Contact & Basics
  Experience             Answer type                        What applicants see
  Comfort & Access       Required                           at this point.
  Booking                Help text
  Add a section          Reporting · Privacy · Booking rules
```

Mobile: show the outline first; selecting a question opens its full-width editor with a clear **Back to sections** link. Open preview on a separate view, then return to the same selection. Save stays within reach without obscuring keyboard focus or messages. Reorder with explicit buttons; dragging must not be the only option.

The first view prioritizes wording and answer type. Open **Reporting** to choose a director packet section, including a custom section; **Privacy** to review how answers are handled; **Booking rules** only when relevant. Show question labels rather than machine keys in rule pickers. Existing machine keys are visible under Advanced, read-only by default, with validated explicit editing if needed. Keep publishing a separate, deliberate step. The visual approval checkpoint should use a representative audition draft with restricted questions and separate dance and acting calls.

## Release gates

1. Apply the additive migration `202611270100_atomic_audition_form_edits.sql` to an isolated Supabase environment first, then deploy the app there. The new app expects the two RPCs; do not deploy it ahead of the migration.
2. Use seeded staff accounts to verify permissions, draft save and reopen, copy, publish, and stale-tab conflicts. Check that selected booking and export mappings survive a round trip; test focus and error recovery with a real browser and keyboard on desktop and narrow mobile.
3. Run the suite, lint and build. Run `scripts/audition-form-definition-db-test.sql` **only** against a disposable, empty PostgreSQL instance. It verifies the transaction logic with synthetic fixtures; it does not stand in for actual Supabase row-policy testing.
4. Confirm the remaining dependency advisories in a separate compatibility pass. Do not use a forced audit update to combine framework, image processing and validation upgrades.
5. Deploy only with explicit release authorization. Rolling back the app does not require dropping the additive RPCs. Do not modify published productions or run a production backfill as part of this release.
