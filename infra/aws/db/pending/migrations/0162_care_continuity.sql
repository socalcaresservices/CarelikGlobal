-- 0162: care continuity and Concurrent Care without a date limit (Owner directive 2026-12-24, approved design OPERATIONAL_OVERRIDE_REVIEW.md rows D1-D6, C1).
-- Administrative, authorization and billing exceptions must not stop lawful care or the record of it. This migration is SELF-CONTAINED: it needs nothing from 0163 (the decision framework).
-- 1. A live visit start is refused only for LEGAL reasons (active Care Team profile; caregiver approved for work; background clearance; CPR/TB unless an administrator lifted it).
--    Every other failed check (availability, service approval, client experience requirement, hour limits, another scheduled shift at the same time, an unsigned previous visit) is recorded as a
--    visible flag on the visit (visit_continuity_flags) and reaches Action Needed. Nothing is cancelled and the original EVV times are untouched.
-- 2. An unsigned previous visit (awaiting_signature) no longer blocks the next start. Its signature follow-up stays open.
-- 3. Delivered care that has no authorization behind it cannot be a service visit (service_visits.service_authorization_id is required and 97 places read it). It is recorded as a
--    DELIVERED-CARE REPORT instead: server-timestamped, reasoned, in review, NEVER billable, never creating or changing an authorization, reservation, visit or billing state.
-- 4. Concurrent Care: the 14-day transition cliff is removed. An overlap with no covering approval is always saved as "approval needed"; the Owner may approve before, during or after.
-- Rollback: pending/rollback/0162_care_continuity.down.sql.

-- One LIVE (draft) visit per caregiver stays enforced by the database. An unsigned visit (awaiting_signature) no longer occupies that slot: its signature follow-up stays open and
-- management sees it, but the caregiver can start the next client's care.
drop index ogevia.service_visits_one_open_per_caregiver_user;
drop index ogevia.service_visits_one_open_per_caregiver_record;
create unique index service_visits_one_open_per_caregiver_user on ogevia.service_visits (caregiver_user_id) where caregiver_user_id is not null and status = 'draft';
create unique index service_visits_one_open_per_caregiver_record on ogevia.service_visits (caregiver_record_id) where caregiver_record_id is not null and status = 'draft';

create table ogevia.visit_continuity_flags (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  visit_id uuid not null references ogevia.service_visits(id),
  caregiver_record_id uuid references ogevia.caregiver_records(id),
  kind text not null check (kind in ('availability', 'service_approval', 'client_requirement', 'caregiver_overlap', 'hours', 'previous_visit_unsigned')),
  detail text not null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz, resolved_by uuid references ogevia.app_users(id), resolution_note text,
  unique (visit_id, kind));
create index visit_continuity_flags_open_ix on ogevia.visit_continuity_flags (organization_id, created_at) where resolved_at is null;
alter table ogevia.visit_continuity_flags enable row level security;
revoke all on ogevia.visit_continuity_flags from public;
create function ogevia.visit_continuity_flags_guard() returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'Continuity flags are never deleted' using errcode = 'OGC09'; end if;
  if (new.id, new.organization_id, new.visit_id, new.caregiver_record_id, new.kind, new.detail, new.created_at)
     is distinct from (old.id, old.organization_id, old.visit_id, old.caregiver_record_id, old.kind, old.detail, old.created_at) then
    raise exception 'Only the resolution of a continuity flag can change' using errcode = 'OGC09';
  end if;
  if old.resolved_at is not null then raise exception 'This flag is already resolved' using errcode = 'OGC09'; end if;
  return new;
end $$;
create trigger visit_continuity_flags_guard before update or delete on ogevia.visit_continuity_flags for each row execute function ogevia.visit_continuity_flags_guard();

create table ogevia.care_delivery_reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  caregiver_record_id uuid not null references ogevia.caregiver_records(id),
  caregiver_user_id uuid not null references ogevia.app_users(id),
  client_id uuid not null references ogevia.clients(id),
  service_id uuid not null references ogevia.services(id),
  shift_id uuid references ogevia.shifts(id),
  reason_code text not null check (reason_code in ('authorization_missing', 'workflow_unavailable', 'punch_failed', 'other')),
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  notes text check (notes is null or length(notes) <= 2000),
  started_at timestamptz not null,
  ended_at timestamptz,
  time_source text not null check (time_source in ('server_clock', 'stated_by_caregiver')),
  status text not null check (status in ('open', 'submitted', 'reviewed')),
  submitted_at timestamptz,
  review_decision text check (review_decision in ('recorded_non_billable', 'needs_authorization', 'not_care_delivered')),
  reviewed_by uuid references ogevia.app_users(id), reviewed_at timestamptz, review_note text,
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  check (ended_at is null or ended_at > started_at),
  check ((status = 'reviewed') = (review_decision is not null)),
  unique (organization_id, idempotency_key));
