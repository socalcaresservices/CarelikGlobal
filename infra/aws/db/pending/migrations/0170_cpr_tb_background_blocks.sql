-- 0170: background-check, CPR/TB and service-approval blocks (owner decisions 2026-12-27; requirements D2, D3, D4, D8, D10, D1, E1).
-- E1: a caregiver not approved for a service is never newly assigned to it, with or without the enforcement and Service checks switches.
-- Adds one table and one permission and replaces functions. It deletes and rewrites NO data.
-- Visit start (D7, owner decision 2026-12-27): only an inactive profile or a background check that is not approved refuses a new live visit.
-- Standing assignments: only the service-approval rule (E1) is added; their other checks are unchanged. Existing rows are never changed.
-- Deploy packages/shared (new permission key) BEFORE applying. The Owner reviews the D9 list BEFORE this reaches production.

insert into ogevia.permissions (key, description) values
  ('caregivers.compliance.extend', 'Extend a CPR or TB date and record that a document was received');
insert into ogevia.role_permissions (role, permission_key) values
  ('organization_owner', 'caregivers.compliance.extend'),
  ('organization_admin', 'caregivers.compliance.extend'),
  ('manager', 'caregivers.compliance.extend');

-- D10: a CPR or TB document came in but is not uploaded yet. Append-only; it verifies nothing.
create table ogevia.caregiver_document_receipts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  caregiver_record_id uuid not null references ogevia.caregiver_records(id),
  requirement text not null check (requirement in ('cpr', 'tb')),
  received_by uuid not null references ogevia.app_users(id),
  received_at timestamptz not null default now(),
  note text check (note is null or length(note) <= 500)
);
create index caregiver_document_receipts_idx on ogevia.caregiver_document_receipts (caregiver_record_id, requirement, received_at desc);
alter table ogevia.caregiver_document_receipts enable row level security;
create policy readonly_select on ogevia.caregiver_document_receipts for select to ogevia_readonly using (true);
grant select on ogevia.caregiver_document_receipts to ogevia_readonly;
create function ogevia.caregiver_document_receipts_guard() returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
begin raise exception 'Received-document history cannot be changed or deleted' using errcode = 'OGC09'; end $$;
create trigger caregiver_document_receipts_guard before update or delete on ogevia.caregiver_document_receipts
  for each row execute function ogevia.caregiver_document_receipts_guard();

-- An agency's explicit "not required" rule for CPR or TB still applies. Nothing turns the background check off.
create function ogevia.cpr_tb_applies(p_organization_id uuid, p_requirement text, p_service_id uuid) returns boolean
language sql stable set search_path = ogevia, pg_temp as $$
  select coalesce((select r.enforcement from ogevia.worker_requirement_rules r
    where r.organization_id = p_organization_id and r.requirement = p_requirement and r.superseded_at is null and (r.service_id = p_service_id or r.service_id is null)
    order by (r.service_id is null) limit 1), '') <> 'not_required';
$$;

