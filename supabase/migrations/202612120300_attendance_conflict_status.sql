-- NOT APPLIED. Proposal B4 (docs/production-book-redesign/SLICE-B-PROPOSALS.md).
-- Do not run against the shared live database without explicit owner authorization.
-- Widens the allowed attendance statuses by one value ('conflict'). Touches only production_attendance:
-- no role acceptance, conflict-submission, or availability table is read or changed.
-- Rollback (only safe once no row uses 'conflict'; otherwise re-label those rows first):
--   update app_production_management.production_attendance set status='excused' where status='conflict';
--   alter table app_production_management.production_attendance drop constraint production_attendance_status_check;
--   alter table app_production_management.production_attendance add constraint production_attendance_status_check
--     check (status in ('unmarked','present','late','excused','absent','released_early'));

alter table app_production_management.production_attendance
  drop constraint production_attendance_status_check,
  add constraint production_attendance_status_check
  check (status in ('unmarked','present','late','excused','absent','conflict','released_early')) not valid;
alter table app_production_management.production_attendance
  validate constraint production_attendance_status_check;
