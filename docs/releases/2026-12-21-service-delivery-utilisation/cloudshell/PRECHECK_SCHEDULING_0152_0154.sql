-- READ-ONLY. TEST (ogevia_sv_test) only. Writes nothing. Run through TEST_DB_SESSION.sh (see PRECHECK_SCHEDULING_0152_0154.sh).
-- Counts only: no client, caregiver or shift identifiers are printed. Output: name|t or f|detail. Any f = STOP.
\set ON_ERROR_STOP on
begin read only;
select 'target database is ogevia_sv_test, not production', current_database() = 'ogevia_sv_test' and current_database() not like '%prd%', current_database();
select 'ledger prerequisites for 0150-0154 recorded (0026, 0040, 0042, 0063)', (select count(*) from ogevia_meta.schema_migrations where version in ('0026', '0040', '0042', '0063')) = 4, '';
select 'target migrations 0150-0154 not yet in the ledger', not exists (select 1 from ogevia_meta.schema_migrations where version between '0150' and '0154'), coalesce((select string_agg(version, ',') from ogevia_meta.schema_migrations where version >= '0145'), 'none at or above 0145');
-- 0152 refuses NEW identical shifts only. Existing exact duplicates are listed as a count for the owner to review (informational, never blocks).
select 'info: scheduled shifts that are exact duplicates of another (count of groups)', true,
  (select count(*) from (select 1 from ogevia.shifts where status = 'scheduled' group by organization_id, client_id, service_id, caregiver_record_id, starts_at, ends_at having count(*) > 1) g)::text;
-- 0154 turns "two caregivers at once" ON by itself for any service that already has overlapping scheduled shifts for one client. Counts only.
select 'info: overlapping scheduled shift pairs, same client and service (pairs)', true,
  (select count(*) from ogevia.shifts s1 join ogevia.shifts s2 on s1.organization_id = s2.organization_id and s1.client_id = s2.client_id and s1.service_id = s2.service_id and s1.id < s2.id and s1.status = 'scheduled' and s2.status = 'scheduled' and s1.starts_at < s2.ends_at and s1.ends_at > s2.starts_at)::text;
select 'info: SERVICES that 0154 would turn two-caregivers-at-once On for (the setting is per service for the whole agency; only overlaps that have not ended count)', true,
  (select count(distinct s1.service_id) from ogevia.shifts s1 join ogevia.shifts s2 on s1.organization_id = s2.organization_id and s1.client_id = s2.client_id and s1.service_id = s2.service_id and s1.id < s2.id and s1.status = 'scheduled' and s2.status = 'scheduled' and s1.starts_at < s2.ends_at and s1.ends_at > s2.starts_at and s1.ends_at > now() and s2.ends_at > now())::text;
select 'info: caregiver self-overlaps among scheduled shifts (pairs; the application already refuses these)', true,
  (select count(*) from ogevia.shifts s1 join ogevia.shifts s2 on s1.organization_id = s2.organization_id and s1.caregiver_record_id = s2.caregiver_record_id and s1.id < s2.id and s1.status = 'scheduled' and s2.status = 'scheduled' and s1.starts_at < s2.ends_at and s1.ends_at > s2.starts_at)::text;
select 'info: scheduled shifts in total', true, (select count(*) from ogevia.shifts where status = 'scheduled')::text;
rollback;
