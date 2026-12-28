-- 0173 (PENDING: infra/aws/db/pending) | CLASS: ADDITIVE (functions, two triggers, one index). No table is added and no existing row is changed. Needs 0170 and 0171.
-- Owner one-shift exception (requirements E5, E6, D2; decisions OD-1228-01/02): "Replace caregiver-wide 'Allow shifts' with a shift-specific Owner exception workflow.
-- Require eligible shift, reason and immutable audit."
--   * The record is a 0163 operational_override_decisions row (issue_key 'one_shift_exception', subject_type 'shift'): person, time, shift, every block covered and the reason,
--     append-only by the 0163 guard; only an ending can be added, once.
--   * Owner only (overrides.manage). Not delegable.
--   * Lifts ONLY: CPR/TB that is not verified or not current, and a missing, expired or partial service approval. Never background, onboarding, inactive caregiver, availability,
--     hour limits, overlapping care, client requirements or holds, authorization limits, a revoked service approval, or a requirement the agency marked required by law.
--   * Applies to exactly that caregiver on that shift with that client, service, start and end. A change to any of them, a different caregiver or a cancellation ends it.
--   * It changes no document, approval, authorization, billing or visit record.
-- Rollback: pending/rollback/0173_one_shift_exception.down.sql

-- The scheduling rules as they were, under another name; the public name below adds the exception on top. Nothing inside the rules is copied or edited.
alter function ogevia.readiness_checks(uuid, uuid, uuid, timestamptz, timestamptz, text, uuid, uuid, boolean) rename to readiness_checks_before_0173;

create function ogevia.one_shift_overridable(p_organization_id uuid, p_check text, p_code text, p_service_id uuid) returns boolean
language sql stable set search_path = ogevia, pg_temp as $$
  select case
    when p_check = 'service' then p_code in ('service_not_approved', 'service_expired', 'service_partial')
    when p_check in ('cpr', 'tb') then p_code in ('missing', 'awaiting_review', 'rejected', 'expired', 'expiry_missing', 'expires_during')
      and coalesce((select r.enforcement from ogevia.worker_requirement_rules r
                     where r.organization_id = p_organization_id and r.requirement = p_check and r.superseded_at is null and (r.service_id = p_service_id or r.service_id is null)
                     order by (r.service_id is null) limit 1), '') <> 'required_by_law'
    else false end;
$$;

-- True only for the open exception of exactly this caregiver on exactly this shift as it was when the Owner decided, and only for a block recorded on it.
create function ogevia.one_shift_exception_covers(p_organization_id uuid, p_caregiver_record_id uuid, p_shift_id uuid, p_service_id uuid, p_starts timestamptz, p_ends timestamptz, p_check text, p_code text)
returns boolean language sql stable set search_path = ogevia, pg_temp as $$
  select exists (
    select 1 from ogevia.operational_override_decisions d
     cross join lateral jsonb_array_elements(d.original_warning -> 'covered') b
     where d.organization_id = p_organization_id and d.issue_key = 'one_shift_exception' and d.subject_type = 'shift' and d.subject_id = p_shift_id
       and d.revoked_at is null and d.effective_until > now()
       and d.original_warning ->> 'caregiverRecordId' = p_caregiver_record_id::text
       and d.original_warning ->> 'serviceId' = p_service_id::text
       and (d.original_warning ->> 'startsAt')::timestamptz = p_starts and (d.original_warning ->> 'endsAt')::timestamptz = p_ends
       and d.original_warning ->> 'clientId' = (select s.client_id::text from ogevia.shifts s where s.id = p_shift_id)
       and b ->> 'check' = p_check
       -- the upload arriving for a missing document is still the same unverified document
       and (b ->> 'code' = p_code or (b ->> 'code' = 'missing' and p_code = 'awaiting_review')))
  and ogevia.one_shift_overridable(p_organization_id, p_check, p_code, p_service_id);
$$;

