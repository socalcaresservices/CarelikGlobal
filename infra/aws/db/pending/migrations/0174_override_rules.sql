-- 0174 (PENDING: infra/aws/db/pending) | CLASS: ADDITIVE (two functions added, six replaced). No table, column or row is added, changed or deleted. Needs 0163-0173.
-- Owner override rules (E2, E4, E5, E7, D2; decisions OD-1228-01/02):
--   * Only the Owner overrides (unchanged, 0170).
--   * Authorization and billable-hour limits, background, legal and payer restrictions and overlapping care are never overridden: recording such a decision is refused and
--     earlier ones release nothing. They stay readable and can still be ended. With no authorization override left, a shift needs authorized hours on every path (E7).
--   * A new decision covers ONE named shift (hours, client requirement), with reason and append-only record. Earlier caregiver-wide or client-wide ones are not changed.
--     A client hold or preparation is met when a shift is first created, so no decision can name it: no new one is recorded.
--   * CPR/TB blocks standing assignments, planned and active, without the enforcement switch (service approval already did, 0170).
-- Existing shifts and assignments are not changed or cancelled.
-- Rollback: pending/rollback/0174_override_rules.down.sql

-- Rule: authorization and billable limits, background, legal and payer restrictions, and overlapping care are never overridden. worker_documentation decisions are made
-- only by their own routes (one-shift exception, 0173), never by the general framework.
create function ogevia.never_overridable(p_family text, p_issue_key text) returns boolean language sql immutable set search_path = ogevia, pg_temp as $$
  select coalesce(p_family in ('authorization_shortfall', 'concurrent_care', 'worker_documentation') or p_issue_key = 'caregiver_overlap', true);
$$;

create or replace function ogevia.override_active(p_organization_id uuid, p_family text, p_issue_key text, p_subject_type text, p_subject_id uuid) returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select not ogevia.never_overridable(p_family, p_issue_key) and exists (select 1 from ogevia.operational_override_decisions d where d.organization_id = p_organization_id and d.family = p_family and d.issue_key = p_issue_key
                  and d.subject_type = p_subject_type and d.subject_id = p_subject_id and d.revoked_at is null and (d.effective_until is null or d.effective_until > now()));
$$;

-- The 0173 pattern: a decision names one shift and keeps it as it was (time, client, service). A shift that has since changed is not covered.
create function ogevia.shift_override_active(p_organization_id uuid, p_family text, p_issue_key text, p_shift_id uuid, p_starts timestamptz, p_ends timestamptz)
returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select not ogevia.never_overridable(p_family, p_issue_key) and exists (
    select 1 from ogevia.operational_override_decisions d
      join ogevia.shifts s on s.id = d.subject_id and s.organization_id = d.organization_id
     where d.organization_id = p_organization_id and d.family = p_family and d.issue_key = p_issue_key
       and d.subject_type = 'shift' and d.subject_id = p_shift_id and d.revoked_at is null and d.effective_until > now()
       and (d.original_warning -> 'shift' ->> 'startsAt')::timestamptz = p_starts and (d.original_warning -> 'shift' ->> 'endsAt')::timestamptz = p_ends
       and d.original_warning -> 'shift' ->> 'clientId' = s.client_id::text and d.original_warning -> 'shift' ->> 'serviceId' = s.service_id::text);
$$;