-- Where a CPR/TB issue stands on p_on: 'extended' (the Owner's extension, date not passed; the only one that lifts the block), 'awaiting_review' (the newest upload) or
-- 'received' (marked, and no upload since). Received and uploaded-but-unreviewed are NOT verified, so they still block (owner decision 2026-12-28).
create function ogevia.cpr_tb_waiver(p_organization_id uuid, p_caregiver_record_id uuid, p_requirement text, p_on date) returns text
language sql stable set search_path = ogevia, pg_temp as $$
  with versions as (
    select v.review_status, v.uploaded_at, v.version_number
    from ogevia.document_types t
    join ogevia.staff_documents d on d.document_type_id = t.id and d.organization_id = t.organization_id and d.closed_at is null
    join ogevia.document_versions v on v.document_id = d.id
    where t.organization_id = p_organization_id and t.work_requirement = p_requirement and t.is_active and d.caregiver_record_id = p_caregiver_record_id
  )
  select case
    when exists (select 1 from ogevia.caregiver_cpr_tb_extensions e
                  where e.organization_id = p_organization_id and e.caregiver_record_id = p_caregiver_record_id and e.requirement = p_requirement
                    and e.new_due_date >= p_on
                    and exists (select 1 from ogevia.organization_memberships m
                                 where m.organization_id = e.organization_id and m.user_id = e.extended_by and m.role = 'organization_owner')) then 'extended'
    when (select x.review_status from versions x order by x.version_number desc limit 1) = 'awaiting_review' then 'awaiting_review'
    when exists (select 1 from ogevia.caregiver_document_receipts r
                  where r.organization_id = p_organization_id and r.caregiver_record_id = p_caregiver_record_id and r.requirement = p_requirement
                    and not exists (select 1 from versions x where x.uploaded_at > r.received_at)) then 'received'
  end;
$$;

create function ogevia.cpr_tb_waiver_message(p_requirement text, p_waiver text) returns text language sql immutable set search_path = ogevia, pg_temp as $$
  select upper(p_requirement) || case p_waiver when 'received' then ': received, upload needed' when 'extended' then ': extended' else ': needs verification' end;
$$;

-- Backstop for any path that writes a shift without running the readiness gate.
create function ogevia.assert_shift_hard_rules(p_organization_id uuid, p_caregiver_record_id uuid, p_service_id uuid, p_starts timestamptz, p_ends timestamptz)
returns void language plpgsql volatile set search_path = ogevia, pg_temp as $$
declare v_msgs text; v_codes text; v_compliance boolean;
begin
  perform ogevia.lock_caregiver(p_caregiver_record_id);
  select string_agg(c.message, ' ' order by c.check_name), string_agg(c.check_name || ':' || c.code, ',' order by c.check_name), bool_or(c.check_name <> 'service')
    into v_msgs, v_codes, v_compliance
    from ogevia.readiness_checks(p_organization_id, p_caregiver_record_id, p_service_id, p_starts, p_ends, 'shift') c
   where c.status = 'blocked' and c.enforced and c.check_name in ('service', 'background', 'cpr', 'tb');
  if v_msgs is not null then
    raise exception '%', case when v_compliance then 'Compliance hold. ' else '' end || v_msgs using errcode = 'OGR30', detail = v_codes;
  end if;
end $$;
revoke all on function ogevia.cpr_tb_applies(uuid, text, uuid), ogevia.cpr_tb_waiver(uuid, uuid, text, date), ogevia.cpr_tb_waiver_message(text, text),
  ogevia.assert_shift_hard_rules(uuid, uuid, uuid, timestamptz, timestamptz) from public;

create function ogevia_api.mark_cpr_tb_received(p_organization_id uuid, p_caregiver_record_id uuid, p_requirement text, p_note text default null, p_idempotency_key uuid default null)
returns jsonb language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_fp text := concat_ws('|', p_organization_id, p_caregiver_record_id, p_requirement, v_note);
  v_prior jsonb; v_id uuid; v_status text; v_out jsonb;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'caregivers.compliance.extend') then
    raise exception 'Only an Owner, Administrator or Manager can mark a document received' using errcode = 'OGA03';
  end if;
  v_prior := ogevia.idempotency_begin('mark_cpr_tb_received', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then return v_prior; end if;
  if p_requirement is null or p_requirement not in ('cpr', 'tb') then raise exception 'Choose CPR or TB' using errcode = 'OGV22'; end if;
  if length(coalesce(v_note, '')) > 500 then raise exception 'The note is too long' using errcode = 'OGV22'; end if;
  perform ogevia.lock_caregiver(p_caregiver_record_id);
  perform 1 from ogevia.caregiver_records r where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null;
  if not found then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  select c.status into v_status from ogevia.document_requirement_check(p_organization_id, p_caregiver_record_id, p_requirement, null, null) c;
  if v_status = 'ok' then raise exception 'This requirement is already verified' using errcode = 'OGC09'; end if;
  insert into ogevia.caregiver_document_receipts (organization_id, caregiver_record_id, requirement, received_by, note)
    values (p_organization_id, p_caregiver_record_id, p_requirement, v_actor, v_note) returning id into v_id;
  perform ogevia.write_audit(p_organization_id, 'caregiver.document_marked_received', 'caregiver_records', p_caregiver_record_id, null,
    jsonb_build_object('requirement', p_requirement, 'receipt_id', v_id), v_note);
  perform ogevia.compliance_evaluate(p_organization_id, p_caregiver_record_id, v_actor);
  v_out := jsonb_build_object('receiptId', v_id);
  perform ogevia.idempotency_finish('mark_cpr_tb_received', p_idempotency_key, p_organization_id, v_fp, v_out);
  return v_out;
end $$;

revoke all on function ogevia_api.mark_cpr_tb_received(uuid, uuid, text, text, uuid) from public;
grant execute on function ogevia_api.mark_cpr_tb_received(uuid, uuid, text, text, uuid) to ogevia_app;

create or replace function ogevia.readiness_checks(p_organization_id uuid, p_caregiver_record_id uuid, p_service_id uuid, p_starts timestamp with time zone, p_ends timestamp with time zone, p_context text DEFAULT 'shift'::text, p_exclude_shift uuid DEFAULT NULL::uuid, p_client_id uuid DEFAULT NULL::uuid, p_with_conflict boolean DEFAULT false)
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
  -- 0170: work being SCHEDULED. Visit start and standing assignments keep their earlier behaviour.
  v_scheduling boolean := p_context in ('shift', 'care_request', 'reschedule', 'series');
  v_waiver text;
  v_on date;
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
    if d.status in ('missing', 'awaiting_review', 'rejected', 'expired', 'expiry_missing', 'expires_during') then
      v_rov := ogevia.readiness_override_for(p_organization_id, p_caregiver_record_id, d.requirement, d.status, d.document_id, d.version_id, d.valid_until);
      if v_rov is not null then
        return query select d.requirement, 'overridden'::text, d.status, (ogevia.readiness_issue_label(d.status) || ': approved by an administrator')::text, false;
        continue;
      end if;
    end if;
    -- 0170 (D2): for scheduling, CPR/TB that is missing, rejected, expired or not yet verified blocks from the first day, without the enforcement switch.
    if v_scheduling and d.status in ('missing', 'awaiting_review', 'rejected', 'expired', 'expires_during') then
      v_on := ogevia.organization_local_date(p_organization_id, coalesce(p_starts, now()));
      v_waiver := ogevia.cpr_tb_waiver(p_organization_id, p_caregiver_record_id, d.requirement, v_on);
      if v_waiver = 'extended' then
        return query select d.requirement, 'pending'::text, d.status, ogevia.cpr_tb_waiver_message(d.requirement, v_waiver), false;
      else
        return query select d.requirement, 'blocked'::text, d.status,
                            case when v_waiver is null then ogevia.readiness_message(d.requirement, d.status) else ogevia.cpr_tb_waiver_message(d.requirement, v_waiver) end,
                            ogevia.cpr_tb_applies(p_organization_id, d.requirement, p_service_id);
      end if;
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
        elsif ogevia.override_active(p_organization_id, 'hours', 'hours_limit', 'caregiver', p_caregiver_record_id) then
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
                          ogevia.readiness_enforced(p_organization_id, 'client', p_context) and not ogevia.override_active(p_organization_id, 'client_requirement', 'client_requirement', 'client_service', p_client_id);
    end loop;
  end if;
end;
$function$;

create or replace function ogevia.compliance_blockers(p_organization_id uuid, p_caregiver_record_id uuid, p_as_of timestamptz default now())
returns table (requirement text, code text, message text, blocking boolean, due_date date)
language plpgsql
stable
set search_path = ogevia, pg_temp
as $$
declare
  g record;
  c record;
  r text;
  v_bg text;
  v_base text;
  v_days text := ogevia.compliance_grace_days(p_organization_id)::text || '-day';
  v_rov uuid;
  v_waiver text;
  v_applies boolean;
begin
  v_bg := ogevia.background_clearance_state(p_organization_id, p_caregiver_record_id);
  if v_bg <> 'approved' then
    return query select 'background'::text, 'background_' || v_bg, ogevia.readiness_message('background', 'background_' || v_bg), true, null::date;
  end if;
  for r in select x from unnest(array['cpr', 'tb']) as x loop
    select * into c from ogevia.document_requirement_check(p_organization_id, p_caregiver_record_id, r, null, null);
    select * into g from ogevia.compliance_grace_for(p_organization_id, p_caregiver_record_id, p_as_of, r);
    if c.status = 'ok' then continue; end if;
    -- 0123: an admin override of this exact issue keeps it OUT of the automatic compliance hold, and keeps it visible as a non-blocking row (reports and the follow-up queue still see it).
    if c.status in ('missing', 'awaiting_review', 'rejected', 'expired', 'expiry_missing', 'expires_during') then
      v_rov := ogevia.readiness_override_for(p_organization_id, p_caregiver_record_id, r, c.status, c.document_id, c.version_id, c.valid_until);
      if v_rov is not null then
        return query select r, 'overridden_' || c.status, (ogevia.readiness_issue_label(c.status) || ': approved by an administrator')::text, false, null::date;
        continue;
      end if;
    end if;
    -- 0170: the hold answers the same question as scheduling (D1).
    if c.status in ('missing', 'awaiting_review', 'rejected', 'expired', 'expires_during') then
      v_waiver := ogevia.cpr_tb_waiver(p_organization_id, p_caregiver_record_id, r, ogevia.organization_local_date(p_organization_id, p_as_of));
      v_applies := ogevia.cpr_tb_applies(p_organization_id, r, null);
      if v_waiver = 'extended' then
        return query select r, c.status || '_extended', ogevia.cpr_tb_waiver_message(r, v_waiver), false, g.due_date;
        continue;
      elsif v_waiver is not null or c.status = 'awaiting_review' then
        return query select r, c.status || case v_waiver when 'received' then '_received' else '_pending' end,
                            ogevia.cpr_tb_waiver_message(r, coalesce(v_waiver, 'awaiting_review')), v_applies, g.due_date;
        continue;
      end if;
    end if;
    v_applies := ogevia.cpr_tb_applies(p_organization_id, r, null);
    if c.status = 'missing' and g.in_grace then
      return query select r, c.status, ogevia.readiness_message(r, c.status), v_applies, g.due_date;
    elsif c.status in ('missing', 'awaiting_review') then
      v_base := ogevia.readiness_message(r, c.status);
      if g.in_grace then
        return query select r, c.status || '_pending', v_base || ' Due ' || to_char(g.due_date, 'YYYY-MM-DD') || '.', false, g.due_date;
      elsif g.hire_date is null then
        return query select r, c.status || '_no_hire_date',
          v_base || ' Hire date is not recorded, so the ' || v_days || ' period cannot be applied.', true, null::date;
      elsif g.sticky then
        return query select r, c.status || '_after_deadline',
          v_base || ' A compliance hold is open for this caregiver. It is released only when this requirement is verified; entering or changing the hire date does not release it.', true, g.due_date;
      else
        return query select r, c.status || '_after_deadline',
          v_base || ' The ' || v_days || ' period ended ' || to_char(g.due_date, 'YYYY-MM-DD') || '.', true, g.due_date;
      end if;
    elsif c.status = 'type_not_set' and ogevia.caregiver_has_work_approval(p_organization_id, p_caregiver_record_id) then
      -- 0122: an unset document TYPE does not open a compliance hold for a caregiver with a recorded work approval; it is reported as a non-blocking setup gap.
      return query select r, c.status, 'Document type not set up'::text, false, null::date;
    else
      -- rejected, expired, expires_during, expiry_missing, policy_not_set: unchanged strict behaviour (type_not_set too, when there is no recorded work approval)
      return query select r, c.status, ogevia.readiness_message(r, c.status), true, null::date;
    end if;
  end loop;
end;
$$;

create or replace function ogevia.compliance_evaluate(p_organization_id uuid, p_caregiver_record_id uuid, p_actor uuid default null, p_now timestamptz default now())
returns text
language plpgsql
volatile
set search_path = ogevia, pg_temp
as $$
declare
  v_rec ogevia.caregiver_records%rowtype;
  v_hold ogevia.caregiver_compliance_holds%rowtype;
  v_reasons jsonb;
  v_closed boolean;
  v_impact jsonb;
begin
  -- 0170 (D1, D3): holds are evaluated whether or not the agency's enforcement switch is on.
  perform ogevia.lock_caregiver(p_caregiver_record_id);
  select * into v_rec from ogevia.caregiver_records r
  where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null;
  if v_rec.id is null or v_rec.status not in ('ready', 'active') then return 'not_applicable'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('requirement', b.requirement, 'code', b.code, 'message', b.message, 'dueDate', b.due_date)
                            order by b.requirement), '[]'::jsonb),
         coalesce(bool_or(b.code like '%\_after\_deadline' or b.code like '%\_no\_hire\_date'), false)
    into v_reasons, v_closed
  from ogevia.compliance_blockers(p_organization_id, p_caregiver_record_id, p_now) b where b.blocking;

  select * into v_hold from ogevia.caregiver_compliance_holds h where h.caregiver_record_id = p_caregiver_record_id and h.released_at is null for update;

  if jsonb_array_length(v_reasons) > 0 then
    if v_hold.id is null then
      insert into ogevia.caregiver_compliance_holds (organization_id, caregiver_record_id, reasons, grace_closed, opened_at, opened_by)
      values (p_organization_id, p_caregiver_record_id, v_reasons, v_closed, p_now, p_actor)
      returning * into v_hold;
      v_impact := ogevia.compliance_flag_impact(p_organization_id, p_caregiver_record_id, v_hold.id, v_reasons, p_actor);
      perform ogevia.write_audit(p_organization_id, 'caregiver.compliance_hold_opened', 'caregiver_compliance_holds', v_hold.id, null,
        jsonb_build_object('caregiver_record_id', p_caregiver_record_id, 'reasons', v_reasons, 'automatic', p_actor is null) || v_impact, null);
      return 'opened';
    end if;
    -- A hold that was opened because the period ended, OR because no hire date was recorded, stays that way: a later hire date does not release it. It is
    -- released only when every blocking requirement is VERIFIED (0064; the owner's rule: eligibility returns only after an authorized verification).
    update ogevia.caregiver_compliance_holds h
       set reasons = v_reasons, grace_closed = h.grace_closed or v_closed, updated_at = now()
     where h.id = v_hold.id and (h.reasons is distinct from v_reasons or (v_closed and not h.grace_closed));
    if found then
      perform ogevia.write_audit(p_organization_id, 'caregiver.compliance_hold_updated', 'caregiver_compliance_holds', v_hold.id,
        jsonb_build_object('reasons', v_hold.reasons), jsonb_build_object('reasons', v_reasons), null);
    end if;
    perform ogevia.compliance_flag_impact(p_organization_id, p_caregiver_record_id, v_hold.id, v_reasons, p_actor);
    return 'updated';
  end if;

  if v_hold.id is not null then
    update ogevia.caregiver_compliance_holds h
       set released_at = p_now, released_by = p_actor, updated_at = now(),
           release_note = 'Every blocking requirement is resolved. Shifts that were cancelled or reassigned while the hold was open were not restored.'
     where h.id = v_hold.id;
    update ogevia.shift_readiness_flags f
       set resolved_at = now(), resolved_by = p_actor,
           resolution = 'Compliance hold released: every blocking requirement is resolved. This shift was not changed.'
     where f.caregiver_record_id = p_caregiver_record_id and f.kind = 'compliance' and f.resolved_at is null;
    update ogevia.assignment_readiness_flags f
       set resolved_at = now(), resolved_by = p_actor,
           resolution = 'Compliance hold released: every blocking requirement is resolved.'
     where f.caregiver_record_id = p_caregiver_record_id and f.kind = 'compliance' and f.resolved_at is null;
    perform ogevia.write_audit(p_organization_id, 'caregiver.compliance_hold_released', 'caregiver_compliance_holds', v_hold.id,
      jsonb_build_object('reasons', v_hold.reasons), jsonb_build_object('caregiver_record_id', p_caregiver_record_id, 'automatic', p_actor is null), null);
    return 'released';
  end if;
  return 'none';
end;
$$;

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
        perform ogevia.assert_shift_hard_rules(new.organization_id, v_rec, new.service_id, new.starts_at, new.ends_at);
      end if;
    else
      perform ogevia.assert_compliance_for_commit(new.organization_id, v_rec);
    end if;
  end if;
  return new;
end;
$$;

-- Separate authorizations the Owner can give an Administrator or a Manager (never a Scheduler or Coordinator).
alter table ogevia.override_delegations drop constraint override_delegations_family_check;
alter table ogevia.override_delegations add constraint override_delegations_family_check check (family in ('schedule', 'hours', 'authorization_shortfall', 'client_requirement', 'concurrent_care', 'worker_documentation', 'background_check', 'cpr_tb_extension'));

create function ogevia.owner_authorized(p_organization_id uuid, p_family text) returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select exists (select 1 from ogevia.organization_memberships m join ogevia.override_delegations d
                   on d.organization_id = m.organization_id and d.family = p_family and d.revoked_at is null
                  and d.role in (m.role, m.caregiver_office_role) and d.role in ('organization_admin', 'manager')
                  where m.organization_id = p_organization_id and m.user_id = ogevia.current_user_id() and m.status = 'active');
$$;
revoke all on function ogevia.owner_authorized(uuid, text) from public;

create or replace function ogevia_api.set_override_delegation(p_organization_id uuid, p_family text, p_role text, p_enabled boolean, p_reason text) returns void language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor();
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'overrides.manage') then raise exception 'Only the Owner can delegate override decisions' using errcode = 'OGA03'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 or length(btrim(p_reason)) > 1000 then raise exception 'Enter the reason' using errcode = 'OGV22'; end if;
  if p_family is null or p_family not in ('schedule', 'hours', 'authorization_shortfall', 'client_requirement', 'concurrent_care', 'worker_documentation', 'background_check', 'cpr_tb_extension') then raise exception 'Choose a decision area' using errcode = 'OGV22'; end if;
  if p_role is null or p_role not in ('organization_admin', 'manager', 'scheduler', 'coordinator') then raise exception 'Choose a role' using errcode = 'OGV22'; end if;
  if p_family in ('background_check', 'cpr_tb_extension') and p_role not in ('organization_admin', 'manager') then
    raise exception 'Only an Administrator or a Manager can be authorized for this' using errcode = 'OGV22';
  end if;
  if p_enabled and p_family not in ('background_check', 'cpr_tb_extension') then
    raise exception 'Only the Owner can make scheduling overrides' using errcode = 'OGV22';
  end if;
  if p_enabled then
    insert into ogevia.override_delegations (organization_id, family, role, granted_by, reason) values (p_organization_id, p_family, p_role::ogevia.system_role, v_actor, btrim(p_reason)) on conflict do nothing;
  else
    update ogevia.override_delegations set revoked_at = now(), revoked_by = v_actor where organization_id = p_organization_id and family = p_family and role = p_role::ogevia.system_role and revoked_at is null;
  end if;
  perform ogevia.write_audit(p_organization_id, case when p_enabled then 'override.delegated' else 'override.delegation_removed' end, 'override_delegations', p_organization_id, null, jsonb_build_object('family', p_family, 'role', p_role), btrim(p_reason));
