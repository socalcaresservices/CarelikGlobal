-- 0146 Same-day time change (TEST only; not applied anywhere).
-- CLASS: additive table + functions; three existing functions are replaced with a single widened arrival predicate
-- (ogevia.shift_same_day_arrival_ok) and one guard. Existing rows are not touched.
-- A caregiver who arrives earlier or later than scheduled on the SAME agency-local day can start the one matching shift;
-- the scheduled time is never changed, the actual time is the server clock, and a note records that the client asked for it.
-- Anything with more than one possible match is refused exactly as before (failed_punch exception = office review).

create function ogevia.shift_same_day_arrival_ok(p_shift uuid, p_at timestamptz)
returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select exists (
    select 1 from ogevia.shifts s
     where s.id = p_shift and s.status = 'scheduled' and s.service_id is not null and not ogevia.shift_is_called_out(s.id)
       and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected'))
       and ogevia.organization_local_date(s.organization_id, p_at) = ogevia.organization_local_date(s.organization_id, s.starts_at)
       -- the ONLY open shift for this client, service and caregiver that local day
       and (select count(*) from ogevia.shifts o
             where o.organization_id = s.organization_id and o.client_id = s.client_id and o.service_id = s.service_id and o.status = 'scheduled'
               and (o.caregiver_user_id = s.caregiver_user_id or o.caregiver_record_id = s.caregiver_record_id)
               and ogevia.organization_local_date(o.organization_id, o.starts_at) = ogevia.organization_local_date(s.organization_id, s.starts_at)
               and not ogevia.shift_is_called_out(o.id)
               and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = o.id and v.status not in ('voided', 'corrected'))) = 1
       -- and no other visit for the same service that day that could already be the same service
       and not exists (select 1 from ogevia.service_visits v
             where v.organization_id = s.organization_id and v.client_id = s.client_id and v.service_id = s.service_id and v.status not in ('voided', 'corrected')
               and v.scheduled_shift_id is null and v.service_date = ogevia.organization_local_date(s.organization_id, s.starts_at)
               and ((s.caregiver_user_id is not null and v.caregiver_user_id = s.caregiver_user_id) or (s.caregiver_record_id is not null and v.caregiver_record_id = s.caregiver_record_id))));
$$;
revoke all on function ogevia.shift_same_day_arrival_ok(uuid, timestamptz) from public;

create table ogevia.visit_time_change_notes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  visit_id uuid not null references ogevia.service_visits(id),
  shift_id uuid not null references ogevia.shifts(id),
  recorded_by uuid not null,
  recorded_at timestamptz not null default now(),
  client_requested boolean not null,
  verbal boolean not null default true,
  reason text not null check (length(btrim(reason)) between 3 and 500),
  scheduled_starts_at timestamptz not null,
  scheduled_ends_at timestamptz not null,
  actual_time_in timestamptz not null,
  idempotency_key uuid,
  unique (organization_id, idempotency_key)
);
create index visit_time_change_notes_visit_idx on ogevia.visit_time_change_notes (organization_id, visit_id);
alter table ogevia.visit_time_change_notes enable row level security;
revoke all on ogevia.visit_time_change_notes from public;

create function ogevia.vtcn_guard() returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
begin raise exception 'time change notes are append-only' using errcode = 'OGC09'; end;
$$;
revoke all on function ogevia.vtcn_guard() from public;
create trigger visit_time_change_notes_guard before update or delete on ogevia.visit_time_change_notes for each row execute function ogevia.vtcn_guard();

