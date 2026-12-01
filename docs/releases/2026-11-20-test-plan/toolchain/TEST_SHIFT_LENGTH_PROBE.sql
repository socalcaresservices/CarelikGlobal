-- PROBE for the 0133 shift-length limit. Tries to write a 22-hour shift DIRECTLY into the TEST database as the administrator database user, which no screen or API route can do,
-- and rolls back whatever happens, so nothing is ever kept. Expect an ERROR containing "longer than 12 hours" (that is the PASS); a successful insert would mean the guard is missing,
-- and is still rolled back.
--   bash TEST_DB_SESSION.sh psql -X -A -v org=<agency uuid> -f TEST_SHIFT_LENGTH_PROBE.sql
-- @@
begin;
-- @@
insert into ogevia.shifts (organization_id, client_id, service_id, starts_at, ends_at)
select :'org'::uuid, c.id, s.id, timestamptz '2027-03-01 04:50:00-08', timestamptz '2027-03-02 03:00:00-08'
  from ogevia.clients c cross join ogevia.services s where c.organization_id = :'org'::uuid and s.organization_id = :'org'::uuid limit 1;
-- @@
rollback;
