begin;

-- The save action validates edited answers against trusted form definitions.
-- Grant only the configuration columns it selects or filters by. Applicant
-- answers and files are stored separately and are not affected by this grant.
grant select (form_id, field_key, field_type, required, options, settings, conditional_logic)
  on app_production_management.audition_form_fields to service_role;

commit;
