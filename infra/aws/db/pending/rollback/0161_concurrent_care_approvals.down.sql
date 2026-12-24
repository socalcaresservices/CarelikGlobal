-- Rollback of 0161: drops the approval tables, functions, columns and permissions, and restores the 0154 trigger function. LOGIC AND NEW TABLES ONLY: approvals, reasons and their history are deleted by this
-- rollback (the audit rows written through write_audit stay). Shifts and visits are never touched.
create or replace function ogevia.shifts_no_exact_duplicate()
returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
begin
  if new.status <> 'scheduled' then return new; end if;
  if exists (
      select 1 from ogevia.shifts s
      where s.organization_id = new.organization_id and s.client_id = new.client_id and s.service_id is not distinct from new.service_id
        and s.caregiver_record_id is not distinct from new.caregiver_record_id and s.starts_at = new.starts_at and s.ends_at = new.ends_at
        and s.status = 'scheduled' and s.id is distinct from new.id) then
    raise exception 'This client already has this same shift (service, time and caregiver)' using errcode = 'OGC09';
  end if;
  -- the overlap rule is for NEW shifts and for moves in time, client, service or status; changing only the caregiver of a shift (call-out replacement, pickup) is not re-judged
  if new.service_id is not null
     and (tg_op = 'INSERT' or new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at or new.client_id is distinct from old.client_id
          or new.service_id is distinct from old.service_id or new.status is distinct from old.status)
     and not coalesce((select sv.allows_concurrent_care from ogevia.services sv where sv.id = new.service_id and sv.organization_id = new.organization_id), false)
     and exists (
      select 1 from ogevia.shifts s
      where s.organization_id = new.organization_id and s.client_id = new.client_id and s.service_id = new.service_id and s.status = 'scheduled'
        and s.id is distinct from new.id and s.starts_at < new.ends_at and s.ends_at > new.starts_at) then
    raise exception 'This client already has a shift for this service at an overlapping time. Two caregivers at once needs the service to allow concurrent care.' using errcode = 'OGC09';
  end if;
  return new;
end;
$$;

