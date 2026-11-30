# Production closeout

From a project's **Overview**, choose **Close Production**. The owner or a
project manager with permission can review outstanding items, review the
effects, and confirm with an optional internal note. The note and state change
are saved in the audit log; unresolved items do not block closeout.

- **Projects → Archive** retains completed and archived projects, with their
  existing access rules, records, and links. Production Management's active
  Operations dashboard omits them, and the project Overview stops presenting
  active readiness and notification warnings.
- Closeout blocks new Production Management audition and callback responses,
  offer responses and release, and role acceptance submissions. Signed
  responses and audition receipts are preserved. Show-specific publicity is
  shown as history in My Profile; reusable profile updates still work.
- Closeout excludes the show from Production Management publicity reminder
  and retry jobs. Project-scoped email cannot be queued or dispatched, and
  existing queued deliveries are cancelled. Requests already handed to Gmail
  cannot be recalled. The migration associates identifiable legacy publicity
  and availability queue keys with their project; older messages without
  reliable attribution are not guessed at or touched.
- Closeout does not unpublish Playbill, settle a Budget item, revoke Google
  Group membership, or delete calendar events. Review reminders maintained in
  other apps separately.
- Reopening restores the project to **Active Work**, with live workflows still
  paused. **Resume Operations** is separate and can re-enable existing,
  unexpired forms and reminders. Email queued before closeout is never
  automatically restarted.

Apply `202611290400_production_closeout.sql` before deploying the app. On a
disposable test project, verify all three steps, confirm the project appears in
the Archive but not Operations, verify existing signed records remain visible,
and open a public response link without logging in to check the closed state.
Reopen and verify automations stay paused before deliberately resuming.