-- The caregiver (or a visit manager) records that the client asked for a different time. No manager approval is needed; it is evidence only:
-- it does not mark the client as having approved anything, and it changes neither the schedule nor the visit times.
create function ogevia_api.record_visit_time_change(p_organization_id uuid, p_visit_id uuid, p_reason text, p_client_requested boolean default true, p_idempotency_key uuid default null)
returns uuid language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.require_actor();
  v ogevia.service_visits%rowtype;
  s ogevia.shifts%rowtype;
  v_id uuid;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if length(v_reason) < 3 or length(v_reason) > 500 then raise exception 'Enter a reason of 3 to 500 characters' using errcode = 'OGV22'; end if;
  select * into v from ogevia.service_visits x where x.id = p_visit_id and x.organization_id = p_organization_id;
  if v.id is null then raise exception 'Visit not found' using errcode = 'OGN04'; end if;
  if v.caregiver_user_id is distinct from v_actor and not ogevia.has_permission(p_organization_id, 'visits.manage') then raise exception 'Only the caregiver on this visit or a visit manager can record this' using errcode = 'OGA03'; end if;
  if v.status in ('voided', 'corrected') then raise exception 'This visit is no longer current' using errcode = 'OGC09'; end if;
  if v.scheduled_shift_id is null then raise exception 'This visit is not linked to a scheduled shift' using errcode = 'OGC09'; end if;
  select * into s from ogevia.shifts sh where sh.id = v.scheduled_shift_id and sh.organization_id = p_organization_id;
  if p_idempotency_key is not null then
    select n.id into v_id from ogevia.visit_time_change_notes n where n.organization_id = p_organization_id and n.idempotency_key = p_idempotency_key;
    if v_id is not null then return v_id; end if;
  end if;
  insert into ogevia.visit_time_change_notes (organization_id, visit_id, shift_id, recorded_by, client_requested, verbal, reason, scheduled_starts_at, scheduled_ends_at, actual_time_in, idempotency_key)
  values (p_organization_id, v.id, s.id, v_actor, coalesce(p_client_requested, true), true, v_reason, s.starts_at, s.ends_at, v.time_in, p_idempotency_key) returning id into v_id;
  perform ogevia.write_audit(p_organization_id, 'service_visit.time_change_noted', 'service_visits', v.id, null,
    jsonb_build_object('note_id', v_id, 'shift_id', s.id, 'client_requested', coalesce(p_client_requested, true), 'verbal', true, 'client_approval_proven', false), v_reason);
  return v_id;
end;
$$;
revoke all on function ogevia_api.record_visit_time_change(uuid, uuid, text, boolean, uuid) from public;
grant execute on function ogevia_api.record_visit_time_change(uuid, uuid, text, boolean, uuid) to ogevia_app;

create function ogevia_api.list_visit_time_change_notes(p_organization_id uuid, p_visit_id uuid)
returns table (id uuid, recorded_at timestamptz, recorded_by uuid, client_requested boolean, verbal boolean, reason text, scheduled_starts_at timestamptz, scheduled_ends_at timestamptz, actual_time_in timestamptz)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'visits.read') then raise exception 'Visit report access required' using errcode = 'OGA03'; end if;
  return query select n.id, n.recorded_at, n.recorded_by, n.client_requested, n.verbal, n.reason, n.scheduled_starts_at, n.scheduled_ends_at, n.actual_time_in
    from ogevia.visit_time_change_notes n where n.organization_id = p_organization_id and n.visit_id = p_visit_id order by n.recorded_at, n.id;
end;
$$;
revoke all on function ogevia_api.list_visit_time_change_notes(uuid, uuid) from public;
grant execute on function ogevia_api.list_visit_time_change_notes(uuid, uuid) to ogevia_app;

-- start_service_visit: the chosen shift may also be matched by the same-day rule
do $mig$ begin
 if to_regprocedure('ogevia.start_service_visit(uuid,uuid,uuid,text[],text,uuid,text,uuid)') is not null then
  execute $f$