drop trigger cc_billing_approval_guard on ogevia.billing_approvals;
drop trigger cc_reservation_guard on ogevia.authorization_reservations;
drop function ogevia.cc_billing_approval_guard();
drop function ogevia.cc_reservation_guard();
drop function ogevia_api.list_visit_time_change_history(uuid, uuid);
drop function ogevia_api.get_concurrent_care_overview(uuid);
drop function ogevia_api.get_concurrent_care_hours(uuid, date);
CREATE OR REPLACE FUNCTION ogevia.authorization_month_usage(p_lineage_id uuid, p_service_date date, p_exclude_visit_id uuid DEFAULT NULL::uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
  select (
    select coalesce(sum(v.billable_minutes), 0)
    from ogevia.service_visits v
    join ogevia.client_authorizations a on a.id = v.service_authorization_id
    where a.lineage_id = p_lineage_id
      and v.service_date >= date_trunc('month', p_service_date::timestamp)::date
      and v.service_date < (date_trunc('month', p_service_date::timestamp) + interval '1 month')::date
      and v.status in ('signed', 'administrator_review')
      and v.id is distinct from p_exclude_visit_id
  ) + (
    select coalesce(sum(r.adjustment_minutes), 0)
    from ogevia.billing_rounding_adjustments r
    where r.authorization_lineage_id = p_lineage_id and r.voided_at is null
      and r.service_date >= date_trunc('month', p_service_date::timestamp)::date
      and r.service_date < (date_trunc('month', p_service_date::timestamp) + interval '1 month')::date
  ) + (
    -- 0036: minutes accepted from a late confirmation (the visit row keeps 0 billable).
    select coalesce(sum(d.accepted_minutes), 0)
    from ogevia.visit_review_decisions d
    join ogevia.service_visits v on v.id = d.visit_id
    join ogevia.client_authorizations a on a.id = v.service_authorization_id
    where a.lineage_id = p_lineage_id and d.revoked_at is null and d.decision = 'accept_late_confirmation'
      and v.service_date >= date_trunc('month', p_service_date::timestamp)::date
      and v.service_date < (date_trunc('month', p_service_date::timestamp) + interval '1 month')::date
      and v.status = 'administrator_review'
      and v.id is distinct from p_exclude_visit_id
  )::bigint;
$function$;

CREATE OR REPLACE FUNCTION ogevia.hours_breakdown(p_organization_id uuid, p_month_start date)
 RETURNS TABLE(lineage_id uuid, signed_minutes integer, late_accepted_minutes integer, in_review_minutes integer, rounding_minutes integer, pending_held_minutes integer, pending_unreserved_minutes integer, reserved_ahead_minutes integer, reserved_underway_minutes integer, reserved_reconcile_minutes integer, worked_not_billable_minutes integer, closed_not_billable_held_minutes integer, closed_not_billable_worked_minutes integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
  with bounds as (
    select date_trunc('month', p_month_start::timestamp)::date as m0,
           (date_trunc('month', p_month_start::timestamp) + interval '1 month')::date as m1
  ),
  vis as (
    select va.lineage_id, v.id as visit_id, v.status, coalesce(v.worked_minutes, 0) as worked, coalesce(v.billable_minutes, 0) as billable,
           coalesce((select sum(d.accepted_minutes) from ogevia.visit_review_decisions d
                     where d.visit_id = v.id and d.revoked_at is null and d.decision = 'accept_late_confirmation'), 0)::integer as late_min,
           exists (select 1 from ogevia.visit_review_decisions d
                   where d.visit_id = v.id and d.revoked_at is null and d.decision = 'close_not_billable') as closed_not_billable,
           ogevia.visit_unreserved_pending_minutes(v.id) as unreserved_pending,
           exists (select 1 from ogevia.authorization_reservations r
                   where r.shift_id = v.scheduled_shift_id and r.released_at is null and r.service_date >= b.m0 and r.service_date < b.m1
                     and ogevia.reservation_bucket(r.id) = 'held_review' and not ogevia.reservation_closed_not_billable(r.id)) as held_by_reservation
    from ogevia.service_visits v
    join ogevia.client_authorizations va on va.id = v.service_authorization_id
    cross join bounds b
    where v.organization_id = p_organization_id
      and v.service_date >= b.m0 and v.service_date < b.m1
      and v.status in ('signed', 'administrator_review', 'awaiting_signature')
  ),
  vagg as (
    select x.lineage_id,
           coalesce(sum(x.billable) filter (where x.status = 'signed'), 0)::integer as signed_minutes,
           coalesce(sum(x.late_min) filter (where x.status = 'administrator_review'), 0)::integer as late_accepted_minutes,
           coalesce(sum(x.billable) filter (where x.status = 'administrator_review' and not x.closed_not_billable), 0)::integer as in_review_minutes,
           coalesce(sum(x.billable) filter (where x.status = 'administrator_review' and x.closed_not_billable), 0)::integer as closed_carried_minutes,
           coalesce(sum(x.unreserved_pending), 0)::integer as pending_unreserved_minutes,
           coalesce(sum(x.worked) filter (where x.status = 'administrator_review' and x.closed_not_billable), 0)::integer as closed_worked_minutes,
           coalesce(sum(greatest(x.worked - (x.billable + case when x.status = 'administrator_review' then x.late_min else 0 end), 0)) filter (
             where x.status in ('signed', 'administrator_review') and not x.held_by_reservation and x.unreserved_pending = 0), 0)::integer as worked_not_billable_minutes
    from vis x group by x.lineage_id
  ),
  radj as (
    select r.authorization_lineage_id as lineage_id, coalesce(sum(r.adjustment_minutes), 0)::integer as rounding_minutes
    from ogevia.billing_rounding_adjustments r cross join bounds b
    where r.organization_id = p_organization_id and r.voided_at is null and r.service_date >= b.m0 and r.service_date < b.m1
    group by r.authorization_lineage_id
  ),
  res as (
    select r.authorization_lineage_id as lineage_id,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket = 'held_review' and not rb.closed), 0)::integer as pending_held_minutes,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket = 'held_review' and rb.closed), 0)::integer as closed_held_minutes,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket = 'ahead'), 0)::integer as ahead_minutes,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket = 'underway'), 0)::integer as underway_minutes,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket in ('unreconciled', 'awaiting_record')), 0)::integer as reconcile_minutes
    from ogevia.authorization_reservations r cross join bounds b
    cross join lateral (select ogevia.reservation_bucket(r.id) as bucket, ogevia.reservation_closed_not_billable(r.id) as closed) rb
    where r.organization_id = p_organization_id and r.released_at is null and r.service_date >= b.m0 and r.service_date < b.m1 and rb.bucket is not null
    group by r.authorization_lineage_id
  ),
  ids as (select vagg.lineage_id from vagg union select radj.lineage_id from radj union select res.lineage_id from res)
  select i.lineage_id,
         coalesce(g.signed_minutes, 0), coalesce(g.late_accepted_minutes, 0), coalesce(g.in_review_minutes, 0), coalesce(a.rounding_minutes, 0),
         coalesce(s.pending_held_minutes, 0), coalesce(g.pending_unreserved_minutes, 0),
         coalesce(s.ahead_minutes, 0), coalesce(s.underway_minutes, 0), coalesce(s.reconcile_minutes, 0),
         coalesce(g.worked_not_billable_minutes, 0),
         (coalesce(g.closed_carried_minutes, 0) + coalesce(s.closed_held_minutes, 0))::integer,
         coalesce(g.closed_worked_minutes, 0)
  from ids i
  left join vagg g on g.lineage_id = i.lineage_id
  left join radj a on a.lineage_id = i.lineage_id
  left join res s on s.lineage_id = i.lineage_id;
