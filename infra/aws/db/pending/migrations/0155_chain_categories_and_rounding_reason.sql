-- 0155 Monthly Chain categories and the rounding reason (owner direction 2026-12-22).
--
--  1. Chain: Billable, Accepted late, Pending review (and the part of it a reviewer already accepted) are separate, mutually exclusive columns; Pending review is
--     NEVER counted in Billable to make a total reconcile. The Hours equation is unchanged (Authorized = Billable + Rounding + Pending + Reserved + Hours left, where
--     Hours Billable = signed + accepted late). New columns are appended; none is removed, so every consumer of the old shape keeps working.
--  2. approve_billing_rounding_adjustment requires a reason (3+ characters): the adjustment records approver, original minutes, approved minutes, reason, time, policy.
--  Nothing here changes any stored visit, approval or adjustment, and nothing is recalculated.
-- Rollback: pending/rollback/0155_chain_categories_and_rounding_reason.down.sql (class: LOGIC ONLY, no data).

drop function ogevia_api.get_monthly_chain_report(uuid, date, uuid);
create function ogevia_api.get_monthly_chain_report(p_organization_id uuid, p_month_start date, p_client_id uuid default null)
returns table (
  client_id uuid, client_code text, service_id uuid, service_code text, service_name text,
  authorization_lineage_id uuid, authorization_version integer, period_start date, period_end date,
  authorized_minutes integer,
  scheduled_minutes integer, held_review_minutes integer, needs_reconciliation_minutes integer, reserved_minutes integer,
  worked_minutes integer, confirmed_minutes integer, billable_minutes integer,
  needs_correction_minutes integer, waiting_minutes integer, ready_for_review_minutes integer, approved_for_billing_minutes integer, reviewed_not_billable_minutes integer,
  human_approved_minutes integer,
  needs_correction_visits integer, waiting_visits integer, ready_for_review_visits integer, approved_visits integer, voided_approvals integer,
  adjustment_minutes integer, committed_minutes integer, remaining_minutes integer, over_limit_minutes integer,
  reserved_ok boolean, visits_ok boolean, balance_ok boolean, difference_minutes integer,
  hours_billable_minutes integer, hours_rounding_minutes integer, hours_pending_minutes integer, hours_reserved_minutes integer,
  hours_left_minutes integer, hours_over_limit_minutes integer, hours_worked_not_billable_minutes integer, hours_balance_ok boolean,
  signed_minutes integer, late_accepted_minutes integer, pending_review_minutes integer, pending_reviewer_accepted_minutes integer, categories_ok boolean
)
language sql
stable
security definer
set search_path = ogevia, pg_temp
as $$
  with ctx as (
    select ogevia.require_actor() as actor,
           ogevia.has_permission(p_organization_id, 'billing.visits.read') as can_bill,
           date_trunc('month', p_month_start::timestamp)::date as m0,
           (date_trunc('month', p_month_start::timestamp) + interval '1 month')::date as m1
  ),
  s as (select su.* from ctx, ogevia_api.list_monthly_service_summary(p_organization_id, ctx.m0, p_client_id) su),
  vs as (
    select va.lineage_id, v.id as visit_id, ogevia.visit_billing_state(v.id) as st,
           (v.billable_minutes + coalesce((select sum(d.accepted_minutes) from ogevia.visit_review_decisions d
                                           where d.visit_id = v.id and d.revoked_at is null and d.decision = 'accept_late_confirmation'), 0))::integer as eligible,
           v.status as vstatus, v.billable_minutes as base_minutes,
           coalesce((select sum(d.accepted_minutes) from ogevia.visit_review_decisions d
                     where d.visit_id = v.id and d.revoked_at is null and d.decision = 'accept_late_confirmation'), 0)::integer as late_minutes,
           exists (select 1 from ogevia.visit_review_decisions d where d.visit_id = v.id and d.revoked_at is null
                     and d.decision in ('accept_capped_billable', 'accept_late_confirmation')) as reviewer_accepted
    from ctx
    join ogevia.service_visits v on v.organization_id = p_organization_id and v.service_date >= ctx.m0 and v.service_date < ctx.m1
     and v.status in ('signed', 'administrator_review') and (p_client_id is null or v.client_id = p_client_id)
    join ogevia.client_authorizations va on va.id = v.service_authorization_id
  ),
  agg as (
    select vs.lineage_id,
           coalesce(sum(eligible) filter (where st = 'needs_correction'), 0)::integer as needs_correction_minutes,
           coalesce(sum(eligible) filter (where st in ('waiting_for_signature', 'late_response_to_review')), 0)::integer as waiting_minutes,
           coalesce(sum(eligible) filter (where st in ('ready_for_review', 'voided')), 0)::integer as ready_minutes,
           coalesce(sum(eligible) filter (where st = 'approved_for_billing'), 0)::integer as approved_minutes,
           coalesce(sum(eligible) filter (where st = 'reviewed_not_billable'), 0)::integer as not_billable_minutes,
           coalesce(sum(eligible), 0)::integer as all_minutes,
           count(*) filter (where st = 'needs_correction')::integer as needs_correction_visits,
           count(*) filter (where st in ('waiting_for_signature', 'late_response_to_review'))::integer as waiting_visits,
           count(*) filter (where st in ('ready_for_review', 'voided'))::integer as ready_visits,
           count(*) filter (where st = 'approved_for_billing')::integer as approved_visits,
           count(*) filter (where st = 'voided')::integer as voided_visits,
           -- 0155: the same minutes by what they ARE, never by whether a reconciling total needs them (signed + accepted late = Hours Billable).
           coalesce(sum(base_minutes) filter (where vstatus = 'signed'), 0)::integer as signed_minutes,
           coalesce(sum(late_minutes) filter (where vstatus = 'administrator_review'), 0)::integer as late_accepted_minutes,
           coalesce(sum(base_minutes) filter (where vstatus = 'administrator_review' and reviewer_accepted), 0)::integer as pending_accepted_minutes
    from vs group by vs.lineage_id
  ),
  human as (
    select va.lineage_id, coalesce(sum(b.approved_minutes), 0)::integer as minutes
    from ctx
    join ogevia.billing_approvals b on b.organization_id = p_organization_id and b.voided_at is null
    join ogevia.service_visits v on v.id = b.visit_id and v.service_date >= ctx.m0 and v.service_date < ctx.m1 and (p_client_id is null or v.client_id = p_client_id)
    join ogevia.client_authorizations va on va.id = v.service_authorization_id
    group by va.lineage_id
  )
  select s.client_id, s.client_code, s.service_id, s.service_code, s.service_name,
         s.authorization_lineage_id, (select a.version_number from ogevia.client_authorizations a where a.lineage_id = s.authorization_lineage_id and a.is_current limit 1),
         s.authorization_period_start, s.authorization_period_end,
         s.authorized_minutes,
         s.reserved_ahead_minutes + s.reserved_underway_minutes, s.reserved_review_minutes, s.reserved_reconcile_minutes, s.reserved_minutes,
         s.worked_minutes, s.verified_minutes, s.billable_minutes,
         coalesce(g.needs_correction_minutes, 0), coalesce(g.waiting_minutes, 0),
         case when ctx.can_bill then coalesce(g.ready_minutes, 0) end, case when ctx.can_bill then coalesce(g.approved_minutes, 0) end, coalesce(g.not_billable_minutes, 0),
         case when ctx.can_bill then coalesce(h.minutes, 0) end,
         coalesce(g.needs_correction_visits, 0), coalesce(g.waiting_visits, 0),
         case when ctx.can_bill then coalesce(g.ready_visits, 0) end, case when ctx.can_bill then coalesce(g.approved_visits, 0) end, case when ctx.can_bill then coalesce(g.voided_visits, 0) end,
         s.adjustment_minutes, s.committed_minutes, s.remaining_minutes, s.over_limit_minutes,
         s.reserved_minutes = s.reserved_ahead_minutes + s.reserved_underway_minutes + s.reserved_review_minutes + s.reserved_reconcile_minutes,
         case when ctx.can_bill then s.billable_minutes = coalesce(g.all_minutes, 0) end,
         s.authorized_minutes = s.billable_minutes + s.adjustment_minutes + s.reserved_minutes + s.remaining_minutes,
         (s.authorized_minutes - (s.billable_minutes + s.adjustment_minutes + s.reserved_minutes + s.remaining_minutes))
         + (s.reserved_minutes - (s.reserved_ahead_minutes + s.reserved_underway_minutes + s.reserved_review_minutes + s.reserved_reconcile_minutes))
         + case when ctx.can_bill then s.billable_minutes - coalesce(g.all_minutes, 0) else 0 end
         , s.hours_billable_minutes, s.hours_rounding_minutes, s.hours_pending_minutes, s.hours_reserved_minutes,
         s.hours_left_minutes, s.hours_over_limit_minutes, s.hours_worked_not_billable_minutes,
         s.authorized_minutes = s.hours_billable_minutes + s.hours_rounding_minutes + s.hours_pending_minutes + s.hours_reserved_minutes + s.hours_left_minutes,
         case when ctx.can_bill then coalesce(g.signed_minutes, 0) end, case when ctx.can_bill then coalesce(g.late_accepted_minutes, 0) end,
         s.hours_pending_review_minutes,
         case when ctx.can_bill then coalesce(g.pending_accepted_minutes, 0) end,
         case when ctx.can_bill then coalesce(g.signed_minutes, 0) + coalesce(g.late_accepted_minutes, 0) = s.hours_billable_minutes
                                   and coalesce(g.pending_accepted_minutes, 0) <= s.hours_pending_review_minutes end
  from ctx, s
  left join agg g on g.lineage_id = s.authorization_lineage_id
  left join human h on h.lineage_id = s.authorization_lineage_id
  where ctx.actor is not null
  order by s.client_code, s.service_name, s.authorization_period_start;