create or replace function ogevia_api.record_operational_override(p_organization_id uuid, p_family text, p_issue_key text, p_subject_type text, p_subject_id uuid, p_original_warning jsonb, p_reason text, p_effective_until timestamptz, p_idempotency_key uuid)
returns uuid language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); v_prior jsonb; v_id uuid; v_fp text; s ogevia.shifts%rowtype; v_warning jsonb; v_until timestamptz;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if p_family is null or p_family not in ('schedule', 'hours', 'authorization_shortfall', 'client_requirement', 'concurrent_care', 'worker_documentation') then raise exception 'Choose a decision area' using errcode = 'OGV22'; end if;
  if p_family is null or not ogevia.can_override(p_organization_id, p_family) then raise exception 'You do not have permission to make this decision' using errcode = 'OGA03'; end if;
  if p_idempotency_key is null then raise exception 'A retry key is required' using errcode = 'OGV22'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 or length(btrim(p_reason)) > 1000 then raise exception 'Enter the reason for this decision' using errcode = 'OGV22'; end if;
  if p_original_warning is null or jsonb_typeof(p_original_warning) <> 'object' or p_original_warning = '{}'::jsonb then raise exception 'The warning being decided must be recorded' using errcode = 'OGV22'; end if;
  if p_effective_until is not null and p_effective_until <= now() then raise exception 'The decision must end in the future' using errcode = 'OGV22'; end if;
  if p_family = 'worker_documentation' and p_issue_key like 'legal:%' then raise exception 'Legally required clearance cannot be overridden' using errcode = 'OGR30'; end if;
  if p_issue_key = 'one_shift_exception' then raise exception 'Record a one-shift exception from the caregiver''s Readiness screen' using errcode = 'OGC09'; end if;
  if ogevia.never_overridable(p_family, p_issue_key) then
    raise exception 'This cannot be overridden: authorization and billable-hour limits, background checks, legal and payer restrictions and overlapping care are never overridable' using errcode = 'OGR30';
  end if;
  -- what remains operational, and can be judged against one named shift
  if (p_family, p_issue_key) not in (('hours', 'hours_limit'), ('client_requirement', 'client_requirement')) then raise exception 'This block cannot be overridden' using errcode = 'OGV22'; end if;
  if p_subject_type is distinct from 'shift' or p_subject_id is null then raise exception 'Choose the one shift this decision covers' using errcode = 'OGV22'; end if;
  v_fp := concat_ws('|', p_organization_id, p_family, p_issue_key, p_subject_type, p_subject_id);
  v_prior := ogevia.idempotency_begin('record_operational_override', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then return (v_prior ->> 'id')::uuid; end if;
  select * into s from ogevia.shifts x where x.id = p_subject_id and x.organization_id = p_organization_id for update;
  if s.id is null then raise exception 'Shift not found' using errcode = 'OGN04'; end if;
  if s.status <> 'scheduled' or s.archived_at is not null or s.starts_at <= now()
     or exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected')) then
    raise exception 'Only a shift that has not started can be chosen' using errcode = 'OGC09';
  end if;
  v_warning := p_original_warning || jsonb_build_object('shift', jsonb_build_object('startsAt', s.starts_at, 'endsAt', s.ends_at, 'clientId', s.client_id, 'serviceId', s.service_id));
  v_until := least(coalesce(p_effective_until, s.ends_at), s.ends_at);   -- never outlives the shift
  insert into ogevia.operational_override_decisions (organization_id, family, issue_key, subject_type, subject_id, original_warning, reason, decided_by, effective_until, idempotency_key)
    values (p_organization_id, p_family, p_issue_key, 'shift', s.id, v_warning, btrim(p_reason), v_actor, v_until, p_idempotency_key) returning id into v_id;
  perform ogevia.write_audit(p_organization_id, 'override.decided', 'operational_override_decisions', v_id, null, jsonb_build_object('family', p_family, 'issue', p_issue_key, 'subject_type', p_subject_type, 'subject_id', p_subject_id, 'shift', v_warning -> 'shift'), btrim(p_reason));
  perform ogevia.idempotency_finish('record_operational_override', p_idempotency_key, p_organization_id, v_fp, jsonb_build_object('id', v_id));
  return v_id;
end $$;

create or replace function ogevia.shifts_work_hours_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
declare
  v_issue text;
  h record;
  v_mode text;
begin
  if new.status <> 'scheduled' or new.caregiver_record_id is null or new.ends_at <= now() then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'scheduled' and new.caregiver_record_id is not distinct from old.caregiver_record_id
     and new.starts_at = old.starts_at and new.ends_at = old.ends_at then
    return new;
  end if;
  perform ogevia.lock_caregiver(new.caregiver_record_id);
  select (ogevia.effective_hour_limit(new.organization_id, new.caregiver_record_id)).mode into v_mode;
  if v_mode is distinct from 'block' then return new; end if;
  select * into h from ogevia.hour_limit_detail(new.organization_id, new.caregiver_record_id, new.starts_at, new.ends_at, new.id);
  v_issue := h.issue;
  if v_issue is not null and not ogevia.override_active(new.organization_id, 'hours', 'hours_limit', 'caregiver', new.caregiver_record_id)   -- caregiver-wide: earlier records only
     and not ogevia.shift_override_active(new.organization_id, 'hours', 'hours_limit', new.id, new.starts_at, new.ends_at) then
    raise exception '%', ogevia.hour_limit_message(h.issue, h.actual_minutes, h.allowed_minutes) using errcode = 'OGR30', detail = 'hours:' || v_issue || '_hour_limit';
  end if;
  return new;
end;
$function$;

create or replace function ogevia.client_requirements_commit_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
declare v_rec uuid; v_status text;
begin
  if tg_table_name = 'shifts' then
    if new.status <> 'scheduled' or new.ends_at <= now() then return new; end if;
    if tg_op = 'UPDATE' then
      if (new.caregiver_record_id, new.caregiver_user_id, new.client_id, new.service_id, new.starts_at, new.ends_at, new.status)
        is not distinct from (old.caregiver_record_id, old.caregiver_user_id, old.client_id, old.service_id, old.starts_at, old.ends_at, old.status)
        then return new; end if;
    end if;
  else
    if not new.is_active or new.effective_end < ogevia.organization_local_date(new.organization_id, now()) then return new; end if;
    if tg_op = 'UPDATE' then
      if (new.caregiver_record_id, new.caregiver_user_id, new.client_id, new.service_id, new.effective_start, new.effective_end, new.is_active)
        is not distinct from (old.caregiver_record_id, old.caregiver_user_id, old.client_id, old.service_id, old.effective_start, old.effective_end, old.is_active)
        then return new; end if;
    end if;
  end if;
  select r.id, r.status into v_rec, v_status from ogevia.caregiver_records r
    where r.organization_id = new.organization_id and r.deleted_at is null
      and (r.id = new.caregiver_record_id or (new.caregiver_record_id is null and r.linked_user_id = new.caregiver_user_id))
    order by r.id limit 1;
  -- Planned relationships do not grant access. Dated work is still gated.
  if v_rec is not null and (tg_table_name = 'shifts' or v_status in ('ready', 'active')) then
    if ogevia.override_active(new.organization_id, 'client_requirement', 'client_requirement', 'client_service', new.client_id) then   -- client-wide: earlier records only
      return new;
    end if;
    if tg_table_name = 'shifts' then   -- a standing assignment has no shift, so no new decision can cover it
      if ogevia.shift_override_active(new.organization_id, 'client_requirement', 'client_requirement', new.id, new.starts_at, new.ends_at) then return new; end if;
    end if;
    perform ogevia.assert_client_requirements(new.organization_id, new.client_id, v_rec);
  end if;
  return new;
end;
$function$;

create or replace function ogevia.readiness_checks_before_0173(p_organization_id uuid, p_caregiver_record_id uuid, p_service_id uuid, p_starts timestamp with time zone, p_ends timestamp with time zone, p_context text DEFAULT 'shift'::text, p_exclude_shift uuid DEFAULT NULL::uuid, p_client_id uuid DEFAULT NULL::uuid, p_with_conflict boolean DEFAULT false)
 RETURNS TABLE(check_name text, status text, code text, message text, enforced boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
declare
  v_rec ogevia.caregiver_records%rowtype;
  v_st text;
  d record;
  i record;
  v_ov boolean;
  v_bg text;
  g record;
  v_rov uuid;
  -- 0170: work being SCHEDULED. Visit start keeps its earlier behaviour.
  v_scheduling boolean := p_context in ('shift', 'care_request', 'reschedule', 'series');
  v_waiver text;
  -- 0174 (D2, "every path"): a standing assignment (planned or active) is judged for CPR/TB like scheduled work
  v_assigning boolean := p_context in ('shift', 'care_request', 'reschedule', 'series', 'assignment');
  -- an existing shift being assigned or moved: the only thing a one-shift decision can cover
  v_one_shift uuid := case when p_context in ('shift', 'reschedule') then p_exclude_shift end;
begin
  select * into v_rec from ogevia.caregiver_records r
  where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null;
  if p_context = 'assignment' then
    -- A standing assignment may be prepared for a caregiver who is not Ready yet; it grants nothing until they are.
    null;
  elsif v_rec.id is null or v_rec.status not in ('ready', 'active') then
    return query select 'caregiver'::text, 'blocked'::text, 'caregiver_not_active'::text, ogevia.readiness_message('caregiver', null), true;
  else
    return query select 'caregiver'::text, 'ok'::text, null::text, null::text, true;
  end if;

  if p_context <> 'visit_start' and v_rec.id is not null and v_rec.onboarding_required then
    declare v_open text[];
    begin
      v_open := ogevia.onboarding_outstanding(p_organization_id, v_rec.id, false);
      if cardinality(v_open) > 0 then
        return query select 'onboarding'::text, 'blocked'::text, 'onboarding_incomplete'::text,
          ('Onboarding incomplete: ' || array_to_string(v_open, ', ') || '.')::text, true;
      else
        return query select 'onboarding'::text, 'ok'::text, null::text, null::text, true;
      end if;
    end;
  end if;

  -- Background-check clearance (0055): only a VERIFIED APPROVED result qualifies. "Completed" alone never does.
  v_bg := ogevia.background_clearance_state(p_organization_id, p_caregiver_record_id);
  -- 0170 (D3, D8): for scheduling, the background check is always enforced; no switch or agency rule turns it off.
  if v_bg = 'approved' then
    return query select 'background'::text, 'ok'::text, null::text, null::text, v_scheduling or p_context = 'visit_start' or ogevia.readiness_enforced(p_organization_id, 'background', p_context, p_service_id);
  else
    return query select 'background'::text, 'blocked'::text, 'background_' || v_bg, ogevia.readiness_message('background', 'background_' || v_bg),
                        v_scheduling or p_context = 'visit_start' or ogevia.readiness_enforced(p_organization_id, 'background', p_context, p_service_id);
  end if;

  if p_service_id is null then
    return query select 'service'::text, 'not_checked'::text, null::text, null::text, false;
  else
    v_st := ogevia.service_approval_status(p_organization_id, p_caregiver_record_id, p_service_id, p_starts, p_ends);
    return query select 'service'::text, case when v_st = 'approved' then 'ok' else 'blocked' end,
                        case when v_st = 'approved' then null else 'service_' || v_st end,
                        case when v_st = 'approved' then null else ogevia.readiness_message('service', 'service_' || v_st) end,
                        -- 0170 (E1): no switch turns this off for work being assigned. Visit start keeps its earlier, switch-dependent answer.
                        v_scheduling or p_context = 'assignment' or ogevia.readiness_enforced(p_organization_id, 'service', p_context);
  end if;

  -- CPR / TB (0081, owner correction): ONLY a VERIFIED, CURRENT document qualifies. A document that is missing, uploaded but still awaiting review, rejected, expired,
  -- expiring before the work ends, without an expiry date, or whose agency rule/type is not set up all produce the same result: status 'blocked' (Blocked when
  -- enforcement is active, a Warning while the agency is report-only). The 14-day period from the hire date (0055) no longer lets work go ahead; it still governs only
  -- when an automatic compliance HOLD is opened (ogevia.compliance_blockers, unchanged). The period is no longer read here.
  for d in select * from ogevia.document_readiness(p_organization_id, p_caregiver_record_id, p_starts, p_ends) loop
    -- 0088 (owner decision 2026-10-30): a MISSING or only-uploaded CPR/TB is a warning until its due date (hire date + the agency's days, or the
    -- administrator's extension). After that date it is blocked (a Warning while the agency is report-only). Rejected, expired, expiring before the
    -- work ends, or a rule that is not set up still block at once.
    -- 0122 (owner decision 2026-11-27): a document TYPE the agency has not set up is an agency setup gap. For a caregiver with a RECORDED admin work approval it is shown
    -- ("Document type not set up") but it does not block scheduling by itself. Everything else below is unchanged: configured documents, missing or expired credentials,
    -- a rule that is not set up (policy_not_set), and every other check still block as before, and enforcement stays as configured.
    if d.status = 'type_not_set' and ogevia.caregiver_has_work_approval(p_organization_id, p_caregiver_record_id) then
      return query select d.requirement, 'pending'::text, d.status, 'Document type not set up'::text, false;
      continue;
    end if;
    -- 0123: an ADMIN OVERRIDE of this exact issue (this caregiver, this requirement, this document version and expiry) lifts only this block. The document keeps its status
    -- (still Expired, Missing, Rejected or waiting for review); the override is shown, never turned into a verification. A different document or a later expiry has a different issue key.
    -- 0170: not for work being scheduled. That override covers a caregiver and document, not one shift, so it no longer releases a new assignment.
    if not v_assigning and d.status in ('missing', 'awaiting_review', 'rejected', 'expired', 'expiry_missing', 'expires_during') then
      v_rov := ogevia.readiness_override_for(p_organization_id, p_caregiver_record_id, d.requirement, d.status, d.document_id, d.version_id, d.valid_until);
      if v_rov is not null then
        return query select d.requirement, 'overridden'::text, d.status, (ogevia.readiness_issue_label(d.status) || ': approved by an administrator')::text, false;
        continue;
      end if;
    end if;
    -- 0170 (D2) and 0174: for scheduling and standing assignments, CPR/TB that is not verified and current blocks from the first day, without the enforcement switch. Only verification lifts it.
    if v_assigning and d.status in ('missing', 'awaiting_review', 'rejected', 'expired', 'expiry_missing', 'expires_during') then
      v_waiver := ogevia.cpr_tb_waiver(p_organization_id, p_caregiver_record_id, d.requirement);
      return query select d.requirement, 'blocked'::text, d.status,
                          case when v_waiver is null then ogevia.readiness_message(d.requirement, d.status) else ogevia.cpr_tb_waiver_message(d.requirement, v_waiver) end,
                          ogevia.cpr_tb_applies(p_organization_id, d.requirement, p_service_id);
      continue;
    end if;
    if d.status in ('missing', 'awaiting_review') then
      select * into g from ogevia.compliance_grace_for(p_organization_id, p_caregiver_record_id, now(), d.requirement);
      if g.in_grace then
        return query select d.requirement, 'pending'::text, d.status,
                            ogevia.readiness_message(d.requirement, d.status) || ' Due ' || to_char(g.due_date, 'YYYY-MM-DD') || '.',
                            ogevia.readiness_enforced(p_organization_id, d.requirement, p_context, p_service_id);
        continue;
      end if;
    end if;
    return query select d.requirement, case when d.status = 'ok' then 'ok' else 'blocked' end,
                        case when d.status = 'ok' then null else d.status end,
                        case when d.status = 'ok' then null else ogevia.readiness_message(d.requirement, d.status) end,
                        ogevia.readiness_enforced(p_organization_id, d.requirement, p_context, p_service_id);
  end loop;

  if p_context in ('shift', 'care_request', 'reschedule', 'series', 'visit_start') then
    v_st := ogevia.availability_status(p_organization_id, p_caregiver_record_id, p_starts, p_ends);
    if v_st = 'covered' then
      return query select 'availability'::text, 'ok'::text, null::text, null::text, ogevia.readiness_enforced(p_organization_id, 'availability', p_context);
    else
      v_ov := ogevia.availability_override_for(p_organization_id, p_caregiver_record_id, p_starts, p_ends, p_context, p_client_id) is not null;
      if v_ov then
        return query select 'availability'::text, 'overridden'::text, 'availability_override'::text,
                            ogevia.readiness_message('availability', 'availability_override'), ogevia.readiness_enforced(p_organization_id, 'availability', p_context);
      else
        return query select 'availability'::text, 'blocked'::text, 'availability_' || v_st,
                            ogevia.readiness_message('availability', 'availability_' || v_st), ogevia.readiness_enforced(p_organization_id, 'availability', p_context);
      end if;
    end if;
  end if;

  if p_context in ('shift', 'care_request', 'reschedule', 'series') and v_rec.id is not null then
    declare
      v_lim ogevia.caregiver_hour_limits%rowtype;
      v_issue text;
      h record;
      v_tz text;
      v_date date;
      v_min integer;
    begin
      v_lim := ogevia.effective_hour_limit(p_organization_id, p_caregiver_record_id);
      if v_lim.id is not null then
        select o.timezone into v_tz from ogevia.organizations o where o.id = p_organization_id;
        v_date := (p_starts at time zone v_tz)::date;
        v_min := floor(extract(epoch from (p_ends - p_starts)) / 60)::integer;
        select * into h from ogevia.hour_limit_detail(p_organization_id, p_caregiver_record_id, p_starts, p_ends, p_exclude_shift);
        v_issue := h.issue;
        if v_issue is null then
          return query select 'hours'::text, 'ok'::text, null::text, null::text, v_lim.mode = 'block';
        elsif ogevia.override_active(p_organization_id, 'hours', 'hours_limit', 'caregiver', p_caregiver_record_id)
              or ogevia.shift_override_active(p_organization_id, 'hours', 'hours_limit', v_one_shift, p_starts, p_ends) then
          return query select 'hours'::text, 'overridden'::text, v_issue || '_hour_limit', ogevia.hour_limit_message(h.issue, h.actual_minutes, h.allowed_minutes), false;
        else
          return query select 'hours'::text, 'blocked'::text, v_issue || '_hour_limit', ogevia.hour_limit_message(h.issue, h.actual_minutes, h.allowed_minutes), v_lim.mode = 'block';
        end if;
      end if;
    end;
  end if;

  if p_with_conflict then
    if exists (
      select 1 from ogevia.shifts s
      where s.organization_id = p_organization_id and s.id is distinct from p_exclude_shift
        and (s.caregiver_record_id = p_caregiver_record_id or (v_rec.linked_user_id is not null and s.caregiver_user_id = v_rec.linked_user_id))
        and s.status in ('scheduled', 'completed') and not ogevia.shift_is_called_out(s.id)
        and s.starts_at < p_ends and s.ends_at > p_starts) then
      return query select 'conflict'::text, case when ogevia.override_active(p_organization_id, 'schedule', 'caregiver_overlap', 'caregiver', p_caregiver_record_id) then 'overridden' else 'blocked' end,
                          'already_booked'::text, ogevia.readiness_message('conflict', null), not ogevia.override_active(p_organization_id, 'schedule', 'caregiver_overlap', 'caregiver', p_caregiver_record_id);
    else
      return query select 'conflict'::text, 'ok'::text, null::text, null::text, true;
    end if;
  end if;

  if p_client_id is not null then
    for i in select * from ogevia.client_requirement_issues(p_organization_id, p_client_id, p_caregiver_record_id) loop
      return query select 'client'::text, 'blocked'::text, i.code, coalesce(i.message, ogevia.readiness_message('client', null)),
                          ogevia.readiness_enforced(p_organization_id, 'client', p_context) and not ogevia.override_active(p_organization_id, 'client_requirement', 'client_requirement', 'client_service', p_client_id)
                          and not ogevia.shift_override_active(p_organization_id, 'client_requirement', 'client_requirement', v_one_shift, p_starts, p_ends);
    end loop;
  end if;
end;
$function$;

create or replace function ogevia_api.create_assignment(
  p_organization_id uuid, p_caregiver_record_id uuid, p_client_id uuid, p_service_id uuid,
  p_effective_start date, p_effective_end date default null, p_idempotency_key uuid default null
)
returns table (assignment_id uuid, has_authorization boolean, grants_access boolean)
language plpgsql
security definer
set search_path = ogevia, pg_temp
as $$
#variable_conflict use_column
declare
  v_actor uuid := ogevia.assignment_admin_guard(p_organization_id);
  v_fp text := concat_ws('|', p_organization_id, p_caregiver_record_id, p_client_id, p_service_id, p_effective_start, p_effective_end);
  v_prior jsonb;
  v_rec ogevia.caregiver_records%rowtype;
  v_user uuid;
  v_id uuid := gen_random_uuid();
  v_today date := ogevia.organization_local_date(p_organization_id, now());
  v_covered boolean;
  v_tz text;
  v_blocks text;
  v_codes text;
begin
  v_prior := ogevia.idempotency_begin('create_assignment', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then
    return query select (v_prior ->> 'assignment_id')::uuid, (v_prior ->> 'has_authorization')::boolean,
                        coalesce((v_prior ->> 'grants_access')::boolean, true);
    return;
  end if;
  if p_effective_start is null then raise exception 'Enter the start date' using errcode = 'OGV22'; end if;
  if p_effective_end is not null and p_effective_end < p_effective_start then
    raise exception 'The end date cannot be before the start date' using errcode = 'OGV22';
  end if;
  if p_effective_end is not null and p_effective_end < v_today then
    raise exception 'An assignment that has already ended cannot be added' using errcode = 'OGV22';
  end if;
  select * into v_rec from ogevia.caregiver_records r
  where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null;
  if v_rec.id is null then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  if v_rec.status = 'inactive' then
    raise exception 'This caregiver is inactive; reactivate them before assigning' using errcode = 'OGV22';
  end if;
  v_user := case when v_rec.status in ('active', 'ready') then v_rec.linked_user_id end;
  if not exists (select 1 from ogevia.clients c where c.id = p_client_id and c.organization_id = p_organization_id and c.deleted_at is null) then
    raise exception 'Client not found' using errcode = 'OGN04';
  end if;
  if not exists (select 1 from ogevia.services s where s.id = p_service_id and s.organization_id = p_organization_id) then
    raise exception 'Service not found' using errcode = 'OGN04';
  end if;

  -- Only an assignment that takes effect now (the caregiver is Ready or Active) is a commitment; a planned one
  -- grants nothing yet. Each dated visit and shift is checked again when it is started or scheduled.
  if v_user is not null then
    perform ogevia.lock_caregiver(v_rec.id);
    perform ogevia.assert_ready_for_assignment(p_organization_id, v_rec.id, p_service_id, greatest(p_effective_start, v_today));
  else
    -- 0170 (E1) and 0174 (D2): a PLANNED assignment becomes a working one when the caregiver becomes Ready, without passing here again, so the
    -- service approval and verified CPR/TB are required now. Nothing else is judged for a planned assignment.
    perform ogevia.lock_caregiver(v_rec.id);
    select o.timezone into v_tz from ogevia.organizations o where o.id = p_organization_id;
    select string_agg(c.message, ' ' order by c.check_name), string_agg(c.check_name || ':' || c.code, ',' order by c.check_name)
      into v_blocks, v_codes
      from ogevia.readiness_checks(p_organization_id, v_rec.id, p_service_id,
             greatest(p_effective_start, v_today)::timestamp at time zone v_tz, (greatest(p_effective_start, v_today) + 1)::timestamp at time zone v_tz, 'assignment') c
     where c.status = 'blocked' and c.enforced and c.check_name in ('service', 'cpr', 'tb');
    if v_blocks is not null then raise exception '%', v_blocks using errcode = 'OGR30', detail = v_codes; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'assignment-record', p_organization_id, v_rec.id, p_client_id, p_service_id), 0));
  if exists (
    select 1 from ogevia.caregiver_assignments a
    where a.organization_id = p_organization_id
      and (a.caregiver_record_id = v_rec.id or (a.caregiver_record_id is null and v_rec.linked_user_id is not null and a.caregiver_user_id = v_rec.linked_user_id))
      and a.client_id = p_client_id and a.service_id = p_service_id and a.is_active
      and daterange(a.effective_start, a.effective_end, '[]') && daterange(p_effective_start, p_effective_end, '[]')) then
    raise exception 'This caregiver is already assigned to this client and service for these dates' using errcode = 'OGC09';
  end if;
  insert into ogevia.caregiver_assignments (id, organization_id, caregiver_user_id, caregiver_record_id, client_id, service_id, effective_start, effective_end)
  values (v_id, p_organization_id, v_user, v_rec.id, p_client_id, p_service_id, p_effective_start, p_effective_end);
  v_covered := ogevia.authorization_covers(p_organization_id, p_client_id, p_service_id, greatest(p_effective_start, v_today), p_effective_end);
  perform ogevia.write_audit(p_organization_id, 'assignment.created', 'caregiver_assignments', v_id, null,
    jsonb_build_object('caregiver_record_id', p_caregiver_record_id, 'client_id', p_client_id, 'service_id', p_service_id,
                       'effective_start', p_effective_start, 'effective_end', p_effective_end, 'has_authorization', v_covered,
                       'grants_access', v_user is not null), null);
  perform ogevia.idempotency_finish('create_assignment', p_idempotency_key, p_organization_id, v_fp,
    jsonb_build_object('assignment_id', v_id, 'has_authorization', v_covered, 'grants_access', v_user is not null));
  return query select v_id, v_covered, v_user is not null;
end;
$$;

revoke all on function ogevia.never_overridable(text, text), ogevia.shift_override_active(uuid, text, text, uuid, timestamptz, timestamptz) from public;
