-- Rollback of 0163. Fails if override decisions exist that you want to keep: export them first.

CREATE OR REPLACE FUNCTION ogevia.readiness_checks(p_organization_id uuid, p_caregiver_record_id uuid, p_service_id uuid, p_starts timestamp with time zone, p_ends timestamp with time zone, p_context text DEFAULT 'shift'::text, p_exclude_shift uuid DEFAULT NULL::uuid, p_client_id uuid DEFAULT NULL::uuid, p_with_conflict boolean DEFAULT false)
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
  if v_bg = 'approved' then
    return query select 'background'::text, 'ok'::text, null::text, null::text, ogevia.readiness_enforced(p_organization_id, 'background', p_context);
  else
    return query select 'background'::text, 'blocked'::text, 'background_' || v_bg, ogevia.readiness_message('background', 'background_' || v_bg),
                        ogevia.readiness_enforced(p_organization_id, 'background', p_context);
  end if;

  if p_service_id is null then
    return query select 'service'::text, 'not_checked'::text, null::text, null::text, false;
  else
    v_st := ogevia.service_approval_status(p_organization_id, p_caregiver_record_id, p_service_id, p_starts, p_ends);
    return query select 'service'::text, case when v_st = 'approved' then 'ok' else 'blocked' end,
                        case when v_st = 'approved' then null else 'service_' || v_st end,
                        case when v_st = 'approved' then null else ogevia.readiness_message('service', 'service_' || v_st) end,
                        ogevia.readiness_enforced(p_organization_id, 'service', p_context);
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
    if d.status in ('missing', 'awaiting_review', 'rejected', 'expired', 'expiry_missing', 'expires_during') then
      v_rov := ogevia.readiness_override_for(p_organization_id, p_caregiver_record_id, d.requirement, d.status, d.document_id, d.version_id, d.valid_until);
      if v_rov is not null then
        return query select d.requirement, 'overridden'::text, d.status, (ogevia.readiness_issue_label(d.status) || ': approved by an administrator')::text, false;
        continue;
      end if;
    end if;
    if d.status in ('missing', 'awaiting_review') then
      select * into g from ogevia.compliance_grace_for(p_organization_id, p_caregiver_record_id, now(), d.requirement);
      if g.in_grace then
        return query select d.requirement, 'pending'::text, d.status,
                            ogevia.readiness_message(d.requirement, d.status) || ' Due ' || to_char(g.due_date, 'YYYY-MM-DD') || '.',
                            ogevia.readiness_enforced(p_organization_id, d.requirement, p_context);
        continue;
      end if;
    end if;
    return query select d.requirement, case when d.status = 'ok' then 'ok' else 'blocked' end,
                        case when d.status = 'ok' then null else d.status end,
                        case when d.status = 'ok' then null else ogevia.readiness_message(d.requirement, d.status) end,
                        ogevia.readiness_enforced(p_organization_id, d.requirement, p_context);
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
      return query select 'conflict'::text, 'blocked'::text, 'already_booked'::text, ogevia.readiness_message('conflict', null), true;
    else
      return query select 'conflict'::text, 'ok'::text, null::text, null::text, true;
    end if;
  end if;

  if p_client_id is not null then
    for i in select * from ogevia.client_requirement_issues(p_organization_id, p_client_id, p_caregiver_record_id) loop
      return query select 'client'::text, 'blocked'::text, i.code, coalesce(i.message, ogevia.readiness_message('client', null)),
                          ogevia.readiness_enforced(p_organization_id, 'client', p_context);
    end loop;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION ogevia.effective_hour_limit(p_organization_id uuid, p_caregiver_record_id uuid)
 RETURNS ogevia.caregiver_hour_limits
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
declare
  r ogevia.caregiver_hour_limits%rowtype;
  pol record;
begin
  select l.* into r from ogevia.caregiver_hour_limits l
  where l.organization_id = p_organization_id and (l.caregiver_record_id = p_caregiver_record_id or l.caregiver_record_id is null)
  order by (l.caregiver_record_id is null)
  limit 1;
  select * into pol from ogevia.work_hour_policy(p_organization_id);
  if pol.version is null then return r; end if;
  -- the agency's fixed policy: the stricter of it and any manager-set limit, always blocking
  r.id := coalesce(r.id, '00000000-0000-4000-8000-000000000060'::uuid);
  r.organization_id := p_organization_id;
  r.max_daily_minutes := least(coalesce(r.max_daily_minutes, pol.max_daily_minutes), pol.max_daily_minutes);
  r.max_weekly_minutes := least(coalesce(r.max_weekly_minutes, pol.max_weekly_minutes), pol.max_weekly_minutes);
  r.mode := 'block';
  return r;
end;
$function$;

