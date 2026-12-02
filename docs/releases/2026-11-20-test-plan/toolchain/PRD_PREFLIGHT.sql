-- READ-ONLY production pre-flight (ogevia_prd). Counts and masked values only; no name, address, contact or client record is returned. Writes nothing.
--   run through the approved access window:  bash PRD_READONLY_SQL.sh PRD_PREFLIGHT.sql
-- Answers: is readiness enforcement already on in production; do duplicate emails exist (migration 0121 stops NEW ones); how big is the database (restore time); how many rows exist.
begin read only;
select '1 readiness enforcement' as check, organization_id::text as org, coalesce(enforcement_active_from::text, 'OFF (report only)') as value, 'service_checks=' || service_checks::text as detail
  from ogevia.organization_readiness_settings order by 2;
select '2 agencies' as check, count(*)::text as org, '' as value, '' as detail from ogevia.organizations;
with a as (
  select organization_id, lower(btrim(contact_email)) as em, 'caregiver contact' as kind, caregiver_record_id::text as who from ogevia.caregiver_contacts where nullif(btrim(contact_email), '') is not null
  union all select organization_id, lower(btrim(email)), 'caregiver invitation', caregiver_record_id::text from ogevia.caregiver_invitations
  union all select organization_id, lower(btrim(contact_email)), 'staff contact', id::text from ogevia.staff_profiles where nullif(btrim(contact_email), '') is not null
  union all select organization_id, lower(btrim(login_email)), 'staff sign-in', id::text from ogevia.staff_profiles where nullif(btrim(login_email), '') is not null
)
select '3 duplicate emails (same agency)' as check, left(em, 1) || '***@' || split_part(em, '@', 2) as org, count(distinct who)::text as value, string_agg(distinct kind, ', ') as detail
  from a group by organization_id, em having count(distinct who) > 1;
select '4 database size (bytes)' as check, pg_database_size(current_database())::text as org, pg_size_pretty(pg_database_size(current_database())) as value, '' as detail;
select '5 row counts' as check, 'clients' as org, count(*)::text as value, '' as detail from ogevia.clients
union all select '5 row counts', 'caregiver_records', count(*)::text, '' from ogevia.caregiver_records
union all select '5 row counts', 'shifts', count(*)::text, '' from ogevia.shifts
union all select '5 row counts', 'service_visits', count(*)::text, '' from ogevia.service_visits
union all select '5 row counts', 'open shifts (no caregiver)', count(*)::text, '' from ogevia.shifts where caregiver_user_id is null and status not in ('cancelled');
rollback;