create or replace function ogevia.start_service_visit(
  p_organization_id uuid,
  p_client_id uuid,
  p_service_id uuid,
  p_task_categories text[] default '{}',
  p_service_notes text default null,
  p_idempotency_key uuid default null,
  p_unscheduled_reason text default null, p_required_shift uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ogevia, pg_temp
as $$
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
$$;
  $f$;
 end if;
end $mig$;

-- label preview and punch: same-day arrival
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
begin
  select * into v_label from ogevia.home_labels h where h.token_hash = p_label_hash;
  if v_label.id is not null and v_label.status = 'active' and not ogevia.is_active_caregiver(v_label.organization_id) then
    perform ogevia.vv_log_denial(v_label.organization_id, v_label.id, null, 'not_authorized', 'arrival');   -- signed in, but not an active caregiver of this agency
  end if;
  if v_label.id is null or v_label.status <> 'active' or not ogevia.is_active_caregiver(v_label.organization_id) then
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
     and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected'))
     and (select expected_start from ogevia.vv_expected_kinds(s.organization_id, s.id, s.service_id)) = 'home';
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
begin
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
  elsif v_source = 'label' and p_intent = 'arrival' and not exists (select 1 from ogevia.client_service_locations l where l.id = v_loc_id and l.is_active) then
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
         and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected'))
         and (select expected_start from ogevia.vv_expected_kinds(s.organization_id, s.id, s.service_id)) = case when v_source = 'label' then 'home' else 'community' end;
      -- the client of an app clock-in comes from the caregiver's OWN shift only; a shift that is not hers names nothing
      if p_shift_id is not null and v_source = 'app' then v_client := (select s.client_id from ogevia.shifts s where s.id = p_shift_id and s.organization_id = v_org and (s.caregiver_user_id = v_actor or s.caregiver_record_id = v_record)); end if;
      if coalesce(array_length(v_cands, 1), 0) = 0 then
        v_reason := case
          when exists (select 1 from ogevia.shifts s where s.organization_id = v_org and (v_client is null or s.client_id = v_client) and (s.caregiver_user_id = v_actor or s.caregiver_record_id = v_record) and s.status = 'scheduled'
                          and (now() >= s.starts_at - ogevia.visit_shift_early_arrival() and now() < s.ends_at or ogevia.shift_same_day_arrival_ok(s.id, now()))
                          and (select expected_start from ogevia.vv_expected_kinds(s.organization_id, s.id, s.service_id)) <> case when v_source = 'label' then 'home' else 'community' end)
            then 'wrong_clock_in_method'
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
    v_expected := case when v_source = 'label' then 'home' else 'community' end;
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
      if v_expected <> v_want then
        v_reason := 'wrong_clock_out_method'; v_message := 'This visit ends another way. Use the method shown on your visit.';
      elsif v_open.time_in > now() - interval '1 minute' then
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
  end;

  v_signing := null;
  if v_outcome = 'saved' then
    if v_loc.result is distinct from 'within_range' then
      perform ogevia.vv_open_exception(v_org, 'location_issue', 'loc:' || v_visit::text || ':' || p_intent, v_visit, (select scheduled_shift_id from ogevia.service_visits where id = v_visit), v_actor, v_client, v_punch,
        jsonb_build_object('result', v_loc.result, 'distance_m', v_loc.distance_m, 'intent', p_intent, 'expected', v_expected));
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
    'locationResult', case when v_pub = 'unverified' then null else v_loc.result end, 'distanceM', case when v_pub = 'unverified' then null else v_loc.distance_m end, 'signing', v_signing, 'choices', case when v_pub = 'unverified' then '[]'::jsonb else v_choices end,
    'organizationId', case when v_pub = 'unverified' then null else v_org end, 'warning', v_warn);
  insert into ogevia.visit_punches (id, organization_id, caregiver_user_id, source, intent, outcome, reason, label_id, client_id, shift_id, visit_id, expected_kind, location_result, distance_m,
    device_latitude, device_longitude, accuracy_m, idempotency_key, response)
  values (v_punch, v_org, v_actor, v_source, p_intent, v_outcome, v_reason, v_label.id, v_client, v_row_shift, v_visit, v_expected, v_loc.result, v_loc.distance_m,
    p_latitude, p_longitude, p_accuracy_m, p_idempotency_key, v_resp);
  return v_resp;
