-- READ-ONLY diagnostic: why exceptions in Approvals > Visits & EVV > Needs action cannot be cleared. Counts, kinds, statuses and dates only: no names, no identifiers.
\set ON_ERROR_STOP on
\pset pager off
\pset footer off
\if :{?org_name}
\else
\set org_name 'SoCal Care Services'
\endif
begin read only;
select set_config('diag.org', (select id::text from ogevia.organizations where display_name = :'org_name' and (select count(*) from ogevia.organizations where display_name = :'org_name') = 1), true) as o \gset
select current_database() = 'ogevia_prd' or current_database() ~ '^ogevia_test_[0-9a-f]{12}$' as db_ok, coalesce(current_setting('diag.org', true), '') <> '' as org_ok \gset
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
\echo == 1. DOES THE OWNER ROLE HOLD THE PERMISSIONS THE SCREEN NEEDS (role table, then active owners in this agency)
select permission_key, bool_or(role = 'organization_owner') as owner_has_it from ogevia.role_permissions where permission_key in ('visits.read', 'visits.manage', 'shifts.manage') group by 1 order by 1;
select count(*) as active_owner_memberships from ogevia.organization_memberships where organization_id = current_setting('diag.org')::uuid and role = 'organization_owner' and status = 'active';
\echo == 2. EXCEPTION ROWS BY KIND AND STATUS (opened before / on or after the operational start 2027-01-01, agency-local date)
select e.kind, e.status, count(*) filter (where (e.opened_at at time zone o.timezone)::date < date '2027-01-01') as opened_before_2027, count(*) filter (where (e.opened_at at time zone o.timezone)::date >= date '2027-01-01') as opened_2027_on
  from ogevia.visit_exceptions e join ogevia.organizations o on o.id = e.organization_id where e.organization_id = current_setting('diag.org')::uuid group by 1, 2 order by 1, 2;
\echo == 3. OPEN / IN-REVIEW EXCEPTIONS: what each one points at (this decides whether resolving can stick)
select e.kind, e.status, coalesce(v.status::text, case when e.visit_id is null then '(no visit)' else '(visit row missing)' end) as visit_status, coalesce(s.status::text, case when e.shift_id is null and v.scheduled_shift_id is null then '(no shift)' else '(shift row missing)' end) as shift_status,
       coalesce((coalesce(s.starts_at, v.time_in) at time zone o.timezone)::date::text, '(no date)') as local_date, count(*) as exceptions
  from ogevia.visit_exceptions e join ogevia.organizations o on o.id = e.organization_id
  left join ogevia.service_visits v on v.id = e.visit_id left join ogevia.shifts s on s.id = coalesce(e.shift_id, v.scheduled_shift_id)
 where e.organization_id = current_setting('diag.org')::uuid and e.status in ('open', 'in_review') group by 1, 2, 3, 4, 5 order by 5, 1, 3, 4;
\echo == 4. RE-OPENED AFTER BEING RESOLVED: the same condition (same dedupe key) with a closed row AND a newer open row
select e.kind, count(distinct e.dedupe_key) as conditions_reopened
  from ogevia.visit_exceptions e where e.organization_id = current_setting('diag.org')::uuid and e.status in ('open', 'in_review')
   and exists (select 1 from ogevia.visit_exceptions p where p.organization_id = e.organization_id and p.dedupe_key = e.dedupe_key and p.id <> e.id and p.status in ('resolved', 'dismissed')) group by 1 order by 1;
\echo == 5. VISITS BY STATUS (the overdue check re-opens an exception for every visit still in draft)
select v.status, count(*) as visits, min((v.time_in at time zone o.timezone)::date) as first_local_date, max((v.time_in at time zone o.timezone)::date) as last_local_date
  from ogevia.service_visits v join ogevia.organizations o on o.id = v.organization_id where v.organization_id = current_setting('diag.org')::uuid group by 1 order by 1;
\echo == 6. WHAT FEEDS THE NEEDS-ACTION NUMBER (live attention items on visits and shifts, not the exception rows)
select kind, reason, queue, count(*) as open_items from ogevia.action_issue_state where organization_id = current_setting('diag.org')::uuid and status = 'open' group by 1, 2, 3 order by 1, 2, 3;
rollback;
\echo DIAGNOSTIC COMPLETE: read only, nothing changed