end $$;

create or replace function ogevia_api.extend_cpr_tb_due_date(
  p_organization_id uuid, p_caregiver_record_id uuid, p_requirement text, p_new_due_date date, p_reason text, p_idempotency_key uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ogevia, pg_temp
as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_fp text := concat_ws('|', p_organization_id, p_caregiver_record_id, p_requirement, p_new_due_date, v_reason);
  v_prior jsonb;
  v_rec ogevia.caregiver_records%rowtype;
  g record;
  v_doc text;
  v_out jsonb;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'caregivers.compliance.extend') then
    raise exception 'Only an Owner, Administrator or Manager can extend a CPR or TB date' using errcode = 'OGA03';
  end if;
  if not (ogevia.has_permission(p_organization_id, 'caregivers.compliance.manage')
          or exists (select 1 from ogevia.organization_memberships m where m.organization_id = p_organization_id and m.user_id = v_actor and m.status = 'active'
                      and 'organization_admin' in (m.role, m.caregiver_office_role))
          or ogevia.owner_authorized(p_organization_id, 'cpr_tb_extension')) then
    raise exception 'A Manager needs the Owner''s authorization to extend a CPR or TB date' using errcode = 'OGA03';
  end if;
  v_prior := ogevia.idempotency_begin('extend_cpr_tb_due_date', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then return v_prior; end if;
  if p_requirement is null or p_requirement not in ('cpr', 'tb') then raise exception 'Choose CPR or TB' using errcode = 'OGV22'; end if;
  if length(v_reason) not between 3 and 500 then raise exception 'Enter a reason for the extension' using errcode = 'OGV22'; end if;
  perform ogevia.lock_caregiver(p_caregiver_record_id);
  select * into v_rec from ogevia.caregiver_records r
  where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null for update;
  if v_rec.id is null then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  if v_rec.hire_date is null then raise exception 'Record the hire date before extending a due date' using errcode = 'OGC09'; end if;
  select c.status into v_doc from ogevia.document_requirement_check(p_organization_id, v_rec.id, p_requirement, null, null) c;
  if v_doc = 'ok' then raise exception 'This requirement is already verified' using errcode = 'OGC09'; end if;
  select * into g from ogevia.compliance_grace_for(p_organization_id, v_rec.id, now(), p_requirement);
  if p_new_due_date is null or p_new_due_date <= g.due_date then
    raise exception 'Choose a date after the current due date (%)', to_char(g.due_date, 'YYYY-MM-DD') using errcode = 'OGV22';
  end if;
  if p_new_due_date > ogevia.organization_local_date(p_organization_id, now()) + 365 then
    raise exception 'The new due date cannot be more than a year away' using errcode = 'OGV22';
  end if;
  insert into ogevia.caregiver_cpr_tb_extensions (organization_id, caregiver_record_id, requirement, old_due_date, new_due_date, reason, extended_by)
  values (p_organization_id, v_rec.id, p_requirement, g.due_date, p_new_due_date, v_reason, v_actor);
  perform ogevia.write_audit(p_organization_id, 'caregiver.cpr_tb_due_extended', 'caregiver_records', v_rec.id,
    jsonb_build_object('requirement', p_requirement, 'due_date', g.due_date), jsonb_build_object('requirement', p_requirement, 'due_date', p_new_due_date), v_reason);
  perform ogevia.compliance_evaluate(p_organization_id, v_rec.id, v_actor);
  v_out := ogevia.caregiver_readiness_summary(p_organization_id, v_rec.id);
  perform ogevia.idempotency_finish('extend_cpr_tb_due_date', p_idempotency_key, p_organization_id, v_fp, v_out);
  return v_out;
end;
$$;

create or replace function ogevia_api.set_worker_requirement_rule(p_organization_id uuid, p_requirement text, p_qualification_label text, p_jurisdiction text, p_service_id uuid, p_enforcement text, p_basis text) returns uuid language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); v_id uuid;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'overrides.manage') then raise exception 'Only the Owner can set worker requirements' using errcode = 'OGA03'; end if;
  if p_requirement is null or p_requirement not in ('background', 'cpr', 'tb', 'qualification') then raise exception 'Choose a requirement' using errcode = 'OGV22'; end if;
  if p_enforcement is null or p_enforcement not in ('required_by_law', 'agency_policy', 'not_required') then raise exception 'Choose how this requirement applies' using errcode = 'OGV22'; end if;
  if p_requirement = 'background' and p_enforcement = 'not_required' then raise exception 'A background check is always required' using errcode = 'OGV22'; end if;
  if p_basis is null or length(btrim(p_basis)) < 5 or length(btrim(p_basis)) > 1000 then raise exception 'Enter the regulatory or policy basis' using errcode = 'OGV22'; end if;
  if (p_requirement = 'qualification') <> (nullif(btrim(coalesce(p_qualification_label, '')), '') is not null) then raise exception 'Name the qualification (and only for a qualification)' using errcode = 'OGV22'; end if;
  if p_service_id is not null and not exists (select 1 from ogevia.services s where s.id = p_service_id and s.organization_id = p_organization_id) then raise exception 'Service not found' using errcode = 'OGN04'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ogevia.reqrule:' || p_organization_id::text, 0));
  update ogevia.worker_requirement_rules set superseded_at = now() where organization_id = p_organization_id and requirement = p_requirement and coalesce(qualification_label, '') = coalesce(nullif(btrim(coalesce(p_qualification_label, '')), ''), '')
     and service_id is not distinct from p_service_id and superseded_at is null;
  insert into ogevia.worker_requirement_rules (organization_id, requirement, qualification_label, jurisdiction, service_id, enforcement, regulatory_basis, set_by)
    values (p_organization_id, p_requirement, nullif(btrim(coalesce(p_qualification_label, '')), ''), nullif(btrim(coalesce(p_jurisdiction, '')), ''), p_service_id, p_enforcement, btrim(p_basis), v_actor) returning id into v_id;
  perform ogevia.write_audit(p_organization_id, 'worker_requirement.set', 'worker_requirement_rules', v_id, null, jsonb_build_object('requirement', p_requirement, 'enforcement', p_enforcement, 'service_id', p_service_id), btrim(p_basis));
  return v_id;
