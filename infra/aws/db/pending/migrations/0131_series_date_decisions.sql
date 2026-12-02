-- 0131 (PENDING): an explicit decision for every repeating-shift date that falls outside a caregiver's approved availability.
-- Owner request 2026-11-29. A recurring series already saves the dates that fit and records every other date with its reason (0061). A date that fails only because the caregiver is outside
-- approved availability ('availability_outside', 'availability_not_provided') now NEEDS A DECISION: nothing happens to it until a person chooses, for that date:
--   unassigned  save the shift for the client with no caregiver, so staff can find coverage (it must still fit the client's authorization);
--   override    assign this caregiver with the existing one-shift availability override (0047): only a user with availability.override may choose it, a reason is required, the override is
--               authorized for this caregiver, this client and this exact occurrence, and the assignment still passes every other check (overlap, credentials, work-hour limits, authorization);
--   skip        leave the date out of the series, on purpose.
-- Every other failure (overlap, authorization, missing credential, work-hour limit) stays a hard stop and is NOT decidable here. Decisions are append-only and audited.
-- Nothing is decided automatically, an override is never reused for a second date, and a decision never changes the caregiver's stored availability.
-- Depends on 0034, 0047, 0053, 0060, 0061. Additive: one table, three functions. Rollback: rollback/0131_series_date_decisions.down.sql (drops the table with its rows; the shifts it created stay).

create table ogevia.shift_series_date_decisions (
  series_id uuid not null,
  organization_id uuid not null references ogevia.organizations(id),
  local_date date not null,
  decision text not null check (decision in ('unassigned', 'override', 'skip')),
  reason text check (reason is null or length(btrim(reason)) between 3 and 500),
  decided_by uuid not null references ogevia.app_users(id),
  decided_at timestamptz not null default now(),
  shift_id uuid references ogevia.shifts(id),
  override_id uuid,
  primary key (series_id, local_date),
  foreign key (series_id, local_date) references ogevia.shift_series_skipped_dates (series_id, local_date),
  constraint series_date_decision_shape check ((decision = 'override' and reason is not null and shift_id is not null) or (decision = 'unassigned' and shift_id is not null) or (decision = 'skip' and shift_id is null))
);
create trigger shift_series_date_decisions_no_update before update on ogevia.shift_series_date_decisions for each row execute function ogevia.forbid_update();
create trigger shift_series_date_decisions_no_delete before delete on ogevia.shift_series_date_decisions for each row execute function ogevia.forbid_delete();
alter table ogevia.shift_series_date_decisions enable row level security;
revoke all on ogevia.shift_series_date_decisions from public;
grant select on ogevia.shift_series_date_decisions to ogevia_readonly;
create policy readonly_select on ogevia.shift_series_date_decisions for select to ogevia_readonly using (true);

-- The dates of a series (or of every series) that fell outside availability, with what was decided. Read by people who manage the schedule.
create function ogevia_api.list_series_date_decisions(p_organization_id uuid, p_series_id uuid default null)
returns table (series_id uuid, local_date date, reason text, minutes integer, starts_at timestamptz, ends_at timestamptz, client_id uuid, client_code text, service_id uuid, caregiver_record_id uuid, caregiver_code text,
               decision text, decision_reason text, decided_at timestamptz, shift_id uuid)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.shift_admin_guard(p_organization_id);
begin
  return query
  select k.series_id, k.local_date, k.reason, k.minutes,
         ((k.local_date + ss.start_time) at time zone o.timezone), ((k.local_date + ss.end_time + case when ss.end_time <= ss.start_time then interval '1 day' else interval '0' end) at time zone o.timezone),
         ss.client_id, c.client_code::text, ss.service_id, ss.caregiver_record_id, cr.caregiver_code::text, d.decision, d.reason, d.decided_at, d.shift_id
    from ogevia.shift_series_skipped_dates k
    join ogevia.shift_series ss on ss.id = k.series_id and ss.organization_id = k.organization_id
    join ogevia.organizations o on o.id = k.organization_id
    join ogevia.clients c on c.id = ss.client_id
    left join ogevia.caregiver_records cr on cr.id = ss.caregiver_record_id
    left join ogevia.shift_series_date_decisions d on d.series_id = k.series_id and d.local_date = k.local_date
   where k.organization_id = p_organization_id and k.reason in ('availability_outside', 'availability_not_provided') and (p_series_id is null or k.series_id = p_series_id)
   order by (d.decision is null) desc, k.local_date, k.series_id;
end;
$$;

-- Applies decisions. All or nothing: every named date must be an undecided availability date of this agency; a decision that cannot be carried out (authorization, a second hard stop, no permission) refuses the whole call and changes nothing.
create function ogevia_api.decide_series_dates(p_organization_id uuid, p_series_id uuid, p_decisions jsonb, p_idempotency_key uuid default null)
returns jsonb
language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
#variable_conflict use_column
declare
  v_actor uuid := ogevia.shift_admin_guard(p_organization_id);
  v_fp text := concat_ws('|', p_organization_id, p_series_id, p_decisions::text);
  v_prior jsonb;
  v_series ogevia.shift_series%rowtype;
  v_item jsonb; v_date date; v_dec text; v_reason text;
  v_k ogevia.shift_series_skipped_dates%rowtype;
  v_e record; v_rec ogevia.caregiver_records%rowtype;
  v_ov uuid; v_shift uuid; v_done jsonb := '[]'::jsonb; v_left integer;
  v_can_override boolean := ogevia.has_permission(p_organization_id, 'availability.override');
begin
  v_prior := ogevia.idempotency_begin('decide_series_dates', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then return v_prior; end if;
  if p_decisions is null or jsonb_typeof(p_decisions) <> 'array' or jsonb_array_length(p_decisions) not between 1 and 62 then
    raise exception 'Choose what to do with each date' using errcode = 'OGV22';
  end if;
  v_series := ogevia.lock_series(p_organization_id, p_series_id);
  if v_series.caregiver_record_id is not null then select * into v_rec from ogevia.caregiver_records r where r.id = v_series.caregiver_record_id and r.organization_id = p_organization_id; end if;
  -- Validate everything first.
  for v_item in select * from jsonb_array_elements(p_decisions) loop
    v_date := nullif(v_item ->> 'localDate', '')::date; v_dec := v_item ->> 'decision'; v_reason := nullif(btrim(coalesce(v_item ->> 'reason', '')), '');
    if v_date is null or v_dec not in ('unassigned', 'override', 'skip') then raise exception 'Each date needs a choice: leave it unassigned, assign with an override, or skip it' using errcode = 'OGV22'; end if;
    select * into v_k from ogevia.shift_series_skipped_dates k where k.series_id = p_series_id and k.local_date = v_date and k.reason in ('availability_outside', 'availability_not_provided');
    if v_k.series_id is null then raise exception '% is not a date that needs a decision', to_char(v_date, 'MM/DD/YYYY') using errcode = 'OGC09'; end if;
    if exists (select 1 from ogevia.shift_series_date_decisions d where d.series_id = p_series_id and d.local_date = v_date) then
      raise exception '% already has a decision', to_char(v_date, 'MM/DD/YYYY') using errcode = 'OGC09';
    end if;
    if v_dec = 'override' then
      if not v_can_override then raise exception 'Only an administrator can approve an availability override. Choose to leave % unassigned or skip it.', to_char(v_date, 'MM/DD/YYYY') using errcode = 'OGA03'; end if;
      if v_reason is null or length(v_reason) < 3 then raise exception 'Give the reason for the override on %', to_char(v_date, 'MM/DD/YYYY') using errcode = 'OGV22'; end if;
      if v_series.caregiver_record_id is null then raise exception 'This series has no caregiver to assign' using errcode = 'OGC09'; end if;
    end if;
  end loop;
  -- Carry them out, one date at a time, in date order.
  for v_item in select i from jsonb_array_elements(p_decisions) i order by (i ->> 'localDate') loop
    v_date := (v_item ->> 'localDate')::date; v_dec := v_item ->> 'decision'; v_reason := nullif(btrim(coalesce(v_item ->> 'reason', '')), '');
    v_shift := null; v_ov := null;
    if v_dec <> 'skip' then
      -- the occurrence itself, judged WITHOUT the caregiver: it must fit the client's authorization and the clock (unassigned shifts are saved against the authorization like any other)
      select * into v_e from ogevia.series_evaluate(p_organization_id, v_series.client_id, v_series.service_id, null, v_series.weekdays, v_series.start_time, v_series.end_time, v_date, v_date, null, null, v_series.pattern) x where x.local_date = v_date;
      if v_e.local_date is null or v_e.outcome <> 'ok' then
        raise exception '% cannot be saved even without a caregiver (%)', to_char(v_date, 'MM/DD/YYYY'), replace(coalesce(v_e.outcome, 'not a date of this series'), '_', ' ') using errcode = 'OGC09';
      end if;
      if v_dec = 'override' then
        v_ov := ogevia_api.authorize_availability_override(p_organization_id, v_rec.id, v_e.starts_at, v_e.ends_at, v_reason, v_series.client_id);
        perform ogevia.check_shift_caregiver(p_organization_id, v_rec.id, v_e.starts_at, v_e.ends_at, null, v_series.service_id);   -- every other check still applies; this also uses up the override
      end if;
      v_shift := gen_random_uuid();
      insert into ogevia.shifts (id, organization_id, client_id, service_id, caregiver_user_id, caregiver_record_id, starts_at, ends_at, status, authorization_lineage_id, created_by, series_id)
      values (v_shift, p_organization_id, v_series.client_id, v_series.service_id, case when v_dec = 'override' then v_rec.linked_user_id end, case when v_dec = 'override' then v_rec.id end,
              v_e.starts_at, v_e.ends_at, 'scheduled', v_e.authorization_lineage_id, v_actor, p_series_id);
      insert into ogevia.authorization_reservations (organization_id, authorization_lineage_id, care_request_id, shift_id, service_date, reserved_minutes)
      values (p_organization_id, v_e.authorization_lineage_id, null, v_shift, v_e.local_date, v_e.minutes);
    end if;
    insert into ogevia.shift_series_date_decisions (series_id, organization_id, local_date, decision, reason, decided_by, shift_id, override_id)
    values (p_series_id, p_organization_id, v_date, v_dec, v_reason, v_actor, v_shift, v_ov);
    perform ogevia.write_audit(p_organization_id, 'shift_series.date_decided', 'shift_series', p_series_id, null,
      jsonb_build_object('local_date', v_date, 'decision', v_dec, 'shift_id', v_shift, 'override_id', v_ov, 'caregiver_record_id', v_series.caregiver_record_id, 'client_id', v_series.client_id), v_reason);
    v_done := v_done || jsonb_build_array(jsonb_build_object('localDate', v_date, 'decision', v_dec, 'shiftId', v_shift));
  end loop;
  select count(*)::integer into v_left from ogevia.shift_series_skipped_dates k
   where k.series_id = p_series_id and k.reason in ('availability_outside', 'availability_not_provided')
     and not exists (select 1 from ogevia.shift_series_date_decisions d where d.series_id = k.series_id and d.local_date = k.local_date);
  perform ogevia.idempotency_finish('decide_series_dates', p_idempotency_key, p_organization_id, v_fp, jsonb_build_object('decided', v_done, 'stillNeedDecision', v_left));
  return jsonb_build_object('decided', v_done, 'stillNeedDecision', v_left);
end;
$$;

revoke all on function ogevia_api.list_series_date_decisions(uuid, uuid) from public;
revoke all on function ogevia_api.decide_series_dates(uuid, uuid, jsonb, uuid) from public;
grant execute on function ogevia_api.list_series_date_decisions(uuid, uuid) to ogevia_app;
grant execute on function ogevia_api.decide_series_dates(uuid, uuid, jsonb, uuid) to ogevia_app;
