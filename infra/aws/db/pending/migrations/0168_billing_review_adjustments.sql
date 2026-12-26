-- 0168: billing review. Management reviews and adjusts the BILLING time of a visit without touching the EVV punches, the worked time or payroll.
-- Owner direction 2026-12-26:
--   * The review shows scheduled time, actual EVV time and the proposed billing time side by side; management may enter a billing start/end or a total, or use the
--     scheduled duration. A reason is required whenever the billing time differs from the eligible time, the visit is short, or it ran longer than scheduled.
--   * A short visit (under ogevia.short_visit_minutes) is never approved without that documented review.
--   * "Save changes" keeps a proposal (visit_billing_proposals); "Approve billing" approves the visit and, when the billing time is above the eligible minutes, records the
--     difference as a manual adjustment in billing_rounding_adjustments, the table Authorizations and Reports already read, so every screen shows the same billed time.
--     The adjustment can never exceed what the authorization has left this month. A payer rounding policy is NOT required.
--   * Original and adjusted values are written to the audit entry. An approval whose visit no longer has the billable minutes it was approved for is flagged and cannot
--     stay silently valid: the visit's billable minutes cannot be lowered under an active approval until it is voided.
-- No new route: the existing approval route takes the optional fields. Rollback: pending/rollback/0168_billing_review_adjustments.down.sql (LOGIC + one table, no existing data changed).

-- One visible constant, not a payer rule: visits under this many worked minutes are reviewed by a person.
create function ogevia.short_visit_minutes() returns integer language sql immutable as $$ select 15 $$;

-- Manual adjustments share the adjustment table (kind 'manual': no policy needed).
alter table ogevia.billing_rounding_adjustments
  add column adjustment_kind text not null default 'rounding' check (adjustment_kind in ('rounding', 'manual')),
  add column proposed_time_in timestamptz,
  add column proposed_time_out timestamptz,
  add column basis text check (basis is null or basis in ('manual', 'scheduled_duration'));
alter table ogevia.billing_rounding_adjustments alter column policy_id drop not null;
alter table ogevia.billing_rounding_adjustments
  add constraint billing_rounding_adjustments_kind_policy check (adjustment_kind = 'manual' or policy_id is not null);

-- A manual adjustment does not block voiding its approval (the void function voids it together); a rounding adjustment still does.
create or replace function ogevia.billing_approvals_rounding_guard()
returns trigger
language plpgsql
set search_path = ogevia, pg_temp
as $$
declare v_lineage uuid; v_date date;
begin
  if tg_op = 'UPDATE' and old.voided_at is null and new.voided_at is not null then
    if exists (select 1 from ogevia.billing_rounding_adjustments r
               where r.voided_at is null and r.adjustment_kind = 'rounding' and old.visit_id = any (r.covered_visit_ids)) then
      raise exception 'A billing rounding adjustment includes this visit; void the rounding adjustment first' using errcode = 'OGC09';
    end if;
  elsif tg_op = 'INSERT' then
    select a.lineage_id, v.service_date into v_lineage, v_date
    from ogevia.service_visits v join ogevia.client_authorizations a on a.id = v.service_authorization_id where v.id = new.visit_id;
    if exists (select 1 from ogevia.billing_rounding_adjustments r
               where r.voided_at is null and r.unit_kind = 'day' and r.authorization_lineage_id = v_lineage and r.service_date = v_date) then
      raise exception 'This day already has an approved daily rounding adjustment; void it first, then approve this visit and the day again' using errcode = 'OGC09';
    end if;
  end if;
  return new;
end;
$$;