$function$;

CREATE OR REPLACE FUNCTION ogevia_api.list_monthly_service_summary(p_organization_id uuid, p_month_start date, p_client_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(client_id uuid, client_code text, service_id uuid, service_code text, service_name text, authorization_lineage_id uuid, authorization_period_start date, authorization_period_end date, authorized_minutes integer, worked_minutes integer, verified_minutes integer, billable_minutes integer, remaining_minutes integer, review_minutes integer, visit_count integer, reserved_minutes integer, adjustment_minutes integer, committed_minutes integer, over_limit_minutes integer, utilization_percent double precision, authorization_tier text, days_until_expiry integer, expiring_soon boolean, reserved_ahead_minutes integer, reserved_underway_minutes integer, reserved_review_minutes integer, reserved_reconcile_minutes integer, hours_billable_minutes integer, hours_rounding_minutes integer, hours_pending_minutes integer, hours_pending_review_minutes integer, hours_pending_held_minutes integer, hours_pending_unreserved_minutes integer, hours_reserved_minutes integer, hours_left_minutes integer, hours_over_limit_minutes integer, hours_worked_not_billable_minutes integer, hours_closed_not_billable_held_minutes integer, hours_closed_not_billable_worked_minutes integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
  with bounds as (
    select
      date_trunc('month', p_month_start::timestamp)::date as month_start,
      (date_trunc('month', p_month_start::timestamp) + interval '1 month')::date as month_end
  ),
  ranked_authorizations as (
    select
      a.*,
      row_number() over (
        partition by a.lineage_id
        order by a.version_number desc
      ) as version_rank
    from ogevia.client_authorizations a
    cross join bounds b
    where a.organization_id = p_organization_id
      and (p_client_id is null or a.client_id = p_client_id)
      and a.deleted_at is null
      and a.period_start < b.month_end
      and a.period_end >= b.month_start
  ),
  authorizations as (
    select *
    from ranked_authorizations
    where version_rank = 1
  ),
  usage as (
    select
      va.lineage_id,
      coalesce(sum(v.worked_minutes), 0)::integer as worked_minutes,
      coalesce(sum(v.verified_minutes), 0)::integer as verified_minutes,
      coalesce(sum(v.billable_minutes + (select coalesce(sum(d.accepted_minutes), 0) from ogevia.visit_review_decisions d where d.visit_id = v.id and d.revoked_at is null and d.decision = 'accept_late_confirmation')), 0)::integer as billable_minutes,
      coalesce(sum(v.worked_minutes) filter (where v.status = 'administrator_review'), 0)::integer as review_minutes,
      count(*)::integer as visit_count
    from ogevia.service_visits v
    join ogevia.client_authorizations va on va.id = v.service_authorization_id
    cross join bounds b
    where v.organization_id = p_organization_id
      and (p_client_id is null or v.client_id = p_client_id)
      and v.service_date >= b.month_start
      and v.service_date < b.month_end
      and v.status in ('signed', 'administrator_review')
    group by va.lineage_id
  ),
  -- Time held by assigned Care Request shifts that no signed visit has
  -- consumed yet (released when the linked visit is signed, 0013). The
  -- assignment cap counts it, so "remaining" must too.
  -- Approved billing rounding adjustments (0029) consume (or return) authorized time.
  adjusted as (
    select r.authorization_lineage_id as lineage_id, coalesce(sum(r.adjustment_minutes), 0)::integer as adjustment_minutes
    from ogevia.billing_rounding_adjustments r
    cross join bounds b
    where r.organization_id = p_organization_id and r.voided_at is null
      and r.service_date >= b.month_start and r.service_date < b.month_end
    group by r.authorization_lineage_id
  ),
  reserved as (
    -- 0067: the same reserved total as before, split by lifecycle bucket (ogevia.reservation_bucket) so every reserved minute is shown somewhere:
    -- ahead (shift not started), underway (started, or a visit still open), review (held while a linked visit is in review) and reconcile (the shift
    -- ended with no visit record: nothing is released until a person decides). ahead + underway + review + reconcile = reserved.
    select r.authorization_lineage_id as lineage_id, coalesce(sum(r.reserved_minutes), 0)::integer as reserved_minutes,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket = 'ahead'), 0)::integer as ahead_minutes,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket = 'underway'), 0)::integer as underway_minutes,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket = 'held_review'), 0)::integer as review_minutes,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket in ('unreconciled', 'awaiting_record')), 0)::integer as reconcile_minutes
    from ogevia.authorization_reservations r
    cross join bounds b
    cross join lateral (select ogevia.reservation_bucket(r.id) as bucket) rb
    where r.organization_id = p_organization_id
      and r.released_at is null
      and r.service_date >= b.month_start
      and r.service_date < b.month_end
      and rb.bucket is not null
    group by r.authorization_lineage_id
  )
  select
    c.id,
    coalesce(nullif(btrim(c.caregiver_display_code), ''), c.client_code),
    sv.id,
    sv.code,
    sv.name,
    a.lineage_id,
    a.period_start,
    a.period_end,
    a.monthly_authorized_minutes,
    coalesce(u.worked_minutes, 0),
    coalesce(u.verified_minutes, 0),
    coalesce(u.billable_minutes, 0),
    a.monthly_authorized_minutes - (coalesce(u.billable_minutes, 0) + coalesce(ad.adjustment_minutes, 0) + coalesce(rs.reserved_minutes, 0)),
    coalesce(u.review_minutes, 0),
    coalesce(u.visit_count, 0),
    coalesce(rs.reserved_minutes, 0),
    coalesce(ad.adjustment_minutes, 0),
    (coalesce(u.billable_minutes, 0) + coalesce(ad.adjustment_minutes, 0) + coalesce(rs.reserved_minutes, 0)),
    greatest((coalesce(u.billable_minutes, 0) + coalesce(ad.adjustment_minutes, 0) + coalesce(rs.reserved_minutes, 0)) - a.monthly_authorized_minutes, 0),
    case when a.monthly_authorized_minutes > 0 then round((100.0 * (coalesce(hb.signed_minutes,0)+coalesce(hb.late_accepted_minutes,0)+coalesce(hb.in_review_minutes,0)+coalesce(hb.rounding_minutes,0)+coalesce(hb.pending_held_minutes,0)+coalesce(hb.pending_unreserved_minutes,0)+coalesce(hb.reserved_ahead_minutes,0)+coalesce(hb.reserved_underway_minutes,0)+coalesce(hb.reserved_reconcile_minutes,0)+coalesce(hb.closed_not_billable_held_minutes,0)) / a.monthly_authorized_minutes)::numeric, 1)::double precision end,
    ogevia.authorization_tier((coalesce(hb.signed_minutes,0)+coalesce(hb.late_accepted_minutes,0)+coalesce(hb.in_review_minutes,0)+coalesce(hb.rounding_minutes,0)+coalesce(hb.pending_held_minutes,0)+coalesce(hb.pending_unreserved_minutes,0)+coalesce(hb.reserved_ahead_minutes,0)+coalesce(hb.reserved_underway_minutes,0)+coalesce(hb.reserved_reconcile_minutes,0)+coalesce(hb.closed_not_billable_held_minutes,0)), a.monthly_authorized_minutes),
    (a.period_end - ogevia.organization_local_date(p_organization_id, now())),
    (a.period_end - ogevia.organization_local_date(p_organization_id, now())) between 0 and 30,
    coalesce(rs.ahead_minutes, 0), coalesce(rs.underway_minutes, 0), coalesce(rs.review_minutes, 0), coalesce(rs.reconcile_minutes, 0),
    (coalesce(hb.signed_minutes, 0) + coalesce(hb.late_accepted_minutes, 0))::integer,
    coalesce(hb.rounding_minutes, 0),
    (coalesce(hb.in_review_minutes, 0) + coalesce(hb.pending_held_minutes, 0) + coalesce(hb.pending_unreserved_minutes, 0))::integer,
    coalesce(hb.in_review_minutes, 0),
    coalesce(hb.pending_held_minutes, 0),
    coalesce(hb.pending_unreserved_minutes, 0),
    (coalesce(hb.reserved_ahead_minutes, 0) + coalesce(hb.reserved_underway_minutes, 0) + coalesce(hb.reserved_reconcile_minutes, 0)+coalesce(hb.closed_not_billable_held_minutes,0))::integer,
    (a.monthly_authorized_minutes - (coalesce(hb.signed_minutes,0)+coalesce(hb.late_accepted_minutes,0)+coalesce(hb.in_review_minutes,0)+coalesce(hb.rounding_minutes,0)+coalesce(hb.pending_held_minutes,0)+coalesce(hb.pending_unreserved_minutes,0)+coalesce(hb.reserved_ahead_minutes,0)+coalesce(hb.reserved_underway_minutes,0)+coalesce(hb.reserved_reconcile_minutes,0)+coalesce(hb.closed_not_billable_held_minutes,0)))::integer,
    greatest((coalesce(hb.signed_minutes,0)+coalesce(hb.late_accepted_minutes,0)+coalesce(hb.in_review_minutes,0)+coalesce(hb.rounding_minutes,0)+coalesce(hb.pending_held_minutes,0)+coalesce(hb.pending_unreserved_minutes,0)+coalesce(hb.reserved_ahead_minutes,0)+coalesce(hb.reserved_underway_minutes,0)+coalesce(hb.reserved_reconcile_minutes,0)+coalesce(hb.closed_not_billable_held_minutes,0)) - a.monthly_authorized_minutes, 0)::integer,
    coalesce(hb.worked_not_billable_minutes, 0),
    coalesce(hb.closed_not_billable_held_minutes, 0),
    coalesce(hb.closed_not_billable_worked_minutes, 0)
  from authorizations a
  join ogevia.clients c
    on c.id = a.client_id
   and c.organization_id = a.organization_id
  join ogevia.services sv
    on sv.id = a.service_id
   and sv.organization_id = a.organization_id
  left join usage u on u.lineage_id = a.lineage_id
  left join reserved rs on rs.lineage_id = a.lineage_id
  left join adjusted ad on ad.lineage_id = a.lineage_id
  left join ogevia.hours_breakdown(p_organization_id, p_month_start) hb on hb.lineage_id = a.lineage_id
  where ogevia.require_actor() is not null
    and ogevia.is_active_member(p_organization_id)
    and ogevia.has_permission(p_organization_id, 'visits.read')
  order by sv.name, sv.code, a.period_start;
