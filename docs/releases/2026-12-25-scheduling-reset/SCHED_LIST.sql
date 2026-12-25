-- READ-ONLY: what is left on the scheduling calendar of one organization after the reset, and why. Dates, statuses and counts only: no names, no identifiers.
\set ON_ERROR_STOP on
\pset pager off
\pset footer off
\if :{?org_name}
\else
\set org_name 'SoCal Care Services'
\endif
begin read only;
select set_config('list.org', (select id::text from ogevia.organizations where display_name = :'org_name' and (select count(*) from ogevia.organizations where display_name = :'org_name') = 1), true) as o \gset
select current_database() = 'ogevia_prd' or current_database() ~ '^ogevia_test_[0-9a-f]{12}$' as db_ok, current_setting('list.org', true) is not null and current_setting('list.org', true) <> '' as org_ok \gset
\if :db_ok
\else
\echo REFUSED: not ogevia_prd
\quit 1
\endif
\if :org_ok
\else
\echo REFUSED: expected exactly one organization with that name
\quit 1
\endif
\echo == REMAINING SHIFTS BY MONTH AND STATUS (local agency date)
select to_char((s.starts_at at time zone o.timezone)::date, 'YYYY-MM') as month, s.status, count(*) as shifts
  from ogevia.shifts s join ogevia.organizations o on o.id = s.organization_id where s.organization_id = current_setting('list.org')::uuid group by 1, 2 order by 1, 2;
\echo == EACH REMAINING SHIFT: local date, status, why it is kept, held reservation minutes
select (s.starts_at at time zone o.timezone)::date as local_date, s.status,
       concat_ws(' + ',
         case when exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id) then 'service visit' end,
         case when exists (select 1 from ogevia.care_delivery_reports r where r.shift_id = s.id) then 'care report' end,
         case when exists (select 1 from ogevia.shift_reconciliations r where r.shift_id = s.id) then 'reconciliation' end,
         case when exists (select 1 from ogevia.user_notifications n where n.shift_id = s.id) then 'notification history' end,
         case when exists (select 1 from ogevia.visit_exceptions e where e.shift_id = s.id) then 'missed-visit exception history' end) as kept_because,
       coalesce((select sum(r.reserved_minutes) from ogevia.authorization_reservations r where r.shift_id = s.id and r.released_at is null), 0) as held_minutes
  from ogevia.shifts s join ogevia.organizations o on o.id = s.organization_id where s.organization_id = current_setting('list.org')::uuid order by 1, 2;
\echo == RECURRING SERIES
select status, count(*) as series, min(starts_on) as first_start, max(coalesce(ends_on, generated_through)) as last_date from ogevia.shift_series where organization_id = current_setting('list.org')::uuid group by 1;
\echo == FUTURE ACTIVE SHIFTS (local date today or later, not cancelled): these would show on a January calendar
select count(*) as future_active_shifts from ogevia.shifts s join ogevia.organizations o on o.id = s.organization_id
 where s.organization_id = current_setting('list.org')::uuid and s.status <> 'cancelled' and (s.starts_at at time zone o.timezone)::date >= (now() at time zone o.timezone)::date;
rollback;
\echo LIST COMPLETE: read only, nothing changed
