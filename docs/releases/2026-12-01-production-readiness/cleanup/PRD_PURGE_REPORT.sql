-- READ-ONLY report for the production test-data purge (shifts + inactive caregivers). Counts and MASKED values only: no full name, address, contact or client record.
-- Run by PRD_DELETE_SHIFTS.sh (before and after) inside the approved access window. Writes nothing.
\set ON_ERROR_STOP on
\pset pager off
\pset footer off
begin read only;
\echo == COUNTS
select 'shifts' as item, count(*) as n from ogevia.shifts
union all select 'open shifts (no caregiver, not cancelled)', count(*) from ogevia.shifts where caregiver_record_id is null and status <> 'cancelled'
union all select 'shift series', count(*) from ogevia.shift_series
union all select 'authorization reservations (all)', count(*) from ogevia.authorization_reservations
union all select 'authorization reservations (held, not released)', count(*) from ogevia.authorization_reservations where released_at is null
union all select 'shift coverage events', count(*) from ogevia.shift_coverage_events
union all select 'shift pickup requests', count(*) from ogevia.shift_pickup_requests
union all select 'shift readiness flags', count(*) from ogevia.shift_readiness_flags
union all select 'shift reconciliations', count(*) from ogevia.shift_reconciliations
union all select 'care requests tied to a shift', count(*) from ogevia.care_requests where assigned_shift_id is not null
union all select 'availability overrides tied to a shift', count(*) from ogevia.availability_overrides where shift_id is not null
union all select 'service visits (any)', count(*) from ogevia.service_visits
union all select 'service visits linked to a shift', count(*) from ogevia.service_visits where scheduled_shift_id is not null
union all select 'caregivers: active', count(*) from ogevia.caregiver_records where status = 'active'
union all select 'caregivers: ready/onboarding', count(*) from ogevia.caregiver_records where status in ('ready', 'onboarding')
union all select 'caregivers: inactive', count(*) from ogevia.caregiver_records where status = 'inactive'
union all select 'inactive caregivers with an app sign-in', count(*) from ogevia.caregiver_records where status = 'inactive' and linked_user_id is not null
union all select 'documents (requests) of inactive caregivers', count(*) from ogevia.staff_documents d join ogevia.caregiver_records c on c.id = d.caregiver_record_id where c.status = 'inactive'
union all select 'uploaded files (versions) of inactive caregivers', count(*) from ogevia.document_versions v join ogevia.staff_documents d on d.id = v.document_id join ogevia.caregiver_records c on c.id = d.caregiver_record_id where c.status = 'inactive'
union all select 'audit events (stay as history)', count(*) from ogevia.audit_events;
\echo == PROTECTED RECORDS that stop a hard delete (these tables never allow deletes; the purge keeps what depends on them)
select 'shifts with a reconciliation record' as item, count(distinct shift_id) as n from ogevia.shift_reconciliations
union all select 'shift series with skipped-date records', count(distinct series_id) from ogevia.shift_series_skipped_dates
union all select 'inactive caregivers with CPR/TB extension records', count(distinct e.caregiver_record_id) from ogevia.caregiver_cpr_tb_extensions e join ogevia.caregiver_records c on c.id = e.caregiver_record_id where c.status = 'inactive'
union all select 'inactive caregivers with background-check events', count(distinct e.caregiver_record_id) from ogevia.caregiver_background_check_events e join ogevia.caregiver_records c on c.id = e.caregiver_record_id where c.status = 'inactive'
union all select 'inactive caregivers with work-approval history', count(distinct w.caregiver_record_id) from ogevia.caregiver_work_approvals w join ogevia.caregiver_records c on c.id = w.caregiver_record_id where c.status = 'inactive'
union all select 'inactive caregivers with compliance holds', count(distinct h.caregiver_record_id) from ogevia.caregiver_compliance_holds h join ogevia.caregiver_records c on c.id = h.caregiver_record_id where c.status = 'inactive';
\echo == PRIVILEGE GAPS of the purge role (ogevia_owner) in schema ogevia: table | table owner | can read | can delete   (empty = no gaps)
select c.relname as table_name, c.relowner::regrole::text as table_owner, has_table_privilege('ogevia_owner', c.oid, 'SELECT') as can_read, has_table_privilege('ogevia_owner', c.oid, 'DELETE') as can_delete
  from pg_class c where c.relnamespace = 'ogevia'::regnamespace and c.relkind = 'r'
   and not (has_table_privilege('ogevia_owner', c.oid, 'SELECT') and has_table_privilege('ogevia_owner', c.oid, 'DELETE')) order by 1;
\echo == AUTHORIZATIONS (current): authorized vs held vs used. Remaining = authorized - held - used; it equals authorized when held = 0 and used = 0.
select count(*) as current_authorizations,
       coalesce(sum(a.monthly_authorized_minutes), 0) as monthly_authorized_minutes_total,
       coalesce((select sum(r.reserved_minutes) from ogevia.authorization_reservations r where r.released_at is null), 0) as held_minutes_total,
       (select count(*) from ogevia.service_visits v where v.status <> 'voided') as visits_counted
  from ogevia.client_authorizations a where a.is_current and a.deleted_at is null;
\echo == INACTIVE CAREGIVERS (masked): code | name | status | agency | has app sign-in | rows in append-only tables that will block deletion
select c.caregiver_code, left(coalesce(c.first_name, ''), 1) || '*** ' || left(coalesce(c.last_name, ''), 1) || '***' as masked_name, c.status,
       left(c.organization_id::text, 8) as agency, (c.linked_user_id is not null) as has_signin,
       (select count(*) from ogevia.staff_documents d where d.caregiver_record_id = c.id) as documents,
       (select count(*) from ogevia.caregiver_work_approvals w where w.caregiver_record_id = c.id) as work_approvals,
       (select count(*) from ogevia.caregiver_compliance_holds h where h.caregiver_record_id = c.id) as compliance_holds,
       (select count(*) from ogevia.caregiver_background_check_events e where e.caregiver_record_id = c.id) as background_events
  from ogevia.caregiver_records c where c.status = 'inactive' order by c.organization_id, c.caregiver_code;
\echo == SIGN-IN IDS of inactive caregivers (for the Cognito step): user id | cognito sub
select c.linked_user_id, u.cognito_sub from ogevia.caregiver_records c join ogevia.app_users u on u.id = c.linked_user_id where c.status = 'inactive' order by 1;
\echo == FILES of inactive caregivers (for the S3 step): object key | version id
select v.object_key, coalesce(v.s3_version_id, '') from ogevia.document_versions v join ogevia.staff_documents d on d.id = v.document_id join ogevia.caregiver_records c on c.id = d.caregiver_record_id where c.status = 'inactive' order by 1;
rollback;