create function ogevia.readiness_checks(p_organization_id uuid, p_caregiver_record_id uuid, p_service_id uuid, p_starts timestamp with time zone, p_ends timestamp with time zone, p_context text default 'shift'::text, p_exclude_shift uuid default null::uuid, p_client_id uuid default null::uuid, p_with_conflict boolean default false)
returns table(check_name text, status text, code text, message text, enforced boolean)
language plpgsql stable set search_path = ogevia, pg_temp as $$
#variable_conflict use_column
declare r record; v_hit boolean;
begin
  for r in select * from ogevia.readiness_checks_before_0173(p_organization_id, p_caregiver_record_id, p_service_id, p_starts, p_ends, p_context, p_exclude_shift, p_client_id, p_with_conflict) loop
    -- only an existing shift can be named; a new shift, a standing assignment and a visit start never use an exception
    v_hit := r.status = 'blocked' and p_exclude_shift is not null and p_context in ('shift', 'reschedule')
             and ogevia.one_shift_exception_covers(p_organization_id, p_caregiver_record_id, p_exclude_shift, p_service_id, p_starts, p_ends, r.check_name, r.code);
    return query select r.check_name::text, case when v_hit then 'overridden' else r.status::text end, r.code::text,
                        case when v_hit then r.message || ' Owner exception for this shift only.' else r.message::text end, case when v_hit then false else r.enforced end;
  end loop;
end $$;

-- The backstop on every shift write now knows which shift it is.
create function ogevia.assert_shift_hard_rules_for_shift(p_organization_id uuid, p_caregiver_record_id uuid, p_service_id uuid, p_starts timestamptz, p_ends timestamptz, p_shift_id uuid)
returns void language plpgsql volatile set search_path = ogevia, pg_temp as $$
declare v_msgs text; v_codes text; v_compliance boolean;
begin
  perform ogevia.lock_caregiver(p_caregiver_record_id);
  select string_agg(c.message, ' ' order by c.check_name), string_agg(c.check_name || ':' || c.code, ',' order by c.check_name), bool_or(c.check_name <> 'service')
    into v_msgs, v_codes, v_compliance
    from ogevia.readiness_checks(p_organization_id, p_caregiver_record_id, p_service_id, p_starts, p_ends, 'shift', p_shift_id) c
   where c.status = 'blocked' and c.enforced and c.check_name in ('service', 'background', 'cpr', 'tb');
  if v_msgs is not null then
    raise exception '%', case when v_compliance then 'Compliance hold. ' else '' end || v_msgs using errcode = 'OGR30', detail = v_codes;
  end if;
end $$;

-- 0170 text; the one change is that the shift is named.
create or replace function ogevia.compliance_commit_guard()
returns trigger
language plpgsql
set search_path = ogevia, pg_temp
as $$
declare v_rec uuid; v_status text;
begin
  if tg_table_name = 'shifts' then
    if new.status <> 'scheduled' or new.ends_at <= now() then return new; end if;
    if tg_op = 'UPDATE' then
      if (new.caregiver_record_id, new.caregiver_user_id, new.starts_at, new.ends_at, new.status)
        is not distinct from (old.caregiver_record_id, old.caregiver_user_id, old.starts_at, old.ends_at, old.status) then return new; end if;
    end if;
  else
    if not new.is_active or new.effective_end < ogevia.organization_local_date(new.organization_id, now()) then return new; end if;
    if tg_op = 'UPDATE' then
      if (new.caregiver_record_id, new.caregiver_user_id, new.effective_start, new.effective_end, new.is_active)
        is not distinct from (old.caregiver_record_id, old.caregiver_user_id, old.effective_start, old.effective_end, old.is_active) then return new; end if;
    end if;
  end if;
  select r.id, r.status into v_rec, v_status from ogevia.caregiver_records r
    where r.organization_id = new.organization_id and r.deleted_at is null
      and (r.id = new.caregiver_record_id or (new.caregiver_record_id is null and r.linked_user_id = new.caregiver_user_id))
    order by r.id limit 1;
  -- Planned relationships do not grant access. Dated work is still gated.
  if v_rec is not null and (tg_table_name = 'shifts' or v_status in ('ready', 'active')) then
    if tg_table_name = 'shifts' then
      -- 0170: a shift with a visit already recorded against it is history or in progress (D7); it is not re-judged.
      if not exists (select 1 from ogevia.service_visits sv where sv.organization_id = new.organization_id and sv.scheduled_shift_id = new.id) then
        perform ogevia.assert_shift_hard_rules_for_shift(new.organization_id, v_rec, new.service_id, new.starts_at, new.ends_at, new.id);
      end if;
    else
      perform ogevia.assert_compliance_for_commit(new.organization_id, v_rec);
    end if;
  end if;
  return new;
