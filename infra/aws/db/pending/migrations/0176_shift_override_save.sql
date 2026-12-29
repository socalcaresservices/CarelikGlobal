-- 0176 (PENDING: infra/aws/db/pending) | CLASS: ADDITIVE (functions, one trigger) + ONE FUNCTION REPLACED, TWO TRIGGERS REPLACED. No table, column or row is added, changed or deleted. Needs 0163-0175.
-- Owner override inside the shift save (owner instruction on E4/E5; OD-1228-12). Behind the shiftExceptions release switch.
--   * One call saves a new shift, a caregiver assignment or a time change TOGETHER with the Owner's approvals: all or nothing, safe to retry.
--   * The server works out the blocks itself. A block that cannot be overridden, or one the Owner was not shown, refuses the whole save.
--   * Approvals are the existing records (0047 availability, 0173 one-shift exception, 0174 hour limit and client requirement); each covers one shift.
--   * A change of time, client, service or caregiver ends the earlier approval. The record stays, with who ended it and why.
-- Rollback: pending/rollback/0176_shift_override_save.down.sql (run it before rolling back 0175, 0174 or 0173).

-- A decision that names a caregiver releases nothing for anyone else.
create function ogevia.shift_override_active_for(p_organization_id uuid, p_family text, p_issue_key text, p_shift_id uuid, p_starts timestamptz, p_ends timestamptz, p_caregiver_record_id uuid)
returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select ogevia.shift_override_active(p_organization_id, p_family, p_issue_key, p_shift_id, p_starts, p_ends) and exists (
    select 1 from ogevia.operational_override_decisions d
     where d.organization_id = p_organization_id and d.family = p_family and d.issue_key = p_issue_key and d.subject_type = 'shift' and d.subject_id = p_shift_id
       and d.revoked_at is null and d.effective_until > now()
       and (d.original_warning -> 'shift' ->> 'startsAt')::timestamptz = p_starts and (d.original_warning -> 'shift' ->> 'endsAt')::timestamptz = p_ends
       and coalesce(d.original_warning ->> 'caregiverRecordId', p_caregiver_record_id::text) = p_caregiver_record_id::text);
$$;

-- 0173 text, plus: an hour-limit or client-requirement decision made for another caregiver is not applied.
create or replace function ogevia.readiness_checks(p_organization_id uuid, p_caregiver_record_id uuid, p_service_id uuid, p_starts timestamp with time zone, p_ends timestamp with time zone, p_context text default 'shift'::text, p_exclude_shift uuid default null::uuid, p_client_id uuid default null::uuid, p_with_conflict boolean default false)
returns table(check_name text, status text, code text, message text, enforced boolean)
language plpgsql stable set search_path = ogevia, pg_temp as $$
#variable_conflict use_column
declare r record; v_hit boolean; v_status text; v_enforced boolean;
  v_one uuid := case when p_context in ('shift', 'reschedule') then p_exclude_shift end;
begin
  for r in select * from ogevia.readiness_checks_before_0173(p_organization_id, p_caregiver_record_id, p_service_id, p_starts, p_ends, p_context, p_exclude_shift, p_client_id, p_with_conflict) loop
    v_status := r.status; v_enforced := r.enforced;
    if r.check_name = 'hours' and r.status = 'overridden'
       and not ogevia.override_active(p_organization_id, 'hours', 'hours_limit', 'caregiver', p_caregiver_record_id)
       and not ogevia.shift_override_active_for(p_organization_id, 'hours', 'hours_limit', v_one, p_starts, p_ends, p_caregiver_record_id) then
      v_status := 'blocked'; v_enforced := (ogevia.effective_hour_limit(p_organization_id, p_caregiver_record_id)).mode = 'block';
    elsif r.check_name = 'client' and not r.enforced
       and not ogevia.override_active(p_organization_id, 'client_requirement', 'client_requirement', 'client_service', p_client_id)
       and ogevia.shift_override_active(p_organization_id, 'client_requirement', 'client_requirement', v_one, p_starts, p_ends)
       and not ogevia.shift_override_active_for(p_organization_id, 'client_requirement', 'client_requirement', v_one, p_starts, p_ends, p_caregiver_record_id) then
      v_enforced := ogevia.readiness_enforced(p_organization_id, 'client', p_context);
    end if;
    -- 0173: only an existing shift can be named; a new shift, a standing assignment and a visit start never use an exception
    v_hit := v_status = 'blocked' and p_exclude_shift is not null and p_context in ('shift', 'reschedule')
             and ogevia.one_shift_exception_covers(p_organization_id, p_caregiver_record_id, p_exclude_shift, p_service_id, p_starts, p_ends, r.check_name, r.code);
    return query select r.check_name::text, case when v_hit then 'overridden' else v_status end, r.code::text,
                        case when v_hit then r.message || ' Owner exception for this shift only.' else r.message::text end, case when v_hit then false else v_enforced end;
  end loop;