end $$;

alter table ogevia.visit_continuity_flags drop constraint visit_continuity_flags_kind_check;
alter table ogevia.visit_continuity_flags add constraint visit_continuity_flags_kind_check check (kind in ('availability', 'service_approval', 'client_requirement', 'caregiver_overlap', 'hours', 'previous_visit_unsigned', 'cpr', 'tb'));

create or replace function ogevia.assert_legal_ready_for_visit(p_organization_id uuid, p_caregiver_record_id uuid, p_service_id uuid, p_starts timestamptz, p_ends timestamptz, p_client_id uuid)
returns void language plpgsql stable set search_path = ogevia, pg_temp as $$
declare v_msgs text; v_codes text;
begin
  select string_agg(c.message, ' ' order by c.check_name), string_agg(c.check_name || ':' || c.code, ',' order by c.check_name) into v_msgs, v_codes
    from ogevia.readiness_checks(p_organization_id, p_caregiver_record_id, p_service_id, p_starts, p_ends, 'visit_start', null, p_client_id, false) c
   where c.status = 'blocked' and c.enforced and c.check_name in ('caregiver', 'background');
  if v_msgs is not null then raise exception '%', v_msgs using errcode = 'OGR30', detail = v_codes; end if;
end $$;

create or replace function ogevia.start_service_visit(p_organization_id uuid, p_client_id uuid, p_service_id uuid, p_task_categories text[] DEFAULT '{}'::text[], p_service_notes text DEFAULT NULL::text, p_idempotency_key uuid DEFAULT NULL::uuid, p_unscheduled_reason text DEFAULT NULL::text, p_required_shift uuid DEFAULT NULL::uuid)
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
    where v.caregiver_user_id = v_actor and v.status = 'draft'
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
    raise exception 'No active authorization covers this client and service' using errcode = 'OGC09', detail = 'authorization_missing';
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

  -- 0170 (D7): a scheduling block never stops a visit being recorded. The insert trigger new_live_visit_readiness_guard
  -- still refuses an inactive profile or a background check that is not approved; everything else is flagged for the office.
  if v_is_caregiver and v_record.id is not null then
    perform ogevia.lock_caregiver(v_record.id);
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