end;
$$;

-- One open exception per shift.
create unique index operational_override_one_shift_ix on ogevia.operational_override_decisions (organization_id, subject_id) where issue_key = 'one_shift_exception' and revoked_at is null;

-- Only ogevia_api.record_shift_exception writes this kind of decision: the general 0163 recording route checks none of its rules.
create function ogevia.one_shift_exception_insert_guard() returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
begin
  if new.issue_key = 'one_shift_exception' and coalesce(current_setting('ogevia.one_shift_exception', true), '') <> new.subject_id::text then
    raise exception 'Record a one-shift exception from the caregiver''s Readiness screen' using errcode = 'OGC09';
  end if;
  return new;
end $$;
create trigger operational_override_one_shift_insert before insert on ogevia.operational_override_decisions for each row execute function ogevia.one_shift_exception_insert_guard();

-- Nothing carries over: a changed or cancelled shift, or a different caregiver, ends the exception. The record itself stays as written.
create function ogevia.shifts_end_one_shift_exception() returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare d record; v_why text;
begin
  for d in select x.id, x.organization_id, (x.original_warning ->> 'caregiverRecordId')::uuid as caregiver
             from ogevia.operational_override_decisions x
            where x.organization_id = new.organization_id and x.issue_key = 'one_shift_exception' and x.subject_type = 'shift' and x.subject_id = new.id and x.revoked_at is null for update loop
    v_why := case
      when (new.client_id, new.service_id, new.starts_at, new.ends_at) is distinct from (old.client_id, old.service_id, old.starts_at, old.ends_at) then 'The shift was changed'
      when new.status = 'cancelled' and old.status <> 'cancelled' then 'The shift was cancelled'
      when new.caregiver_record_id is distinct from old.caregiver_record_id
           and ((old.caregiver_record_id = d.caregiver) or (new.caregiver_record_id is not null and new.caregiver_record_id <> d.caregiver)) then 'The caregiver on the shift was changed'
    end;
    if v_why is null then continue; end if;
    update ogevia.operational_override_decisions set revoked_at = now(), revoked_by = ogevia.current_user_id(), revoke_reason = v_why where id = d.id;
    perform ogevia.write_audit(d.organization_id, 'override.revoked', 'operational_override_decisions', d.id, null, jsonb_build_object('family', 'worker_documentation', 'issue', 'one_shift_exception', 'automatic', true), v_why);
  end loop;
  return null;
end $$;
create trigger shifts_end_one_shift_exception after update of client_id, service_id, starts_at, ends_at, status, caregiver_record_id on ogevia.shifts
  for each row execute function ogevia.shifts_end_one_shift_exception();

-- Whether this caregiver could be excepted onto this shift: what it would cover, and what refuses it. No lock, no write.
create function ogevia.one_shift_exception_assessment(p_organization_id uuid, p_caregiver_record_id uuid, p_shift_id uuid) returns jsonb
language plpgsql stable set search_path = ogevia, pg_temp as $$
declare
  s ogevia.shifts%rowtype; c record; v_res ogevia.authorization_reservations%rowtype; v_cap ogevia.client_authorizations%rowtype;
  v_covered jsonb := '[]'::jsonb; v_refused text[] := '{}';
