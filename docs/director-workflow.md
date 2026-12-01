# Director Workspace

Apply `202611290200_director_workflow.sql` before deploying. It adds separate callback-round notes and attendance, permits assigned directors to prepare eligible cast drafts, and adds a confirmed archive action.

1. **Audition groups:** Filter by group, date, or slot and check people in. Open **Review notes** for your own notes and recommendation. Other authorized reviewers’ notes appear below. Use **Team decision** and the role checkboxes for the shared callback or casting decision. Setting Cast makes drafts, not assignments.
2. **Prepare callbacks:** Add a group session or generate individual appointments. Save any per-applicant callback note, then prepare a named batch for recommended or individually selected applicants. Prepare separate batches for different groups if needed.
3. **Run callbacks:** Work through confirmed applicants. Callback attendance and personal notes are separate from the first round; the first-round reviews remain available for reference. Use the shared team decision to decide on offers.
4. **Prepare offers:** Confirm the role, optional coverage, duties, and message. **Save and prepare for owner review** creates the exact agreement without sending. Audition conflicts still prefill through the existing casting handoff.
5. **Owner review & send:** The owner reviews the exact callback messages or offer previews and explicitly sends. Directors do not gain delivery permissions. Acceptance and official release remain separate.

Use **Auditions → Applicants → Remove applicant** to archive an application after confirmation. It releases audition availability, expires callback links, withdraws eligible unsent drafts sourced from that audition, and attempts Calendar cleanup. It does not remove the person, files, notes, applicant record, project roles or access, or change any issued casting offer. A callback email already in flight cannot be recalled, but its invitation expires and later send attempts for the archived applicant are blocked.

## Director access and calendar guests

In **Auditions → Access**, select the director under **Grant access & email**. If access is active, choose **Send access email**. If it is pending, choose **Resend private invite**. Directors use the address that received the email and can return via **My audition workspaces** in the account menu. Calendar guests do not receive ProdMind access just by being invited to a slot.

Apply `202612010100_director_workspace_access.sql` before deploying the director directory and guest-list setting.

Calendar guest lists are private by default. After publishing Calendar Bridge v4 and testing the connection, use **Auditions → Google Calendar Invitations → Show the guest list on audition invitations in this production** to opt in. Invitees will see only other guests on their event, including email addresses, not the whole roster. Callbacks stay private. After saving (enabling or disabling), choose **Sync all current bookings** to update invitations already on the calendar. The event's Director Workspace link still requires a sign-in and project-specific permission.
