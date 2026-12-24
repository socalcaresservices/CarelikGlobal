-- Rollback of 0162: restores the previous definitions and drops the objects 0162 created.

drop trigger if exists visit_continuity_flag_writer on ogevia.service_visits;

CREATE OR REPLACE FUNCTION ogevia.new_live_visit_readiness_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
declare v_rec uuid; v_end timestamptz;
begin
  if new.status <> 'draft' or new.time_out is not null then return new; end if;
  select r.id into v_rec from ogevia.caregiver_records r
    where r.organization_id = new.organization_id and r.deleted_at is null
      and (r.id = new.caregiver_record_id or (new.caregiver_record_id is null and r.linked_user_id = new.caregiver_user_id))
    order by r.id limit 1;
  if v_rec is null then raise exception 'An active Care Team profile is required before starting work.' using errcode = 'OGR30'; end if;
  perform ogevia.lock_caregiver(v_rec);
  select s.ends_at into v_end from ogevia.shifts s where s.id = new.scheduled_shift_id and s.organization_id = new.organization_id;
  v_end := greatest(coalesce(v_end, new.time_in + interval '1 minute'), new.time_in + interval '1 minute');
  perform ogevia.assert_ready_for_work(new.organization_id, v_rec, new.service_id, new.time_in, v_end, 'visit_start', new.client_id);
  perform ogevia.assert_client_requirements(new.organization_id, new.client_id, v_rec);
  -- A completed shift has been delivered; its former planned end must not
  -- block a later live visit. Undelivered scheduled work remains mandatory.
  if exists (select 1 from ogevia.shifts s
    where s.organization_id = new.organization_id and s.id is distinct from new.scheduled_shift_id
      and (s.caregiver_record_id = v_rec or s.caregiver_user_id = new.caregiver_user_id)
      and s.status = 'scheduled' and not ogevia.shift_is_called_out(s.id)
      and s.starts_at < v_end and s.ends_at > new.time_in) then
    raise exception 'Already booked.' using errcode = 'OGR30';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION ogevia.start_service_visit(p_organization_id uuid, p_client_id uuid, p_service_id uuid, p_task_categories text[] DEFAULT '{}'::text[], p_service_notes text DEFAULT NULL::text, p_idempotency_key uuid DEFAULT NULL::uuid, p_unscheduled_reason text DEFAULT NULL::text, p_required_shift uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
declare
  v_actor uuid := ogevia.require_actor();
  v_started_at timestamptz := now();
  v_fingerprint text := concat_ws('|', p_organization_id, p_client_id, p_service_id, nullif(btrim(coalesce(p_unscheduled_reason, '')), ''));
  v_reason text := nullif(btrim(coalesce(p_unscheduled_reason, '')), '');
  v_prior jsonb;
  v_client ogevia.clients%rowtype;
  v_auth ogevia.client_authorizations%rowtype;
  v_record ogevia.caregiver_records%rowtype;
  v_org ogevia.organizations%rowtype;
  v_is_caregiver boolean;
  v_can_manage boolean;
  v_service_date date;
  v_name text;
  v_visit_id uuid;
  v_shift_id uuid;
begin
  select * into v_org from ogevia.organizations o where o.id = p_organization_id and o.status = 'active';
  if v_org.id is null then
    raise exception 'Organization is not active' using errcode = 'OGA03';
  end if;
  v_is_caregiver := ogevia.is_active_caregiver(p_organization_id);
  v_can_manage := ogevia.has_permission(p_organization_id, 'visits.manage');
  if not v_is_caregiver and not v_can_manage then
    raise exception 'Only an active caregiver or visit manager can start a visit' using errcode = 'OGA03';
  end if;

  -- Serialize starts per caller; with the partial unique indexes this makes
  -- double taps and concurrent starts safe.
  perform pg_advisory_xact_lock(hashtextextended('ogevia.start:' || v_actor::text, 0));

  if p_required_shift is not null then v_fingerprint := v_fingerprint || '|' || p_required_shift::text; end if;
  v_prior := ogevia.idempotency_begin('start_visit', p_idempotency_key, p_organization_id, v_fingerprint);
  if v_prior is not null then
    return (v_prior ->> 'visit_id')::uuid;
  end if;

  if exists (
    select 1 from ogevia.service_visits v
    where v.caregiver_user_id = v_actor and v.status in ('draft', 'awaiting_signature')
  ) then
    raise exception 'Finish your current visit before starting another client' using errcode = 'OGC09';
  end if;

  if not v_can_manage
     and not ogevia.caregiver_has_active_assignment(p_organization_id, p_client_id, p_service_id)
     and not ogevia.caregiver_has_current_shift(p_organization_id, p_client_id, p_service_id) then
    raise exception 'This client and service are not assigned to you' using errcode = 'OGA03';
  end if;

  select * into v_client from ogevia.clients c
  where c.id = p_client_id and c.organization_id = p_organization_id
    and c.deleted_at is null and c.status = 'active';
  if v_client.id is null then
    raise exception 'Client not found or inactive' using errcode = 'OGN04';
  end if;
  if not exists (
    select 1 from ogevia.services sv
    where sv.id = p_service_id and sv.organization_id = p_organization_id
      and sv.deleted_at is null and sv.is_active
  ) then
    raise exception 'Service not found or inactive' using errcode = 'OGN04';
  end if;

  v_service_date := ogevia.organization_local_date(p_organization_id, v_started_at);
  -- M-1 fix: CURRENT version only.
  select * into v_auth
  from ogevia.resolve_current_authorization(p_organization_id, p_client_id, p_service_id, v_service_date);
  if v_auth.id is null then
    raise exception 'No active authorization covers this client and service' using errcode = 'OGC09';
  end if;

  select cr.* into v_record
  from ogevia.caregiver_records cr
  where cr.organization_id = p_organization_id and cr.linked_user_id = v_actor and cr.deleted_at is null
  order by case when cr.status in ('active', 'ready') then 0 else 1 end, cr.updated_at desc
  limit 1;
  if v_is_caregiver and (v_record.id is null or v_record.status not in ('active', 'ready')) then
    raise exception 'Your Care Team profile is not active. Contact your agency manager before starting a visit.'
      using errcode = 'OGA03';
  end if;

  select coalesce(
    nullif(btrim(concat_ws(' ', coalesce(v_record.preferred_name, v_record.first_name), v_record.last_name)), ''),
    nullif(btrim(u.display_name), ''),
    'Caregiver'
  ) into v_name
  from ogevia.app_users u where u.id = v_actor;

  -- Link the visit to the caregiver's own scheduled shift for this client and
  -- service when one is in progress or about to start (server-side only).
  if p_required_shift is null then
    v_shift_id := ogevia.match_scheduled_shift_for_visit(
      p_organization_id, v_record.id, v_actor, p_client_id, p_service_id, v_started_at);
  else
    select s.id into v_shift_id from ogevia.shifts s
    where s.id = p_required_shift and s.organization_id = p_organization_id
      and s.client_id = p_client_id and s.service_id = p_service_id
      and s.status = 'scheduled' and v_is_caregiver
      and (s.caregiver_record_id = v_record.id or s.caregiver_user_id = v_actor)
      and (v_started_at >= s.starts_at - ogevia.visit_shift_early_arrival() and v_started_at < s.ends_at or ogevia.shift_same_day_arrival_ok(s.id, v_started_at))
      and not ogevia.shift_is_called_out(s.id)
      and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided','corrected'))
    for update of s;
    if v_shift_id is null then
      raise exception 'No scheduled visit found.' using errcode = 'OGC09';
    end if;
  end if;

  -- 0050 (D-U): without a scheduled shift the visit is provisional and a reason is required (for every caregiver).
  -- The shift is never invented; the visit stays unlinked and is reviewed.
  if v_shift_id is null and (v_reason is null or length(v_reason) < 3) then
    raise exception 'A reason is required to start a visit without a scheduled shift' using errcode = 'OGV22';
  end if;
  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'The reason is too long (500 characters at most)' using errcode = 'OGV22';
  end if;

  -- A new visit by a caregiver needs verified, current CPR/TB (and service approval when Service checks are On), also when it starts
  -- through a standing assignment. Visits already in progress and manager-started visits are not touched.
  if v_is_caregiver and v_record.id is not null then
    perform ogevia.lock_caregiver(v_record.id);
    perform ogevia.assert_ready_for_work(p_organization_id, v_record.id, p_service_id, v_started_at,
      greatest(coalesce((select sh.ends_at from ogevia.shifts sh where sh.id = v_shift_id), v_started_at), v_started_at) + interval '1 minute',
      'visit_start', p_client_id);
  end if;

  insert into ogevia.service_visits (
    organization_id, client_id, client_code_snapshot, caregiver_user_id, caregiver_record_id,
    caregiver_name_snapshot, scheduled_shift_id, service_authorization_id, service_id,
    service_date, time_in, task_categories, service_notes, status, created_by, visit_number_snapshot, unscheduled_reason
  ) values (
    p_organization_id, v_client.id,
    coalesce(nullif(btrim(v_client.caregiver_display_code), ''), v_client.client_code),
    v_actor, v_record.id, coalesce(v_name, 'Caregiver'), v_shift_id, v_auth.id, p_service_id,
    v_service_date, v_started_at, coalesce(p_task_categories, '{}'),
    nullif(btrim(p_service_notes), ''), 'draft', v_actor,
    coalesce(nullif(upper(left(regexp_replace(v_org.slug, '[^a-zA-Z0-9]', '', 'g'), 4)), ''), 'OGEV')
      || '-V-' || to_char(v_service_date, 'YYYYMMDD')
      || '-' || upper(substr(md5(gen_random_uuid()::text), 1, 4)),
    case when v_shift_id is null then v_reason end
  ) returning id into v_visit_id;

  perform ogevia.write_audit(p_organization_id, 'service_visit.started', 'service_visits', v_visit_id,
    null, jsonb_build_object('status', 'draft', 'time_in', v_started_at,
                             'authorization_id', v_auth.id, 'service_id', p_service_id,
                             'scheduled_shift_id', v_shift_id, 'unscheduled', v_shift_id is null),
    case when v_shift_id is null then v_reason end);
  perform ogevia.idempotency_finish('start_visit', p_idempotency_key, p_organization_id, v_fingerprint,
    jsonb_build_object('visit_id', v_visit_id));
  return v_visit_id;
end;
$function$;

CREATE OR REPLACE FUNCTION ogevia_api.record_unscheduled_manual_start(p_organization_id uuid, p_client_id uuid, p_service_id uuid, p_reason text, p_latitude numeric, p_longitude numeric, p_accuracy_m integer, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION ogevia.shifts_no_exact_duplicate()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
declare v_max integer; v_allowed boolean; v_legacy date; v_appr uuid;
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
          or new.service_id is distinct from old.service_id or new.status is distinct from old.status) then
    select max(extract(epoch from (least(new.ends_at, s.ends_at) - greatest(new.starts_at, s.starts_at))) / 60)::integer into v_max
      from ogevia.shifts s
     where s.organization_id = new.organization_id and s.client_id = new.client_id and s.service_id = new.service_id and s.status = 'scheduled'
       and s.id is distinct from new.id and s.starts_at < new.ends_at and s.ends_at > new.starts_at;
    new.concurrent_approval_id := null; new.concurrent_approval_needed := false;
    if v_max is not null then
      select sv.allows_concurrent_care, sv.concurrent_legacy_until into v_allowed, v_legacy from ogevia.services sv where sv.id = new.service_id and sv.organization_id = new.organization_id;
      if not coalesce(v_allowed, false) then
        raise exception 'This client already has a shift for this service at an overlapping time. Two caregivers at once needs the service to allow concurrent care.' using errcode = 'OGC09';
      end if;
      select a.id into v_appr from ogevia.concurrent_care_approvals a
       where a.organization_id = new.organization_id and a.client_id = new.client_id and a.service_id = new.service_id
         and a.status in ('active', 'pending_retro', 'retro_approved') and a.max_overlap_minutes >= v_max
         and ogevia.cc_local_date(new.organization_id, new.starts_at) between a.effective_from and a.review_by
       order by a.requested_at desc limit 1;
      if v_appr is not null then new.concurrent_approval_id := v_appr;
      elsif v_legacy is not null and v_legacy >= current_date then new.concurrent_approval_needed := true;   -- transition window: allowed, shown as Approval Needed
      else raise exception 'Two caregivers at once needs a management approval for this client and service (and the overlap must be within its maximum length and dates).' using errcode = 'OGC09';
      end if;
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION ogevia_api.list_concurrent_care_attention(p_organization_id uuid)
 RETURNS TABLE(item text, approval_id uuid, shift_id uuid, client_id uuid, service_id uuid, due_at timestamp with time zone, overdue boolean, detail text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'concurrent_care.approve') then raise exception 'You do not have permission to see this queue' using errcode = 'OGA03'; end if;
  perform ogevia.cc_remind(p_organization_id);
  return query
    select 'urgent_waiting'::text, a.id, null::uuid, a.client_id, a.service_id, a.review_due_at, a.review_due_at < now(), a.reason_label from ogevia.concurrent_care_approvals a
     where a.organization_id = p_organization_id and a.status = 'pending_retro'
    union all
    select case when a.review_by < ogevia.cc_local_date(p_organization_id, now()) then 'approval_expired' else 'approval_ending' end, a.id, null::uuid, a.client_id, a.service_id, (a.review_by + 1)::timestamptz, a.review_by < ogevia.cc_local_date(p_organization_id, now()), a.reason_label
      from ogevia.concurrent_care_approvals a
     where a.organization_id = p_organization_id and a.status = 'active' and a.kind = 'standing' and a.review_by <= ogevia.cc_local_date(p_organization_id, now()) + 14
    union all
    select 'approval_needed', null::uuid, s.id, s.client_id, s.service_id, (sv.concurrent_legacy_until + 1)::timestamptz, false, 'Overlapping care scheduled without an approval (transition window)'
      from ogevia.shifts s join ogevia.services sv on sv.id = s.service_id
     where s.organization_id = p_organization_id and s.concurrent_approval_needed and s.status = 'scheduled' and s.ends_at > now()
    union all
    select 'approval_needed', null::uuid, s.id, s.client_id, s.service_id, (sv.concurrent_legacy_until + 1)::timestamptz, false, 'Existing overlapping care without an approval'
      from ogevia.shifts s join ogevia.services sv on sv.id = s.service_id
     where s.organization_id = p_organization_id and s.status = 'scheduled' and s.ends_at > now() and s.concurrent_approval_id is null and not s.concurrent_approval_needed and sv.allows_concurrent_care
       and exists (select 1 from ogevia.shifts o where o.organization_id = s.organization_id and o.client_id = s.client_id and o.service_id = s.service_id and o.status = 'scheduled' and o.id <> s.id and o.starts_at < s.ends_at and o.ends_at > s.starts_at)
    order by 6;
end;
$function$;

CREATE OR REPLACE FUNCTION ogevia_api.record_punch(p_label_hash text, p_organization_id uuid, p_intent text, p_shift_id uuid, p_visit_id uuid, p_latitude numeric, p_longitude numeric, p_accuracy_m integer, p_idempotency_key uuid, p_confirm boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
declare
  v_actor uuid := ogevia.require_actor();
  v_prior jsonb;
  v_label ogevia.home_labels%rowtype;
  v_org uuid;
  v_source text := case when p_label_hash is null then 'app' else 'label' end;
  v_record uuid;
  v_open ogevia.service_visits%rowtype;
  v_shift ogevia.shifts%rowtype;
  v_cands uuid[];
  v_kinds record;
  v_loc_id uuid;
  v_loc record;
  v_basis text;     -- why the location is (or is not) verified: checked | outside_range | low_accuracy | gps_unavailable | location_not_configured | flexible_permitted
  v_visit uuid;
  v_client uuid;
  v_outcome text := 'not_saved';
  v_reason text;
  v_message text;
  v_pub text;
  v_warn text;
  v_up timestamptz;
  v_resp jsonb;
  v_punch uuid := gen_random_uuid();
  v_time_out timestamptz;
  v_signing text;
  v_settings ogevia.visit_verification_settings;
  v_choices jsonb := '[]'::jsonb;
  v_expected text;
  v_row_shift uuid;
  v_want text := case when p_label_hash is null then 'community' else 'home' end;
  v_card boolean := false;
  v_channel text := nullif(current_setting('ogevia.punch_channel', true), '');   -- set only by the channel wrapper below; evidence, never an input to a permission
begin
  if v_channel is not null and v_channel not in ('nfc', 'qr', 'manual') then v_channel := null; end if;
  if p_idempotency_key is null then raise exception 'A retry key is required' using errcode = 'OGV22'; end if;
  if p_intent not in ('arrival', 'departure') then raise exception 'Intent must be arrival or departure' using errcode = 'OGV22'; end if;
  if p_latitude is not null and (p_latitude not between -90 and 90) or p_longitude is not null and (p_longitude not between -180 and 180) then
    raise exception 'The phone location is not valid' using errcode = 'OGV22';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ogevia.punch:' || v_actor::text, 0));
  -- A retry, reload or second tap with the SAME key returns the first answer; it never writes a second punch.
  select p.response into v_prior from ogevia.visit_punches p where p.caregiver_user_id = v_actor and p.idempotency_key = p_idempotency_key;
  if v_prior is not null then return v_prior || jsonb_build_object('replayed', true); end if;

  if v_source = 'label' then
    select * into v_label from ogevia.home_labels h where h.token_hash = p_label_hash for update;
    if v_label.id is null then
      -- 0148: a printed client QR card is another carrier of the same punch workflow
      select q.organization_id, q.client_id into v_label.organization_id, v_label.client_id from ogevia.client_qr_cards q join ogevia.clients c on c.id = q.client_id and c.organization_id = q.organization_id
       where q.token_hash = p_label_hash and q.revoked_at is null and c.deleted_at is null and c.status = 'active';
      if v_label.organization_id is not null then v_card := true; v_label.status := 'active'; v_label.service_location_id := null; end if;
    end if;
    if v_label.id is null and not v_card then
      return jsonb_build_object('outcome', 'not_saved', 'reason', 'unverified', 'message', 'We couldn''t verify this visit. If you''re scheduled for it, contact your office.', 'intent', p_intent, 'visitId', null, 'savedAt', null, 'locationResult', null, 'distanceM', null, 'signing', null, 'choices', '[]'::jsonb, 'organizationId', null, 'warning', null);   -- an unknown link: there is no agency to attach the attempt to
    end if;
    if not ogevia.is_active_caregiver(v_label.organization_id) or (p_organization_id is not null and p_organization_id <> v_label.organization_id) then
      -- Signed in, but not an active caregiver of this agency (another agency, a disabled or removed account, an office role): nothing is created, no client information is returned, and the attempt is logged.
      perform ogevia.vv_log_denial(v_label.organization_id, v_label.id, null, 'not_authorized', p_intent);
      return jsonb_build_object('outcome', 'not_saved', 'reason', 'unverified', 'message', 'We couldn''t verify this visit. If you''re scheduled for it, contact your office.', 'intent', p_intent, 'visitId', null, 'savedAt', null, 'locationResult', null, 'distanceM', null, 'signing', null, 'choices', '[]'::jsonb, 'organizationId', null, 'warning', null);
    end if;
    v_org := v_label.organization_id;
    v_client := v_label.client_id;
    v_loc_id := v_label.service_location_id;
  else
    v_org := p_organization_id;
    if v_org is null or not ogevia.is_active_caregiver(v_org) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  end if;
  v_settings := ogevia.vv_settings(v_org);
  v_record := ogevia.my_caregiver_record(v_org);

  if v_source = 'label' and v_label.status <> 'active' then
    v_reason := 'label_revoked'; v_message := 'This label was replaced or turned off. Ask the office.';
  elsif v_source = 'label' and p_intent = 'arrival' and v_loc_id is not null and not exists (select 1 from ogevia.client_service_locations l where l.id = v_loc_id and l.is_active) then
    v_reason := 'address_not_current'; v_message := 'This sticker is for an address that is not the current service address. Nothing was clocked. Ask the office.';
    perform ogevia.vv_open_exception(v_org, 'failed_punch', 'failed:' || v_actor::text || ':' || coalesce(v_client::text, '-') || ':notcurrent:' || to_char(now(), 'YYYYMMDDHH24'), null, null, v_actor, v_client, null, jsonb_build_object('reason', 'address_not_current', 'intent', 'arrival'));
  elsif v_source = 'label' and p_intent = 'arrival' and not (
          exists (select 1 from ogevia.caregiver_assignments a where a.organization_id = v_org and a.client_id = v_client and a.caregiver_user_id = v_actor
                   and a.effective_start <= current_date and (a.effective_end is null or a.effective_end >= current_date))
          or exists (select 1 from ogevia.shifts s where s.organization_id = v_org and s.client_id = v_client and s.status = 'scheduled'
                      and (s.caregiver_user_id = v_actor or s.caregiver_record_id = v_record) and s.ends_at > now() - interval '12 hours')
          or exists (select 1 from ogevia.service_visits v where v.caregiver_user_id = v_actor and v.client_id = v_client and v.status in ('draft', 'awaiting_signature'))) then
    -- not assigned to this client: refused BEFORE anything about the caregiver's own open visits is considered, so the public answer is the same as for every other refusal
    v_reason := 'not_assigned'; v_message := 'You are not assigned to this client. Nothing was clocked.';
  elsif p_intent = 'arrival' then
    if p_shift_id is not null and v_source = 'app' then v_client := (select s.client_id from ogevia.shifts s where s.id = p_shift_id and s.organization_id = v_org and (s.caregiver_user_id = v_actor or s.caregiver_record_id = v_record)); end if;
    select * into v_open from ogevia.service_visits v where v.caregiver_user_id = v_actor and v.status in ('draft', 'awaiting_signature') limit 1;
    if v_open.id is not null then
      -- An arrival NEVER becomes a checkout. The caregiver is told, and the departure is a separate, explicit action.
      v_reason := case when v_open.client_id = v_client and v_open.status = 'draft' then 'already_clocked_in'
                       when v_open.status = 'awaiting_signature' then 'previous_visit_not_finished' else 'open_visit_elsewhere' end;
      v_visit := v_open.id;
      v_message := case v_reason when 'already_clocked_in' then 'You''re already clocked in.' when 'previous_visit_not_finished' then 'Finish the signature on your last visit first.' else 'You have another visit open. Finish it first.' end;
      if v_reason = 'open_visit_elsewhere' then
        perform ogevia.vv_open_exception(v_org, 'overlap', 'overlap:' || v_open.id::text, v_open.id, null, v_actor, v_client, null, jsonb_build_object('attempt', 'arrival'));
      end if;
    else
      select coalesce(array_agg(s.id order by s.starts_at), '{}') into v_cands
        from ogevia.shifts s
       where s.organization_id = v_org and s.status = 'scheduled' and s.service_id is not null
         and (v_client is null or s.client_id = v_client)
         and (p_shift_id is null or s.id = p_shift_id)
         and (s.caregiver_user_id = v_actor or s.caregiver_record_id = v_record)
         and (now() >= s.starts_at - ogevia.visit_shift_early_arrival() and now() < s.ends_at or ogevia.shift_same_day_arrival_ok(s.id, now()))
         and not ogevia.shift_is_called_out(s.id)
         and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected'));
      -- the client of an app clock-in comes from the caregiver's OWN shift only; a shift that is not hers names nothing
      if p_shift_id is not null and v_source = 'app' then v_client := (select s.client_id from ogevia.shifts s where s.id = p_shift_id and s.organization_id = v_org and (s.caregiver_user_id = v_actor or s.caregiver_record_id = v_record)); end if;
      if coalesce(array_length(v_cands, 1), 0) = 0 then
        v_reason := case
          when exists (select 1 from ogevia.shifts s where s.organization_id = v_org and (v_client is null or s.client_id = v_client) and (s.caregiver_user_id = v_actor or s.caregiver_record_id = v_record) and s.status = 'scheduled'
                          and not ogevia.shift_is_called_out(s.id) and s.starts_at - ogevia.visit_shift_early_arrival() > now()
                          and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected')))
            then 'too_early'
          when exists (select 1 from ogevia.shifts s where s.organization_id = v_org and (v_client is null or s.client_id = v_client) and (s.caregiver_user_id = v_actor or s.caregiver_record_id = v_record) and s.status = 'scheduled'
                          and s.ends_at <= now() and s.ends_at > now() - interval '12 hours'
                          and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected')))
            then 'window_closed'
          when exists (select 1 from ogevia.shifts s where s.organization_id = v_org and (v_client is null or s.client_id = v_client) and (s.caregiver_user_id = v_actor or s.caregiver_record_id = v_record) and s.status = 'scheduled' and s.ends_at > now() - interval '12 hours')
            then 'no_visit_in_window'
          when exists (select 1 from ogevia.shifts s where s.organization_id = v_org and (v_client is null or s.client_id = v_client) and (s.caregiver_user_id = v_actor or s.caregiver_record_id = v_record) and s.status <> 'scheduled' and s.ends_at > now() - interval '12 hours')
            then 'visit_cancelled'
          else 'not_assigned' end;
        if v_reason = 'too_early' then
          select min(s.starts_at) into v_up from ogevia.shifts s where s.organization_id = v_org and (v_client is null or s.client_id = v_client) and (s.caregiver_user_id = v_actor or s.caregiver_record_id = v_record)
             and s.status = 'scheduled' and not ogevia.shift_is_called_out(s.id) and s.starts_at - ogevia.visit_shift_early_arrival() > now()
             and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected'));
        end if;
        v_message := case v_reason when 'too_early' then 'You''re early. Your shift starts at ' || to_char(v_up at time zone coalesce((select o.timezone from ogevia.organizations o where o.id = v_org), 'America/Los_Angeles'), 'FMHH12:MI AM') || '.'
                      when 'window_closed' then 'Your clock-in window has closed. Contact your office.'
                      when 'wrong_clock_in_method' then 'This visit starts another way. Use the method shown on your schedule.' when 'no_visit_in_window' then 'No visit is scheduled for you at this time. Nothing was clocked.'
                      when 'visit_cancelled' then 'This visit was cancelled or reassigned. Nothing was clocked.' else 'You are not assigned to this client. Nothing was clocked.' end;
        if v_reason in ('no_visit_in_window', 'visit_cancelled', 'window_closed') then
          perform ogevia.vv_open_exception(v_org, 'failed_punch', 'failed:' || v_actor::text || ':' || coalesce(v_client::text, '-') || ':' || to_char(now(), 'YYYYMMDDHH24'), null, null, v_actor, v_client, null, jsonb_build_object('reason', v_reason, 'intent', 'arrival'));
        end if;
      elsif array_length(v_cands, 1) > 1 and p_shift_id is null then
        v_outcome := 'needs_choice'; v_reason := 'choose_visit'; v_message := 'Choose which visit you are starting.';
        select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'startsAt', s.starts_at, 'endsAt', s.ends_at) order by s.starts_at), '[]'::jsonb) into v_choices from ogevia.shifts s where s.id = any (v_cands);
      else
        select * into v_shift from ogevia.shifts s where s.id = v_cands[1];
        v_client := v_shift.client_id;
        begin
          v_visit := ogevia.vv_start_for_shift(v_org, v_shift.client_id, v_shift.service_id, p_idempotency_key, v_shift.id);
          v_outcome := 'saved';
        exception when others then
          v_visit := null; v_outcome := 'not_saved'; v_reason := 'start_refused'; v_message := sqlerrm;
          perform ogevia.vv_open_exception(v_org, 'failed_punch', 'failed:' || v_actor::text || ':' || v_shift.id::text, null, v_shift.id, v_actor, v_shift.client_id, null, jsonb_build_object('reason', 'start_refused', 'intent', 'arrival'));
        end;
      end if;
    end if;
    v_expected := coalesce((select k.expected_start from ogevia.vv_expected_kinds(v_org, v_shift.id, v_shift.service_id) k where v_shift.id is not null and v_visit is not null),
                           case when v_source = 'label' then 'home' else 'community' end);
  else
    -- departure: the caregiver's own running visit; it must be the one at this label.
    select * into v_open from ogevia.service_visits v
     where v.caregiver_user_id = v_actor and v.organization_id = v_org and v.status = 'draft' and (p_visit_id is null or v.id = p_visit_id) limit 1 for update;
    if v_open.id is null then
      v_reason := 'no_active_visit'; v_message := 'There''s no active visit to clock out of.';
      perform ogevia.vv_open_exception(v_org, 'failed_punch', 'failed:' || v_actor::text || ':nodep:' || to_char(now(), 'YYYYMMDDHH24'), null, null, v_actor, v_client, null, jsonb_build_object('reason', v_reason, 'intent', 'departure'));
    elsif v_source = 'label' and v_open.client_id <> v_client then
      v_reason := 'wrong_home'; v_message := 'This is not the home of your running visit. Nothing was saved.'; v_visit := v_open.id;
      perform ogevia.vv_open_exception(v_org, 'failed_punch', 'failed:' || v_open.id::text || ':wronghome', v_open.id, v_open.scheduled_shift_id, v_actor, v_open.client_id, null, jsonb_build_object('reason', v_reason, 'intent', 'departure'));
    else
      v_client := v_open.client_id; v_visit := v_open.id;
      select * into v_shift from ogevia.shifts s where s.id = v_open.scheduled_shift_id;
      select * into v_kinds from ogevia.vv_expected_kinds(v_org, v_open.scheduled_shift_id, v_open.service_id);
      v_expected := v_kinds.expected_end;
      if v_open.time_in > now() - interval '1 minute' then
        v_reason := 'too_soon'; v_message := 'The visit started less than a minute ago. Nothing was ended.';
      elsif v_shift.id is not null and now() < v_shift.ends_at - make_interval(mins => v_settings.early_checkout_minutes) and not coalesce(p_confirm, false) then
        v_outcome := 'needs_confirmation'; v_reason := 'early_checkout'; v_message := 'This is much earlier than the scheduled end. Confirm to end the visit now.';
      else
        begin
          perform ogevia_api.end_service_visit(v_open.id);
          select v.time_out into v_time_out from ogevia.service_visits v where v.id = v_open.id;
          v_outcome := 'saved';
        exception when others then
          v_outcome := 'not_saved'; v_reason := 'end_refused'; v_message := sqlerrm;
          perform ogevia.vv_open_exception(v_org, 'failed_punch', 'failed:' || v_open.id::text || ':end', v_open.id, v_open.scheduled_shift_id, v_actor, v_open.client_id, null, jsonb_build_object('reason', 'end_refused', 'intent', 'departure'));
        end;
      end if;
    end if;
  end if;

  -- Location: compared with the expected endpoint only for a saved or reviewable punch at a known place.
  declare v_res record; v_cm uuid;
  begin
    if v_expected = 'community' and v_client is not null then
      select l.id into v_cm from ogevia.client_service_locations l where l.organization_id = v_org and l.client_id = v_client and l.kind = 'community' and l.is_active
       order by (case when l.latitude is null or p_latitude is null then 0 else ogevia.vv_distance_m(p_latitude, p_longitude, l.latitude, l.longitude) end), l.created_at limit 1;
      v_loc_id := v_cm;
    elsif v_expected = 'home' and v_loc_id is null and v_client is not null then
      select l.id into v_loc_id from ogevia.client_service_locations l where l.organization_id = v_org and l.client_id = v_client and l.kind = 'home' and l.is_active order by l.created_at limit 1;
    end if;
    select * into v_res from ogevia.vv_location_result(v_org, p_latitude, p_longitude, p_accuracy_m, v_loc_id);
    v_loc := v_res;
    -- Explicitly permitted flexible location (a service rule or shift override says community, and no fixed place is set) is NOT the same as a missing location configuration (a home or place with no coordinates).
    v_basis := case
      when v_expected = 'community' and v_loc_id is null then 'flexible_permitted'
      when v_loc_id is null or not exists (select 1 from ogevia.client_service_locations l where l.id = v_loc_id and l.latitude is not null and l.longitude is not null) then 'location_not_configured'
      when v_res.result = 'unavailable' then 'gps_unavailable'
      when v_res.result = 'low_accuracy' then 'low_accuracy'
      when v_res.result = 'outside_range' then 'outside_range'
      else 'checked' end;
  end;

  v_signing := null;
  if v_outcome = 'saved' then
    if v_loc.result is distinct from 'within_range' and not (v_expected = 'community' and v_loc_id is null) then
      perform ogevia.vv_open_exception(v_org, 'location_issue', 'loc:' || v_visit::text || ':' || p_intent, v_visit, (select scheduled_shift_id from ogevia.service_visits where id = v_visit), v_actor, v_client, v_punch,
        jsonb_build_object('result', v_loc.result, 'distance_m', v_loc.distance_m, 'intent', p_intent, 'expected', v_expected, 'basis', v_basis));
    end if;
    if p_intent = 'departure' then
      v_signing := 'sign_now';
      -- Unexpected off-site checkout of a home-only visit goes to direct client confirmation: the caregiver phone is not offered for the signature.
      if v_source = 'label' and v_kinds.expected_start = 'home' and v_kinds.expected_end = 'home' and v_loc.result = 'outside_range' then
        v_signing := 'direct_required';
        insert into ogevia.visit_signature_followups (organization_id, visit_id, reason_code, direct_signing_required, opened_by)
        values (v_org, v_visit, 'off_site_checkout', true, v_actor) on conflict do nothing;
        perform ogevia.vv_sig_event(v_org, v_visit, 'deferred', null, jsonb_build_object('reason', 'off_site_checkout'));
        -- The visit leaves the caregiver's open state (existing unable_to_confirm path) so the next visit is not blocked; the client confirms directly through the office.
        perform ogevia_api.confirm_service_visit(v_visit, 'client', 'unable_to_confirm', null, null, null, 'Client confirmation required directly after an off-site checkout', null, null);
      end if;
    end if;
    if v_source = 'label' then update ogevia.home_labels set last_used_at = now() where id = v_label.id; end if;
  end if;

  if v_outcome = 'not_saved' and v_reason is not null then
    if v_reason not in ('no_visit_in_window', 'visit_cancelled', 'window_closed', 'too_early', 'start_refused', 'open_visit_elsewhere', 'no_active_visit', 'wrong_home', 'end_refused', 'address_not_current', 'already_clocked_in', 'previous_visit_not_finished', 'too_soon') then
      perform ogevia.vv_open_exception(v_org, 'failed_punch', 'failed:' || v_actor::text || ':' || coalesce(v_client::text, '-') || ':' || v_reason || ':' || to_char(now(), 'YYYYMMDDHH24'), null, null, v_actor, v_client, null,
        jsonb_build_object('reason', v_reason, 'intent', p_intent, 'source', v_source));
    end if;
    perform ogevia.write_audit(v_org, 'visit_punch.denied', 'visit_punches', v_punch, null, jsonb_build_object('reason', v_reason, 'intent', p_intent, 'source', v_source), null);
  end if;
  -- ONE public answer for every access refusal: no reason, no visit, no agency, no place. The specific reason stays in the punch record, Visit Exceptions and Audit History.
  v_pub := v_reason;
  if v_outcome = 'not_saved' and v_reason in ('label_unavailable', 'label_revoked', 'not_authorized', 'not_assigned', 'address_not_current') then
    v_pub := 'unverified'; v_message := 'We couldn''t verify this visit. If you''re scheduled for it, contact your office.'; v_visit := null;
  end if;
  if v_outcome = 'saved' and p_intent = 'departure' and v_shift.id is not null and now() > v_shift.ends_at then v_warn := 'You''re clocking out after the scheduled end.'; end if;
  select s.id into v_row_shift from ogevia.shifts s where s.organization_id = v_org and s.id = coalesce(v_open.scheduled_shift_id, v_shift.id, p_shift_id);
  v_resp := jsonb_build_object('outcome', v_outcome, 'reason', v_pub, 'message', v_message, 'intent', p_intent, 'visitId', v_visit, 'savedAt', case when v_outcome = 'saved' then now() end,
    'locationResult', case when v_pub = 'unverified' then null else v_loc.result end, 'locationBasis', case when v_pub = 'unverified' then null else v_basis end, 'distanceM', case when v_pub = 'unverified' then null else v_loc.distance_m end, 'signing', v_signing, 'choices', case when v_pub = 'unverified' then '[]'::jsonb else v_choices end,
    'organizationId', case when v_pub = 'unverified' then null else v_org end, 'warning', v_warn);
  insert into ogevia.visit_punches (id, organization_id, caregiver_user_id, source, intent, outcome, reason, label_id, client_id, shift_id, visit_id, expected_kind, location_result, distance_m,
    device_latitude, device_longitude, accuracy_m, idempotency_key, response, channel)
  values (v_punch, v_org, v_actor, v_source, p_intent, v_outcome, v_reason, v_label.id, v_client, v_row_shift, v_visit, v_expected, v_loc.result, v_loc.distance_m,
    p_latitude, p_longitude, p_accuracy_m, p_idempotency_key, v_resp, coalesce(v_channel, case when v_source = 'app' then 'manual' end));
  return v_resp;
end;
$function$;

drop function ogevia_api.resolve_continuity_flag(uuid, text, uuid), ogevia_api.review_care_report(uuid, text, text, uuid), ogevia_api.list_continuity_exceptions(uuid), ogevia_api.list_my_care_reports(uuid),
  ogevia_api.record_care_report(uuid, uuid, uuid, timestamptz, timestamptz, text, text, text, uuid), ogevia_api.end_care_report(uuid, text, uuid), ogevia_api.start_care_report(uuid, uuid, uuid, text, text, uuid);
drop function ogevia.visit_continuity_flag_writer();
drop function ogevia.assert_legal_ready_for_visit(uuid, uuid, uuid, timestamptz, timestamptz, uuid);
drop table ogevia.care_delivery_reports;
drop function ogevia.care_delivery_reports_guard();
drop table ogevia.visit_continuity_flags;
drop function ogevia.visit_continuity_flags_guard();
-- Restores the earlier one-open-visit indexes. This fails if a caregiver now has a live visit AND an unsigned visit; close or sign one first.
drop index ogevia.service_visits_one_open_per_caregiver_user;
drop index ogevia.service_visits_one_open_per_caregiver_record;
create unique index service_visits_one_open_per_caregiver_user on ogevia.service_visits (caregiver_user_id) where caregiver_user_id is not null and status in ('draft', 'awaiting_signature');
create unique index service_visits_one_open_per_caregiver_record on ogevia.service_visits (caregiver_record_id) where caregiver_record_id is not null and status in ('draft', 'awaiting_signature');
