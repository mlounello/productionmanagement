begin;

-- The private receipt only needs to know which document fields already have
-- files. Keep file bytes and all other attachment columns out of this grant.
grant select (submission_id, field_key, file_name)
  on app_production_management.audition_files to service_role;

-- The app's service-only RPC checks both tokens, the closing date, and the
-- save revisions before writing. Let that RPC own the transaction rather than
-- giving its caller broad insert/delete privileges on the bookings table.
alter function app_production_management.edit_applicant_audition(
  uuid, uuid, timestamptz, timestamptz, jsonb, jsonb
) security definer;

revoke all on function app_production_management.edit_applicant_audition(
  uuid, uuid, timestamptz, timestamptz, jsonb, jsonb
) from public, anon, authenticated;

commit;