create unique index care_delivery_reports_one_open_ix on ogevia.care_delivery_reports (caregiver_user_id) where status = 'open';
create index care_delivery_reports_queue_ix on ogevia.care_delivery_reports (organization_id, status, created_at);
alter table ogevia.care_delivery_reports enable row level security;
revoke all on ogevia.care_delivery_reports from public;
create function ogevia.care_delivery_reports_guard() returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'A delivered-care report is never deleted' using errcode = 'OGC09'; end if;
  if (new.id, new.organization_id, new.caregiver_record_id, new.caregiver_user_id, new.client_id, new.service_id, new.reason_code, new.reason, new.started_at, new.time_source, new.idempotency_key, new.created_at)
     is distinct from (old.id, old.organization_id, old.caregiver_record_id, old.caregiver_user_id, old.client_id, old.service_id, old.reason_code, old.reason, old.started_at, old.time_source, old.idempotency_key, old.created_at) then
    raise exception 'The original statement in a delivered-care report cannot change' using errcode = 'OGC09';
  end if;
  if old.status = 'reviewed' then raise exception 'This report has already been reviewed' using errcode = 'OGC09'; end if;
  if old.ended_at is not null and new.ended_at is distinct from old.ended_at then raise exception 'The end time is already recorded' using errcode = 'OGC09'; end if;
  return new;
end $$;
create trigger care_delivery_reports_guard before update or delete on ogevia.care_delivery_reports for each row execute function ogevia.care_delivery_reports_guard();

-- Legal items only: these still stop a NEW live visit. Everything else becomes a flag (below).
create function ogevia.assert_legal_ready_for_visit(p_organization_id uuid, p_caregiver_record_id uuid, p_service_id uuid, p_starts timestamptz, p_ends timestamptz, p_client_id uuid)
returns void language plpgsql stable set search_path = ogevia, pg_temp as $$
declare v_msgs text; v_codes text;
begin
  select string_agg(c.message, ' ' order by c.check_name), string_agg(c.check_name || ':' || c.code, ',' order by c.check_name) into v_msgs, v_codes
    from ogevia.readiness_checks(p_organization_id, p_caregiver_record_id, p_service_id, p_starts, p_ends, 'visit_start', null, p_client_id, false) c
   where c.status = 'blocked' and c.enforced and c.check_name in ('caregiver', 'background', 'cpr', 'tb');
  if v_msgs is not null then raise exception '%', v_msgs using errcode = 'OGR30', detail = v_codes; end if;
end $$;
revoke all on function ogevia.assert_legal_ready_for_visit(uuid, uuid, uuid, timestamptz, timestamptz, uuid) from public;