begin
  select * into s from ogevia.shifts x where x.id = p_shift_id and x.organization_id = p_organization_id;
  if s.id is null or s.status <> 'scheduled' or s.archived_at is not null or s.starts_at <= now()
     or exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected')) then
    return jsonb_build_object('covered', v_covered, 'refused', jsonb_build_array('Only a shift that has not started can be chosen.'));
  end if;
  if s.caregiver_record_id = p_caregiver_record_id then v_refused := v_refused || 'This caregiver is already on this shift.'::text; end if;
  if not exists (select 1 from ogevia.clients x where x.id = s.client_id and x.deleted_at is null and x.status = 'active')
     or not exists (select 1 from ogevia.services x where x.id = s.service_id and x.deleted_at is null and x.is_active) then
    v_refused := v_refused || 'The client and service must be active.'::text;
  end if;
  if ogevia.client_gate(p_organization_id, s.client_id, s.service_id) is not null then v_refused := v_refused || 'The client has a hold on this service.'::text; end if;
  -- the shift's hours must be reserved inside a current authorization; no earlier shortfall decision is accepted here
  select * into v_res from ogevia.authorization_reservations r where r.shift_id = s.id and r.released_at is null;
  if v_res.id is not null then
    select * into v_cap from ogevia.client_authorizations a where a.lineage_id = v_res.authorization_lineage_id and a.is_current and a.deleted_at is null and v_res.service_date between a.period_start and a.period_end;
  end if;
  if v_res.id is null or v_cap.id is null
     or ogevia.authorization_month_usage(v_res.authorization_lineage_id, v_res.service_date, null) + ogevia.authorization_month_reserved(v_res.authorization_lineage_id, v_res.service_date) > v_cap.monthly_authorized_minutes then
    v_refused := v_refused || 'The authorization does not cover this shift.'::text;
  end if;
  for c in select * from ogevia.readiness_checks_before_0173(p_organization_id, p_caregiver_record_id, s.service_id, s.starts_at, s.ends_at, 'reschedule', s.id, s.client_id, true) loop
    if c.check_name = 'conflict' and c.status <> 'ok' then v_refused := v_refused || c.message::text;
    elsif c.status = 'blocked' and c.enforced then
      if ogevia.one_shift_overridable(p_organization_id, c.check_name, c.code, s.service_id) then
        v_covered := v_covered || jsonb_build_object('check', c.check_name, 'code', c.code, 'message', c.message);
      else v_refused := v_refused || c.message::text; end if;
    end if;
  end loop;
  return jsonb_build_object('covered', v_covered, 'refused', to_jsonb(v_refused));
end $$;

create function ogevia.shift_exception_owner_guard(p_organization_id uuid, p_caregiver_record_id uuid) returns uuid language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor();
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'overrides.manage') then raise exception 'Only the Owner can make a one-shift exception' using errcode = 'OGA03'; end if;
  if not exists (select 1 from ogevia.caregiver_records r where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null) then
    raise exception 'Caregiver not found' using errcode = 'OGN04';
  end if;
  perform ogevia.require_record(p_organization_id, 'caregiver', p_caregiver_record_id, false);
  return v_actor;
end $$;

