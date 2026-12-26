-- 0168 rollback: restores the 0019 void function and the 0029 guard, drops the billing-review functions, trigger and proposals table, and removes the manual-adjustment columns.
-- It REFUSES if any manual billing adjustment exists: adjustments are append-only and are billing history. Void the approvals first (they stay as voided history), then ask for a reviewed rollback.
do $$ begin
  if exists (select 1 from ogevia.billing_rounding_adjustments where adjustment_kind = 'manual') then
    raise exception '0168 rollback refused: manual billing adjustments exist (billing history is never deleted)' using errcode = 'OGC09';
  end if;
end $$;
drop function ogevia_api.list_billing_adjustment_context(uuid, date, date);
drop trigger service_visits_billable_approval_guard on ogevia.service_visits;
drop function ogevia.service_visits_billable_approval_guard();
create or replace function ogevia_api.void_billing_approval(
  p_approval_id uuid,
  p_reason text,
  p_idempotency_key uuid default null
)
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
begin
  if length(btrim(coalesce(p_reason, ''))) = 0 then
    raise exception 'A reason is required to void a billing approval' using errcode = 'OGV22';
  end if;
  select * into v_row from ogevia.billing_approvals b where b.id = p_approval_id for update;
  if v_row.id is null or not ogevia.is_active_member(v_row.organization_id) then
    raise exception 'Billing approval not found' using errcode = 'OGN04';
  end if;
  if not ogevia.has_permission(v_row.organization_id, 'billing.approve') then
    raise exception 'You do not have permission to void billing approvals for this organization' using errcode = 'OGA03';
  end if;

  v_prior := ogevia.idempotency_begin('void_billing_approval', p_idempotency_key, v_row.organization_id, v_fingerprint);
  if v_prior is not null then
    return (v_prior ->> 'billing_approval_id')::uuid;
  end if;
  if v_row.voided_at is not null then
    raise exception 'This billing approval is already voided' using errcode = 'OGC09';
  end if;

  update ogevia.billing_approvals
     set voided_at = now(), voided_by = v_actor, void_reason = btrim(p_reason)
   where id = v_row.id;

  perform ogevia.write_audit(v_row.organization_id, 'billing.approval_voided', 'billing_approvals', v_row.id,
    jsonb_build_object('billing_approval_id', v_row.id, 'visit_id', v_row.visit_id, 'approved_minutes', v_row.approved_minutes),
    jsonb_build_object('billing_approval_id', v_row.id, 'visit_id', v_row.visit_id, 'voided', true),
    btrim(p_reason));
  perform ogevia.idempotency_finish('void_billing_approval', p_idempotency_key, v_row.organization_id,
    v_fingerprint, jsonb_build_object('billing_approval_id', v_row.id));
  return v_row.id;
end;
$$;
drop function ogevia_api.approve_visit_billing_adjusted(uuid, integer, timestamptz, timestamptz, text, text, uuid);
drop function ogevia_api.save_visit_billing_proposal(uuid, integer, timestamptz, timestamptz, text, text, uuid);
drop function ogevia.billing_adjust_resolve(uuid, integer, timestamptz, timestamptz, text);
drop table ogevia.visit_billing_proposals;
drop function ogevia.visit_billing_proposals_guard_update();
create or replace function ogevia.billing_approvals_rounding_guard()
returns trigger
language plpgsql
set search_path = ogevia, pg_temp
as $$
declare v_lineage uuid; v_date date;
begin
  if tg_op = 'UPDATE' and old.voided_at is null and new.voided_at is not null then
    if exists (select 1 from ogevia.billing_rounding_adjustments r
               where r.voided_at is null and old.visit_id = any (r.covered_visit_ids)) then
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
alter table ogevia.billing_rounding_adjustments drop constraint billing_rounding_adjustments_kind_policy;
alter table ogevia.billing_rounding_adjustments alter column policy_id set not null;
alter table ogevia.billing_rounding_adjustments drop column adjustment_kind, drop column proposed_time_in, drop column proposed_time_out, drop column basis;
drop function ogevia.short_visit_minutes();