create function ogevia.visit_continuity_flag_writer() returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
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
create trigger visit_continuity_flag_writer after insert on ogevia.service_visits for each row when (new.status = 'draft' and new.time_out is null) execute function ogevia.visit_continuity_flag_writer();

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
  -- 0162: only legal items stop a live visit; the rest are flagged by visit_continuity_flag_writer
  perform ogevia.assert_legal_ready_for_visit(new.organization_id, v_rec, new.service_id, new.time_in, v_end, new.client_id);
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

  select * into v_open from ogevia.service_visits v where v.caregiver_user_id = v_actor and v.status = 'draft' limit 1;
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
          or exists (select 1 from ogevia.service_visits v where v.caregiver_user_id = v_actor and v.client_id = v_client and v.status = 'draft')) then
    -- not assigned to this client: refused BEFORE anything about the caregiver's own open visits is considered, so the public answer is the same as for every other refusal
    v_reason := 'not_assigned'; v_message := 'You are not assigned to this client. Nothing was clocked.';
  elsif p_intent = 'arrival' then
    if p_shift_id is not null and v_source = 'app' then v_client := (select s.client_id from ogevia.shifts s where s.id = p_shift_id and s.organization_id = v_org and (s.caregiver_user_id = v_actor or s.caregiver_record_id = v_record)); end if;
    select * into v_open from ogevia.service_visits v where v.caregiver_user_id = v_actor and v.status = 'draft' limit 1;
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
      else new.concurrent_approval_needed := true;   -- 0162: no date limit. Saved as Approval Needed; management may approve before, during or after the service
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
    select 'approval_needed', null::uuid, s.id, s.client_id, s.service_id, coalesce((sv.concurrent_legacy_until + 1)::timestamptz, s.starts_at), false, 'Overlapping care scheduled without an approval'
      from ogevia.shifts s join ogevia.services sv on sv.id = s.service_id
     where s.organization_id = p_organization_id and s.concurrent_approval_needed and s.status = 'scheduled' and s.ends_at > now()
    union all
    select 'approval_needed', null::uuid, s.id, s.client_id, s.service_id, coalesce((sv.concurrent_legacy_until + 1)::timestamptz, s.starts_at), false, 'Existing overlapping care without an approval'
      from ogevia.shifts s join ogevia.services sv on sv.id = s.service_id
     where s.organization_id = p_organization_id and s.status = 'scheduled' and s.ends_at > now() and s.concurrent_approval_id is null and not s.concurrent_approval_needed and sv.allows_concurrent_care
       and exists (select 1 from ogevia.shifts o where o.organization_id = s.organization_id and o.client_id = s.client_id and o.service_id = s.service_id and o.status = 'scheduled' and o.id <> s.id and o.starts_at < s.ends_at and o.ends_at > s.starts_at)
    order by 6;
end;
$function$;

-- Delivered-care reports (caregiver) and the continuity exception queue (management). A report is evidence of care actually delivered. It is NEVER billable and never creates or changes an
-- authorization, reservation, visit or billing state; management reviews it, and any billing path stays the existing one (record the visit properly once an authorization covers it).
create function ogevia_api.start_care_report(p_organization_id uuid, p_client_id uuid, p_service_id uuid, p_reason_code text, p_reason text, p_idempotency_key uuid)
returns uuid language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); v_rec uuid; v_prior jsonb; v_id uuid; v_fp text; v_shift uuid;
begin
  if not ogevia.is_active_member(p_organization_id) or not ogevia.is_active_caregiver(p_organization_id) then raise exception 'Only an active caregiver can report care' using errcode = 'OGA03'; end if;
  if p_idempotency_key is null then raise exception 'A retry key is required' using errcode = 'OGV22'; end if;
  if p_reason_code is null or p_reason_code not in ('authorization_missing', 'workflow_unavailable', 'punch_failed', 'other') then raise exception 'Choose why the visit could not be started in the app' using errcode = 'OGV22'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 or length(btrim(p_reason)) > 1000 then raise exception 'Describe in a few words why the normal visit could not be used' using errcode = 'OGV22'; end if;
  select r.id into v_rec from ogevia.caregiver_records r where r.organization_id = p_organization_id and r.linked_user_id = v_actor and r.deleted_at is null order by r.id limit 1;
  if v_rec is null then raise exception 'An active Care Team profile is required' using errcode = 'OGA03'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ogevia.carereport:' || v_actor::text, 0));
  v_fp := concat_ws('|', p_organization_id, p_client_id, p_service_id, p_reason_code);
  v_prior := ogevia.idempotency_begin('start_care_report', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then return (v_prior ->> 'id')::uuid; end if;
  if exists (select 1 from ogevia.care_delivery_reports r where r.caregiver_user_id = v_actor and r.status = 'open') then raise exception 'Finish your open care report first' using errcode = 'OGC09'; end if;
  if not ogevia.caregiver_has_active_assignment(p_organization_id, p_client_id, p_service_id) and not ogevia.caregiver_has_current_shift(p_organization_id, p_client_id, p_service_id) then
    raise exception 'This client and service are not assigned to you' using errcode = 'OGA03';
  end if;
  if not exists (select 1 from ogevia.clients c where c.id = p_client_id and c.organization_id = p_organization_id and c.deleted_at is null) then raise exception 'Client not found' using errcode = 'OGN04'; end if;
  if not exists (select 1 from ogevia.services s where s.id = p_service_id and s.organization_id = p_organization_id and s.deleted_at is null) then raise exception 'Service not found' using errcode = 'OGN04'; end if;
  select s.id into v_shift from ogevia.shifts s where s.organization_id = p_organization_id and s.client_id = p_client_id and s.service_id is not distinct from p_service_id and s.caregiver_record_id = v_rec
     and s.status = 'scheduled' and s.starts_at <= now() + interval '2 hours' and s.ends_at >= now() - interval '2 hours' order by abs(extract(epoch from (s.starts_at - now()))) limit 1;
  insert into ogevia.care_delivery_reports (organization_id, caregiver_record_id, caregiver_user_id, client_id, service_id, shift_id, reason_code, reason, started_at, time_source, status, idempotency_key)
    values (p_organization_id, v_rec, v_actor, p_client_id, p_service_id, v_shift, p_reason_code, btrim(p_reason), now(), 'server_clock', 'open', p_idempotency_key) returning id into v_id;
  perform ogevia.write_audit(p_organization_id, 'care_report.started', 'care_delivery_reports', v_id, null, jsonb_build_object('reason_code', p_reason_code, 'time_source', 'server_clock'), btrim(p_reason));
  perform ogevia.idempotency_finish('start_care_report', p_idempotency_key, p_organization_id, v_fp, jsonb_build_object('id', v_id));
  return v_id;
end $$;

create function ogevia_api.end_care_report(p_report_id uuid, p_notes text, p_idempotency_key uuid)
returns timestamptz language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); r ogevia.care_delivery_reports%rowtype; v_end timestamptz;
begin
  select * into r from ogevia.care_delivery_reports x where x.id = p_report_id for update;
  if r.id is null or r.caregiver_user_id <> v_actor or not ogevia.is_active_member(r.organization_id) then raise exception 'Care report not found' using errcode = 'OGN04'; end if;
  if r.status <> 'open' then return r.ended_at; end if;   -- a retry after success returns the recorded end
  if p_notes is not null and length(p_notes) > 2000 then raise exception 'Notes can be at most 2000 characters' using errcode = 'OGV22'; end if;
  v_end := greatest(clock_timestamp(), r.started_at + interval '1 second');
  update ogevia.care_delivery_reports set ended_at = v_end, status = 'submitted', submitted_at = now(), notes = nullif(btrim(coalesce(p_notes, '')), '') where id = r.id;
  perform ogevia.write_audit(r.organization_id, 'care_report.submitted', 'care_delivery_reports', r.id, null, jsonb_build_object('started_at', r.started_at, 'ended_at', v_end), null);
  return v_end;