$function$;

CREATE OR REPLACE FUNCTION ogevia_api.get_utilisation_overview(p_organization_id uuid, p_month_start date, p_office_id uuid, p_no_office boolean)
 RETURNS TABLE(service_id uuid, service_code text, service_name text, client_count integer, authorized_minutes integer, scheduled_minutes integer, worked_minutes integer, billable_minutes integer, review_minutes integer, approved_minutes integer, remaining_minutes integer, lineages_without_rate integer, billable_value_cents bigint, approved_value_cents bigint, unused_value_cents bigint, committed_minutes integer, over_limit_minutes integer, near_limit_authorizations integer, critical_authorizations integer, expiring_authorizations integer, reserved_minutes integer, held_review_minutes integer, needs_reconciliation_minutes integer, hours_billable_minutes integer, hours_rounding_minutes integer, hours_pending_minutes integer, hours_reserved_minutes integer, hours_left_minutes integer, hours_over_limit_minutes integer, hours_worked_not_billable_minutes integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION ogevia.rounding_units(p_organization_id uuid, p_from date, p_to date)
 RETURNS TABLE(unit_kind text, unit_key text, visit_id uuid, authorization_lineage_id uuid, client_id uuid, service_id uuid, service_date date, payer text, policy_id uuid, covered_visit_ids uuid[], visit_count integer, first_time_in timestamp with time zone, last_time_out timestamp with time zone, worked_minutes integer, billable_minutes integer, approved_minutes integer, all_approved boolean, open_visits integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
  with v as (
    select sv.*, a.lineage_id, a.payer, (ogevia.rounding_policy_for(p_organization_id, a.payer, sv.service_id, sv.service_date)) as pol,
           (select b.approved_minutes from ogevia.billing_approvals b where b.visit_id = sv.id and b.voided_at is null) as appr
    from ogevia.service_visits sv
    join ogevia.client_authorizations a on a.id = sv.service_authorization_id
    where sv.organization_id = p_organization_id and sv.service_date between p_from and p_to
      and (sv.status = 'signed'
           or (sv.status = 'administrator_review'
               and exists (select 1 from ogevia.billing_approvals b2 where b2.visit_id = sv.id and b2.voided_at is null)))
  ), u as (
    select case when (v.pol).basis = 'daily_total' and (v.pol).method <> 'none' then 'day' else 'visit' end as kind, v.*
    from v
  )
  select u.kind,
         case when u.kind = 'day' then u.lineage_id::text || ':' || u.service_date::text else min(u.id::text) end,
         case when u.kind = 'visit' then (array_agg(u.id))[1] end,
         u.lineage_id, (array_agg(u.client_id))[1], (array_agg(u.service_id))[1], u.service_date, (array_agg(u.payer))[1],
         (array_agg((u.pol).id))[1], array_agg(u.id order by u.time_in), count(*)::integer, min(u.time_in), max(u.time_out),
         sum(u.worked_minutes)::integer, sum(u.billable_minutes)::integer, sum(u.appr)::integer, bool_and(u.appr is not null),
         (select count(*)::integer from ogevia.service_visits o join ogevia.client_authorizations oa on oa.id = o.service_authorization_id
          where u.kind = 'day' and oa.lineage_id = u.lineage_id and o.service_date = u.service_date
            and (o.status in ('draft', 'awaiting_signature')
                 or (o.status = 'administrator_review'
                     and not exists (select 1 from ogevia.billing_approvals b3 where b3.visit_id = o.id and b3.voided_at is null))))
  from u
  group by u.kind, u.lineage_id, u.service_date, case when u.kind = 'day' then null else u.id end;
$function$;

CREATE OR REPLACE FUNCTION ogevia.visit_billing_state(p_visit_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
  select case
    when exists (select 1 from ogevia.billing_approvals b where b.visit_id = v.id and b.voided_at is null) then 'approved_for_billing'
    when v.status not in ('signed', 'administrator_review') then null
    when d.decision = 'close_not_billable' then 'reviewed_not_billable'
    -- 0071: the authorization was lowered after this visit was confirmed and no one has confirmed it is still billable: back to review (never changes the visit or its minutes)
    when exists (select 1 from ogevia.visit_authorization_reviews h where h.visit_id = v.id and h.resolved_at is null) then 'needs_correction'
    when v.status = 'signed' or d.decision in ('accept_capped_billable', 'accept_late_confirmation') then
      case when exists (select 1 from ogevia.billing_approvals b where b.visit_id = v.id and b.voided_at is not null) then 'voided' else 'ready_for_review' end
    when ogevia.visit_recovery_state(v.id) = 'awaiting_response' then 'waiting_for_signature'
    when ogevia.visit_recovery_state(v.id) = 'response_to_review' then 'late_response_to_review'
    else 'needs_correction'
  end
  from ogevia.service_visits v
  left join ogevia.visit_review_decisions d on d.visit_id = v.id and d.revoked_at is null
  where v.id = p_visit_id;
$function$;

drop function ogevia.visit_billable_held(uuid);
drop function ogevia.visit_concurrent_class(uuid);
drop function ogevia.cc_remind(uuid);
drop function ogevia.cc_notify(uuid, text, text, text, boolean);
-- notifications of the concurrent_care category are history and are kept; the category stays allowed so those rows remain valid
drop function ogevia_api.list_concurrent_care_attention(uuid);
drop function ogevia_api.list_concurrent_care_approvals(uuid, uuid, uuid);
drop function ogevia_api.set_concurrent_care_billing_class(uuid, uuid, text, text, text, text, text);
drop function ogevia_api.decide_urgent_concurrent_care(uuid, uuid, boolean, text);
drop function ogevia_api.request_urgent_concurrent_care(uuid, uuid, uuid, uuid, text, text, text);
drop function ogevia_api.deactivate_concurrent_care_approval(uuid, uuid, text);
drop function ogevia_api.create_concurrent_care_approval(uuid, uuid, uuid, text, uuid, text, date, date, integer, text, text, text, text, text);
drop function ogevia.cc_check_billing(uuid, text, text, text, text);
drop function ogevia.cc_check_reason(uuid, uuid, text);
drop function ogevia_api.deactivate_concurrent_care_reason(uuid, uuid, text);
drop function ogevia_api.save_concurrent_care_reason(uuid, uuid, text, boolean, text);
drop function ogevia_api.list_concurrent_care_reasons(uuid, boolean);
drop function ogevia_api.set_concurrent_care_review_hours(uuid, integer, text);
drop function ogevia_api.get_concurrent_care_settings(uuid);
alter table ogevia.shifts drop column concurrent_approval_needed;
alter table ogevia.shifts drop column concurrent_approval_id;
alter table ogevia.services drop column concurrent_legacy_until;
drop function ogevia.cc_local_date(uuid, timestamptz);
drop function ogevia.ensure_concurrent_care_reasons(uuid);
drop table ogevia.concurrent_care_approvals;
drop table ogevia.concurrent_care_reasons;
drop table ogevia.concurrent_care_settings;
delete from ogevia.role_permissions where permission_key in ('concurrent_care.approve', 'concurrent_care.reasons');
delete from ogevia.permissions where key in ('concurrent_care.approve', 'concurrent_care.reasons');
