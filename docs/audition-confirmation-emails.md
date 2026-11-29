# Audition confirmation emails

Apply `202611280200_audition_confirmation_emails.sql` before deploying the app. The rollout does not email existing applicants or alter their saved registrations.

1. In the project’s **Auditions → Google Calendar**, enable invitations and test the connection.
2. In **Auditions → Confirmation email**, turn on automatic audition confirmations. Optionally turn on **Include audition practice materials**, paste the Google Drive folder link, and save. Verify that an applicant can open the link.
3. Keep **Applicants may reschedule** on in the audition form if they should be able to change their own slots. Registration closure and any earlier block rescheduling deadline are enforced on the server.
4. Submit a controlled test registration using an email you control. Verify the Calendar invite(s), the branded confirmation in the inbox, and the private edit link. After closing a test form, the same link should show a read-only receipt and no longer allow changes.

The email goes through the Siena Gmail delivery queue when all booked slots have synced. A partial or failed calendar sync does not send a confirmation. Individual calendar resync can pick up a previously unsynced eligible registration; it does not backfill old registrations or send a second confirmation. See **Settings → Email Delivery** for Gmail delivery status and ready queued messages.

Applicants can edit their form responses and replace their attachments while registration is open. The original email stays fixed; applicant edits do not rewrite the linked People profile. Calendar invitations follow booking changes. The original confirmation email is a snapshot; the private receipt shows current bookings.