end $$;

create function ogevia_api.record_care_report(p_organization_id uuid, p_client_id uuid, p_service_id uuid, p_started timestamptz, p_ended timestamptz, p_reason_code text, p_reason text, p_notes text, p_idempotency_key uuid)
returns uuid language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); v_rec uuid; v_prior jsonb; v_id uuid; v_fp text; v_shift uuid;
begin
  if not ogevia.is_active_member(p_organization_id) or not ogevia.is_active_caregiver(p_organization_id) then raise exception 'Only an active caregiver can report care' using errcode = 'OGA03'; end if;
  if p_idempotency_key is null then raise exception 'A retry key is required' using errcode = 'OGV22'; end if;
  if p_started is null or p_ended is null or p_ended <= p_started then raise exception 'Enter when the care started and ended' using errcode = 'OGV22'; end if;
  if p_ended > now() + interval '5 minutes' then raise exception 'Care that has not happened yet cannot be reported' using errcode = 'OGV22'; end if;
  if p_ended - p_started > interval '24 hours' then raise exception 'A report covers at most 24 hours; report longer care in parts' using errcode = 'OGV22'; end if;
  if p_reason_code is null or p_reason_code not in ('authorization_missing', 'workflow_unavailable', 'punch_failed', 'other') then raise exception 'Choose why the visit could not be recorded in the app' using errcode = 'OGV22'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 or length(btrim(p_reason)) > 1000 then raise exception 'Describe in a few words why the normal visit could not be used' using errcode = 'OGV22'; end if;
  if p_notes is not null and length(p_notes) > 2000 then raise exception 'Notes can be at most 2000 characters' using errcode = 'OGV22'; end if;
  select r.id into v_rec from ogevia.caregiver_records r where r.organization_id = p_organization_id and r.linked_user_id = v_actor and r.deleted_at is null order by r.id limit 1;
  if v_rec is null then raise exception 'An active Care Team profile is required' using errcode = 'OGA03'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ogevia.carereport:' || v_actor::text, 0));
  v_fp := concat_ws('|', p_organization_id, p_client_id, p_service_id, p_started, p_ended);
  v_prior := ogevia.idempotency_begin('record_care_report', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then return (v_prior ->> 'id')::uuid; end if;
  if not ogevia.caregiver_has_active_assignment(p_organization_id, p_client_id, p_service_id) and not ogevia.caregiver_has_current_shift(p_organization_id, p_client_id, p_service_id) then
    raise exception 'This client and service are not assigned to you' using errcode = 'OGA03';
  end if;
  if not exists (select 1 from ogevia.clients c where c.id = p_client_id and c.organization_id = p_organization_id and c.deleted_at is null) then raise exception 'Client not found' using errcode = 'OGN04'; end if;
  if not exists (select 1 from ogevia.services s where s.id = p_service_id and s.organization_id = p_organization_id and s.deleted_at is null) then raise exception 'Service not found' using errcode = 'OGN04'; end if;
  -- a real visit or an earlier report already covers this time for this client and service: do not count the same care twice
  if exists (select 1 from ogevia.service_visits v where v.organization_id = p_organization_id and v.caregiver_user_id = v_actor and v.client_id = p_client_id and v.service_id = p_service_id
              and v.status <> 'voided' and v.time_in < p_ended and coalesce(v.time_out, now()) > p_started)
     or exists (select 1 from ogevia.care_delivery_reports r where r.organization_id = p_organization_id and r.caregiver_user_id = v_actor and r.client_id = p_client_id and r.service_id = p_service_id
                 and r.started_at < p_ended and coalesce(r.ended_at, now()) > p_started and r.review_decision is distinct from 'not_care_delivered') then
    raise exception 'A visit or report already covers this time' using errcode = 'OGC09';
  end if;
  select s.id into v_shift from ogevia.shifts s where s.organization_id = p_organization_id and s.client_id = p_client_id and s.service_id is not distinct from p_service_id and s.caregiver_record_id = v_rec
     and s.status in ('scheduled', 'completed') and s.starts_at < p_ended and s.ends_at > p_started order by s.starts_at limit 1;
  insert into ogevia.care_delivery_reports (organization_id, caregiver_record_id, caregiver_user_id, client_id, service_id, shift_id, reason_code, reason, notes, started_at, ended_at, time_source, status, submitted_at, idempotency_key)
    values (p_organization_id, v_rec, v_actor, p_client_id, p_service_id, v_shift, p_reason_code, btrim(p_reason), nullif(btrim(coalesce(p_notes, '')), ''), p_started, p_ended, 'stated_by_caregiver', 'submitted', now(), p_idempotency_key) returning id into v_id;
  perform ogevia.write_audit(p_organization_id, 'care_report.submitted', 'care_delivery_reports', v_id, null, jsonb_build_object('reason_code', p_reason_code, 'time_source', 'stated_by_caregiver', 'started_at', p_started, 'ended_at', p_ended), btrim(p_reason));
  perform ogevia.idempotency_finish('record_care_report', p_idempotency_key, p_organization_id, v_fp, jsonb_build_object('id', v_id));
  return v_id;
end $$;

create function ogevia_api.list_my_care_reports(p_organization_id uuid)
returns table (id uuid, client_id uuid, service_id uuid, reason_code text, started_at timestamptz, ended_at timestamptz, time_source text, status text, review_decision text, review_note text)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor();
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  return query select r.id, r.client_id, r.service_id, r.reason_code, r.started_at, r.ended_at, r.time_source, r.status, r.review_decision, r.review_note
                 from ogevia.care_delivery_reports r where r.organization_id = p_organization_id and r.caregiver_user_id = v_actor order by r.created_at desc limit 50;
end $$;

create function ogevia_api.list_continuity_exceptions(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'visits.manage') then raise exception 'You do not have permission to review care exceptions' using errcode = 'OGA03'; end if;
  return jsonb_build_object(
    'flags', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'visit_id', f.visit_id, 'caregiver_record_id', f.caregiver_record_id, 'kind', f.kind, 'detail', f.detail, 'created_at', f.created_at,
                'client_id', v.client_id, 'service_id', v.service_id) order by f.created_at), '[]'::jsonb)
                from ogevia.visit_continuity_flags f join ogevia.service_visits v on v.id = f.visit_id where f.organization_id = p_organization_id and f.resolved_at is null),
    'reports', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'caregiver_record_id', r.caregiver_record_id, 'client_id', r.client_id, 'service_id', r.service_id, 'reason_code', r.reason_code, 'reason', r.reason,
                'notes', r.notes, 'started_at', r.started_at, 'ended_at', r.ended_at, 'time_source', r.time_source, 'status', r.status, 'created_at', r.created_at) order by r.created_at), '[]'::jsonb)
                from ogevia.care_delivery_reports r where r.organization_id = p_organization_id and r.status in ('open', 'submitted')));
