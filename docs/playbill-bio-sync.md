# Two-way Playbill bio sync

- A Production Management draft stays local. Person approval sends it to
  Playbill as **Submitted**, without publishing the program.
- An edit made in Playbill is mirrored to the linked production copy when
  Production Management has no competing edit. Playbill approval, return,
  and lock statuses are mirrored as well.
- The check requires a unique existing project-to-show and person-to-record
  link in the same Playbill program. It does not infer a match from a name.
  Person-approved outbound copy can still prepare its assignment dependency
  using a unique email match in the program.
- A shared bio baseline includes formatting. With no baseline, only identical
  bios or an empty Production Management copy can be matched automatically.
  Legacy differing nonempty bios, ambiguous links, and competing edits go to
  **Sync review**. Both versions are retained and approval reminders are held.
  **Publicity → person → Check Playbill sync** is an optional diagnostic that
  shows both copies when identity is verified. Review and agree on which copy
  to keep, edit the appropriate unlocked copy, and check again.
- Matching approved bios repair missing approval links on editable shows
  without resubmitting the bio or replacing different headshots. Published
  programs and locked Playbill entries are read-only; their status can still
  be mirrored by the verified links. Exempt and closed productions are skipped.
- The existing scheduled publicity run also checks linked records, including
  ones that aren't eligible for reminders. It rotates through older records
  in batches. Ordinary Playbill edits are captured by the existing database
  trigger, without waiting for the batch.

Apply `202611290500_bidirectional_playbill_bios.sql` before deploying the
updated app. Smoke-test one linked disposable production in both directions
and verify a deliberate conflict preserves both copies. The SQL regression
test runs only against a disposable local database.
