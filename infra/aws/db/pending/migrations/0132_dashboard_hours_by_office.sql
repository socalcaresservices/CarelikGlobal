-- 0132 (PENDING): Dashboard hours by location. The Dashboard's hours and value figures come from ogevia_api.get_utilisation_overview, which had no office filter.
-- This adds ONE implementation with an optional location (an office, or "no office") and turns the existing two-argument function into a wrapper that calls it with no
-- location, so the whole-agency figures are unchanged. The location rule is the one every Office filter uses: ANY of the client's offices (primary or secondary).
-- Nothing is stored or changed: two function definitions only. Tenant isolation, the visits.read gate and the billing.read gate on money are exactly as in 0079.
-- Rollback: rollback/0132_dashboard_hours_by_office.down.sql restores the 0079 two-argument function and drops the new one.

create function ogevia_api.get_utilisation_overview(p_organization_id uuid, p_month_start date, p_office_id uuid, p_no_office boolean)
returns table (
  service_id uuid,
  service_code text,
  service_name text,
  client_count integer,
  authorized_minutes integer,
  scheduled_minutes integer,
  worked_minutes integer,
  billable_minutes integer,
  review_minutes integer,
  approved_minutes integer,
  remaining_minutes integer,
  lineages_without_rate integer,
  billable_value_cents bigint,
  approved_value_cents bigint,
  unused_value_cents bigint,
  committed_minutes integer,
  over_limit_minutes integer,
  near_limit_authorizations integer,
  critical_authorizations integer,
  expiring_authorizations integer,
  reserved_minutes integer,
  held_review_minutes integer,
  needs_reconciliation_minutes integer,
  hours_billable_minutes integer,
  hours_rounding_minutes integer,
  hours_pending_minutes integer,
  hours_reserved_minutes integer,
  hours_left_minutes integer,
  hours_over_limit_minutes integer,
  hours_worked_not_billable_minutes integer
)
language sql
stable
security definer
set search_path = ogevia, pg_temp
as $$
  with ctx as (
    select ogevia.require_actor() as actor,
           ogevia.is_active_member(p_organization_id)
             and ogevia.has_permission(p_organization_id, 'visits.read') as can_read,
           ogevia.has_permission(p_organization_id, 'billing.read') as can_see_money,
           date_trunc('month', p_month_start::timestamp)::date as m0,
           (date_trunc('month', p_month_start::timestamp) + interval '1 month')::date as m1
  ),
  -- One row per client/service/lineage; the latest version only (0010).
  -- 0132: an optional location. The rule is the one every Office filter uses (people-facets): ANY of the client's offices (primary or secondary) is the chosen one;
  -- p_no_office keeps only clients with no office; choosing both returns nothing. Neither = the whole agency, exactly as before.
  summary as (
    select s.* from ctx, ogevia_api.list_monthly_service_summary(p_organization_id, ctx.m0, null) s
    where ctx.can_read
      and not (p_office_id is not null and p_no_office)
      and (    (p_office_id is null and not p_no_office)
            or (p_office_id is not null and exists (select 1 from ogevia.office_assignments oa where oa.organization_id = p_organization_id and oa.client_id = s.client_id and oa.office_id = p_office_id))
            or (p_no_office and not exists (select 1 from ogevia.office_assignments oa where oa.organization_id = p_organization_id and oa.client_id = s.client_id)) )
  ),
  lineage_rate as (
    select distinct on (a.lineage_id) a.lineage_id, a.hourly_rate_cents
    from ogevia.client_authorizations a
    join summary su on su.authorization_lineage_id = a.lineage_id
    order by a.lineage_id, a.version_number desc
  ),
  visit_values as (
    select va.lineage_id,
           sum(v.billable_minutes::numeric / 60 * va.hourly_rate_cents) filter (where va.hourly_rate_cents is not null) as billable_value,
           coalesce(sum(b.approved_minutes), 0)::integer as approved_minutes,
           sum(b.amount_cents) as approved_value
    from ctx
    join ogevia.service_visits v on v.organization_id = p_organization_id
     and v.service_date >= ctx.m0 and v.service_date < ctx.m1
     and v.status in ('signed', 'administrator_review')
    join ogevia.client_authorizations va on va.id = v.service_authorization_id
    left join ogevia.billing_approvals b on b.visit_id = v.id and b.voided_at is null
    where ctx.can_read
    group by va.lineage_id
  ),
  per_service as (
    select su.service_id, su.service_code, su.service_name,
           count(distinct su.client_id)::integer as client_count,
           sum(su.authorized_minutes)::integer as authorized_minutes,
           sum(su.worked_minutes)::integer as worked_minutes,
           sum(su.billable_minutes)::integer as billable_minutes,
           sum(su.review_minutes)::integer as review_minutes,
           coalesce(sum(vv.approved_minutes), 0)::integer as approved_minutes,
           -- 0057: what can still be scheduled is the sum of each authorization's unused time; an authorization over its limit never
           -- reduces another one's. The overage is reported beside it (authorized - committed = remaining - over limit).
           sum(greatest(su.remaining_minutes, 0))::integer as remaining_minutes,
           sum(su.committed_minutes)::integer as committed_minutes,
           sum(su.over_limit_minutes)::integer as over_limit_minutes,
           -- 0067: scheduled = reserved time not yet delivered (ahead + underway), from the reservation ledger in the agency's local month, so a shift that has
           -- already started is shown (F6) and the same reserved minutes feed every screen. Held-for-review and needs-reconciliation are shown apart.
           sum(su.reserved_ahead_minutes + su.reserved_underway_minutes)::integer as scheduled_minutes,
           sum(su.reserved_minutes)::integer as reserved_minutes,
           sum(su.reserved_review_minutes)::integer as held_review_minutes,
           sum(su.reserved_reconcile_minutes)::integer as needs_reconciliation_minutes,
           -- 0079: the same buckets as the per-authorization rows. hours_left sums ONLY the authorizations that still have time left and hours_over_limit sums
           -- the authorizations that are over; they are never netted against each other (an overage on one authorization does not use another one's time).
           sum(su.hours_billable_minutes)::integer as hours_billable_minutes,
           sum(su.hours_rounding_minutes)::integer as hours_rounding_minutes,
           sum(su.hours_pending_minutes)::integer as hours_pending_minutes,
           sum(su.hours_reserved_minutes)::integer as hours_reserved_minutes,
           sum(greatest(su.hours_left_minutes, 0))::integer as hours_left_minutes,
           sum(su.hours_over_limit_minutes)::integer as hours_over_limit_minutes,
           sum(su.hours_worked_not_billable_minutes)::integer as hours_worked_not_billable_minutes,
           (count(*) filter (where su.authorization_tier = 'near_limit'))::integer as near_limit_authorizations,
           (count(*) filter (where su.authorization_tier = 'critical'))::integer as critical_authorizations,
           (count(*) filter (where su.expiring_soon))::integer as expiring_authorizations,
           count(*) filter (where lr.hourly_rate_cents is null)::integer as lineages_without_rate,
           round(sum(vv.billable_value))::bigint as billable_value,
           sum(vv.approved_value)::bigint as approved_value,
           round(sum(greatest(su.remaining_minutes, 0)::numeric / 60 * lr.hourly_rate_cents) filter (where lr.hourly_rate_cents is not null))::bigint as unused_value
    from summary su
    left join lineage_rate lr on lr.lineage_id = su.authorization_lineage_id
    left join visit_values vv on vv.lineage_id = su.authorization_lineage_id
    group by su.service_id, su.service_code, su.service_name
  )
  select ps.service_id, ps.service_code, ps.service_name, ps.client_count, ps.authorized_minutes,
         ps.scheduled_minutes, ps.worked_minutes, ps.billable_minutes, ps.review_minutes,
         ps.approved_minutes, ps.remaining_minutes, ps.lineages_without_rate,
         case when ctx.can_see_money then ps.billable_value end,
         case when ctx.can_see_money then ps.approved_value end,
         case when ctx.can_see_money then ps.unused_value end,
         ps.committed_minutes, ps.over_limit_minutes, ps.near_limit_authorizations, ps.critical_authorizations, ps.expiring_authorizations,
         ps.reserved_minutes, ps.held_review_minutes, ps.needs_reconciliation_minutes,
         ps.hours_billable_minutes, ps.hours_rounding_minutes, ps.hours_pending_minutes, ps.hours_reserved_minutes, ps.hours_left_minutes, ps.hours_over_limit_minutes,
         ps.hours_worked_not_billable_minutes
  from ctx
  join per_service ps on true
  where ctx.actor is not null and ctx.can_read
  order by ps.service_name, ps.service_code;
$$;
revoke all on function ogevia_api.list_monthly_service_summary(uuid, date, uuid) from public;

-- The existing two-argument function keeps its signature and result columns; it now delegates, so there is one implementation.
create or replace function ogevia_api.get_utilisation_overview(p_organization_id uuid, p_month_start date)
returns table (
  service_id uuid, service_code text, service_name text, client_count integer, authorized_minutes integer, scheduled_minutes integer, worked_minutes integer, billable_minutes integer,
  review_minutes integer, approved_minutes integer, remaining_minutes integer, lineages_without_rate integer, billable_value_cents bigint, approved_value_cents bigint,
  unused_value_cents bigint, committed_minutes integer, over_limit_minutes integer, near_limit_authorizations integer, critical_authorizations integer, expiring_authorizations integer,
  reserved_minutes integer, held_review_minutes integer, needs_reconciliation_minutes integer, hours_billable_minutes integer, hours_rounding_minutes integer, hours_pending_minutes integer,
  hours_reserved_minutes integer, hours_left_minutes integer, hours_over_limit_minutes integer, hours_worked_not_billable_minutes integer
)
language sql stable security definer set search_path = ogevia, pg_temp
as $$ select * from ogevia_api.get_utilisation_overview(p_organization_id, p_month_start, null::uuid, false); $$;

revoke all on function ogevia_api.get_utilisation_overview(uuid, date, uuid, boolean) from public;
revoke all on function ogevia_api.get_utilisation_overview(uuid, date) from public;
grant execute on function ogevia_api.get_utilisation_overview(uuid, date, uuid, boolean) to ogevia_app;
grant execute on function ogevia_api.get_utilisation_overview(uuid, date) to ogevia_app;