create or replace function ogevia.visit_continuity_flag_writer() returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
declare v_rec uuid; v_end timestamptz; c record; i record; v_kind text;
begin
  select r.id into v_rec from ogevia.caregiver_records r
   where r.organization_id = new.organization_id and r.deleted_at is null
     and (r.id = new.caregiver_record_id or (new.caregiver_record_id is null and r.linked_user_id = new.caregiver_user_id)) order by r.id limit 1;
  if v_rec is null then return new; end if;
  select s.ends_at into v_end from ogevia.shifts s where s.id = new.scheduled_shift_id and s.organization_id = new.organization_id;
  v_end := greatest(coalesce(v_end, new.time_in + interval '1 minute'), new.time_in + interval '1 minute');
  begin
    for c in select * from ogevia.readiness_checks(new.organization_id, v_rec, new.service_id, new.time_in, v_end, 'visit_start', null, new.client_id, false)
             where status = 'blocked' and enforced and check_name in ('service', 'availability', 'hours', 'client') loop
      v_kind := case c.check_name when 'service' then 'service_approval' when 'client' then 'client_requirement' else c.check_name end;
      insert into ogevia.visit_continuity_flags (organization_id, visit_id, caregiver_record_id, kind, detail)
        values (new.organization_id, new.id, v_rec, v_kind, coalesce(c.message, c.code, 'Needs review')) on conflict (visit_id, kind) do nothing;
    end loop;
    -- 0170: CPR/TB no longer stops the start; the office is told, using the same rule as scheduling.
    for c in select * from ogevia.readiness_checks(new.organization_id, v_rec, new.service_id, new.time_in, v_end, 'shift', null, new.client_id, false)
             where status = 'blocked' and enforced and check_name in ('cpr', 'tb') loop
      insert into ogevia.visit_continuity_flags (organization_id, visit_id, caregiver_record_id, kind, detail)
        values (new.organization_id, new.id, v_rec, c.check_name, coalesce(c.message, c.code, 'Needs review')) on conflict (visit_id, kind) do nothing;
    end loop;
    for i in select * from ogevia.client_requirement_issues(new.organization_id, new.client_id, v_rec) loop
      insert into ogevia.visit_continuity_flags (organization_id, visit_id, caregiver_record_id, kind, detail)
        values (new.organization_id, new.id, v_rec, 'client_requirement', coalesce(i.message, 'Client requirement not confirmed')) on conflict (visit_id, kind) do nothing;
    end loop;
    if exists (select 1 from ogevia.shifts s
                where s.organization_id = new.organization_id and s.id is distinct from new.scheduled_shift_id
                  and (s.caregiver_record_id = v_rec or s.caregiver_user_id = new.caregiver_user_id)
                  and s.status = 'scheduled' and not ogevia.shift_is_called_out(s.id) and s.starts_at < v_end and s.ends_at > new.time_in) then
      insert into ogevia.visit_continuity_flags (organization_id, visit_id, caregiver_record_id, kind, detail)
        values (new.organization_id, new.id, v_rec, 'caregiver_overlap', 'The caregiver has another scheduled shift at this time') on conflict (visit_id, kind) do nothing;
    end if;
    if exists (select 1 from ogevia.service_visits p where p.organization_id = new.organization_id and p.caregiver_user_id = new.caregiver_user_id and p.id <> new.id and p.status = 'awaiting_signature') then
      insert into ogevia.visit_continuity_flags (organization_id, visit_id, caregiver_record_id, kind, detail)
        values (new.organization_id, new.id, v_rec, 'previous_visit_unsigned', 'An earlier visit of this caregiver is still waiting for a signature') on conflict (visit_id, kind) do nothing;
    end if;
  exception when others then
    raise warning 'continuity flags could not be written for a visit (sqlstate %)', sqlstate;   -- care is never stopped by the flag writer
  end;
  return new;
end $$;

-- Recording background clearance: the Owner, or an Administrator or Manager the Owner has explicitly authorized for it. It is its own
-- authorization ('background_check'), separate from scheduling overrides and from date extensions (owner requirements 2026-12-28, section 3).
create or replace function ogevia_api.verify_background_check(p_organization_id uuid, p_caregiver_record_id uuid, p_result text, p_evidence_note text, p_idempotency_key uuid DEFAULT NULL::uuid)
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
  if not (ogevia.has_permission(p_organization_id, 'caregivers.compliance.manage') or ogevia.owner_authorized(p_organization_id, 'background_check')) then
    raise exception 'Only the Owner, or an Administrator or Manager the Owner has authorized, can verify background-check clearance' using errcode = 'OGA03';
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