end $$;

-- Ends every one-shift approval that no longer describes the shift. BEFORE and named to run first, so the rules that follow no longer see it.
create function ogevia.shifts_end_shift_approvals() returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare d record; w jsonb; v_cg text; v_why text;
begin
  if (new.client_id, new.service_id, new.starts_at, new.ends_at, new.status, new.caregiver_record_id)
     is not distinct from (old.client_id, old.service_id, old.starts_at, old.ends_at, old.status, old.caregiver_record_id) then return new; end if;
  for d in select x.id, x.organization_id, x.family, x.issue_key, x.original_warning from ogevia.operational_override_decisions x
            where x.organization_id = new.organization_id and x.subject_type = 'shift' and x.subject_id = new.id and x.revoked_at is null
              and x.issue_key in ('one_shift_exception', 'hours_limit', 'client_requirement') for update loop
    w := coalesce(d.original_warning -> 'shift', d.original_warning);
    v_cg := d.original_warning ->> 'caregiverRecordId';
    v_why := case
      when new.status = 'cancelled' and old.status <> 'cancelled' then 'The shift was cancelled'
      when (w ->> 'clientId') is distinct from new.client_id::text or (w ->> 'serviceId') is distinct from new.service_id::text
           or (w ->> 'startsAt')::timestamptz is distinct from new.starts_at or (w ->> 'endsAt')::timestamptz is distinct from new.ends_at then 'The shift was changed'
      when new.caregiver_record_id is distinct from old.caregiver_record_id and (
             (v_cg is null and old.caregiver_record_id is not null)
             or old.caregiver_record_id::text = v_cg
             or (new.caregiver_record_id is not null and v_cg is not null and new.caregiver_record_id::text <> v_cg)) then 'The caregiver on the shift was changed'
    end;
    if v_why is null then continue; end if;
    update ogevia.operational_override_decisions set revoked_at = now(), revoked_by = ogevia.current_user_id(), revoke_reason = v_why where id = d.id;
    perform ogevia.write_audit(d.organization_id, 'override.revoked', 'operational_override_decisions', d.id, null, jsonb_build_object('family', d.family, 'issue', d.issue_key, 'automatic', true), v_why);
  end loop;
  return new;
end $$;
-- the 0173 after-update rule is replaced by the one above; its trigger stays in place and does nothing
create or replace function ogevia.shifts_end_one_shift_exception() returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$ begin return null; end $$;
create trigger shifts_0_end_approvals before update of client_id, service_id, starts_at, ends_at, status, caregiver_record_id on ogevia.shifts
  for each row execute function ogevia.shifts_end_shift_approvals();

-- A shift created together with its caregiver is not an open shift being filled: no "your pickup was confirmed" notice (0117), the same as any new shift.
drop trigger shifts_cover_filled on ogevia.shifts;
create trigger shifts_cover_filled after update of caregiver_record_id, caregiver_user_id on ogevia.shifts
  for each row when (new.caregiver_record_id is not null and new.caregiver_record_id is distinct from old.caregiver_record_id
                     and new.id::text is distinct from current_setting('ogevia.creating_shift', true))
  execute function ogevia.shifts_cover_filled();

create function ogevia.shift_override_owner_guard(p_organization_id uuid) returns uuid language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor();
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'overrides.manage') then raise exception 'Only the Owner can override a restriction' using errcode = 'OGA03'; end if;
  return v_actor;
end $$;

