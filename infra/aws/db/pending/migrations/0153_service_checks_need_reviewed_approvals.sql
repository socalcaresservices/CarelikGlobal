-- 0153: Service checks can be turned On only after the agency's qualification records are reviewed.
-- Owner decision 2026-12-22: enforce approved services per agency configuration; NEVER silently turn enforcement on for an existing agency without validating its qualification records.
-- Before: the administrator could switch Service checks On while caregivers already working a service had no approval, which blocked or flagged real work at once.
-- Now: enabling is refused while any caregiver/service pair in use (assignments, future shifts, past visits) lacks a current approval; the list is the existing Service approvals review list
-- (list_service_review_pairs), and approving from it stays an explicit administrator action. Turning Off, the audit event, the reason and the rest of the function are unchanged.
-- New agencies with nothing in use can switch it On at once (their onboarding choice). Replaces the 0042 body with the same signature. Rollback restores the 0042 body.

create or replace function ogevia_api.set_service_checks(p_organization_id uuid, p_enabled boolean, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ogevia, pg_temp
as $$
declare
  v_actor uuid := ogevia.readiness_manage_guard(p_organization_id);
  v_reason text := btrim(coalesce(p_reason, ''));
  s ogevia.organization_readiness_settings%rowtype;
  v_unapproved integer;
begin
  if p_enabled is null then raise exception 'Choose On or Off' using errcode = 'OGV22'; end if;
  if length(v_reason) < 3 then raise exception 'Enter a reason for the change' using errcode = 'OGV22'; end if;
  insert into ogevia.organization_readiness_settings (organization_id) values (p_organization_id) on conflict do nothing;
  select * into s from ogevia.organization_readiness_settings x where x.organization_id = p_organization_id for update;
  if p_enabled and s.enforcement_active_from is null then
    raise exception 'Activate readiness checks before turning Service checks On.' using errcode = 'OGC09';
  end if;
  -- 0153: turning enforcement On is allowed only when every caregiver/service pair already in use has a current approval (the review list in Service approvals is empty).
  -- A new agency with nothing in use passes at once. Existing agencies must first review their qualification records; nothing is approved automatically.
  if p_enabled and not s.service_checks then
    select count(*) into v_unapproved from ogevia_api.list_service_review_pairs(p_organization_id);
    if v_unapproved > 0 then
      raise exception '% caregiver and service pair(s) already in use have no current approval. Review them under Service approvals before turning Service checks On.', v_unapproved using errcode = 'OGC09';
    end if;
  end if;
  if s.service_checks = p_enabled then raise exception 'Service checks are already %.', case when p_enabled then 'On' else 'Off' end using errcode = 'OGC09'; end if;
  update ogevia.organization_readiness_settings set service_checks = p_enabled, updated_at = now(), updated_by = v_actor where organization_id = p_organization_id;
  insert into ogevia.readiness_setting_events (organization_id, setting, old_value, new_value, reason, changed_by)
  values (p_organization_id, 'service_checks', case when s.service_checks then 'On' else 'Off' end, case when p_enabled then 'On' else 'Off' end, v_reason, v_actor);
  perform ogevia.write_audit(p_organization_id, 'readiness.service_checks_changed', 'organization_readiness_settings', p_organization_id,
    jsonb_build_object('service_checks', case when s.service_checks then 'On' else 'Off' end),
    jsonb_build_object('service_checks', case when p_enabled then 'On' else 'Off' end), v_reason);
  return ogevia_api.get_readiness_status(p_organization_id);
end;
$$;