-- Scheduling overrides are the Owner's alone (owner requirements 2026-12-28, section 1). Earlier delegations stay on file and no longer grant anything.
create or replace function ogevia.can_override(p_organization_id uuid, p_family text) returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select ogevia.has_permission(p_organization_id, 'overrides.manage');
$$;

-- Approving a caregiver before their first sign-in releases a scheduling hold, so it is an override too: Owner only.
create or replace function ogevia_api.approve_signin_override(p_organization_id uuid, p_caregiver_record_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ogevia, pg_temp
as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_rec ogevia.caregiver_records%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_new boolean := false;
  v_rows integer;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'overrides.manage') then
    raise exception 'Only the Owner can approve a caregiver before their first sign-in' using errcode = 'OGA03';
  end if;
  if length(v_reason) < 5 then raise exception 'Write why you are approving this caregiver before their first sign-in (at least 5 characters)' using errcode = 'OGV22'; end if;
  if length(v_reason) > 500 then raise exception 'The reason is too long (500 characters at most)' using errcode = 'OGV22'; end if;
  perform ogevia.lock_caregiver(p_caregiver_record_id);
  select * into v_rec from ogevia.caregiver_records r where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null for update;
  if v_rec.id is null then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  if ogevia.caregiver_has_signed_in(p_organization_id, v_rec.id) then
    raise exception 'This caregiver has already signed in; no override is needed' using errcode = 'OGC09';
  end if;
  if ogevia.background_clearance_state(p_organization_id, v_rec.id) <> 'approved' then
    raise exception 'The background check is not clear. There is no override for it' using errcode = 'OGC09';
  end if;
  insert into ogevia.caregiver_signin_overrides (organization_id, caregiver_record_id, reason, approved_by)
  values (p_organization_id, v_rec.id, v_reason, v_actor)
  on conflict (caregiver_record_id) do nothing;
  get diagnostics v_rows = row_count;
  v_new := v_rows > 0;
  if v_new then
    perform ogevia.write_audit(p_organization_id, 'caregiver.signin_override', 'caregiver_records', v_rec.id, null,
      jsonb_build_object('approvedBeforeFirstSignIn', true), v_reason);
  end if;
  return ogevia.caregiver_readiness_summary(p_organization_id, v_rec.id) || jsonb_build_object('overrideRecorded', v_new);
end;
$$;

-- The checklist says what actually blocks (no "enforcement not switched on" beside a real hold).
-- What blocks a new shift for this caregiver right now: the scheduling rules' answer for work starting now, plus any blocking compliance item.
-- The old enforcement switch is not consulted. One definition, used by the profile checklist and the lists.
create function ogevia.caregiver_shift_blocks(p_organization_id uuid, p_caregiver_record_id uuid) returns text[]
language sql stable set search_path = ogevia, pg_temp as $$
  select array(
    select c.check_name from ogevia.readiness_checks(p_organization_id, p_caregiver_record_id, null, now(), now() + interval '1 hour', 'shift', null, null, false) c
     where c.status = 'blocked' and c.enforced and c.check_name in ('background', 'cpr', 'tb')
    union
    select x.requirement from ogevia.compliance_blockers(p_organization_id, p_caregiver_record_id) x where x.blocking)
$$;
revoke all on function ogevia.caregiver_shift_blocks(uuid, uuid) from public;

-- The caregivers on hold, for lists. NULL (not an empty list) when the role may not see compliance, so a screen never reads "not on hold" from a refusal.
create function ogevia_api.list_caregivers_on_hold(p_organization_id uuid) returns uuid[]
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  -- No raise: it rides on the caregiver list, whose own answer (including to a non-member) must not change.
  if ogevia.require_actor() is null or not ogevia.is_active_member(p_organization_id)
     or not (ogevia.has_permission(p_organization_id, 'readiness.read') or ogevia.has_permission(p_organization_id, 'caregivers.manage')
             or ogevia.has_permission(p_organization_id, 'caregivers.compliance.manage')) then
    return null;
  end if;
  return array(select r.id from ogevia.caregiver_records r
                where r.organization_id = p_organization_id and r.deleted_at is null
                  and cardinality(ogevia.caregiver_shift_blocks(p_organization_id, r.id)) > 0);
end;
$$;
revoke all on function ogevia_api.list_caregivers_on_hold(uuid) from public;
grant execute on function ogevia_api.list_caregivers_on_hold(uuid) to ogevia_app;

create or replace function ogevia.caregiver_readiness(p_organization_id uuid, p_caregiver_record_id uuid)
returns table (requirement text, label text, kind text, sort_order integer, state text, detail text, due_date date, met_on date,
               actor_name text, blocks_shifts boolean, next_action text, extra jsonb)
language plpgsql
stable
set search_path = ogevia, pg_temp
as $$
declare
  v_rec ogevia.caregiver_records%rowtype;
  v_tz text;
  b ogevia.caregiver_background_checks%rowtype;
  v_bg text;
  v_name text;
  t record;
  v_inv ogevia.caregiver_invitations%rowtype;
  d record;
  g record;
  r text;
  v_ovr ogevia.caregiver_signin_overrides%rowtype;
  v_ovr_name text;
  v_ro ogevia.caregiver_readiness_overrides%rowtype;
  v_ro_name text;
  v_key text;
  v_extra jsonb;
  v_blocked text[];