-- Saved proposals ("Save changes"): what management proposes to bill, before approval. Superseded, never edited.
create table ogevia.visit_billing_proposals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  visit_id uuid not null references ogevia.service_visits(id),
  proposed_minutes integer not null check (proposed_minutes between 1 and 1440),
  proposed_time_in timestamptz,
  proposed_time_out timestamptz,
  basis text not null check (basis in ('manual', 'scheduled_duration')),
  reason text not null check (length(btrim(reason)) >= 3),
  created_by uuid not null references ogevia.app_users(id),
  created_at timestamptz not null default now(),
  superseded_at timestamptz,
  constraint visit_billing_proposals_times check ((proposed_time_in is null) = (proposed_time_out is null) and (proposed_time_in is null or proposed_time_out > proposed_time_in))
);
create unique index visit_billing_proposals_active on ogevia.visit_billing_proposals (visit_id) where superseded_at is null;
create function ogevia.visit_billing_proposals_guard_update()
returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
begin
  if old.superseded_at is not null
     or (to_jsonb(new) - 'superseded_at') is distinct from (to_jsonb(old) - 'superseded_at') then
    raise exception 'Saved billing proposals are append-only; save a new one' using errcode = 'OGC09';
  end if;
  return new;
end;
$$;
create trigger visit_billing_proposals_guard_update before update on ogevia.visit_billing_proposals
for each row execute function ogevia.visit_billing_proposals_guard_update();
create trigger visit_billing_proposals_no_delete before delete on ogevia.visit_billing_proposals
for each row execute function ogevia.forbid_delete();
alter table ogevia.visit_billing_proposals enable row level security;
create policy readonly_select on ogevia.visit_billing_proposals for select to ogevia_readonly using (true);
grant select on ogevia.visit_billing_proposals to ogevia_readonly;

-- Resolve the billing minutes from what was entered: the scheduled duration, a billing start/end, or a total.
create function ogevia.billing_adjust_resolve(p_visit_id uuid, p_minutes integer, p_in timestamptz, p_out timestamptz, p_basis text)
returns table (r_minutes integer, r_in timestamptz, r_out timestamptz, r_sched_minutes integer, r_sched_start timestamptz, r_sched_end timestamptz)
language plpgsql
stable
set search_path = ogevia, pg_temp
as $$
declare v_s timestamptz; v_e timestamptz; v_min integer; v_sched integer;
begin
  if p_basis is null or p_basis not in ('manual', 'scheduled_duration') then
    raise exception 'Choose how the billing time was set' using errcode = 'OGV22';
  end if;
  select s.starts_at, s.ends_at into v_s, v_e from ogevia.service_visits v join ogevia.shifts s on s.id = v.scheduled_shift_id where v.id = p_visit_id;
  v_sched := case when v_s is not null then round(extract(epoch from (v_e - v_s)) / 60)::integer end;
  if p_basis = 'scheduled_duration' then
    if v_s is null then raise exception 'This visit has no scheduled shift. Enter the billing time instead.' using errcode = 'OGV22'; end if;
    v_min := v_sched; p_in := v_s; p_out := v_e;
  elsif p_in is not null or p_out is not null then
    if p_in is null or p_out is null or p_out <= p_in then raise exception 'The billing end must be after the billing start' using errcode = 'OGV22'; end if;
    v_min := round(extract(epoch from (p_out - p_in)) / 60)::integer;
  else
    v_min := p_minutes;
  end if;
  if v_min is null or v_min < 1 or v_min > 1440 then
    raise exception 'Billing time must be between 1 and 1440 minutes' using errcode = 'OGV22';
  end if;
  return query select v_min, p_in, p_out, v_sched, v_s, v_e;
end;
$$;
revoke all on function ogevia.billing_adjust_resolve(uuid, integer, timestamptz, timestamptz, text) from public;
revoke all on function ogevia.short_visit_minutes() from public;