-- The Readiness screen: shifts in the next 60 days an exception would open (100 at most), and this caregiver's exception history.
create function ogevia_api.list_shift_exceptions(p_organization_id uuid, p_caregiver_record_id uuid) returns jsonb
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_tz text; v_eligible jsonb; v_history jsonb;
begin
  perform ogevia.shift_exception_owner_guard(p_organization_id, p_caregiver_record_id);
  select o.timezone into v_tz from ogevia.organizations o where o.id = p_organization_id;
  select coalesce(jsonb_agg(jsonb_build_object('shiftId', q.id, 'date', to_char(q.starts_at at time zone v_tz, 'YYYY-MM-DD'), 'start', to_char(q.starts_at at time zone v_tz, 'HH24:MI'),
           'end', to_char(q.ends_at at time zone v_tz, 'HH24:MI'), 'clientCode', q.client_code, 'serviceName', q.service_name, 'currentCaregiverName', q.current_name, 'covers', q.a -> 'covered') order by q.starts_at, q.id), '[]'::jsonb)
    into v_eligible
    from (select s.id, s.starts_at, s.ends_at, c.client_code, v.name as service_name,
                 case when r.id is not null then btrim(r.first_name || ' ' || r.last_name) end as current_name,
                 ogevia.one_shift_exception_assessment(p_organization_id, p_caregiver_record_id, s.id) as a
            from ogevia.shifts s
            join ogevia.clients c on c.id = s.client_id
            join ogevia.services v on v.id = s.service_id
            left join ogevia.caregiver_records r on r.id = s.caregiver_record_id
           where s.organization_id = p_organization_id and s.status = 'scheduled' and s.archived_at is null and s.starts_at > now() and s.starts_at < now() + interval '60 days'
             and s.caregiver_record_id is distinct from p_caregiver_record_id
             and not exists (select 1 from ogevia.operational_override_decisions d where d.organization_id = p_organization_id and d.issue_key = 'one_shift_exception' and d.subject_id = s.id and d.revoked_at is null)
           order by s.starts_at, s.id limit 100) q
   where jsonb_array_length(q.a -> 'covered') > 0 and jsonb_array_length(q.a -> 'refused') = 0;
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'shiftId', d.subject_id,
           'date', to_char((d.original_warning ->> 'startsAt')::timestamptz at time zone v_tz, 'YYYY-MM-DD'),
           'start', to_char((d.original_warning ->> 'startsAt')::timestamptz at time zone v_tz, 'HH24:MI'),
           'end', to_char((d.original_warning ->> 'endsAt')::timestamptz at time zone v_tz, 'HH24:MI'),
           'clientCode', c.client_code, 'serviceName', v.name, 'covers', d.original_warning -> 'covered', 'reason', d.reason, 'approvedByName', u.display_name, 'approvedAt', d.decided_at,
           'active', d.revoked_at is null and d.effective_until > now(), 'endedAt', d.revoked_at, 'endedReason', d.revoke_reason) order by d.decided_at desc), '[]'::jsonb)
    into v_history
    from ogevia.operational_override_decisions d
    left join ogevia.clients c on c.id = (d.original_warning ->> 'clientId')::uuid
    left join ogevia.services v on v.id = (d.original_warning ->> 'serviceId')::uuid
    left join ogevia.app_users u on u.id = d.decided_by
   where d.organization_id = p_organization_id and d.issue_key = 'one_shift_exception' and d.original_warning ->> 'caregiverRecordId' = p_caregiver_record_id::text;
  return jsonb_build_object('eligible', v_eligible, 'history', v_history);
end $$;

-- p_expected: the 'check:code' list the Owner was shown. A change since then is refused, so nothing is covered that the Owner did not see.
create function ogevia_api.record_shift_exception(p_organization_id uuid, p_caregiver_record_id uuid, p_shift_id uuid, p_reason text, p_expected text[], p_idempotency_key uuid) returns jsonb
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.shift_exception_owner_guard(p_organization_id, p_caregiver_record_id);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_fp text := concat_ws('|', p_organization_id, p_caregiver_record_id, p_shift_id, btrim(coalesce(p_reason, '')), array_to_string(p_expected, ','));
  v_prior jsonb; s ogevia.shifts%rowtype; v_a jsonb; v_id uuid; v_out jsonb;