begin
  select * into v_rec from ogevia.caregiver_records c
  where c.id = p_caregiver_record_id and c.organization_id = p_organization_id and c.deleted_at is null;
  if v_rec.id is null then return; end if;
  select o.timezone into v_tz from ogevia.organizations o where o.id = p_organization_id;

  -- 0170: "blocks shifts" is the answer the scheduling rules give (ogevia.caregiver_shift_blocks), the same one the People and Caregivers lists use.
  v_blocked := ogevia.caregiver_shift_blocks(p_organization_id, v_rec.id);

  -- 1. Background check: caregiver_background_checks is the ONE canonical record (0055).
  select * into b from ogevia.caregiver_background_checks x where x.caregiver_record_id = v_rec.id;
  v_bg := ogevia.background_clearance_state(p_organization_id, v_rec.id);
  if v_bg = 'approved' then
    select u.display_name into v_name from ogevia.app_users u where u.id = b.verified_by;
    return query select 'background'::text, 'Background check'::text, 'hard'::text, 10, 'met'::text, 'Verified'::text, null::date,
                        (b.verified_at at time zone coalesce(v_tz, 'UTC'))::date, v_name, false, 'view'::text, '{}'::jsonb;
  else
    return query select 'background'::text, 'Background check'::text, 'hard'::text, 10, 'unmet'::text,
                        (case v_bg when 'not_recorded' then 'Not started' when 'not_started' then 'Not started' when 'not_approved' then 'Not approved'
                                   when 'completed_not_approved' then 'Completed, but no approved result is verified yet'
                                   else 'In progress' end)::text,
                        null::date, null::date, null::text, 'background' = any(v_blocked), 'verify'::text, '{}'::jsonb;
  end if;

  -- 2. Required training (0054 onboarding item), only while the agency still requires it.
  select * into t from ogevia.onboarding_checklist(p_organization_id, v_rec.id) c where c.requirement_key = 'training' and c.required;
  if t.requirement_key is not null then
    if t.state in ('done', 'waived') then
      return query select 'training'::text, 'Required training'::text, 'hard'::text, 20, 'met'::text, (case when t.state = 'waived' then 'Waived' else 'Done' end)::text,
                          null::date, t.completed_on, null::text, false, 'reopen'::text, jsonb_build_object('requirementId', t.requirement_id);
    else
      return query select 'training'::text, 'Required training'::text, 'hard'::text, 20, 'unmet'::text, (case when t.state = 'expired' then 'Expired' else 'Not recorded' end)::text,
                          null::date, null::date, null::text, false, 'record'::text, jsonb_build_object('requirementId', t.requirement_id);
    end if;
  end if;

  -- 3. App sign-in.
  select * into v_inv from ogevia.caregiver_invitations i where i.organization_id = p_organization_id and i.caregiver_record_id = v_rec.id;
  if ogevia.caregiver_has_signed_in(p_organization_id, v_rec.id) then
    return query select 'signin'::text, 'App sign-in'::text, 'hard'::text, 30, 'met'::text, 'Signed in'::text, null::date,
                        (v_inv.first_signed_in_at at time zone coalesce(v_tz, 'UTC'))::date, null::text, false, 'none'::text, '{}'::jsonb;
  elsif ogevia.caregiver_has_signin_override(p_organization_id, v_rec.id) then
    -- An administrator approved this caregiver for work before the first sign-in (reason, approver and time are on the override record). The row is met, not skipped:
    -- the badge "Approved by override: not signed in" stays until the first real sign-in turns the first branch on. The reason is NOT repeated here.
    select * into v_ovr from ogevia.caregiver_signin_overrides o where o.caregiver_record_id = v_rec.id;
    select u.display_name into v_ovr_name from ogevia.app_users u where u.id = v_ovr.approved_by;
    return query select 'signin'::text, 'App sign-in'::text, 'hard'::text, 30, 'met'::text, 'Approved by override: not signed in'::text, null::date,
                        (v_ovr.approved_at at time zone coalesce(v_tz, 'UTC'))::date, v_ovr_name, false, 'none'::text, jsonb_build_object('override', true);
  else
    return query select 'signin'::text, 'App sign-in'::text, 'hard'::text, 30, 'unmet'::text,
                        (case when not ogevia.caregiver_has_contact(p_organization_id, v_rec.id) then 'No email on file'
                              when v_inv.id is null then 'Not invited yet'
                              else 'Invited, has not signed in yet' end)::text,
                        null::date, null::date, null::text, false,
                        (case when not ogevia.caregiver_has_contact(p_organization_id, v_rec.id) then 'add_contact'
                              when v_inv.id is null then 'send_link' else 'resend_link' end)::text,
                        jsonb_build_object('lastSentAt', v_inv.last_sent_at, 'sendCount', v_inv.send_count);
  end if;

  -- 4 and 5. CPR and TB: flexible, due within the agency's days of the hire date, or the administrator's extension.
  foreach r in array array['cpr', 'tb'] loop
    select * into d from ogevia.document_requirement_check(p_organization_id, v_rec.id, r, null, null);
    select * into g from ogevia.compliance_grace_for(p_organization_id, v_rec.id, now(), r);
    -- 0123: the exact issue (document version and expiry) the admin may override, and the override if one is in force. The row's state and wording are NOT changed by an override.
    v_key := case when d.status in ('missing', 'awaiting_review', 'rejected', 'expired', 'expiry_missing', 'expires_during') then ogevia.readiness_issue_key(d.status, d.document_id, d.version_id, d.valid_until) end;
    v_ro := null; v_ro_name := null;
    if v_key is not null then
      select * into v_ro from ogevia.caregiver_readiness_overrides o
       where o.organization_id = p_organization_id and o.caregiver_record_id = v_rec.id and o.requirement = r and o.issue_key = v_key and o.revoked_at is null;
      if v_ro.id is not null then select u.display_name into v_ro_name from ogevia.app_users u where u.id = v_ro.approved_by; end if;
    end if;
    v_extra := jsonb_build_object('issueStatus', d.status, 'issueKey', v_key, 'validUntil', d.valid_until, 'issueLabel', case when v_key is not null then ogevia.readiness_issue_label(d.status) end,
                                  'waiver', case when d.status <> 'ok' then ogevia.cpr_tb_waiver(p_organization_id, v_rec.id, r, ogevia.organization_local_date(p_organization_id, now())) end);
    if v_ro.id is not null then
      v_extra := v_extra || jsonb_build_object('override', jsonb_build_object('id', v_ro.id, 'issueKey', v_ro.issue_key, 'issueStatus', v_ro.issue_status, 'validUntil', v_ro.document_valid_until,
                                                                             'approvedAt', v_ro.approved_at, 'approvedByName', v_ro_name, 'reason', v_ro.reason));
    end if;
    if d.status = 'ok' then
      return query select r, (case r when 'cpr' then 'CPR certificate' else 'TB clearance' end)::text, 'flexible'::text, (case r when 'cpr' then 40 else 50 end), 'met'::text,
                          'Verified'::text, d.valid_until, null::date, null::text, false, 'none'::text, v_extra;
    elsif d.status in ('missing', 'awaiting_review') then
      return query select r, (case r when 'cpr' then 'CPR certificate' else 'TB clearance' end)::text, 'flexible'::text, (case r when 'cpr' then 40 else 50 end),
                          (case when g.in_grace then 'pending' else 'overdue' end)::text,
                          (case d.status when 'missing' then 'Not uploaded' else 'Uploaded, waiting for review' end ||
                           case when g.hire_date is null then ' (hire date not recorded)' else '' end)::text,
                          g.due_date, null::date, null::text, r = any(v_blocked), 'upload'::text, v_extra;
    else
      return query select r, (case r when 'cpr' then 'CPR certificate' else 'TB clearance' end)::text, 'flexible'::text, (case r when 'cpr' then 40 else 50 end), 'problem'::text,
                          (case d.status when 'rejected' then 'Rejected' when 'expired' then 'Expired' when 'expiry_missing' then 'Expiry date missing'
                                         when 'policy_not_set' then 'Agency document rule not set up' when 'type_not_set' then 'Document type not set up'
                                         else 'Not current' end)::text,
                          g.due_date, null::date, null::text,
                          r = any(v_blocked),
                          'upload'::text, v_extra;
    end if;
  end loop;
end;
$$;

-- E1: standing assignments require the service approval, planned ones included (0042 text plus that rule).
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
  v_service text;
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
    -- 0170 (E1): a PLANNED assignment becomes a working one when the caregiver becomes Ready, without passing here again, so the
    -- service approval is required now. Nothing else is judged for a planned assignment.
    perform ogevia.lock_caregiver(v_rec.id);
    select o.timezone into v_tz from ogevia.organizations o where o.id = p_organization_id;
    v_service := ogevia.service_approval_status(p_organization_id, v_rec.id, p_service_id,
      greatest(p_effective_start, v_today)::timestamp at time zone v_tz, (greatest(p_effective_start, v_today) + 1)::timestamp at time zone v_tz);
    if v_service <> 'approved' then
      raise exception '%', ogevia.readiness_message('service', 'service_' || v_service) using errcode = 'OGR30', detail = 'service:service_' || v_service;
    end if;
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

