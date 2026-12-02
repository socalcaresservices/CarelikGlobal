-- READ-ONLY reconciliation of the Dashboard hours and value figures against their source rows (TEST or a local database). Writes nothing (read-only transaction).
--   bash TEST_DB_SESSION.sh psql -X -A -F ' | ' -v org=<organization uuid> -v month=2026-11-01 -f CHECK_DASHBOARD_RECONCILIATION.sql
-- Every hours figure on the Dashboard is a sum of the per-authorization rows of ogevia_api.list_monthly_service_summary (the server function the Dashboard's own report uses).
-- Sections: A parameters | B one row per authorization | C the Dashboard totals | D reservations by lifecycle bucket | E the rows behind "reserved on shifts with no visit record"
--           F every shift longer than 12 hours (a shift that ends on the next day) | G reservations whose authorization is not in the month's rows
-- No client name, address or caregiver name is printed: client and caregiver CODES only. The money is the agency's own rates; it needs no other access.
-- @@
begin read only;
-- @@
-- The report functions answer only to a signed-in person, so this transaction (and only this one) takes the context of the agency's active owner, exactly as the API does for that
-- person's request. begin_request sets two transaction-local settings and writes nothing; the context ends with the rollback below.
select ogevia_api.begin_request((select u.cognito_sub from ogevia.organization_memberships m join ogevia.app_users u on u.id = m.user_id
                                  where m.organization_id = :'org'::uuid and m.role = 'organization_owner' and m.status = 'active' and u.status = 'active' order by m.created_at limit 1), gen_random_uuid()) as actor_context;
-- @@
select 'A' as sec, :'org'::uuid as organization, date_trunc('month', :'month'::date)::date as month_start,
       (date_trunc('month', :'month'::date) + interval '1 month')::date as month_end, (now() at time zone 'America/Los_Angeles') as captured_la_time;
-- @@
with s as (select * from ogevia_api.list_monthly_service_summary(:'org'::uuid, date_trunc('month', :'month'::date)::date, null)),
rate as (select distinct on (a.lineage_id) a.lineage_id, a.hourly_rate_cents from ogevia.client_authorizations a join s on s.authorization_lineage_id = a.lineage_id order by a.lineage_id, a.version_number desc)
select 'B' as sec, s.client_code, s.service_name, left(s.authorization_lineage_id::text, 8) as lineage, s.authorization_period_start as period_start, s.authorization_period_end as period_end,
       round(s.authorized_minutes / 60.0, 2) as authorized_h, round(s.worked_minutes / 60.0, 2) as worked_h, round(s.billable_minutes / 60.0, 2) as billable_h,
       round(s.reserved_minutes / 60.0, 2) as reserved_h, round(s.reserved_reconcile_minutes / 60.0, 2) as reserved_no_visit_h,
       round(greatest(s.remaining_minutes, 0) / 60.0, 2) as unused_h, round(greatest(s.hours_left_minutes, 0) / 60.0, 2) as hours_left_h, round(s.hours_over_limit_minutes / 60.0, 2) as over_limit_h,
       r.hourly_rate_cents as rate_cents, round(greatest(s.remaining_minutes, 0)::numeric / 60 * r.hourly_rate_cents) as unused_value_cents,
       case when s.remaining_minutes is distinct from s.hours_left_minutes then 'unused_h and hours_left_h differ' end as flag
  from s left join rate r on r.lineage_id = s.authorization_lineage_id
 order by s.client_code, s.service_name, s.authorization_period_start;
-- @@
with s as (select * from ogevia_api.list_monthly_service_summary(:'org'::uuid, date_trunc('month', :'month'::date)::date, null)),
rate as (select distinct on (a.lineage_id) a.lineage_id, a.hourly_rate_cents from ogevia.client_authorizations a join s on s.authorization_lineage_id = a.lineage_id order by a.lineage_id, a.version_number desc)
select 'C' as sec, count(*) as authorizations,
       round(sum(s.authorized_minutes) / 60.0, 1) as authorized_h,
       round(sum(s.worked_minutes) / 60.0, 1) as worked_h,
       round(sum(greatest(s.hours_left_minutes, 0)) / 60.0, 1) as available_to_schedule_h,
       round(sum(s.reserved_reconcile_minutes) / 60.0, 1) as reserved_no_visit_h,
       round(sum(greatest(s.remaining_minutes, 0)::numeric / 60 * r.hourly_rate_cents) filter (where r.hourly_rate_cents is not null)) / 100 as unused_value_dollars,
       count(*) filter (where r.hourly_rate_cents is null) as authorizations_without_rate,
       round((sum(greatest(s.remaining_minutes, 0)) - sum(greatest(s.hours_left_minutes, 0))) / 60.0, 1) as unused_minus_available_h
  from s left join rate r on r.lineage_id = s.authorization_lineage_id;
-- @@
select 'D' as sec, coalesce(ogevia.reservation_bucket(r.id), 'not held (counted as used or released)') as bucket, count(*) as reservations, round(sum(r.reserved_minutes) / 60.0, 2) as hours
  from ogevia.authorization_reservations r
 where r.organization_id = :'org'::uuid and r.released_at is null
   and r.service_date >= date_trunc('month', :'month'::date)::date and r.service_date < (date_trunc('month', :'month'::date) + interval '1 month')::date
 group by 2 order by 2;
-- @@
select 'E' as sec, c.client_code, sv.name as service, (sh.starts_at at time zone 'America/Los_Angeles') as shift_start_la, (sh.ends_at at time zone 'America/Los_Angeles') as shift_end_la,
       round(extract(epoch from (sh.ends_at - sh.starts_at)) / 3600, 2) as shift_hours, round(r.reserved_minutes / 60.0, 2) as reserved_h, sh.status as shift_status,
       cr.caregiver_code, left(r.authorization_lineage_id::text, 8) as lineage, ogevia.reservation_bucket(r.id) as bucket,
       (select d.outcome from ogevia.shift_reconciliations d where d.shift_id = r.shift_id order by d.decided_at desc, d.id desc limit 1) as decision,
       left(r.shift_id::text, 8) as shift
  from ogevia.authorization_reservations r
  join ogevia.shifts sh on sh.id = r.shift_id
  join ogevia.clients c on c.id = sh.client_id
  left join ogevia.services sv on sv.id = sh.service_id
  left join ogevia.caregiver_records cr on cr.id = sh.caregiver_record_id
 where r.organization_id = :'org'::uuid and r.released_at is null
   and r.service_date >= date_trunc('month', :'month'::date)::date and r.service_date < (date_trunc('month', :'month'::date) + interval '1 month')::date
   and ogevia.reservation_bucket(r.id) in ('unreconciled', 'awaiting_record')
 order by sh.starts_at;
-- @@
select 'F' as sec, c.client_code, (sh.starts_at at time zone 'America/Los_Angeles') as shift_start_la, (sh.ends_at at time zone 'America/Los_Angeles') as shift_end_la,
       round(extract(epoch from (sh.ends_at - sh.starts_at)) / 3600, 2) as shift_hours, sh.status as shift_status, cr.caregiver_code,
       (select round(sum(r.reserved_minutes) / 60.0, 2) from ogevia.authorization_reservations r where r.shift_id = sh.id and r.released_at is null) as reserved_h,
       (select string_agg(ogevia.reservation_bucket(r.id), ',') from ogevia.authorization_reservations r where r.shift_id = sh.id and r.released_at is null) as bucket,
       (select count(*) from ogevia.service_visits v where v.scheduled_shift_id = sh.id and v.status not in ('voided', 'corrected')) as visits_linked,
       left(sh.id::text, 8) as shift
  from ogevia.shifts sh
  join ogevia.clients c on c.id = sh.client_id
  left join ogevia.caregiver_records cr on cr.id = sh.caregiver_record_id
 where sh.organization_id = :'org'::uuid and sh.ends_at - sh.starts_at > interval '12 hours'
 order by sh.starts_at;
-- @@
select 'G' as sec, count(*) as reservations_outside_the_month_rows, round(coalesce(sum(r.reserved_minutes), 0) / 60.0, 2) as hours
  from ogevia.authorization_reservations r
 where r.organization_id = :'org'::uuid and r.released_at is null
   and r.service_date >= date_trunc('month', :'month'::date)::date and r.service_date < (date_trunc('month', :'month'::date) + interval '1 month')::date
   and not exists (select 1 from ogevia_api.list_monthly_service_summary(:'org'::uuid, date_trunc('month', :'month'::date)::date, null) s where s.authorization_lineage_id = r.authorization_lineage_id);
-- @@
rollback;
