-- 0148 Three ways in, one visit workflow (TEST only; not applied anywhere).
-- Owner requirement: NFC (home convenience), QR (home or authorised outside-home care) and MANUAL sign-in are all available, and all lead to the same secure workflow.
-- CLASS: one new column (visit_punches.channel, evidence only); record_punch gains an optional channel argument (the 10-argument call still works); preview_home_label,
-- record_punch and client_qr_checkin are replaced. Existing rows are not changed.
--  * Method no longer decides eligibility: a label/QR can start or end a community-care shift and the visit screen can start or end a home shift. What decides is the shift, the
--    assignment and the location RESULT against the shift's expected place (home or community).
--  * Authorised community care with no fixed place configured is not flagged as a location issue.
--  * A printed client QR card is resolved by record_punch and preview_home_label like a label, so QR start and end are kept with the same safeguards (location evidence, exceptions,
--    duplicate protection, audit). client_qr_checkin no longer starts or ends a visit by itself.
--  * channel (nfc | qr | manual) is what the phone says it used. It is evidence for review, never an input to any permission.
-- Rollback: rollback/0148_three_ways_in.down.sql restores the 0146 definitions and drops the column (punch evidence in that column is lost; refuses while any punch has a channel).

alter table ogevia.visit_punches add column channel text check (channel in ('nfc', 'qr', 'manual'));

create or replace function ogevia_api.preview_home_label(p_label_hash text)
returns jsonb language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_label ogevia.home_labels%rowtype;
  v_open ogevia.service_visits%rowtype;
  v_record uuid;
  v_shifts jsonb;
  v_n integer;
  v_code text;
  v_loc ogevia.client_service_locations%rowtype;
  v_assigned boolean;
  v_up timestamptz;
  v_end timestamptz;
  v_card boolean := false;
