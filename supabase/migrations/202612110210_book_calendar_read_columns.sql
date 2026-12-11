begin;

-- The participant Book reads published schedule details and embeds their calendar rows.
grant select (id,project_id,title,starts_at,ends_at,location,status,updated_at)
  on app_production_management.calendar_items to service_role;

notify pgrst,'reload schema';
commit;
