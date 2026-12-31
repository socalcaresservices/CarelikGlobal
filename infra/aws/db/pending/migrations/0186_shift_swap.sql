-- 0186 (PENDING: NOT applied to any database) | CLASS: ADDS ONE FUNCTION, WRITES NO ROW ON APPLY
-- Owner, 12/31/2026: the office swaps caregivers between scheduled shifts in one action ("2 or more swaps, triangulating, onetime swap").
-- Two to eight shifts, each given the caregiver who should work it. Every caregiver is released first and then placed, so a planned swap is never
-- stopped as "already has a shift at that time"; nobody is double-booked at any point. All of it saves, or none of it does.
-- Each placement goes through the existing change-caregiver function, so every rule it applies still applies: office access, caregiver status,
-- overlap with shifts OUTSIDE the swap, readiness, work-hour limits, office eligibility and the client's authorization. One time only: the
-- repeating schedule is not changed. Rollback: pending/rollback/0186_shift_swap.down.sql.
create function ogevia_api.swap_shift_caregivers(p_organization_id uuid, p_moves jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.shift_admin_guard(p_organization_id);
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_n integer; m record; v_s ogevia.shifts%rowtype; v_user uuid; v_token text := gen_random_uuid()::text;
  v_before jsonb := '{}'::jsonb; v_prev uuid;
begin
  if jsonb_typeof(p_moves) is distinct from 'array' then raise exception 'Choose the shifts to swap' using errcode = 'OGV22'; end if;
  v_n := jsonb_array_length(p_moves);
  if v_n < 2 or v_n > 8 then raise exception 'A swap takes 2 to 8 shifts' using errcode = 'OGV22'; end if;
  if v_reason is null then raise exception 'Give a reason for the swap' using errcode = 'OGV22'; end if;
  if exists (select 1 from jsonb_array_elements(p_moves) e where nullif(e ->> 'shiftId', '') is null or nullif(e ->> 'caregiverRecordId', '') is null) then
    raise exception 'Each shift in a swap needs a caregiver' using errcode = 'OGV22';
  end if;
  if (select count(distinct e ->> 'shiftId') from jsonb_array_elements(p_moves) e) <> v_n then
    raise exception 'A shift can appear only once in a swap' using errcode = 'OGV22';
  end if;

  -- 1. lock every shift in one fixed order and check it can change hands
  for m in select (e ->> 'shiftId')::uuid as shift_id, (e ->> 'caregiverRecordId')::uuid as caregiver from jsonb_array_elements(p_moves) e order by 1 loop
    v_s := ogevia.lock_staff_shift(p_organization_id, m.shift_id);
    perform ogevia.require_record(p_organization_id, 'shift', m.shift_id, true);
    if v_s.status <> 'scheduled' then raise exception 'Only a scheduled shift can be swapped' using errcode = 'OGC09'; end if;
    if v_s.ends_at <= now() then raise exception 'This shift is already over' using errcode = 'OGC09'; end if;
    if exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = v_s.id and v.status not in ('voided', 'corrected')) then
      raise exception 'A visit has already started for this shift' using errcode = 'OGC09';
    end if;
    if v_s.caregiver_record_id = m.caregiver then raise exception 'This caregiver is already on this shift' using errcode = 'OGC09'; end if;
    v_before := v_before || jsonb_build_object(m.shift_id::text, v_s.caregiver_record_id);
  end loop;

  -- 2. release everyone, so the placements below see only shifts outside the swap
  for m in select (e ->> 'shiftId')::uuid as shift_id from jsonb_array_elements(p_moves) e order by 1 loop
    v_prev := (v_before ->> m.shift_id::text)::uuid;
    if v_prev is null then continue; end if;
    update ogevia.shifts set caregiver_record_id = null, caregiver_user_id = null, updated_at = now() where id = m.shift_id;
    perform ogevia.write_audit(p_organization_id, 'shift.caregiver_released_for_swap', 'shifts', m.shift_id,
      jsonb_build_object('caregiver_record_id', v_prev), jsonb_build_object('caregiver_record_id', null), v_reason);
  end loop;

  -- 3. place each caregiver through the existing change-caregiver function (all its checks and its history line), then put the earlier caregiver on that line
  for m in select (e ->> 'shiftId')::uuid as shift_id, (e ->> 'caregiverRecordId')::uuid as caregiver from jsonb_array_elements(p_moves) e order by 1 loop
    perform ogevia_api.assign_shift_caregiver(p_organization_id, m.shift_id, m.caregiver, v_reason, null);
    v_prev := (v_before ->> m.shift_id::text)::uuid;
    if v_prev is not null then
      update ogevia.shift_coverage_events set original_caregiver_record_id = v_prev, before_snapshot = jsonb_build_object('caregiver_record_id', v_prev)
       where shift_id = m.shift_id and event_type = 'reassigned' and created_at = now() and original_caregiver_record_id is null;
    end if;
  end loop;

  -- 4. a caregiver who was taken off a shift is told (the one placed on it is told by the existing confirmation)
  for m in select (e ->> 'shiftId')::uuid as shift_id from jsonb_array_elements(p_moves) e order by 1 loop
    v_prev := (v_before ->> m.shift_id::text)::uuid;
    if v_prev is null then continue; end if;
    select cr.linked_user_id into v_user from ogevia.caregiver_records cr where cr.id = v_prev;
    if v_user is null then continue; end if;
    select * into v_s from ogevia.shifts where id = m.shift_id;
    perform ogevia.cover_notify_user(p_organization_id, v_user, 'cover_shift', 'Schedule change | ' || ogevia.cover_line(p_organization_id, v_s),
      'The office moved this shift to another caregiver.', null, 'swapout:' || v_token || ':' || m.shift_id::text);
  end loop;
  return jsonb_build_object('state', 'swapped', 'shifts', v_n);
end;
$$;
revoke all on function ogevia_api.swap_shift_caregivers(uuid, jsonb, text) from public;
grant execute on function ogevia_api.swap_shift_caregivers(uuid, jsonb, text) to ogevia_app;
