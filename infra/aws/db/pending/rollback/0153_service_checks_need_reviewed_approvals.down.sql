-- restores the 0042 body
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
begin
  if p_enabled is null then raise exception 'Choose On or Off' using errcode = 'OGV22'; end if;
  if length(v_reason) < 3 then raise exception 'Enter a reason for the change' using errcode = 'OGV22'; end if;
  insert into ogevia.organization_readiness_settings (organization_id) values (p_organization_id) on conflict do nothing;
  select * into s from ogevia.organization_readiness_settings x where x.organization_id = p_organization_id for update;
  if p_enabled and s.enforcement_active_from is null then
    raise exception 'Activate readiness checks before turning Service checks On.' using errcode = 'OGC09';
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