begin
  select * into v_label from ogevia.home_labels h where h.token_hash = p_label_hash;
  if v_label.id is null then
    -- 0148: a printed client QR card is another carrier of the same visit workflow (same preview, same refusals)
    select q.organization_id, q.client_id into v_label.organization_id, v_label.client_id from ogevia.client_qr_cards q join ogevia.clients c on c.id = q.client_id and c.organization_id = q.organization_id
     where q.token_hash = p_label_hash and q.revoked_at is null and c.deleted_at is null and c.status = 'active';
    if v_label.organization_id is not null then v_card := true; v_label.status := 'active'; v_label.service_location_id := null; end if;
  end if;
  if (v_label.id is not null or v_card) and v_label.status = 'active' and not ogevia.is_active_caregiver(v_label.organization_id) then
    perform ogevia.vv_log_denial(v_label.organization_id, v_label.id, null, 'not_authorized', 'arrival');   -- signed in, but not an active caregiver of this agency
  end if;
  if (v_label.id is null and not v_card) or v_label.status <> 'active' or not ogevia.is_active_caregiver(v_label.organization_id) then
    -- ONE public answer for every refusal (unknown, replaced or turned-off sticker; an account that is not an active caregiver of the agency): the specific reason is recorded in Visit Exceptions only.
    return jsonb_build_object('state', 'unavailable');
  end if;
  v_record := ogevia.my_caregiver_record(v_label.organization_id);
  select coalesce(nullif(btrim(c.caregiver_display_code), ''), c.client_code) into v_code from ogevia.clients c where c.id = v_label.client_id;
  select * into v_loc from ogevia.client_service_locations l where l.id = v_label.service_location_id;
  select * into v_open from ogevia.service_visits v where v.caregiver_user_id = v_actor and v.status in ('draft', 'awaiting_signature') limit 1;
  v_assigned := (v_open.id is not null and v_open.client_id = v_label.client_id)
    or exists (select 1 from ogevia.caregiver_assignments a where a.organization_id = v_label.organization_id and a.client_id = v_label.client_id and a.caregiver_user_id = v_actor
                and a.effective_start <= current_date and (a.effective_end is null or a.effective_end >= current_date))
    or exists (select 1 from ogevia.shifts s where s.organization_id = v_label.organization_id and s.client_id = v_label.client_id and s.status = 'scheduled'
                and (s.caregiver_user_id = v_actor or s.caregiver_record_id = v_record) and s.ends_at > now() - interval '12 hours');
  if not v_assigned then v_code := null; end if;        -- no client code (or place) is shown to a caregiver who is not assigned to this client
  if v_open.id is not null then
    if v_open.client_id = v_label.client_id and v_open.status = 'draft' then
      select s.ends_at into v_end from ogevia.shifts s where s.id = v_open.scheduled_shift_id;
      return jsonb_strip_nulls(jsonb_build_object('state', 'ready', 'action', 'departure', 'organizationId', v_label.organization_id, 'clientCode', v_code, 'city', v_loc.city,
        'visit', jsonb_build_object('id', v_open.id, 'timeIn', v_open.time_in),
        'warning', case when v_end is not null and now() > v_end then 'after_scheduled_end' end,
        'message', case when v_end is not null and now() > v_end then 'You''re clocking out after the scheduled end.' end));
    end if;
    if not v_assigned then
      perform ogevia.vv_log_denial(v_label.organization_id, v_label.id, v_label.client_id, 'not_assigned', 'arrival');
      return jsonb_build_object('state', 'unavailable');
    end if;
    return jsonb_build_object('state', 'blocked', 'reason', case when v_open.client_id = v_label.client_id then 'previous_visit_not_finished' else 'open_visit_elsewhere' end,
      'organizationId', v_label.organization_id, 'clientCode', v_code);
  end if;
  if not v_loc.is_active then
    if v_assigned then perform ogevia.vv_log_denial(v_label.organization_id, v_label.id, v_label.client_id, 'address_not_current', 'arrival'); end if;
    return jsonb_build_object('state', 'unavailable');       -- the same public answer as any other refusal
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'startsAt', s.starts_at, 'endsAt', s.ends_at) order by s.starts_at), '[]'::jsonb), count(*) into v_shifts, v_n
    from ogevia.shifts s
   where s.organization_id = v_label.organization_id and s.client_id = v_label.client_id and s.status = 'scheduled' and s.service_id is not null
     and (s.caregiver_user_id = v_actor or s.caregiver_record_id = v_record)
     and (now() >= s.starts_at - ogevia.visit_shift_early_arrival() and now() < s.ends_at or ogevia.shift_same_day_arrival_ok(s.id, now()))
     and not ogevia.shift_is_called_out(s.id)
     and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected'));
  if v_n = 0 then
    -- Only a caregiver with a visit of their own at this client is told anything about timing (schedule details are never shown to anyone else).
    select min(s.starts_at) into v_up from ogevia.shifts s
     where s.organization_id = v_label.organization_id and s.client_id = v_label.client_id and s.status = 'scheduled' and s.service_id is not null
       and (s.caregiver_user_id = v_actor or s.caregiver_record_id = v_record) and not ogevia.shift_is_called_out(s.id)
       and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected'))
       and s.starts_at - ogevia.visit_shift_early_arrival() > now();
    if v_up is not null then
      return jsonb_build_object('state', 'ready', 'action', 'none', 'reason', 'too_early', 'organizationId', v_label.organization_id, 'clientCode', v_code, 'startsAt', v_up,
        'message', 'You''re early. Your shift starts at ' || to_char(v_up at time zone coalesce((select o.timezone from ogevia.organizations o where o.id = v_label.organization_id), 'America/Los_Angeles'), 'FMHH12:MI AM') || '.');
    end if;
    if exists (select 1 from ogevia.shifts s where s.organization_id = v_label.organization_id and s.client_id = v_label.client_id and s.status = 'scheduled'
                and (s.caregiver_user_id = v_actor or s.caregiver_record_id = v_record) and s.ends_at <= now() and s.ends_at > now() - interval '12 hours'
                and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected'))) then
      return jsonb_build_object('state', 'ready', 'action', 'none', 'reason', 'window_closed', 'organizationId', v_label.organization_id, 'clientCode', v_code,
        'message', 'Your clock-in window has closed. Contact your office.');
    end if;
    if exists (select 1 from ogevia.shifts s where s.organization_id = v_label.organization_id and s.client_id = v_label.client_id and s.status = 'scheduled'
                and (s.caregiver_user_id = v_actor or s.caregiver_record_id = v_record) and s.ends_at > now() - interval '12 hours') then
      return jsonb_build_object('state', 'ready', 'action', 'none', 'reason', 'no_visit_in_window', 'organizationId', v_label.organization_id, 'clientCode', v_code);
    end if;
    -- not scheduled for this client: the same public refusal as every other access problem; the reason is kept for the office
    perform ogevia.vv_log_denial(v_label.organization_id, v_label.id, v_label.client_id, 'not_assigned', 'arrival');
    return jsonb_build_object('state', 'unavailable');
  end if;
  return jsonb_build_object('state', 'ready', 'action', case when v_n = 1 then 'arrival' else 'choose' end, 'organizationId', v_label.organization_id, 'clientCode', v_code, 'city', v_loc.city, 'shifts', v_shifts);
end;
$$;

create or replace function ogevia_api.record_punch(
  p_label_hash text, p_organization_id uuid, p_intent text, p_shift_id uuid, p_visit_id uuid,
  p_latitude numeric, p_longitude numeric, p_accuracy_m integer, p_idempotency_key uuid, p_confirm boolean default false)
returns jsonb language plpgsql security definer set search_path = ogevia, pg_temp as $$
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
$$;


-- The channel wrapper: same punch, plus what the phone says it used. The 10-argument function above stays the one implementation (and keeps its signature for existing callers and checks).
create function ogevia_api.record_punch(p_label_hash text, p_organization_id uuid, p_intent text, p_shift_id uuid, p_visit_id uuid,
  p_latitude numeric, p_longitude numeric, p_accuracy_m integer, p_idempotency_key uuid, p_confirm boolean, p_channel text)
returns jsonb language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_r jsonb;
begin
  if p_channel is not null and p_channel not in ('nfc', 'qr', 'manual') then raise exception 'Channel must be nfc, qr or manual' using errcode = 'OGV22'; end if;
  perform set_config('ogevia.punch_channel', coalesce(p_channel, ''), true);
  v_r := ogevia_api.record_punch(p_label_hash, p_organization_id, p_intent, p_shift_id, p_visit_id, p_latitude, p_longitude, p_accuracy_m, p_idempotency_key, p_confirm);
  perform set_config('ogevia.punch_channel', '', true);
  return v_r;
end;
$$;
revoke all on function ogevia_api.record_punch(text, uuid, text, uuid, uuid, numeric, numeric, integer, uuid, boolean, text) from public;
grant execute on function ogevia_api.record_punch(text, uuid, text, uuid, uuid, numeric, numeric, integer, uuid, boolean, text) to ogevia_app;

-- The printed client QR card: same preview and same punch workflow as a label or the visit screen. Opening shows state only; start and end go through record_punch
-- (assignment, shift match, one open visit, location evidence and exceptions, retry key, audit). QR start and end are KEPT, with the same safeguards.
drop function ogevia_api.client_qr_checkin(text, uuid, uuid, uuid);
create function ogevia_api.client_qr_checkin(p_hash text, p_shift uuid default null, p_key uuid default null, p_end uuid default null,
  p_latitude numeric default null, p_longitude numeric default null, p_accuracy_m integer default null, p_confirm boolean default false)
returns jsonb language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_card ogevia.client_qr_cards%rowtype;
  v_r jsonb;
begin
  perform ogevia.require_actor();
  select q.* into v_card from ogevia.client_qr_cards q join ogevia.clients c on c.id = q.client_id and c.organization_id = q.organization_id
   where q.token_hash = p_hash and q.revoked_at is null and c.deleted_at is null and c.status = 'active' and ogevia.is_active_caregiver(q.organization_id);
  if v_card.client_id is null then return jsonb_build_object('state', 'unavailable'); end if;
  if p_shift is not null and p_end is not null then return jsonb_build_object('state', 'unavailable'); end if;
  if p_shift is null and p_end is null then
    -- preview: the same answer the label preview gives, in the shape the QR page already reads
    v_r := ogevia_api.preview_home_label(p_hash);
    return case when v_r ->> 'state' = 'unavailable' then jsonb_build_object('state', 'unavailable')
      when v_r ->> 'state' = 'blocked' then jsonb_build_object('state', 'unavailable')
      when v_r -> 'visit' is not null then jsonb_build_object('state', 'active', 'clientCode', v_r ->> 'clientCode', 'organizationId', v_card.organization_id, 'visitId', v_r #>> '{visit,id}')
      when jsonb_array_length(coalesce(v_r -> 'shifts', '[]'::jsonb)) > 0 then jsonb_build_object('state', 'scheduled', 'clientCode', v_r ->> 'clientCode', 'organizationId', v_card.organization_id, 'shifts', v_r -> 'shifts')
      else jsonb_build_object('state', 'empty') end;
  end if;
  if p_key is null then raise exception 'A retry key is required' using errcode = 'OGV22'; end if;
  v_r := ogevia_api.record_punch(p_hash, null, case when p_end is null then 'arrival' else 'departure' end, p_shift, p_end, p_latitude, p_longitude, p_accuracy_m, p_key, coalesce(p_confirm, false), 'qr');
  return case
    when v_r ->> 'outcome' = 'saved' and p_end is null then jsonb_build_object('state', 'active', 'visitId', v_r ->> 'visitId', 'organizationId', v_card.organization_id)
    when v_r ->> 'outcome' = 'saved' then jsonb_build_object('state', 'confirmation', 'visitId', v_r ->> 'visitId', 'organizationId', v_card.organization_id)
    when v_r ->> 'outcome' = 'needs_confirmation' then jsonb_build_object('state', 'needs_confirmation', 'message', v_r ->> 'message', 'visitId', p_end, 'organizationId', v_card.organization_id)
    else jsonb_build_object('state', 'not_saved', 'reason', v_r ->> 'reason', 'message', v_r ->> 'message', 'organizationId', v_card.organization_id) end;
end;
$$;
revoke all on function ogevia_api.client_qr_checkin(text, uuid, uuid, uuid, numeric, numeric, integer, boolean) from public;
grant execute on function ogevia_api.client_qr_checkin(text, uuid, uuid, uuid, numeric, numeric, integer, boolean) to ogevia_app;
