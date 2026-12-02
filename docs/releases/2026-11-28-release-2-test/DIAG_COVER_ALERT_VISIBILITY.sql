-- READ-ONLY diagnostic (TEST only). Writes nothing. For the MOST RECENT cover-shift alert: for each person who was alerted, does that person pass every condition
-- the caregiver's "Open shifts" list applies (ogevia_api.list_open_shifts, migration 0117)? Any false column names the reason the shift is not shown to them.
-- Output holds caregiver codes and yes/no only: no names, no client details.
--   bash TEST_DB_SESSION.sh psql -X -f docs/releases/2026-11-28-release-2-test/DIAG_COVER_ALERT_VISIBILITY.sql
\set ON_ERROR_STOP on
with last_alert as (
  select n.organization_id, n.shift_id, n.created_at from ogevia.user_notifications n
   where n.category = 'cover_shift' and n.shift_id is not null order by n.created_at desc limit 1
), s as (select sh.* from ogevia.shifts sh join last_alert la on la.shift_id = sh.id),
rcpt as (
  select distinct n.recipient_user_id as uid, bool_or(n.in_app) as in_app, bool_or(d.channel = 'email') as email_queued
    from ogevia.user_notifications n join last_alert la on la.shift_id = n.shift_id and la.organization_id = n.organization_id
    left join ogevia.notification_deliveries d on d.notification_id = n.id
   where n.category = 'cover_shift' group by n.recipient_user_id
), rec as (
  select r.uid, (select cr.id from ogevia.caregiver_records cr where cr.organization_id = (select organization_id from s) and cr.linked_user_id = r.uid and cr.deleted_at is null
                  order by case when cr.status in ('active', 'ready') then 0 else 1 end, cr.updated_at desc limit 1) as rid
    from rcpt r
)
select coalesce((select cr.caregiver_code from ogevia.caregiver_records cr where cr.id = rec.rid), 'no care-team record') as person,
       r.in_app as alert_in_app, r.email_queued as alert_email,
       exists (select 1 from ogevia.organization_memberships m join ogevia.organizations o on o.id = m.organization_id
                where m.organization_id = (select organization_id from s) and m.user_id = rec.uid and m.status = 'active' and m.role = 'caregiver' and o.status = 'active') as "1 active caregiver account",
       ((select status from s) = 'scheduled' and (select ends_at from s) > now() and (select starts_at from s) < now() + interval '14 days') as "2 shift scheduled, upcoming, within 14 days",
       (select ogevia.shift_coverage_state(s) from s) = 'needs_coverage' as "3 shift needs coverage",
       not ogevia.shift_is_care_request((select id from s)) as "4 not a care request",
       exists (select 1 from ogevia.caregiver_assignments ca, s where ca.organization_id = s.organization_id and ca.caregiver_user_id = rec.uid and ca.client_id = s.client_id
                and (s.service_id is null or ca.service_id = s.service_id) and ca.is_active
                and ogevia.organization_local_date(s.organization_id, now()) >= ca.effective_start
                and (ca.effective_end is null or ogevia.organization_local_date(s.organization_id, now()) <= ca.effective_end)) as "5 assigned to this client and service",
       coalesce((select ogevia.cover_in_audience(s.organization_id, s, rec.rid) from s), false) as "6 in the alert's office audience",
       not exists (select 1 from ogevia.shift_coverage_events e join ogevia.caregiver_records cr on cr.id = e.original_caregiver_record_id, s
                    where e.shift_id = s.id and e.event_type = 'called_out' and cr.linked_user_id = rec.uid) as "7 did not call out of it",
       not exists (select 1 from ogevia.service_visits v, s where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected')) as "8 no visit started on it"
  from rec join rcpt r on r.uid = rec.uid
 order by 1;
-- The shift itself (codes and times only)
select s.id as shift, s.status, ogevia.shift_coverage_state(s) as coverage, s.starts_at, s.ends_at,
       (select o.name from ogevia.offices o where o.id = ogevia.cover_office_for(s.organization_id, s)) as alert_office,
       (select count(*) from ogevia.user_notifications n where n.shift_id = s.id and n.category = 'cover_shift') as people_alerted
  from ogevia.shifts s where s.id = (select shift_id from ogevia.user_notifications where category = 'cover_shift' and shift_id is not null order by created_at desc limit 1);