-- Save changes: keep the proposal; nothing is approved.
create function ogevia_api.save_visit_billing_proposal(
  p_visit_id uuid, p_minutes integer, p_time_in timestamptz, p_time_out timestamptz, p_basis text, p_reason text, p_idempotency_key uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ogevia, pg_temp
as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_visit ogevia.service_visits%rowtype;
  v_fp text := concat_ws('|', p_visit_id, p_minutes, p_time_in, p_time_out, p_basis, btrim(coalesce(p_reason, '')));
  v_prior jsonb; v_res record; v_id uuid;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into v_visit from ogevia.service_visits v where v.id = p_visit_id for update;
  if v_visit.id is null or not ogevia.is_active_member(v_visit.organization_id) then raise exception 'Visit not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(v_visit.organization_id, 'billing.approve') then
    raise exception 'You do not have permission to change billing for this organization' using errcode = 'OGA03';
  end if;
  v_prior := ogevia.idempotency_begin('save_billing_proposal', p_idempotency_key, v_visit.organization_id, v_fp);
  if v_prior is not null then return (v_prior ->> 'proposal_id')::uuid; end if;
  if v_visit.status not in ('signed', 'administrator_review') then
    raise exception 'Only a visit that is ready for billing review can have billing changes saved' using errcode = 'OGC09';
  end if;
  if exists (select 1 from ogevia.billing_approvals b where b.visit_id = v_visit.id and b.voided_at is null) then
    raise exception 'This visit is already approved for billing; void the approval to change it' using errcode = 'OGC09';
  end if;
  if v_reason is null or length(v_reason) < 3 then raise exception 'Give the reason for this billing time (at least 3 characters)' using errcode = 'OGV22'; end if;
  select * into v_res from ogevia.billing_adjust_resolve(v_visit.id, p_minutes, p_time_in, p_time_out, p_basis);
  if v_res.r_minutes > greatest(coalesce(v_visit.worked_minutes, 0), coalesce(v_res.r_sched_minutes, 0)) then
    raise exception 'Billing time cannot be more than the worked time or the scheduled duration' using errcode = 'OGV22';
  end if;
  if v_res.r_minutes > coalesce(v_res.r_sched_minutes, v_visit.worked_minutes, 0) and not ogevia.has_permission(v_visit.organization_id, 'overrides.manage') then
    raise exception 'Billing more than the scheduled duration needs a management override' using errcode = 'OGA03';
  end if;
  update ogevia.visit_billing_proposals set superseded_at = now() where visit_id = v_visit.id and superseded_at is null;
  insert into ogevia.visit_billing_proposals (organization_id, visit_id, proposed_minutes, proposed_time_in, proposed_time_out, basis, reason, created_by)
  values (v_visit.organization_id, v_visit.id, v_res.r_minutes, v_res.r_in, v_res.r_out, p_basis, v_reason, v_actor) returning id into v_id;
  perform ogevia.write_audit(v_visit.organization_id, 'billing.proposal_saved', 'visit_billing_proposals', v_id,
    jsonb_build_object('visit_id', v_visit.id, 'scheduledStart', v_res.r_sched_start, 'scheduledEnd', v_res.r_sched_end, 'scheduledMinutes', v_res.r_sched_minutes,
      'evvTimeIn', v_visit.time_in, 'evvTimeOut', v_visit.time_out, 'workedMinutes', v_visit.worked_minutes, 'eligibleMinutes', v_visit.billable_minutes),
    jsonb_build_object('visit_id', v_visit.id, 'proposedMinutes', v_res.r_minutes, 'billingStart', v_res.r_in, 'billingEnd', v_res.r_out, 'basis', p_basis), v_reason);
  perform ogevia.idempotency_finish('save_billing_proposal', p_idempotency_key, v_visit.organization_id, v_fp, jsonb_build_object('proposal_id', v_id));
  return v_id;
end;
$$;

-- Approve billing with the reviewed billing time. Same approval record as before; any billing time above the eligible minutes becomes a manual adjustment.
create function ogevia_api.approve_visit_billing_adjusted(
  p_visit_id uuid, p_minutes integer, p_time_in timestamptz, p_time_out timestamptz, p_basis text, p_reason text, p_idempotency_key uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ogevia, pg_temp
as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_visit ogevia.service_visits%rowtype;
  v_fp text := concat_ws('|', 'adj', p_visit_id, p_minutes, p_time_in, p_time_out, p_basis, btrim(coalesce(p_reason, '')));
  v_prior jsonb; v_res record; v_late integer; v_limit integer; v_review_ok boolean;
  v_lineage uuid; v_cap integer; v_room bigint; v_rate integer; v_approved integer; v_delta integer; v_id uuid; v_adj uuid;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_short boolean; v_over boolean; v_override boolean; v_before jsonb; v_after jsonb;
begin
  select * into v_visit from ogevia.service_visits v where v.id = p_visit_id for update;
  if v_visit.id is null or not ogevia.is_active_member(v_visit.organization_id) then raise exception 'Visit not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(v_visit.organization_id, 'billing.approve') then
    raise exception 'You do not have permission to approve billing for this organization' using errcode = 'OGA03';
  end if;
  v_prior := ogevia.idempotency_begin('approve_billing', p_idempotency_key, v_visit.organization_id, v_fp);
  if v_prior is not null then return (v_prior ->> 'billing_approval_id')::uuid; end if;

  v_review_ok := v_visit.status = 'administrator_review' and exists (
    select 1 from ogevia.visit_review_decisions d
    where d.visit_id = v_visit.id and d.revoked_at is null and d.decision in ('accept_capped_billable', 'accept_late_confirmation'));
  select d.accepted_minutes into v_late from ogevia.visit_review_decisions d
  where d.visit_id = v_visit.id and d.revoked_at is null and d.decision = 'accept_late_confirmation';
  v_limit := coalesce(v_late, v_visit.billable_minutes, 0);
  if v_visit.status <> 'signed' and not v_review_ok then
    raise exception 'Only a Billing Ready visit can be approved; visits needing review must be reviewed first' using errcode = 'OGC09';
  end if;
  if v_limit < 1 then
    raise exception 'This visit has no billable minutes. Review it before billing; an approval cannot be created for zero minutes.' using errcode = 'OGC09';
  end if;
  if exists (select 1 from ogevia.billing_approvals b where b.visit_id = v_visit.id and b.voided_at is null) then
    raise exception 'This visit already has an active billing approval' using errcode = 'OGC09';
  end if;

  select * into v_res from ogevia.billing_adjust_resolve(v_visit.id, p_minutes, p_time_in, p_time_out, p_basis);
  if v_res.r_minutes > greatest(coalesce(v_visit.worked_minutes, 0), coalesce(v_res.r_sched_minutes, 0)) then
    raise exception 'Billing time cannot be more than the worked time or the scheduled duration' using errcode = 'OGV22';
  end if;
  -- The assigned shift duration is the normal limit (the worked time when there is no shift). More needs the management override permission, a reason and authorization room.
  v_override := v_res.r_minutes > coalesce(v_res.r_sched_minutes, v_visit.worked_minutes, 0);
  if v_override and not ogevia.has_permission(v_visit.organization_id, 'overrides.manage') then
    raise exception 'Billing more than the scheduled duration needs a management override' using errcode = 'OGA03';
  end if;
  v_short := coalesce(v_visit.worked_minutes, 0) < ogevia.short_visit_minutes();
  v_over := v_res.r_sched_minutes is not null and coalesce(v_visit.worked_minutes, 0) > v_res.r_sched_minutes;
  if (v_res.r_minutes <> v_limit or v_short or v_over or v_override) and (v_reason is null or length(v_reason) < 3) then
    raise exception 'Give the reason for this billing time (at least 3 characters). It is required when the billing time differs from the eligible time, the visit is short, or it ran longer than scheduled.' using errcode = 'OGV22';
  end if;

  v_approved := least(v_res.r_minutes, v_limit);
  v_delta := v_res.r_minutes - v_approved;
  select a.lineage_id, a.hourly_rate_cents into v_lineage, v_rate from ogevia.client_authorizations a where a.id = v_visit.service_authorization_id;
  if v_delta > 0 then
    if v_lineage is null then raise exception 'This visit has no authorization to bill against' using errcode = 'OGC09'; end if;
    perform ogevia.lock_authorization_lineage(v_lineage);
    select a.monthly_authorized_minutes into v_cap from ogevia.client_authorizations a
    where a.lineage_id = v_lineage and a.is_current and a.deleted_at is null and v_visit.service_date between a.period_start and a.period_end;
    v_room := coalesce(v_cap, 0) - ogevia.authorization_month_usage(v_lineage, v_visit.service_date, null);
    if v_delta > v_room then
      raise exception 'The authorization has only % minutes left this month; the billing time is % minutes more than the eligible time', greatest(v_room, 0), v_delta using errcode = 'OGC09';
    end if;
  end if;

  insert into ogevia.billing_approvals (organization_id, visit_id, approved_by, approved_minutes, billable_minutes_at_approval, notes, rate_cents, amount_cents, source_snapshot)
  values (v_visit.organization_id, v_visit.id, v_actor, v_approved, v_limit, v_reason, v_rate,
          case when v_rate is not null then round(v_approved / 60.0 * v_rate)::integer end,
          jsonb_build_object('visitId', v_visit.id, 'visitNumber', v_visit.visit_number_snapshot, 'clientId', v_visit.client_id, 'clientCode', v_visit.client_code_snapshot,
            'serviceId', v_visit.service_id, 'serviceDate', v_visit.service_date, 'timeIn', v_visit.time_in, 'timeOut', v_visit.time_out,
            'workedMinutes', v_visit.worked_minutes, 'billableMinutes', v_visit.billable_minutes, 'serviceAuthorizationId', v_visit.service_authorization_id,
            'reviewAccepted', v_review_ok, 'lateAcceptedMinutes', v_late,
            'scheduledStart', v_res.r_sched_start, 'scheduledEnd', v_res.r_sched_end, 'scheduledMinutes', v_res.r_sched_minutes,
            'billingStart', v_res.r_in, 'billingEnd', v_res.r_out, 'billingMinutes', v_res.r_minutes, 'basis', p_basis, 'shortVisit', v_short, 'exceedsScheduled', v_over, 'override', v_override))
  returning id into v_id;

  if v_delta > 0 then
    insert into ogevia.billing_rounding_adjustments (organization_id, unit_kind, visit_id, authorization_lineage_id, client_id, service_id, service_date, policy_id,
      covered_visit_ids, base_minutes, proposed_minutes, adjustment_minutes, capped_by_authorization, rate_cents, amount_cents, notes, approved_by,
      adjustment_kind, proposed_time_in, proposed_time_out, basis)
    values (v_visit.organization_id, 'visit', v_visit.id, v_lineage, v_visit.client_id, v_visit.service_id, v_visit.service_date, null,
      array[v_visit.id], v_approved, v_res.r_minutes, v_delta, false, v_rate, case when v_rate is not null then round(v_delta / 60.0 * v_rate)::integer end, v_reason, v_actor,
      'manual', v_res.r_in, v_res.r_out, p_basis)
    returning id into v_adj;
    perform ogevia.write_audit(v_visit.organization_id, 'billing.manual_adjustment_approved', 'billing_rounding_adjustments', v_adj, null,
      jsonb_build_object('visit_id', v_visit.id, 'base_minutes', v_approved, 'billed_minutes', v_res.r_minutes, 'adjustment_minutes', v_delta, 'basis', p_basis), v_reason);
  end if;

  v_before := jsonb_build_object('scheduledStart', v_res.r_sched_start, 'scheduledEnd', v_res.r_sched_end, 'scheduledMinutes', v_res.r_sched_minutes,
    'evvTimeIn', v_visit.time_in, 'evvTimeOut', v_visit.time_out, 'workedMinutes', v_visit.worked_minutes, 'eligibleMinutes', v_limit);
  v_after := jsonb_build_object('billing_approval_id', v_id, 'visit_id', v_visit.id, 'approved_minutes', v_approved, 'adjustment_minutes', v_delta,
    'billed_minutes', v_res.r_minutes, 'billingStart', v_res.r_in, 'billingEnd', v_res.r_out, 'basis', p_basis, 'shortVisit', v_short, 'exceedsScheduled', v_over, 'override', v_override);
  perform ogevia.write_audit(v_visit.organization_id, 'billing.approved', 'billing_approvals', v_id, v_before, v_after, v_reason);
  update ogevia.visit_billing_proposals set superseded_at = now() where visit_id = v_visit.id and superseded_at is null;
  perform ogevia.idempotency_finish('approve_billing', p_idempotency_key, v_visit.organization_id, v_fp, jsonb_build_object('billing_approval_id', v_id));
  return v_id;
end;
$$;

-- Voiding an approval also voids its manual adjustment (rounding adjustments still have to be voided first). 0019 body, one added step.
create or replace function ogevia_api.void_billing_approval(p_approval_id uuid, p_reason text, p_idempotency_key uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ogevia, pg_temp
as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_row ogevia.billing_approvals%rowtype;
  v_fingerprint text := concat_ws('|', p_approval_id, btrim(coalesce(p_reason, '')));
  v_prior jsonb;
  v_adj uuid;
begin
  if length(btrim(coalesce(p_reason, ''))) = 0 then raise exception 'A reason is required to void a billing approval' using errcode = 'OGV22'; end if;
  select * into v_row from ogevia.billing_approvals b where b.id = p_approval_id for update;
  if v_row.id is null or not ogevia.is_active_member(v_row.organization_id) then raise exception 'Billing approval not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(v_row.organization_id, 'billing.approve') then
    raise exception 'You do not have permission to void billing approvals for this organization' using errcode = 'OGA03';
  end if;
  v_prior := ogevia.idempotency_begin('void_billing_approval', p_idempotency_key, v_row.organization_id, v_fingerprint);
  if v_prior is not null then return (v_prior ->> 'billing_approval_id')::uuid; end if;
  if v_row.voided_at is not null then raise exception 'This billing approval is already voided' using errcode = 'OGC09'; end if;

  for v_adj in
    update ogevia.billing_rounding_adjustments set voided_at = now(), voided_by = v_actor, void_reason = 'Billing approval voided: ' || btrim(p_reason)
     where visit_id = v_row.visit_id and voided_at is null and adjustment_kind = 'manual' returning id
  loop
    perform ogevia.write_audit(v_row.organization_id, 'billing.manual_adjustment_voided', 'billing_rounding_adjustments', v_adj, null,
      jsonb_build_object('visit_id', v_row.visit_id, 'voided', true), btrim(p_reason));
  end loop;
  update ogevia.billing_approvals set voided_at = now(), voided_by = v_actor, void_reason = btrim(p_reason) where id = v_row.id;
  perform ogevia.write_audit(v_row.organization_id, 'billing.approval_voided', 'billing_approvals', v_row.id,
    jsonb_build_object('billing_approval_id', v_row.id, 'visit_id', v_row.visit_id, 'approved_minutes', v_row.approved_minutes),
    jsonb_build_object('billing_approval_id', v_row.id, 'visit_id', v_row.visit_id, 'voided', true), btrim(p_reason));
  perform ogevia.idempotency_finish('void_billing_approval', p_idempotency_key, v_row.organization_id, v_fingerprint, jsonb_build_object('billing_approval_id', v_row.id));
  return v_row.id;
end;
$$;

-- An approved visit's billable minutes cannot drop below what was approved (or to nothing) until the approval is voided.
create function ogevia.service_visits_billable_approval_guard()
returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
begin
  if new.billable_minutes is distinct from old.billable_minutes
     and exists (select 1 from ogevia.billing_approvals b where b.visit_id = old.id and b.voided_at is null
                 and (coalesce(new.billable_minutes, 0) < 1 or b.approved_minutes > new.billable_minutes)) then
    raise exception 'This visit is approved for billing; void the billing approval before its billable minutes change' using errcode = 'OGC09';
  end if;
  return new;
end;
$$;
create trigger service_visits_billable_approval_guard before update of billable_minutes on ogevia.service_visits
for each row execute function ogevia.service_visits_billable_approval_guard();

-- What the review screen needs beside each visit: the scheduled time, the flags, the saved proposal, the manual adjustment, and whether an approval is no longer valid.
create function ogevia_api.list_billing_adjustment_context(p_organization_id uuid, p_date_from date, p_date_to date)
returns table (
  visit_id uuid, scheduled_starts_at timestamptz, scheduled_ends_at timestamptz, scheduled_minutes integer,
  short_visit boolean, exceeds_scheduled boolean,
  proposal_minutes integer, proposal_time_in timestamptz, proposal_time_out timestamptz, proposal_basis text, proposal_reason text,
  adjustment_minutes integer, adjustment_reason text,
  approval_invalid boolean
)
language sql
stable
security definer
set search_path = ogevia, pg_temp
as $$
  select v.id, s.starts_at, s.ends_at,
         case when s.id is not null then round(extract(epoch from (s.ends_at - s.starts_at)) / 60)::integer end,
         coalesce(v.worked_minutes, 0) < ogevia.short_visit_minutes(),
         s.id is not null and coalesce(v.worked_minutes, 0) > round(extract(epoch from (s.ends_at - s.starts_at)) / 60),
         p.proposed_minutes, p.proposed_time_in, p.proposed_time_out, p.basis, p.reason,
         adj.adjustment_minutes, adj.notes,
         exists (select 1 from ogevia.billing_approvals b
                 where b.visit_id = v.id and b.voided_at is null
                   and (coalesce(v.billable_minutes, 0) < 1
                        or b.approved_minutes > coalesce((select d.accepted_minutes from ogevia.visit_review_decisions d
                                                          where d.visit_id = v.id and d.revoked_at is null and d.decision = 'accept_late_confirmation'), v.billable_minutes, 0)))
  from ogevia.service_visits v
  left join ogevia.shifts s on s.id = v.scheduled_shift_id
  left join ogevia.visit_billing_proposals p on p.visit_id = v.id and p.superseded_at is null
  left join ogevia.billing_rounding_adjustments adj on adj.visit_id = v.id and adj.voided_at is null and adj.adjustment_kind = 'manual'
  where ogevia.require_actor() is not null
    and v.organization_id = p_organization_id
    and ogevia.has_permission(p_organization_id, 'billing.visits.read')
    and v.status in ('signed', 'administrator_review')
    and v.service_date between p_date_from and p_date_to;
$$;

revoke all on function ogevia_api.save_visit_billing_proposal(uuid, integer, timestamptz, timestamptz, text, text, uuid) from public;
revoke all on function ogevia_api.approve_visit_billing_adjusted(uuid, integer, timestamptz, timestamptz, text, text, uuid) from public;
revoke all on function ogevia_api.list_billing_adjustment_context(uuid, date, date) from public;
grant execute on function ogevia_api.save_visit_billing_proposal(uuid, integer, timestamptz, timestamptz, text, text, uuid) to ogevia_app;
grant execute on function ogevia_api.approve_visit_billing_adjusted(uuid, integer, timestamptz, timestamptz, text, text, uuid) to ogevia_app;
grant execute on function ogevia_api.list_billing_adjustment_context(uuid, date, date) to ogevia_app;