begin
  if p_idempotency_key is null then raise exception 'A retry key is required' using errcode = 'OGV22'; end if;
  if length(v_reason) not between 5 and 1000 then raise exception 'Write the reason for this exception (at least 5 characters)' using errcode = 'OGV22'; end if;
  v_prior := ogevia.idempotency_begin('record_shift_exception', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then return v_prior; end if;
  perform ogevia.require_record(p_organization_id, 'shift', p_shift_id, true);
  -- same order as assigning: the shift, then the caregiver
  select * into s from ogevia.shifts x where x.id = p_shift_id and x.organization_id = p_organization_id for update;
  if s.id is null then raise exception 'Shift not found' using errcode = 'OGN04'; end if;
  perform ogevia.lock_caregiver(p_caregiver_record_id);
  if exists (select 1 from ogevia.operational_override_decisions d where d.organization_id = p_organization_id and d.issue_key = 'one_shift_exception' and d.subject_id = s.id and d.revoked_at is null) then
    raise exception 'This shift already has an exception. Withdraw it first.' using errcode = 'OGC09';
  end if;
  v_a := ogevia.one_shift_exception_assessment(p_organization_id, p_caregiver_record_id, s.id);
  if jsonb_array_length(v_a -> 'refused') > 0 then
    raise exception 'This shift cannot be excepted. %', (select string_agg(x, ' ') from jsonb_array_elements_text(v_a -> 'refused') x) using errcode = 'OGC09';
  end if;
  if jsonb_array_length(v_a -> 'covered') = 0 then raise exception 'Nothing blocks this caregiver on this shift; no exception is needed' using errcode = 'OGC09'; end if;
  if p_expected is null or array(select x from unnest(p_expected) x order by 1) is distinct from array(select (b ->> 'check') || ':' || (b ->> 'code') from jsonb_array_elements(v_a -> 'covered') b order by 1) then
    raise exception 'What blocks this shift has changed. Review it again.' using errcode = 'OGC09';
  end if;
  perform set_config('ogevia.one_shift_exception', s.id::text, true);
  insert into ogevia.operational_override_decisions (organization_id, family, issue_key, subject_type, subject_id, original_warning, reason, decided_by, effective_until, idempotency_key)
  values (p_organization_id, 'worker_documentation', 'one_shift_exception', 'shift', s.id,
          jsonb_build_object('caregiverRecordId', p_caregiver_record_id, 'clientId', s.client_id, 'serviceId', s.service_id, 'startsAt', s.starts_at, 'endsAt', s.ends_at, 'covered', v_a -> 'covered'),
          v_reason, v_actor, s.ends_at, p_idempotency_key) returning id into v_id;
  perform set_config('ogevia.one_shift_exception', '', true);
  perform ogevia.write_audit(p_organization_id, 'override.decided', 'operational_override_decisions', v_id, null,
    jsonb_build_object('family', 'worker_documentation', 'issue', 'one_shift_exception', 'subject_type', 'shift', 'subject_id', s.id, 'caregiver_record_id', p_caregiver_record_id,
                       'starts_at', s.starts_at, 'ends_at', s.ends_at, 'covered', v_a -> 'covered'), v_reason);
  v_out := jsonb_build_object('id', v_id, 'shiftId', s.id);
  perform ogevia.idempotency_finish('record_shift_exception', p_idempotency_key, p_organization_id, v_fp, v_out);
  return v_out;
end $$;

-- Withdrawing ends it going forward. A shift already assigned stays as it is; nothing is removed automatically.
create function ogevia_api.revoke_shift_exception(p_organization_id uuid, p_exception_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'overrides.manage') then raise exception 'Only the Owner can withdraw a one-shift exception' using errcode = 'OGA03'; end if;
  if not exists (select 1 from ogevia.operational_override_decisions d where d.id = p_exception_id and d.organization_id = p_organization_id and d.issue_key = 'one_shift_exception') then
    raise exception 'Exception not found' using errcode = 'OGN04';
  end if;
  perform ogevia_api.revoke_operational_override(p_exception_id, p_reason);
end $$;

revoke all on function ogevia.one_shift_overridable(uuid, text, text, uuid), ogevia.one_shift_exception_covers(uuid, uuid, uuid, uuid, timestamptz, timestamptz, text, text),
  ogevia.readiness_checks(uuid, uuid, uuid, timestamptz, timestamptz, text, uuid, uuid, boolean), ogevia.assert_shift_hard_rules_for_shift(uuid, uuid, uuid, timestamptz, timestamptz, uuid),
  ogevia.one_shift_exception_insert_guard(), ogevia.shifts_end_one_shift_exception(), ogevia.one_shift_exception_assessment(uuid, uuid, uuid), ogevia.shift_exception_owner_guard(uuid, uuid) from public;
revoke all on function ogevia_api.list_shift_exceptions(uuid, uuid), ogevia_api.record_shift_exception(uuid, uuid, uuid, text, text[], uuid), ogevia_api.revoke_shift_exception(uuid, uuid, text) from public;
grant execute on function ogevia_api.list_shift_exceptions(uuid, uuid), ogevia_api.record_shift_exception(uuid, uuid, uuid, text, text[], uuid), ogevia_api.revoke_shift_exception(uuid, uuid, text) to ogevia_app;