-- The readiness screen says what the switch still does (0042 text plus alwaysBlocksAssignment and the new off message).
create or replace function ogevia_api.get_readiness_status(p_organization_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ogevia, pg_temp
as $$
declare
  s ogevia.organization_readiness_settings%rowtype;
  v_gaps jsonb;
  v_doc_blocked integer := 0;
  v_avail_missing integer := 0;
  v_svc_pairs integer := 0;
  v_care integer := 0;
  v_shift_docs integer := 0;
  v_shift_svc integer := 0;
  v_shift_avail integer := 0;
  v_shifts_total integer := 0;
  v_assign_docs integer := 0;
  v_assign_svc integer := 0;
  r record;
  sh record;
  ca record;
  c record;
  v_flag_docs boolean;
  v_flag_svc boolean;
  v_flag_av boolean;
  v_today date := ogevia.organization_local_date(p_organization_id, now());
  v_tz text;
begin
  perform ogevia.readiness_read_guard(p_organization_id);
  select * into s from ogevia.organization_readiness_settings x where x.organization_id = p_organization_id;
  select o.timezone into v_tz from ogevia.organizations o where o.id = p_organization_id;
  select coalesce(jsonb_agg(jsonb_build_object('code', g.req || '_' || coalesce(g.gap, ''), 'requirement', g.req, 'gap', g.gap) order by g.req), '[]'::jsonb)
    into v_gaps
  from (select r2.req,
               case when t.id is null then 'type_not_set' when p.requirement is null then 'policy_not_set' end as gap
        from unnest(array['cpr', 'tb']) as r2(req)
        left join ogevia.document_types t on t.organization_id = p_organization_id and t.work_requirement = r2.req and t.is_active
        left join ogevia.document_requirement_policies p on p.organization_id = p_organization_id and p.requirement = r2.req) g
  where g.gap is not null;

  for c in select cr.id from ogevia.caregiver_records cr
           where cr.organization_id = p_organization_id and cr.deleted_at is null and cr.status in ('ready', 'active') loop
    v_care := v_care + 1;
    if exists (select 1 from ogevia.document_readiness(p_organization_id, c.id) d where d.status <> 'ok') then v_doc_blocked := v_doc_blocked + 1; end if;
    if not exists (select 1 from ogevia.caregiver_availability_windows w where w.organization_id = p_organization_id and w.caregiver_record_id = c.id) then
      v_avail_missing := v_avail_missing + 1;
    end if;
  end loop;

  select count(*)::int into v_svc_pairs from ogevia_api.list_service_review_pairs(p_organization_id);

  for sh in select x.id, x.caregiver_record_id, x.service_id, x.starts_at, x.ends_at from ogevia.shifts x
            where x.organization_id = p_organization_id and x.status = 'scheduled' and x.starts_at > now()
              and x.caregiver_record_id is not null and not ogevia.shift_is_called_out(x.id) loop
    v_shifts_total := v_shifts_total + 1;
    select coalesce(bool_or(k.check_name in ('cpr', 'tb') and k.status = 'blocked'), false),
           coalesce(bool_or(k.check_name = 'service' and k.status = 'blocked'), false),
           coalesce(bool_or(k.check_name = 'availability' and k.status = 'blocked'), false)
      into v_flag_docs, v_flag_svc, v_flag_av
    from ogevia.readiness_checks(p_organization_id, sh.caregiver_record_id, sh.service_id, sh.starts_at, sh.ends_at, 'shift') k;
    if v_flag_docs then v_shift_docs := v_shift_docs + 1; end if;
    if v_flag_svc then v_shift_svc := v_shift_svc + 1; end if;
    if v_flag_av then v_shift_avail := v_shift_avail + 1; end if;
  end loop;

  for ca in select a.id, a.caregiver_record_id, a.service_id, a.effective_start, a.effective_end
            from ogevia.caregiver_assignments a
            where a.organization_id = p_organization_id and a.is_active and a.caregiver_record_id is not null
              and (a.effective_end is null or a.effective_end >= v_today) loop
    select coalesce(bool_or(k.check_name in ('cpr', 'tb') and k.status = 'blocked'), false),
           coalesce(bool_or(k.check_name = 'service' and k.status = 'blocked'), false)
      into v_flag_docs, v_flag_svc
    from ogevia.readiness_checks(p_organization_id, ca.caregiver_record_id, ca.service_id,
           greatest(ca.effective_start, v_today)::timestamp at time zone v_tz, (greatest(ca.effective_start, v_today) + 1)::timestamp at time zone v_tz, 'assignment') k;
    if v_flag_docs then v_assign_docs := v_assign_docs + 1; end if;
    if v_flag_svc then v_assign_svc := v_assign_svc + 1; end if;
  end loop;

  return jsonb_build_object(
    'enforcementActive', s.enforcement_active_from is not null and s.enforcement_active_from <= now(),
    'enforcementActiveFrom', s.enforcement_active_from,
    'serviceChecks', jsonb_build_object(
      'label', 'Service checks',
      'state', case when coalesce(s.service_checks, false) then 'On' else 'Off' end,
      'enabled', coalesce(s.service_checks, false),
      'alwaysBlocksAssignment', true,   -- 0170 (E1): the screens read this; a server without 0170 does not send it
      'offMessage', case when coalesce(s.service_checks, false) then null else 'Assigning still requires service approval. This switch affects visit start only.' end,
      'offHeadline', case when coalesce(s.service_checks, false) then null else 'Service checks: Off' end,
      'action', 'Review services'),
    'setupGaps', v_gaps,
    'setupComplete', jsonb_array_length(v_gaps) = 0,
    'caregivers', jsonb_build_object('readyOrActive', v_care, 'withDocumentGaps', v_doc_blocked, 'availabilityNotProvided', v_avail_missing,
                                     'servicePairsToReview', v_svc_pairs),
    'futureWork', jsonb_build_object('scheduledShifts', v_shifts_total, 'shiftsNeedingDocuments', v_shift_docs, 'shiftsNeedingServiceApproval', v_shift_svc,
                                     'shiftsOutsideApprovedHours', v_shift_avail,
                                     'standingAssignmentsNeedingDocuments', v_assign_docs, 'standingAssignmentsNeedingServiceApproval', v_assign_svc),
    'affectedShiftsCount', (select count(distinct sh2.id) from ogevia.shifts sh2
        where sh2.organization_id = p_organization_id and sh2.status = 'scheduled' and sh2.starts_at > now() and sh2.caregiver_record_id is not null
          and not ogevia.shift_is_called_out(sh2.id)
          and exists (select 1 from ogevia.readiness_checks(p_organization_id, sh2.caregiver_record_id, sh2.service_id, sh2.starts_at, sh2.ends_at, 'shift') k2
                      where k2.status = 'blocked' and k2.check_name <> 'service')));
end;
$$;
