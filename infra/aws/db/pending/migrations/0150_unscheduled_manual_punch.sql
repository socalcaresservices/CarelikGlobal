-- 0150 Unscheduled manual start on the verified punch path (PENDING: not applied to any database).
-- WHY: 0148 put NFC, QR and manual start/end on one workflow (record_punch), but a manual start with NO scheduled shift still used the older visit start and left no location evidence.
-- WHAT: ogevia_api.record_unscheduled_manual_start starts the PROVISIONAL visit through the same existing rule (start_ad_hoc_service_visit: assigned caregiver, reason required, goes to review)
-- and records a visit_punches row (channel 'manual') with the phone location compared with the client's active service locations. It never invents a schedule, and it never makes the visit billable:
-- the visit stays provisional and in review exactly as before. Any location result other than within_range opens a location_issue exception. No flexible location is assumed (nothing here says community).
-- Same refusals as record_punch: an open visit blocks a new one (overlap exception), retries with the same key replay the first answer, nothing is written for an agency the caller is not an active caregiver of.
-- Rollback: pending/rollback/0150_unscheduled_manual_punch.down.sql drops the function; punches already written stay (append-only evidence).
create function ogevia_api.record_unscheduled_manual_start(
  p_organization_id uuid, p_client_id uuid, p_service_id uuid, p_reason text,
  p_latitude numeric, p_longitude numeric, p_accuracy_m integer, p_idempotency_key uuid)
returns jsonb language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_prior jsonb;
  v_open ogevia.service_visits%rowtype;
  v_visit uuid;
  v_outcome text := 'not_saved';
  v_reason text;
  v_message text;
  v_loc_id uuid;
  v_kind text;
  v_loc record;
  v_basis text;
  v_punch uuid := gen_random_uuid();
  v_resp jsonb;
begin
  if p_idempotency_key is null then raise exception 'A retry key is required' using errcode = 'OGV22'; end if;
  if p_latitude is not null and (p_latitude not between -90 and 90) or p_longitude is not null and (p_longitude not between -180 and 180) then
    raise exception 'The phone location is not valid' using errcode = 'OGV22';
  end if;
  if p_organization_id is null or not ogevia.is_active_caregiver(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ogevia.punch:' || v_actor::text, 0));
  select p.response into v_prior from ogevia.visit_punches p where p.caregiver_user_id = v_actor and p.idempotency_key = p_idempotency_key;
  if v_prior is not null then return v_prior || jsonb_build_object('replayed', true); end if;

  select * into v_open from ogevia.service_visits v where v.caregiver_user_id = v_actor and v.status in ('draft', 'awaiting_signature') limit 1;
  if v_open.id is not null then
    v_reason := case when v_open.client_id = p_client_id and v_open.status = 'draft' then 'already_clocked_in' when v_open.status = 'awaiting_signature' then 'previous_visit_not_finished' else 'open_visit_elsewhere' end;
    v_visit := v_open.id;
    v_message := case v_reason when 'already_clocked_in' then 'You''re already clocked in.' when 'previous_visit_not_finished' then 'Finish the signature on your last visit first.' else 'You have another visit open. Finish it first.' end;
    if v_reason = 'open_visit_elsewhere' then
      perform ogevia.vv_open_exception(p_organization_id, 'overlap', 'overlap:' || v_open.id::text, v_open.id, null, v_actor, p_client_id, null, jsonb_build_object('attempt', 'arrival', 'unscheduled', true));
    end if;
  else
    begin
      v_visit := ogevia_api.start_ad_hoc_service_visit(p_organization_id, p_client_id, p_service_id, '{}', null, p_idempotency_key, p_reason);
      v_outcome := 'saved';
    exception when others then
      v_visit := null; v_reason := 'start_refused'; v_message := sqlerrm;
      perform ogevia.vv_open_exception(p_organization_id, 'failed_punch', 'failed:' || v_actor::text || ':unscheduled:' || to_char(now(), 'YYYYMMDDHH24'), null, null, v_actor, p_client_id, null, jsonb_build_object('reason', 'start_refused', 'intent', 'arrival', 'unscheduled', true));
    end;
  end if;

  -- Location evidence: the nearest active service location of this client that has coordinates (home first when the phone gave none).
  select l.id, l.kind into v_loc_id, v_kind from ogevia.client_service_locations l
   where l.organization_id = p_organization_id and l.client_id = p_client_id and l.is_active and l.latitude is not null and l.longitude is not null
   order by (case when p_latitude is null then (case when l.kind = 'home' then 0 else 1 end) else ogevia.vv_distance_m(p_latitude, p_longitude, l.latitude, l.longitude) end), l.created_at limit 1;
  select * into v_loc from ogevia.vv_location_result(p_organization_id, p_latitude, p_longitude, p_accuracy_m, v_loc_id);
  v_basis := case
    when v_loc_id is null then 'location_not_configured'
    when v_loc.result = 'unavailable' then 'gps_unavailable'
    when v_loc.result = 'low_accuracy' then 'low_accuracy'
    when v_loc.result = 'outside_range' then 'outside_range'
    else 'checked' end;
  if v_outcome = 'saved' and v_loc.result is distinct from 'within_range' then
    perform ogevia.vv_open_exception(p_organization_id, 'location_issue', 'loc:' || v_visit::text || ':arrival', v_visit, null, v_actor, p_client_id, v_punch,
      jsonb_build_object('result', v_loc.result, 'distance_m', v_loc.distance_m, 'intent', 'arrival', 'expected', coalesce(v_kind, 'unknown'), 'basis', v_basis, 'unscheduled', true));
  end if;
  if v_outcome = 'not_saved' then
    perform ogevia.write_audit(p_organization_id, 'visit_punch.denied', 'visit_punches', v_punch, null, jsonb_build_object('reason', v_reason, 'intent', 'arrival', 'source', 'app', 'unscheduled', true), null);
  end if;

  v_resp := jsonb_build_object('outcome', v_outcome, 'reason', v_reason, 'message', v_message, 'intent', 'arrival', 'visitId', v_visit, 'savedAt', case when v_outcome = 'saved' then now() end,
    'locationResult', v_loc.result, 'locationBasis', v_basis, 'distanceM', v_loc.distance_m, 'signing', null, 'choices', '[]'::jsonb, 'organizationId', p_organization_id, 'warning', null, 'provisional', true);
  insert into ogevia.visit_punches (id, organization_id, caregiver_user_id, source, intent, outcome, reason, client_id, visit_id, expected_kind, location_result, distance_m,
    device_latitude, device_longitude, accuracy_m, idempotency_key, response, channel)
  values (v_punch, p_organization_id, v_actor, 'app', 'arrival', v_outcome, v_reason, p_client_id, v_visit, v_kind, v_loc.result, v_loc.distance_m,
    p_latitude, p_longitude, p_accuracy_m, p_idempotency_key, v_resp, 'manual');
  return v_resp;
end;
$$;
revoke all on function ogevia_api.record_unscheduled_manual_start(uuid, uuid, uuid, text, numeric, numeric, integer, uuid) from public;
grant execute on function ogevia_api.record_unscheduled_manual_start(uuid, uuid, uuid, text, numeric, numeric, integer, uuid) to ogevia_app;