end;
$$;

-- double-count guard
create or replace function ogevia_api.record_missing_scheduled_visit(
  p_organization_id uuid, p_shift_id uuid, p_time_in timestamptz, p_time_out timestamptz,
  p_reason text, p_idempotency_key uuid default null
) returns uuid language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.require_actor();
  s ogevia.shifts%rowtype;
  a ogevia.client_authorizations%rowtype;
  a_end ogevia.client_authorizations%rowtype;
  v_prior jsonb;
  v_id uuid;
  v_minutes integer;
  v_fp text := concat_ws('|', p_shift_id, p_time_in, p_time_out, btrim(coalesce(p_reason,'')));
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'visits.manage') then raise exception 'Visit manager access required' using errcode = 'OGA03'; end if;
  if length(btrim(coalesce(p_reason,''))) < 10 or length(p_reason) > 1000 then raise exception 'Enter a reason of 10 to 1000 characters describing what you checked' using errcode = 'OGV22'; end if;
  if p_time_in is null or p_time_out is null or p_time_out <= p_time_in or p_time_out > now() then raise exception 'Enter actual start and end times, in order and not in the future' using errcode = 'OGV22'; end if;
  v_minutes := floor(extract(epoch from (p_time_out - p_time_in))/60)::integer;
  if v_minutes < 1 or v_minutes > 1440 then raise exception 'Duration must be between 1 minute and 24 hours' using errcode = 'OGV22'; end if;
  v_prior := ogevia.idempotency_begin('record_missing_visit',p_idempotency_key,p_organization_id,v_fp);
  if v_prior is not null then return (v_prior->>'visit_id')::uuid; end if;
  select * into s from ogevia.shifts sh where sh.id = p_shift_id and sh.organization_id = p_organization_id for update;
  if s.id is null then raise exception 'Shift not found' using errcode = 'OGN04'; end if;
  if s.ends_at >= now() or s.status = 'cancelled' or s.service_id is null or (s.caregiver_user_id is null and s.caregiver_record_id is null) then raise exception 'Choose an ended, assigned shift with a service' using errcode = 'OGC09'; end if;
  if exists(select 1 from ogevia.shift_reconciliations r where r.shift_id=s.id and r.outcome='no_service_delivered') then raise exception 'This shift was recorded as no service delivered; review that decision first' using errcode='OGC09'; end if;
  if exists(select 1 from ogevia.service_visits v join ogevia.audit_events e on e.entity_id=v.id where v.scheduled_shift_id=s.id and e.action='service_visit.voided' and e.after_state->>'service_delivered'='false') then raise exception 'This visit was recorded as no service delivered; review that decision first' using errcode='OGC09'; end if;
  if ogevia.organization_local_date(p_organization_id,p_time_in) <> ogevia.organization_local_date(p_organization_id,s.starts_at) then raise exception 'The actual start must be on the scheduled agency-local date' using errcode='OGV22'; end if;
  select * into a from ogevia.resolve_current_authorization(p_organization_id,s.client_id,s.service_id,ogevia.organization_local_date(p_organization_id,p_time_in));
  select * into a_end from ogevia.resolve_current_authorization(p_organization_id,s.client_id,s.service_id,ogevia.organization_local_date(p_organization_id,p_time_out));
  if a.id is null or a_end.id is distinct from a.id then raise exception 'The actual times must be covered by one active authorization' using errcode='OGC09'; end if;
  -- Shift -> reservation -> lineage, the same order as reconciliation and scheduling.
  perform 1 from ogevia.authorization_reservations r where r.shift_id=s.id for update;
  if exists(select 1 from ogevia.authorization_reservations r where r.shift_id=s.id and r.released_at is null and r.authorization_lineage_id<>a.lineage_id) then raise exception 'The shift reservation belongs to a different authorization; review it first' using errcode='OGC09'; end if;
  perform ogevia.lock_authorization_lineage(a.lineage_id);
  if exists(select 1 from ogevia.service_visits v where v.scheduled_shift_id=s.id and v.status not in ('voided','corrected')) then raise exception 'A visit already exists for this shift' using errcode='OGC09'; end if;
  -- 0146: an unlinked visit by the same caregiver for the same client and service on the shift's local day is the same service; recording a second visit would count it twice.
  if exists(select 1 from ogevia.service_visits v where v.organization_id=p_organization_id and v.scheduled_shift_id is null and v.client_id=s.client_id and v.service_id=s.service_id
    and v.status not in ('voided','corrected') and v.service_date=ogevia.organization_local_date(p_organization_id,s.starts_at)
    and ((s.caregiver_user_id is not null and v.caregiver_user_id=s.caregiver_user_id) or (s.caregiver_record_id is not null and v.caregiver_record_id=s.caregiver_record_id))) then
    raise exception 'A visit for this client, service and caregiver already exists that day and is not linked to a shift. Review it instead of recording a second visit.' using errcode='OGC09';
  end if;
  if exists(select 1 from ogevia.service_visits v where v.organization_id=p_organization_id and v.status not in ('voided','corrected')
    and ((s.caregiver_user_id is not null and v.caregiver_user_id=s.caregiver_user_id) or (s.caregiver_record_id is not null and v.caregiver_record_id=s.caregiver_record_id))
    and (v.status in ('draft','awaiting_signature') or (v.time_in < p_time_out and coalesce(v.time_out,now()) > p_time_in))) then
    raise exception 'This caregiver has an open or overlapping visit; resolve it first' using errcode='OGC09';
  end if;
  insert into ogevia.service_visits(organization_id,client_id,client_code_snapshot,caregiver_user_id,caregiver_record_id,
    caregiver_name_snapshot,scheduled_shift_id,service_authorization_id,service_id,service_date,time_in,time_out,worked_minutes,
    status,created_by,visit_number_snapshot,correction_reason,time_out_entered_by,time_out_reason)
  select p_organization_id,s.client_id,coalesce(nullif(c.caregiver_display_code,''),c.client_code),s.caregiver_user_id,s.caregiver_record_id,
    coalesce(nullif(btrim(concat_ws(' ',cr.first_name,cr.last_name)),''),u.display_name,'Caregiver'),s.id,a.id,s.service_id,
    ogevia.organization_local_date(p_organization_id,p_time_in),p_time_in,p_time_out,v_minutes,'awaiting_signature',v_actor,
    'OGEV-V-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,16)),btrim(p_reason),v_actor,btrim(p_reason)
  from ogevia.clients c left join ogevia.caregiver_records cr on cr.id=s.caregiver_record_id left join ogevia.app_users u on u.id=s.caregiver_user_id
  where c.id=s.client_id returning id into v_id;
  update ogevia.authorization_reservations set released_at=now(),release_reason='manager_missing_visit_recorded' where shift_id=s.id and released_at is null;
  update ogevia.shifts set status='completed',updated_at=now() where id=s.id;
  perform ogevia.write_audit(p_organization_id,'service_visit.missing_punches_recorded','service_visits',v_id,
    jsonb_build_object('visit_id',null,'time_in',null,'time_out',null,'shift_id',s.id,'shift_status',s.status),
    jsonb_build_object('visit_id',v_id,'time_in',p_time_in,'time_out',p_time_out,'worked_minutes',v_minutes,'status','awaiting_signature',
      'shift_id',s.id,'entered_by',v_actor,'client_confirmed',false,'reservation_released',true),btrim(p_reason));
  perform ogevia.idempotency_finish('record_missing_visit',p_idempotency_key,p_organization_id,v_fp,jsonb_build_object('visit_id',v_id));
  return v_id;
end;
$$;