CREATE OR REPLACE FUNCTION ogevia.work_hour_policy(p_organization_id uuid)
 RETURNS TABLE(max_daily_minutes integer, max_weekly_minutes integer, version integer, basis text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
  select p.max_daily_minutes, p.max_weekly_minutes, p.version, p.basis
  from ogevia.agency_work_hour_policies p
  join ogevia.organizations o on o.slug = p.organization_slug
  where o.id = p_organization_id and p.effective_from <= now()
  order by p.version desc
  limit 1;
$function$;

CREATE OR REPLACE FUNCTION ogevia_api.verify_background_check(p_organization_id uuid, p_caregiver_record_id uuid, p_result text, p_evidence_note text, p_idempotency_key uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
declare
  v_actor uuid := ogevia.require_actor();
  v_note text := btrim(coalesce(p_evidence_note, ''));
  v_fp text := concat_ws('|', p_organization_id, p_caregiver_record_id, p_result, v_note);
  v_prior jsonb;
  v_rec ogevia.caregiver_records%rowtype;
  v_old ogevia.caregiver_background_checks%rowtype;
  v_out jsonb;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'caregivers.compliance.manage') then
    raise exception 'Only an administrator can verify background-check clearance' using errcode = 'OGA03';
  end if;
  v_prior := ogevia.idempotency_begin('verify_background_check', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then return v_prior; end if;
  if p_result is null or p_result not in ('approved', 'not_approved') then
    raise exception 'Choose Approved or Not approved' using errcode = 'OGV22';
  end if;
  if length(v_note) < 3 or length(v_note) > 500 then
    raise exception 'Enter where the clearance was confirmed (3 to 500 characters, no details of the report)' using errcode = 'OGV22';
  end if;
  perform ogevia.lock_caregiver(p_caregiver_record_id);
  select * into v_rec from ogevia.caregiver_records r
  where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null for update;
  if v_rec.id is null then raise exception 'Care Team member not found' using errcode = 'OGN04'; end if;
  if v_rec.linked_user_id is not null and v_rec.linked_user_id = v_actor then
    raise exception 'You cannot verify your own background check' using errcode = 'OGA03';
  end if;
  select * into v_old from ogevia.caregiver_background_checks b where b.caregiver_record_id = v_rec.id for update;
  insert into ogevia.caregiver_background_checks (caregiver_record_id, organization_id, status, result, evidence_note, verified_by, verified_at, updated_by)
  values (v_rec.id, p_organization_id, 'completed', p_result, v_note, v_actor, now(), v_actor)
  on conflict (caregiver_record_id) do update
    set status = 'completed', result = excluded.result, evidence_note = excluded.evidence_note,
        verified_by = excluded.verified_by, verified_at = excluded.verified_at, updated_by = excluded.updated_by, updated_at = now();
  perform ogevia.write_audit(p_organization_id, 'caregiver.background_verified', 'caregiver_background_checks', v_rec.id,
    jsonb_build_object('status', v_old.status, 'result', v_old.result, 'verified_at', v_old.verified_at, 'verified_by', v_old.verified_by),
    jsonb_build_object('status', 'completed', 'result', p_result), v_note);
  perform ogevia.compliance_evaluate(p_organization_id, v_rec.id, v_actor);
  v_out := ogevia.compliance_snapshot(p_organization_id, v_rec.id);
  perform ogevia.idempotency_finish('verify_background_check', p_idempotency_key, p_organization_id, v_fp, v_out);
  return v_out;
end;
$function$;

drop function ogevia.readiness_enforced(uuid, text, text, uuid);
drop function ogevia_api.list_worker_requirement_gaps(uuid), ogevia_api.flag_clearance_documentation_pending(uuid, uuid, text, text), ogevia_api.list_worker_requirement_rules(uuid), ogevia_api.set_worker_requirement_rule(uuid, text, text, text, uuid, text, text),
  ogevia_api.set_work_hour_policy(uuid, text, integer, integer, text), ogevia_api.list_override_delegations(uuid), ogevia_api.set_override_delegation(uuid, text, text, boolean, text), ogevia_api.my_override_families(uuid),
  ogevia_api.list_operational_overrides(uuid, text, uuid), ogevia_api.revoke_operational_override(uuid, text), ogevia_api.record_operational_override(uuid, text, text, text, uuid, jsonb, text, timestamptz, uuid);
drop table ogevia.worker_clearance_documentation_flags; drop function ogevia.worker_clearance_documentation_flags_guard();
drop table ogevia.worker_requirement_rules; drop function ogevia.worker_requirement_rules_guard();
drop function ogevia.work_hour_policy_mode(uuid); drop table ogevia.organization_work_hour_policies;
drop function ogevia.override_active(uuid, text, text, text, uuid);
drop table ogevia.operational_override_decisions; drop function ogevia.operational_override_decisions_guard();
drop function ogevia.can_override(uuid, text);
drop table ogevia.override_delegations; drop function ogevia.override_delegations_guard();
delete from ogevia.role_permissions where permission_key = 'overrides.manage'; delete from ogevia.permissions where key = 'overrides.manage';