-- Every block on saving this caregiver for this client, service and time. 'allowed': the Owner may approve it for this one shift. 'inForce': already approved.
-- p_shift_id null = a shift that does not exist yet. No lock, no write.
create function ogevia.shift_override_blocks(p_organization_id uuid, p_caregiver_record_id uuid, p_client_id uuid, p_service_id uuid, p_starts timestamptz, p_ends timestamptz, p_shift_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare
  c record; s ogevia.shifts%rowtype; v_res ogevia.authorization_reservations%rowtype; v_cap ogevia.client_authorizations%rowtype;
  v_out jsonb := '[]'::jsonb; v_tz text; v_date date; v_minutes integer; v_left bigint; v_gate text; v_same boolean; v_office text;
  v_block boolean; v_in_force boolean;
begin
  select o.timezone into v_tz from ogevia.organizations o where o.id = p_organization_id;
  if p_shift_id is not null then
    select * into s from ogevia.shifts x where x.id = p_shift_id and x.organization_id = p_organization_id;
  end if;
  v_same := s.id is not null and s.starts_at = p_starts and s.ends_at = p_ends;

  for c in select * from ogevia.readiness_checks(p_organization_id, p_caregiver_record_id, p_service_id, p_starts, p_ends,
             case when p_shift_id is null then 'shift' else 'reschedule' end, p_shift_id, p_client_id, true) loop
    v_in_force := c.status = 'overridden' and c.check_name in ('service', 'cpr', 'tb') and p_shift_id is not null
                  and ogevia.one_shift_exception_covers(p_organization_id, p_caregiver_record_id, p_shift_id, p_service_id, p_starts, p_ends, c.check_name, c.code);
    -- an open client requirement refuses the save even while its check is report-only (0044)
    v_block := case when c.check_name = 'client' then c.status = 'blocked'
                      and not ogevia.override_active(p_organization_id, 'client_requirement', 'client_requirement', 'client_service', p_client_id)
                      and not ogevia.shift_override_active_for(p_organization_id, 'client_requirement', 'client_requirement', p_shift_id, p_starts, p_ends, p_caregiver_record_id)
                    else c.status = 'blocked' and c.enforced end;
    if not v_block and not v_in_force then continue; end if;
    v_out := v_out || jsonb_build_object('check', c.check_name, 'code', c.code, 'message', c.message, 'inForce', v_in_force,
      'allowed', case when c.check_name in ('service', 'cpr', 'tb') then v_in_force or ogevia.one_shift_overridable(p_organization_id, c.check_name, c.code, p_service_id)
                      else c.check_name in ('availability', 'hours', 'client') end);
  end loop;

  if not exists (select 1 from ogevia.clients x where x.id = p_client_id and x.organization_id = p_organization_id and x.deleted_at is null and x.status = 'active')
     or not exists (select 1 from ogevia.services x where x.id = p_service_id and x.organization_id = p_organization_id and x.deleted_at is null and x.is_active) then
    v_out := v_out || jsonb_build_object('check', 'record', 'code', 'inactive', 'message', 'The client and service must be active.', 'allowed', false, 'inForce', false);
  end if;
  v_gate := ogevia.client_gate(p_organization_id, p_client_id, p_service_id)::text;
  if v_gate is not null and not v_same then
    v_out := v_out || jsonb_build_object('check', 'client_hold', 'code', 'hold', 'message', 'The client has a hold on this service.', 'allowed', false, 'inForce', false);
  end if;
  if ogevia.office_limits_on(p_organization_id) then
    v_office := ogevia.office_eligibility_issue(p_organization_id, p_caregiver_record_id, p_client_id, p_service_id);
    if v_office is not null then
      v_out := v_out || jsonb_build_object('check', 'office', 'code', v_office, 'allowed', false, 'inForce', false, 'message',
        case v_office when 'office_caregiver_not_assigned' then 'This caregiver is not assigned to the client''s office.' else 'This service is not offered at an office the client and caregiver share.' end);
    end if;
  end if;

  -- authorization: never overridable
  v_minutes := floor(extract(epoch from (p_ends - p_starts)) / 60)::integer;
  v_date := (p_starts at time zone v_tz)::date;
  if p_shift_id is not null then
    select * into v_res from ogevia.authorization_reservations r where r.shift_id = p_shift_id and r.released_at is null;
  end if;
  if v_same and v_res.id is null then
    v_out := v_out || jsonb_build_object('check', 'authorization', 'code', 'none', 'message', 'The authorization does not cover this shift.', 'allowed', false, 'inForce', false);
  else
    select * into v_cap from ogevia.client_authorizations a where a.organization_id = p_organization_id and a.client_id = p_client_id and a.service_id = p_service_id
       and a.is_current and a.deleted_at is null and v_date between a.period_start and a.period_end;
    if v_cap.id is null then
      v_out := v_out || jsonb_build_object('check', 'authorization', 'code', 'none', 'message', 'No current authorization covers this client and service on that date.', 'allowed', false, 'inForce', false);
    else
      v_left := v_cap.monthly_authorized_minutes - ogevia.authorization_month_usage(v_cap.lineage_id, v_date, null) - ogevia.authorization_month_reserved(v_cap.lineage_id, v_date)
        + case when v_res.id is not null and v_res.authorization_lineage_id = v_cap.lineage_id and date_trunc('month', v_res.service_date) = date_trunc('month', v_date)
               then v_res.reserved_minutes else 0 end;
      if v_minutes > v_left then
        v_out := v_out || jsonb_build_object('check', 'authorization', 'code', 'shortfall', 'message', ogevia.authorization_shortfall_message(v_left, v_minutes), 'allowed', false, 'inForce', false);
      end if;
    end if;
  end if;

  if p_starts <= now() and exists (select 1 from jsonb_array_elements(v_out) b where (b ->> 'allowed')::boolean and not (b ->> 'inForce')::boolean) then
    v_out := v_out || jsonb_build_object('check', 'started', 'code', 'started', 'message', 'Only a shift that has not started can be allowed.', 'allowed', false, 'inForce', false);
  end if;
  return v_out;
end $$;

-- Whether the whole control is installed for this Owner. The API route that calls it exists only when the release switch is on.
create function ogevia_api.shift_override_available(p_organization_id uuid) returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select ogevia.require_actor() is not null and ogevia.is_active_member(p_organization_id) and ogevia.has_permission(p_organization_id, 'overrides.manage');
$$;

-- What the save would be refused for, and the one shift an approval would cover. Writes nothing.
create function ogevia_api.preview_shift_override(p_organization_id uuid, p_action text, p_shift_id uuid, p_client_id uuid, p_service_id uuid,
  p_local_date date, p_start time, p_end time, p_caregiver_record_id uuid) returns jsonb
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare
  s ogevia.shifts%rowtype; v_tz text; v_starts timestamptz; v_ends timestamptz; v_client uuid := p_client_id; v_service uuid := p_service_id; v_cg uuid := p_caregiver_record_id;
  v_shift uuid := case when p_action in ('assign', 'reschedule') then p_shift_id end; v_blocks jsonb; v_name text;
begin
  perform ogevia.shift_override_owner_guard(p_organization_id);
  if p_action is null or p_action not in ('create', 'assign', 'reschedule') then raise exception 'Unknown action' using errcode = 'OGV22'; end if;
  select o.timezone into v_tz from ogevia.organizations o where o.id = p_organization_id;
  if p_action <> 'create' then
    select * into s from ogevia.shifts x where x.id = p_shift_id and x.organization_id = p_organization_id;
    if s.id is null then raise exception 'Shift not found' using errcode = 'OGN04'; end if;
    v_client := s.client_id; v_service := s.service_id;
    if p_action = 'reschedule' then v_cg := s.caregiver_record_id; end if;
  end if;
  if not exists (select 1 from ogevia.clients x where x.id = v_client and x.organization_id = p_organization_id) then raise exception 'Client not found' using errcode = 'OGN04'; end if;
  if not exists (select 1 from ogevia.services x where x.id = v_service and x.organization_id = p_organization_id) then raise exception 'Service not found' using errcode = 'OGN04'; end if;
  select btrim(r.first_name || ' ' || r.last_name) into v_name from ogevia.caregiver_records r where r.id = v_cg and r.organization_id = p_organization_id and r.deleted_at is null;
  if v_name is null then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  if p_action = 'assign' then
    v_starts := s.starts_at; v_ends := s.ends_at;
  else
    if p_local_date is null or p_start is null or p_end is null then raise exception 'Enter the date, start time and end time' using errcode = 'OGV22'; end if;
    perform ogevia.require_clear_local_times(v_tz, p_local_date, p_start, p_end);
    v_starts := (p_local_date + p_start) at time zone v_tz;
    v_ends := (case when p_end <= p_start then p_local_date + 1 else p_local_date end + p_end) at time zone v_tz;
  end if;
  v_blocks := ogevia.shift_override_blocks(p_organization_id, v_cg, v_client, v_service, v_starts, v_ends, v_shift);
  return jsonb_build_object(
    'blocks', v_blocks,
    'date', to_char(v_starts at time zone v_tz, 'YYYY-MM-DD'), 'startTime', to_char(v_starts at time zone v_tz, 'HH24:MI'), 'endTime', to_char(v_ends at time zone v_tz, 'HH24:MI'),
    'caregiverName', v_name,
    'clientCode', (select x.client_code from ogevia.clients x where x.id = v_client),
    'serviceName', (select x.name from ogevia.services x where x.id = v_service),
    'endsEarlierApproval', v_shift is not null and exists (
      select 1 from ogevia.operational_override_decisions d where d.organization_id = p_organization_id and d.subject_type = 'shift' and d.subject_id = v_shift and d.revoked_at is null
        and d.issue_key in ('one_shift_exception', 'hours_limit', 'client_requirement')
        and ((coalesce(d.original_warning -> 'shift', d.original_warning) ->> 'startsAt')::timestamptz is distinct from v_starts
             or (coalesce(d.original_warning -> 'shift', d.original_warning) ->> 'endsAt')::timestamptz is distinct from v_ends
             or coalesce(d.original_warning ->> 'caregiverRecordId', v_cg::text) <> v_cg::text)));
end $$;

-- The one save. p_expected: the 'check:code' list the Owner was shown.
create function ogevia_api.save_shift_with_override(p_organization_id uuid, p_action text, p_shift_id uuid, p_client_id uuid, p_service_id uuid,
  p_local_date date, p_start time, p_end time, p_caregiver_record_id uuid, p_reason text, p_change_reason text, p_expected text[], p_idempotency_key uuid) returns jsonb
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.shift_override_owner_guard(p_organization_id);
  v_reason text := btrim(coalesce(p_reason, '')); v_change text := nullif(btrim(coalesce(p_change_reason, '')), '');
  v_fp text; v_prior jsonb; s ogevia.shifts%rowtype; v_tz text; v_starts timestamptz; v_ends timestamptz; v_cg uuid := p_caregiver_record_id;
  v_blocks jsonb; v_needed jsonb; v_refused text; v_snapshot jsonb; v_group record; v_covered jsonb; v_id uuid; v_old record; v_count integer := 0;
  v_reserved integer; v_remaining bigint; v_rec ogevia.caregiver_records%rowtype; v_out jsonb;
begin
  if p_idempotency_key is null then raise exception 'A retry key is required' using errcode = 'OGV22'; end if;
  if p_action is null or p_action not in ('create', 'assign', 'reschedule') then raise exception 'Unknown action' using errcode = 'OGV22'; end if;
  if length(v_reason) not between 5 and 1000 then raise exception 'Write the reason for the override (at least 5 characters)' using errcode = 'OGV22'; end if;
  v_fp := concat_ws('|', p_organization_id, p_action, p_shift_id, p_client_id, p_service_id, p_local_date, p_start, p_end, p_caregiver_record_id, v_reason, v_change, array_to_string(p_expected, ','));
  v_prior := ogevia.idempotency_begin('save_shift_with_override', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then return v_prior; end if;
  select o.timezone into v_tz from ogevia.organizations o where o.id = p_organization_id;

  if p_action = 'create' then
    if v_cg is null then raise exception 'Choose the caregiver' using errcode = 'OGV22'; end if;
    -- the shift first, without a caregiver, so the approvals can name it; nothing is visible to anyone until this whole call succeeds
    select c.shift_id, c.reserved_minutes, c.remaining_minutes into v_id, v_reserved, v_remaining
      from ogevia_api.create_shift(p_organization_id, p_client_id, p_service_id, p_local_date, p_start, p_end, null, null) c;
    select * into s from ogevia.shifts x where x.id = v_id for update;
    v_starts := s.starts_at; v_ends := s.ends_at;
  else
    perform ogevia.shift_admin_guard(p_organization_id);
    perform ogevia.require_record(p_organization_id, 'shift', p_shift_id, true);
    s := ogevia.lock_staff_shift(p_organization_id, p_shift_id);
    if p_action = 'reschedule' then
      v_cg := s.caregiver_record_id;
      if v_cg is null then raise exception 'This shift has no caregiver; change the time without an override' using errcode = 'OGC09'; end if;
      if p_local_date is null or p_start is null or p_end is null then raise exception 'Enter the date, start time and end time' using errcode = 'OGV22'; end if;
      perform ogevia.require_clear_local_times(v_tz, p_local_date, p_start, p_end);
      v_starts := (p_local_date + p_start) at time zone v_tz;
      v_ends := (case when p_end <= p_start then p_local_date + 1 else p_local_date end + p_end) at time zone v_tz;
    else
      v_starts := s.starts_at; v_ends := s.ends_at;
    end if;
  end if;

  if not exists (select 1 from ogevia.caregiver_records r where r.id = v_cg and r.organization_id = p_organization_id and r.deleted_at is null) then
    raise exception 'Caregiver not found' using errcode = 'OGN04';
  end if;
  perform ogevia.require_record(p_organization_id, 'caregiver', v_cg, false);
  perform ogevia.lock_caregiver(v_cg);
  if exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected')) then
    raise exception 'A visit has already started for this shift' using errcode = 'OGC09';
  end if;

  v_blocks := ogevia.shift_override_blocks(p_organization_id, v_cg, s.client_id, s.service_id, v_starts, v_ends, s.id);
  select string_agg(b ->> 'message', ' ') into v_refused from jsonb_array_elements(v_blocks) b where not (b ->> 'allowed')::boolean;
  if v_refused is not null then raise exception 'This cannot be overridden. %', v_refused using errcode = 'OGR30'; end if;
  select coalesce(jsonb_agg(b), '[]'::jsonb) into v_needed from jsonb_array_elements(v_blocks) b where not (b ->> 'inForce')::boolean;
  if exists (select 1 from jsonb_array_elements(v_needed) b where not ((b ->> 'check') || ':' || (b ->> 'code') = any (coalesce(p_expected, '{}')))) then
    raise exception 'What blocks this shift has changed. Review it again.' using errcode = 'OGC09';
  end if;

  v_snapshot := jsonb_build_object('startsAt', v_starts, 'endsAt', v_ends, 'clientId', s.client_id, 'serviceId', s.service_id);

  -- outside availability: the existing one-time override for exactly this time (0047), used by the save below
  if exists (select 1 from jsonb_array_elements(v_needed) b where b ->> 'check' = 'availability') then
    perform ogevia_api.authorize_availability_override(p_organization_id, v_cg, v_starts, v_ends, v_reason, s.client_id);
    v_count := v_count + 1;
  end if;

  -- hour limit and client requirement: one decision each, naming this shift and this caregiver (0174)
  for v_group in select b ->> 'check' as check_name, min(b ->> 'code') as code, string_agg(b ->> 'message', ' ') as message, jsonb_agg(b - 'allowed' - 'inForce') as items
                   from jsonb_array_elements(v_needed) b where b ->> 'check' in ('hours', 'client') group by 1 order by 1 loop
    insert into ogevia.operational_override_decisions (organization_id, family, issue_key, subject_type, subject_id, original_warning, reason, decided_by, effective_until, idempotency_key)
    values (p_organization_id, case v_group.check_name when 'hours' then 'hours' else 'client_requirement' end, case v_group.check_name when 'hours' then 'hours_limit' else 'client_requirement' end,
            'shift', s.id, jsonb_build_object('code', v_group.code, 'message', v_group.message, 'covered', v_group.items, 'caregiverRecordId', v_cg, 'shift', v_snapshot),
            v_reason, v_actor, v_ends, gen_random_uuid()) returning id into v_id;
    perform ogevia.write_audit(p_organization_id, 'override.decided', 'operational_override_decisions', v_id, null,
      jsonb_build_object('family', v_group.check_name, 'subject_type', 'shift', 'subject_id', s.id, 'caregiver_record_id', v_cg, 'shift', v_snapshot, 'covered', v_group.items), v_reason);
    v_count := v_count + 1;
  end loop;

  -- CPR/TB and service approval: the one-shift exception (0173). An earlier one is ended first, never edited.
  if exists (select 1 from jsonb_array_elements(v_needed) b where b ->> 'check' in ('service', 'cpr', 'tb')) then
    select jsonb_agg(jsonb_build_object('check', b ->> 'check', 'code', b ->> 'code', 'message', b ->> 'message')) into v_covered
      from jsonb_array_elements(v_blocks) b where b ->> 'check' in ('service', 'cpr', 'tb');
    for v_old in select d.id, d.original_warning from ogevia.operational_override_decisions d
                  where d.organization_id = p_organization_id and d.issue_key = 'one_shift_exception' and d.subject_id = s.id and d.revoked_at is null for update loop
      update ogevia.operational_override_decisions set revoked_at = now(), revoked_by = v_actor,
             revoke_reason = case when (v_old.original_warning ->> 'startsAt')::timestamptz <> v_starts or (v_old.original_warning ->> 'endsAt')::timestamptz <> v_ends then 'The shift was changed'
                                  when v_old.original_warning ->> 'caregiverRecordId' <> v_cg::text then 'The caregiver on the shift was changed' else 'Replaced by a new approval' end
       where id = v_old.id;
      perform ogevia.write_audit(p_organization_id, 'override.revoked', 'operational_override_decisions', v_old.id, null, jsonb_build_object('issue', 'one_shift_exception', 'automatic', true), 'Replaced');
    end loop;
    perform set_config('ogevia.one_shift_exception', s.id::text, true);
    insert into ogevia.operational_override_decisions (organization_id, family, issue_key, subject_type, subject_id, original_warning, reason, decided_by, effective_until, idempotency_key)
    values (p_organization_id, 'worker_documentation', 'one_shift_exception', 'shift', s.id, v_snapshot || jsonb_build_object('caregiverRecordId', v_cg, 'covered', v_covered),
            v_reason, v_actor, v_ends, gen_random_uuid()) returning id into v_id;
    perform set_config('ogevia.one_shift_exception', '', true);
    perform ogevia.write_audit(p_organization_id, 'override.decided', 'operational_override_decisions', v_id, null,
      v_snapshot || jsonb_build_object('family', 'worker_documentation', 'issue', 'one_shift_exception', 'subject_type', 'shift', 'subject_id', s.id, 'caregiver_record_id', v_cg, 'covered', v_covered), v_reason);
    v_count := v_count + 1;
  end if;

  -- the save itself, through the ordinary rules: if any of them still refuses, the approvals above are rolled back with it
  if p_action = 'create' then
    v_rec := ogevia.check_shift_caregiver(p_organization_id, v_cg, v_starts, v_ends, s.id, s.service_id);
    perform ogevia.assert_shift_authorization_covered(s.id);
    perform set_config('ogevia.creating_shift', s.id::text, true);
    update ogevia.shifts set caregiver_record_id = v_rec.id, caregiver_user_id = v_rec.linked_user_id, updated_at = now() where id = s.id;
    perform set_config('ogevia.creating_shift', '', true);
    perform ogevia.write_audit(p_organization_id, 'shift.caregiver_assigned', 'shifts', s.id, jsonb_build_object('caregiver_record_id', null), jsonb_build_object('caregiver_record_id', v_rec.id), v_reason);
  elsif p_action = 'assign' then
    perform ogevia_api.assign_shift_caregiver(p_organization_id, s.id, v_cg, coalesce(v_change, case when s.caregiver_record_id is not null then left(v_reason, 500) end), null);
  else
    select r.reserved_minutes, r.remaining_minutes into v_reserved, v_remaining
      from ogevia_api.reschedule_shift(p_organization_id, s.id, p_local_date, p_start, p_end, coalesce(v_change, left(v_reason, 500)), null) r;
  end if;

  v_out := jsonb_build_object('shiftId', s.id, 'approvals', v_count, 'reservedMinutes', v_reserved, 'remainingMinutes', v_remaining);
  perform ogevia.idempotency_finish('save_shift_with_override', p_idempotency_key, p_organization_id, v_fp, v_out);
  return v_out;
end $$;

revoke all on function ogevia.shift_override_active_for(uuid, text, text, uuid, timestamptz, timestamptz, uuid), ogevia.shifts_end_shift_approvals(),
  ogevia.shift_override_owner_guard(uuid), ogevia.shift_override_blocks(uuid, uuid, uuid, uuid, timestamptz, timestamptz, uuid) from public;
revoke all on function ogevia_api.shift_override_available(uuid), ogevia_api.preview_shift_override(uuid, text, uuid, uuid, uuid, date, time, time, uuid),
  ogevia_api.save_shift_with_override(uuid, text, uuid, uuid, uuid, date, time, time, uuid, text, text, text[], uuid) from public;
grant execute on function ogevia_api.shift_override_available(uuid), ogevia_api.preview_shift_override(uuid, text, uuid, uuid, uuid, date, time, time, uuid),
  ogevia_api.save_shift_with_override(uuid, text, uuid, uuid, uuid, date, time, time, uuid, text, text, text[], uuid) to ogevia_app;
