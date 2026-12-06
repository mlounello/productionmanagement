# Administrative audition rescheduling

Apply `202612060100_admin_audition_rescheduling.sql` before deploying the app. Use the existing Siena Gmail connection and audition Calendar settings; no new environment variables or Calendar Bridge version are required.

1. In a staging production, create an audition registration with a test inbox and an attachment. Save its original private confirmation link. Publish an additional slot in the same audition category.
2. In **Auditions → Applicants**, expand the registration and choose **Reschedule Audition**. The same action is available from **Audition session rosters**. Pick the new time, optionally add an internal note, and confirm. For manually paired requirements, select both new times in the same dialog; automatic group-call reservations follow their existing links.
3. Check that the old slot has an opening and the new slot shows the applicant. Confirm that the original private link, registration timestamp, answers, attachments, room roster, and director packet reflect the expected record and new time. Close the public form and repeat; the existing private confirmation page should show the changed time without reopening self-service.
4. Try a full slot. A director without project-management rights cannot override its capacity. A production manager or producer can explicitly permit an override. Check **Reschedule history** for the move, reason, override, and email status. Linked automatic group calls still require an open seat.
5. Verify that the default notification reaches the test inbox with both times, location and instructions. Verify that turning it off suppresses the ProdMind email, but not Google Calendar’s own guest updates. Compare both Calendar events. If the old event needs repair, use **Sync all current bookings** so both events are reconciled.
6. Verify that a confirmed Gmail failure can be retried from the latest history entry. Uncertain delivery is not retried blindly; first check Siena Sent. A newer schedule makes an older queued notice ineligible for delivery.

Cancelled and checked-in/completed registrations cannot be moved; this workflow is for initial auditions, not callback invitations. Staff can use published, open, upcoming slots after public registration closes. The app does not create a replacement registration or change the configured capacity.

## Remove an empty audition block

After applying `202612060200_retire_audition_blocks.sql` and deploying, open **Auditions → Audition & Callback Blocks**, expand the empty block, and choose **Remove audition block**. Move active applicants out first. If another block automatically books it, or an audition form maps to it, remove that link first.

Removed blocks remain in history but disappear from booking choices. ProdMind removes their linked Google Calendar events; check the old event is gone and the applicant’s new event is still present. Run **Sync all current bookings** and verify the removed event does not come back. If Calendar is temporarily unavailable, try **Retry Calendar cleanup** under **Removed blocks**. This uses the existing Calendar Bridge.