$$;
revoke all on function ogevia_api.get_monthly_chain_report(uuid, date, uuid) from public;
grant execute on function ogevia_api.get_monthly_chain_report(uuid, date, uuid) to ogevia_app;

create or replace function ogevia_api.approve_billing_rounding_adjustment(
  p_organization_id uuid, p_visit_id uuid, p_lineage_id uuid, p_service_date date, p_notes text default null, p_idempotency_key uuid default null
)
returns table (adjustment_id uuid, base_minutes integer, proposed_minutes integer, adjustment_minutes integer, proposed_units numeric, capped_by_authorization boolean)
language plpgsql
security definer
set search_path = ogevia, pg_temp
as $$
#variable_conflict use_column
declare
  v_actor uuid := ogevia.require_actor();
  v_fp text := concat_ws('|', p_organization_id, p_visit_id, p_lineage_id, p_service_date, btrim(coalesce(p_notes, '')));
  v_prior jsonb;
  v_unit record;
  v_pol ogevia.billing_rounding_policies%rowtype;
  v_prop record;
  v_rate integer;
  v_id uuid;
  v_kind text := case when p_visit_id is not null then 'visit' else 'day' end;
  v_lineage uuid;
  v_date date;
begin
  if not ogevia.is_active_member(p_organization_id) then
    raise exception 'Organization not found' using errcode = 'OGN04';
  end if;
  if not ogevia.has_permission(p_organization_id, 'billing.approve') then
    raise exception 'You do not have permission to approve billing for this organization' using errcode = 'OGA03';
  end if;
  if length(btrim(coalesce(p_notes, ''))) < 3 then
    raise exception 'Give the reason for this rounding adjustment (at least 3 characters)' using errcode = 'OGV22';
  end if;
  v_prior := ogevia.idempotency_begin('approve_rounding_adjustment', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then
    return query select (v_prior ->> 'adjustment_id')::uuid, (v_prior ->> 'base_minutes')::integer, (v_prior ->> 'proposed_minutes')::integer,
      (v_prior ->> 'adjustment_minutes')::integer, (v_prior ->> 'proposed_units')::numeric, (v_prior ->> 'capped')::boolean;
    return;
  end if;

  if v_kind = 'visit' then
    select a.lineage_id, v.service_date into v_lineage, v_date
    from ogevia.service_visits v join ogevia.client_authorizations a on a.id = v.service_authorization_id
    where v.id = p_visit_id and v.organization_id = p_organization_id;
  else
    v_lineage := p_lineage_id; v_date := p_service_date;
  end if;
  if v_lineage is null or v_date is null then
    raise exception 'Visit or day not found' using errcode = 'OGN04';
  end if;
  perform ogevia.lock_authorization_lineage(v_lineage);

  select * into v_unit from ogevia.rounding_units(p_organization_id, v_date, v_date) u
  where u.authorization_lineage_id = v_lineage and u.unit_kind = v_kind and (v_kind = 'day' or u.visit_id = p_visit_id);
  if v_unit.unit_key is null then
    raise exception 'Only Billing Ready visits can be rounded, under the policy basis in effect (% expected)',
      case when v_kind = 'visit' then 'a daily-total adjustment' else 'per-visit adjustments' end using errcode = 'OGC09';
  end if;
  select * into v_pol from ogevia.billing_rounding_policies p where p.id = v_unit.policy_id;
  if v_pol.id is null or v_pol.method = 'none' then
    raise exception 'No rounding policy is in effect for this payer and service on that date' using errcode = 'OGC09';
  end if;
  if v_unit.open_visits > 0 then
    raise exception 'This day still has visits that are open or in review; finish them before rounding the daily total' using errcode = 'OGC09';
  end if;
  if not v_unit.all_approved then
    raise exception 'Approve the visit minutes first; rounding is applied to approved minutes' using errcode = 'OGC09';
  end if;
  -- Never both bases on the same visits.
  if exists (select 1 from ogevia.billing_rounding_adjustments r where r.voided_at is null and r.covered_visit_ids && v_unit.covered_visit_ids) then
    raise exception 'A rounding adjustment already covers these visits; void it first' using errcode = 'OGC09';
  end if;

  select * into v_prop from ogevia.rounding_proposal(v_lineage, v_date, v_pol, v_unit.approved_minutes, true);
  if v_prop.proposed_minutes = v_unit.approved_minutes then
    raise exception 'No rounding adjustment: % approved minutes already fit the policy%', v_unit.approved_minutes,
      case when v_prop.capped then ' (the authorization leaves no room to round up)' else '' end using errcode = 'OGC09';
  end if;

  select a.hourly_rate_cents into v_rate from ogevia.service_visits v join ogevia.client_authorizations a on a.id = v.service_authorization_id
  where v.id = v_unit.covered_visit_ids[1];

  insert into ogevia.billing_rounding_adjustments (organization_id, unit_kind, visit_id, authorization_lineage_id, client_id, service_id,
    service_date, policy_id, covered_visit_ids, base_minutes, proposed_minutes, adjustment_minutes, capped_by_authorization,
    rate_cents, amount_cents, notes, approved_by)
  values (p_organization_id, v_kind, p_visit_id, v_lineage, v_unit.client_id, v_unit.service_id, v_date, v_pol.id, v_unit.covered_visit_ids,
    v_unit.approved_minutes, v_prop.proposed_minutes, v_prop.proposed_minutes - v_unit.approved_minutes, v_prop.capped,
    v_rate, case when v_rate is not null then round((v_prop.proposed_minutes - v_unit.approved_minutes) / 60.0 * v_rate)::integer end,
    nullif(btrim(coalesce(p_notes, '')), ''), v_actor)
  returning id into v_id;

  perform ogevia.write_audit(p_organization_id, 'billing.rounding_adjustment_approved', 'billing_rounding_adjustments', v_id, null,
    jsonb_build_object('unit', v_kind, 'service_date', v_date, 'covered_visits', v_unit.covered_visit_ids, 'policy_version', v_pol.version,
      'method', v_pol.method, 'increment_minutes', v_pol.increment_minutes, 'basis', v_pol.basis, 'base_minutes', v_unit.approved_minutes,
      'proposed_minutes', v_prop.proposed_minutes, 'adjustment_minutes', v_prop.proposed_minutes - v_unit.approved_minutes, 'capped', v_prop.capped),
    nullif(btrim(coalesce(p_notes, '')), ''));
  perform ogevia.idempotency_finish('approve_rounding_adjustment', p_idempotency_key, p_organization_id, v_fp,
    jsonb_build_object('adjustment_id', v_id, 'base_minutes', v_unit.approved_minutes, 'proposed_minutes', v_prop.proposed_minutes,
      'adjustment_minutes', v_prop.proposed_minutes - v_unit.approved_minutes,
      'proposed_units', round(v_prop.proposed_minutes::numeric / v_pol.increment_minutes, 2), 'capped', v_prop.capped));
  return query select v_id, v_unit.approved_minutes, v_prop.proposed_minutes, v_prop.proposed_minutes - v_unit.approved_minutes,
    round(v_prop.proposed_minutes::numeric / v_pol.increment_minutes, 2), v_prop.capped;
end;
$$;