end $$;

create function ogevia_api.review_care_report(p_report_id uuid, p_decision text, p_note text, p_idempotency_key uuid)
returns void language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare r ogevia.care_delivery_reports%rowtype;
begin
  perform ogevia.require_actor();
  select * into r from ogevia.care_delivery_reports x where x.id = p_report_id for update;
  if r.id is null or not ogevia.is_active_member(r.organization_id) then raise exception 'Care report not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(r.organization_id, 'visits.manage') then raise exception 'You do not have permission to review care reports' using errcode = 'OGA03'; end if;
  if r.status = 'reviewed' then return; end if;
  if r.status <> 'submitted' then raise exception 'The caregiver has not finished this report yet' using errcode = 'OGC09'; end if;
  if p_decision is null or p_decision not in ('recorded_non_billable', 'needs_authorization', 'not_care_delivered') then raise exception 'Choose a review outcome' using errcode = 'OGV22'; end if;
  if p_note is null or length(btrim(p_note)) < 3 or length(btrim(p_note)) > 1000 then raise exception 'Enter a short note for the record' using errcode = 'OGV22'; end if;
  update ogevia.care_delivery_reports set status = 'reviewed', review_decision = p_decision, reviewed_by = ogevia.current_user_id(), reviewed_at = now(), review_note = btrim(p_note) where id = r.id;
  perform ogevia.write_audit(r.organization_id, 'care_report.reviewed', 'care_delivery_reports', r.id, null, jsonb_build_object('decision', p_decision), btrim(p_note));
