-- READ-ONLY production record counts for the January release (tracker rows I1, I2 and G10). Numbers only: no names, client codes or ids.
-- Run it BEFORE the first migration and AGAIN after the last one, and keep both outputs:   bash PRD_READONLY_SQL.sh PRD_JANUARY_COUNTS.sql
-- The January migrations add tables, columns and rules; they must not add, remove or change an existing record. So every number in the first block must be the same
-- before and after, except "audit events", which may only grow (people working in the app during the release write audit events).
-- The queries are the ones TEST used (docs/releases/2027-01-cleanup/step1/TEST_COUNTS.sh), so a count means the same in both places.
begin read only;
select 'clients' as record, count(*)::text as total from ogevia.clients
union all select 'caregiver records', count(*)::text from ogevia.caregiver_records
union all select 'shifts', count(*)::text from ogevia.shifts
union all select 'visits', count(*)::text from ogevia.service_visits
union all select 'punches', count(*)::text from ogevia.visit_punches
union all select 'visit confirmations', count(*)::text from ogevia.visit_confirmations
union all select 'authorizations', count(*)::text from ogevia.client_authorizations
union all select 'billing approvals', count(*)::text from ogevia.billing_approvals
union all select 'office assignments', count(*)::text from ogevia.office_assignments
union all select 'audit events (may only grow)', count(*)::text from ogevia.audit_events
union all select 'authorized minutes', coalesce(sum(monthly_authorized_minutes), 0)::text from ogevia.client_authorizations
union all select 'worked minutes', coalesce(floor(sum(extract(epoch from time_out - time_in)) / 60), 0)::text from ogevia.service_visits;
-- G10 (release checklist, section E): both numbers must be 0 before the release is called complete. The Owner or office staff assign the offices in the app.
select 'clients without exactly one office' as g10, count(*)::text as total from (
  select c.id from ogevia.clients c left join ogevia.office_assignments a on a.client_id = c.id and a.organization_id = c.organization_id
   where c.deleted_at is null group by c.id having count(a.id) <> 1) x
union all select 'caregivers without a primary office', count(*)::text from ogevia.caregiver_records cr
   where cr.deleted_at is null and cr.status <> 'inactive'
     and not exists (select 1 from ogevia.office_assignments a where a.caregiver_record_id = cr.id and a.is_primary);
rollback;