end $$;

create function ogevia_api.resolve_continuity_flag(p_flag_id uuid, p_note text, p_idempotency_key uuid)
returns void language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare f ogevia.visit_continuity_flags%rowtype;
begin
  perform ogevia.require_actor();
  select * into f from ogevia.visit_continuity_flags x where x.id = p_flag_id for update;
  if f.id is null or not ogevia.is_active_member(f.organization_id) then raise exception 'Flag not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(f.organization_id, 'visits.manage') then raise exception 'You do not have permission to resolve care exceptions' using errcode = 'OGA03'; end if;
  if f.resolved_at is not null then return; end if;
  if p_note is null or length(btrim(p_note)) < 3 or length(btrim(p_note)) > 1000 then raise exception 'Enter a short note for the record' using errcode = 'OGV22'; end if;
  update ogevia.visit_continuity_flags set resolved_at = now(), resolved_by = ogevia.current_user_id(), resolution_note = btrim(p_note) where id = f.id;
  perform ogevia.write_audit(f.organization_id, 'continuity_flag.resolved', 'visit_continuity_flags', f.id, null, jsonb_build_object('kind', f.kind), btrim(p_note));
end $$;

revoke all on function ogevia_api.start_care_report(uuid, uuid, uuid, text, text, uuid), ogevia_api.end_care_report(uuid, text, uuid),
  ogevia_api.record_care_report(uuid, uuid, uuid, timestamptz, timestamptz, text, text, text, uuid), ogevia_api.list_my_care_reports(uuid), ogevia_api.list_continuity_exceptions(uuid),
  ogevia_api.review_care_report(uuid, text, text, uuid), ogevia_api.resolve_continuity_flag(uuid, text, uuid) from public;
grant execute on function ogevia_api.start_care_report(uuid, uuid, uuid, text, text, uuid), ogevia_api.end_care_report(uuid, text, uuid),
  ogevia_api.record_care_report(uuid, uuid, uuid, timestamptz, timestamptz, text, text, text, uuid), ogevia_api.list_my_care_reports(uuid), ogevia_api.list_continuity_exceptions(uuid),
  ogevia_api.review_care_report(uuid, text, text, uuid), ogevia_api.resolve_continuity_flag(uuid, text, uuid) to ogevia_app;
