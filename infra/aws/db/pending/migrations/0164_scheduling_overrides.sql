-- 0164: scheduling overrides (Owner directive 2026-12-24; OPERATIONAL_OVERRIDE_REVIEW.md rows S*, C*, Q*). The database triggers and functions that refuse scheduling for ADMINISTRATIVE reasons now read the
-- decision record from 0163 (ogevia.override_active) and let the decided case through. Needs 0162 and 0163.
-- An override never creates an authorization or a reservation, never reserves minutes beyond the authorization, never sets a billing class or billing eligibility, and never edits a visit or EVV row.
-- A shift saved under an authorization override has NO reservation: its minutes are not counted as authorized, and the office sees it as unreserved until an authorization covers it.
-- Legal items (caregiver Ready/Active, legally required clearance) are untouched. Rollback: pending/rollback/0164_scheduling_overrides.down.sql.

CREATE OR REPLACE FUNCTION ogevia_api.create_shift(p_organization_id uuid, p_client_id uuid, p_service_id uuid, p_local_date date, p_start time without time zone, p_end time without time zone, p_caregiver_record_id uuid DEFAULT NULL::uuid, p_idempotency_key uuid DEFAULT NULL::uuid)
 RETURNS TABLE(shift_id uuid, starts_at timestamp with time zone, ends_at timestamp with time zone, reserved_minutes integer, remaining_minutes bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
#variable_conflict use_column
declare
  v_actor uuid := ogevia.shift_admin_guard(p_organization_id);
  v_fp text := concat_ws('|', p_organization_id, p_client_id, p_service_id, p_local_date, p_start, p_end, p_caregiver_record_id);
  v_prior jsonb;
  v_tz text;
  v_starts timestamptz;
  v_ends timestamptz;
  v_minutes integer;
  v_auth ogevia.client_authorizations%rowtype;
  v_unreserved boolean := false;
  v_used bigint;
  v_reserved bigint;
  v_rec ogevia.caregiver_records%rowtype;
  v_id uuid := gen_random_uuid();
begin
  v_prior := ogevia.idempotency_begin('create_shift', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then
    return query select (v_prior ->> 'shift_id')::uuid, (v_prior ->> 'starts_at')::timestamptz, (v_prior ->> 'ends_at')::timestamptz,
                        (v_prior ->> 'reserved_minutes')::integer, (v_prior ->> 'remaining_minutes')::bigint;
    return;
  end if;
  if p_local_date is null or p_start is null or p_end is null then
    raise exception 'Enter the date, start time and end time' using errcode = 'OGV22';
  end if;
  select o.timezone into v_tz from ogevia.organizations o where o.id = p_organization_id;
  perform ogevia.require_clear_local_times(v_tz, p_local_date, p_start, p_end);
  v_starts := (p_local_date + p_start) at time zone v_tz;
  v_ends := (case when p_end <= p_start then p_local_date + 1 else p_local_date end + p_end) at time zone v_tz;
  v_minutes := floor(extract(epoch from (v_ends - v_starts)) / 60)::integer;
  if v_minutes < 15 or v_minutes > 1440 then
    raise exception 'A shift must be between 15 minutes and 24 hours' using errcode = 'OGV22';
  end if;
  if v_ends <= now() then
    raise exception 'This shift is already over; record past service as a visit instead' using errcode = 'OGV22';
  end if;
  if not exists (select 1 from ogevia.clients c where c.id = p_client_id and c.organization_id = p_organization_id
                 and c.deleted_at is null and c.status = 'active') then
    raise exception 'The client must be active in this agency' using errcode = 'OGV22';
  end if;
  if not exists (select 1 from ogevia.services s where s.id = p_service_id and s.organization_id = p_organization_id
                 and s.deleted_at is null and s.is_active) then
    raise exception 'The service must be active in this agency' using errcode = 'OGV22';
  end if;

  select * into v_auth from ogevia.client_authorizations a
  where a.organization_id = p_organization_id and a.client_id = p_client_id and a.service_id = p_service_id
    and a.is_current and a.deleted_at is null and p_local_date between a.period_start and a.period_end;
  if v_auth.id is null then
    -- 0164: a recorded decision lets the shift be saved with NO reservation; it does not create an authorization
    if ogevia.override_active(p_organization_id, 'authorization_shortfall', 'no_authorization', 'client_service', p_client_id) then v_unreserved := true;
    else raise exception 'No current authorization covers this client and service on that date' using errcode = 'OGV22'; end if;
  end if;
  if not v_unreserved then
    perform ogevia.lock_authorization_lineage(v_auth.lineage_id);
    v_used := ogevia.authorization_month_usage(v_auth.lineage_id, p_local_date, null);
    v_reserved := ogevia.authorization_month_reserved(v_auth.lineage_id, p_local_date);
    if v_used + v_reserved + v_minutes > v_auth.monthly_authorized_minutes then
      if ogevia.override_active(p_organization_id, 'authorization_shortfall', 'shortfall', 'client_service', p_client_id) then v_unreserved := true;   -- saved without reserving minutes the authorization does not have
      else raise exception '%', ogevia.authorization_shortfall_message(v_auth.monthly_authorized_minutes - v_used - v_reserved, v_minutes::integer) using errcode = 'OGC09'; end if;
    end if;
  end if;

  if p_caregiver_record_id is not null then
    v_rec := ogevia.check_shift_caregiver(p_organization_id, p_caregiver_record_id, v_starts, v_ends, null, p_service_id);
  end if;

  insert into ogevia.shifts (id, organization_id, client_id, service_id, caregiver_user_id, caregiver_record_id,
                             starts_at, ends_at, status, authorization_lineage_id, created_by)
  values (v_id, p_organization_id, p_client_id, p_service_id, v_rec.linked_user_id, v_rec.id,
          v_starts, v_ends, 'scheduled', v_auth.lineage_id, v_actor);
  if not v_unreserved then
    insert into ogevia.authorization_reservations (organization_id, authorization_lineage_id, care_request_id, shift_id, service_date, reserved_minutes)
    values (p_organization_id, v_auth.lineage_id, null, v_id, p_local_date, v_minutes);
  end if;
  perform ogevia.write_audit(p_organization_id, 'shift.created', 'shifts', v_id, null,
    jsonb_build_object('client_id', p_client_id, 'service_id', p_service_id, 'starts_at', v_starts, 'ends_at', v_ends,
                       'caregiver_record_id', v_rec.id, 'reserved_minutes', case when v_unreserved then 0 else v_minutes end, 'unreserved_by_decision', v_unreserved, 'authorization_lineage_id', v_auth.lineage_id), null);
  perform ogevia.idempotency_finish('create_shift', p_idempotency_key, p_organization_id, v_fp,
    jsonb_build_object('shift_id', v_id, 'starts_at', v_starts, 'ends_at', v_ends, 'reserved_minutes', case when v_unreserved then 0 else v_minutes end,
                       'remaining_minutes', v_auth.monthly_authorized_minutes - v_used - v_reserved - v_minutes));
  return query select v_id, v_starts, v_ends, case when v_unreserved then 0 else v_minutes end, (v_auth.monthly_authorized_minutes - v_used - v_reserved - v_minutes)::bigint;
end;
$function$;

CREATE OR REPLACE FUNCTION ogevia_api.reschedule_shift(p_organization_id uuid, p_shift_id uuid, p_local_date date, p_start time without time zone, p_end time without time zone, p_reason text, p_idempotency_key uuid DEFAULT NULL::uuid)
 RETURNS TABLE(shift_id uuid, starts_at timestamp with time zone, ends_at timestamp with time zone, reserved_minutes integer, remaining_minutes bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
#variable_conflict use_column
declare
  v_actor uuid := ogevia.shift_admin_guard(p_organization_id);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_fp text := concat_ws('|', p_organization_id, p_shift_id, p_local_date, p_start, p_end);
  v_prior jsonb;
  v_s ogevia.shifts%rowtype;
  v_tz text;
  v_starts timestamptz;
  v_ends timestamptz;
  v_minutes integer;
  v_auth ogevia.client_authorizations%rowtype;
  v_unreserved boolean := false;
  v_res ogevia.authorization_reservations%rowtype;
  v_used bigint;
  v_reserved bigint;
  v_started boolean;
begin
  v_prior := ogevia.idempotency_begin('reschedule_shift', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then
    return query select (v_prior ->> 'shift_id')::uuid, (v_prior ->> 'starts_at')::timestamptz, (v_prior ->> 'ends_at')::timestamptz,
      (v_prior ->> 'reserved_minutes')::integer, (v_prior ->> 'remaining_minutes')::bigint;
    return;
  end if;
  if length(v_reason) not between 3 and 500 then raise exception 'Give the reason for the change' using errcode = 'OGV22'; end if;
  if p_local_date is null or p_start is null or p_end is null then
    raise exception 'Enter the date, start time and end time' using errcode = 'OGV22';
  end if;
  v_s := ogevia.lock_staff_shift(p_organization_id, p_shift_id);
  -- 0137: a shift that has STARTED may still be edited while no visit exists for it (staff correcting a start or end time). Once a visit exists
  -- (checked next, under the shift row lock that visit start also takes) the times are frozen. A shift with no visit that has already ENDED stays closed.
  v_started := v_s.starts_at <= now();
  if v_started and v_s.ends_at <= now() then raise exception 'This shift has ended; record the visit instead' using errcode = 'OGC09'; end if;
  if exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = v_s.id and v.status not in ('voided', 'corrected')) then
    raise exception 'A visit is linked to this shift; it cannot be moved' using errcode = 'OGC09';
  end if;
  select o.timezone into v_tz from ogevia.organizations o where o.id = p_organization_id;
  perform ogevia.require_clear_local_times(v_tz, p_local_date, p_start, p_end);
  v_starts := (p_local_date + p_start) at time zone v_tz;
  v_ends := (case when p_end <= p_start then p_local_date + 1 else p_local_date end + p_end) at time zone v_tz;
  v_minutes := floor(extract(epoch from (v_ends - v_starts)) / 60)::integer;
  if v_minutes < 15 or v_minutes > 1440 then
    raise exception 'A shift must be between 15 minutes and 24 hours' using errcode = 'OGV22';
  end if;
  if v_started then
    if v_ends <= now() then raise exception 'The new end time is in the past' using errcode = 'OGV22'; end if;
  elsif v_starts <= now() then raise exception 'The new time is in the past' using errcode = 'OGV22'; end if;
  select * into v_auth from ogevia.client_authorizations a
  where a.organization_id = p_organization_id and a.client_id = v_s.client_id and a.service_id = v_s.service_id
    and a.is_current and a.deleted_at is null and p_local_date between a.period_start and a.period_end;
  if v_auth.id is null then
    if ogevia.override_active(p_organization_id, 'authorization_shortfall', 'no_authorization', 'client_service', v_s.client_id) then v_unreserved := true;
    else raise exception 'No current authorization covers this client and service on that date' using errcode = 'OGV22'; end if;
  end if;
  select * into v_res from ogevia.authorization_reservations r where r.shift_id = v_s.id and r.released_at is null for update;
  -- Lock both lineages in a fixed order.
  perform ogevia.lock_authorization_lineage(l) from (
    select distinct x as l from unnest(array[v_auth.lineage_id, v_res.authorization_lineage_id]) x where x is not null order by 1) q;
  if not v_unreserved then
  v_used := ogevia.authorization_month_usage(v_auth.lineage_id, p_local_date, null);
  v_reserved := ogevia.authorization_month_reserved(v_auth.lineage_id, p_local_date)
    - case when v_res.id is not null and v_res.authorization_lineage_id = v_auth.lineage_id
                and date_trunc('month', v_res.service_date) = date_trunc('month', p_local_date)
           then v_res.reserved_minutes else 0 end;
  if v_used + v_reserved + v_minutes > v_auth.monthly_authorized_minutes then
    if ogevia.override_active(p_organization_id, 'authorization_shortfall', 'shortfall', 'client_service', v_s.client_id) then v_unreserved := true;
    else raise exception '%', ogevia.authorization_shortfall_message(v_auth.monthly_authorized_minutes - v_used - v_reserved, v_minutes) using errcode = 'OGC09'; end if;
  end if;
  end if;
  if v_s.caregiver_record_id is not null then
    perform ogevia.check_shift_caregiver(p_organization_id, v_s.caregiver_record_id, v_starts, v_ends, v_s.id, v_s.service_id);
  end if;
  update ogevia.shifts set starts_at = v_starts, ends_at = v_ends, authorization_lineage_id = v_auth.lineage_id, updated_at = now()
   where id = v_s.id;
  if v_unreserved then
    -- 0164: decided without an authorization that fits: the old reservation is released, nothing new is reserved
    if v_res.id is not null then update ogevia.authorization_reservations set released_at = now(), release_reason = 'rescheduled_by_decision' where id = v_res.id; end if;
  elsif v_res.id is not null then
    update ogevia.authorization_reservations set authorization_lineage_id = v_auth.lineage_id, service_date = p_local_date,
           reserved_minutes = v_minutes where id = v_res.id;
  else
    insert into ogevia.authorization_reservations (organization_id, authorization_lineage_id, care_request_id, shift_id, service_date, reserved_minutes)
    values (p_organization_id, v_auth.lineage_id, null, v_s.id, p_local_date, v_minutes);
  end if;
  perform ogevia.write_audit(p_organization_id, 'shift.rescheduled', 'shifts', v_s.id,
    jsonb_build_object('starts_at', v_s.starts_at, 'ends_at', v_s.ends_at, 'reserved_minutes', v_res.reserved_minutes,
      'service_date', v_res.service_date, 'series_id', v_s.series_id),
    jsonb_build_object('starts_at', v_starts, 'ends_at', v_ends, 'reserved_minutes', case when v_unreserved then 0 else v_minutes end, 'unreserved_by_decision', v_unreserved, 'service_date', p_local_date, 'shift_already_started', v_started), v_reason);
  perform ogevia.idempotency_finish('reschedule_shift', p_idempotency_key, p_organization_id, v_fp,
    jsonb_build_object('shift_id', v_s.id, 'starts_at', v_starts, 'ends_at', v_ends, 'reserved_minutes', case when v_unreserved then 0 else v_minutes end,
      'remaining_minutes', v_auth.monthly_authorized_minutes - v_used - v_reserved - v_minutes));
  return query select v_s.id, v_starts, v_ends, case when v_unreserved then 0 else v_minutes end, (v_auth.monthly_authorized_minutes - v_used - v_reserved - v_minutes)::bigint;
end;
$function$;

CREATE OR REPLACE FUNCTION ogevia.assert_shift_authorization_covered(p_shift_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
declare
  v_res ogevia.authorization_reservations%rowtype;
  v_cap ogevia.client_authorizations%rowtype;
  v_used bigint;
  v_reserved bigint;
begin
  select * into v_res from ogevia.authorization_reservations r where r.shift_id = p_shift_id and r.released_at is null for update;
  if v_res.id is null and exists (select 1 from ogevia.shifts sh where sh.id = p_shift_id and (ogevia.override_active(sh.organization_id, 'authorization_shortfall', 'no_authorization', 'client_service', sh.client_id) or ogevia.override_active(sh.organization_id, 'authorization_shortfall', 'shortfall', 'client_service', sh.client_id))) then
    return;   -- 0164: management decided this care goes ahead without a reservation
  end if;
  if v_res.id is null then
    raise exception 'This shift has no authorization reserved. Ask the office.' using errcode = 'OGC09';
  end if;
  perform ogevia.lock_authorization_lineage(v_res.authorization_lineage_id);
  select * into v_cap from ogevia.client_authorizations a
  where a.lineage_id = v_res.authorization_lineage_id and a.is_current and a.deleted_at is null
    and v_res.service_date between a.period_start and a.period_end;
  if v_cap.id is null then
    raise exception 'Authorization no longer covers this shift. Ask the office.' using errcode = 'OGC09';
  end if;
  v_used := ogevia.authorization_month_usage(v_res.authorization_lineage_id, v_res.service_date, null);
  v_reserved := ogevia.authorization_month_reserved(v_res.authorization_lineage_id, v_res.service_date);
  if v_used + v_reserved > v_cap.monthly_authorized_minutes then
    raise exception 'Authorization no longer covers this shift (% over). Ask the office.',
      ogevia.format_duration((v_used + v_reserved - v_cap.monthly_authorized_minutes)::integer) using errcode = 'OGC09';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION ogevia_api.assign_care_request(p_organization_id uuid, p_request_id uuid, p_offer_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
declare r ogevia.care_requests%rowtype; o ogevia.care_request_offers%rowtype; cr ogevia.caregiver_records%rowtype; a ogevia.client_authorizations%rowtype; v_shift uuid; v_pre uuid; v_used bigint; v_reserved bigint; v_date date; v_skip boolean := false;
begin
 if not ogevia.has_permission(p_organization_id,'care_requests.manage') then raise exception 'Forbidden' using errcode='OGA03'; end if;
 -- Take the caregiver lock BEFORE the request row so two requests for one caregiver serialise (the overlap race), in the same order as every other path.
 select o0.caregiver_record_id into v_pre from ogevia.care_request_offers o0 where o0.id=p_offer_id and o0.care_request_id=p_request_id and o0.organization_id=p_organization_id;
 if v_pre is not null then perform ogevia.lock_caregiver(v_pre); end if;
 select * into r from ogevia.care_requests where id=p_request_id and organization_id=p_organization_id for update;
 select * into o from ogevia.care_request_offers where id=p_offer_id and care_request_id=p_request_id and organization_id=p_organization_id and status='available' for update;
 if r.id is null or o.id is null then raise exception 'Request or accepted offer not found' using errcode='OGN04'; end if;
 select * into cr from ogevia.caregiver_records where id=o.caregiver_record_id and organization_id=p_organization_id and status in('ready','active') and deleted_at is null;
 if cr.id is null then raise exception 'Caregiver is no longer active' using errcode='OGV22'; end if;
 -- Recheck everything at commit time: status, documents, service approval and approved hours (an administrator override lifts only the hours).
 perform ogevia.assert_ready_for_work(p_organization_id,cr.id,r.service_id,r.starts_at,r.ends_at,'care_request',r.client_id);
 if exists(select 1 from ogevia.shifts sh where sh.organization_id=p_organization_id and sh.caregiver_record_id=cr.id and sh.id is distinct from r.assigned_shift_id and sh.status in('scheduled','completed') and sh.starts_at<r.ends_at and sh.ends_at>r.starts_at) then raise exception 'Caregiver is already scheduled at this time' using errcode='OGC09'; end if;
 -- 0140: never a second CONFIRMED booking for the same client at the same time. The office must change the other visit first (explicit review).
 if r.assigned_shift_id is null then perform pg_advisory_xact_lock(hashtextextended('client_booking|'||r.client_id::text,0)); end if;   -- held to commit: a concurrent assignment for the same client waits, then re-reads the shifts
 if r.assigned_shift_id is null and exists(select 1 from ogevia.shifts sh where sh.organization_id=p_organization_id and sh.client_id=r.client_id and sh.status='scheduled' and sh.starts_at<r.ends_at and sh.ends_at>r.starts_at) then raise exception 'This client already has a visit scheduled at that time. Review the schedule before assigning.' using errcode='OGC09'; end if;
 v_date:=ogevia.organization_local_date(p_organization_id,r.starts_at);
 if r.assigned_shift_id is null then
   select * into a from ogevia.client_authorizations where lineage_id=r.authorization_lineage_id and is_current and deleted_at is null and v_date between period_start and period_end;
   if a.id is null then raise exception 'Authorization is no longer active' using errcode='OGV22'; end if;
   perform ogevia.lock_authorization_lineage(r.authorization_lineage_id);
   v_used:=ogevia.authorization_month_usage(r.authorization_lineage_id,v_date,null);
   v_reserved:=ogevia.care_request_reserved_usage(r.authorization_lineage_id,v_date,r.id);
   if v_used+v_reserved+r.requested_minutes>a.monthly_authorized_minutes then
      if ogevia.override_active(p_organization_id,'authorization_shortfall','shortfall','client_service',r.client_id) then v_skip := true;
      else raise exception 'Not enough authorized time remains for this assignment' using errcode='OGC09'; end if;
    end if;
   insert into ogevia.shifts(organization_id,client_id,service_id,caregiver_user_id,caregiver_record_id,starts_at,ends_at,status)
   values(p_organization_id,r.client_id,r.service_id,cr.linked_user_id,cr.id,r.starts_at,r.ends_at,'scheduled') returning id into v_shift;
   if not v_skip then
    insert into ogevia.authorization_reservations(organization_id,authorization_lineage_id,care_request_id,shift_id,service_date,reserved_minutes)
    values(p_organization_id,r.authorization_lineage_id,r.id,v_shift,v_date,r.requested_minutes);
    end if;
 else
   v_shift:=r.assigned_shift_id;
   insert into ogevia.shift_coverage_events(organization_id,shift_id,event_type,actor_user_id,original_caregiver_record_id,replacement_caregiver_record_id,reason,before_snapshot,after_snapshot)
   values(p_organization_id,v_shift,'reassigned',ogevia.require_actor(),r.assigned_caregiver_record_id,cr.id,'Coverage reassigned',jsonb_build_object('caregiver_record_id',r.assigned_caregiver_record_id),jsonb_build_object('caregiver_record_id',cr.id));
   insert into ogevia.care_request_events(organization_id,care_request_id,shift_id,event_key,actor_user_id,before_snapshot,after_snapshot)
   values(p_organization_id,r.id,v_shift,'reassigned',ogevia.require_actor(),jsonb_build_object('caregiver_record_id',r.assigned_caregiver_record_id),jsonb_build_object('caregiver_record_id',cr.id));
   update ogevia.shifts set caregiver_record_id=cr.id,caregiver_user_id=cr.linked_user_id,status='scheduled',updated_at=now() where id=v_shift;
 end if;
 update ogevia.care_requests set status='assigned',assigned_shift_id=v_shift,assigned_caregiver_record_id=cr.id,assigned_at=now(),updated_at=now() where id=r.id;
 update ogevia.care_request_offers set status=case when id=o.id then 'assigned'::ogevia.care_offer_status when status in('sent','available') then 'filled'::ogevia.care_offer_status else status end,updated_at=now() where care_request_id=r.id;
 insert into ogevia.care_notifications(organization_id,care_request_id,recipient_type,caregiver_record_id,event_key) values(p_organization_id,r.id,'caregiver',cr.id,'assignment_confirmed');
 insert into ogevia.care_notifications(organization_id,care_request_id,recipient_type,event_key) values(p_organization_id,r.id,'client_portal','assignment_confirmed');
 return v_shift;
end;$function$;

CREATE OR REPLACE FUNCTION ogevia.check_shift_caregiver(p_organization_id uuid, p_caregiver_record_id uuid, p_starts timestamp with time zone, p_ends timestamp with time zone, p_exclude_shift uuid, p_service_id uuid)
 RETURNS ogevia.caregiver_records
 LANGUAGE plpgsql
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
declare v_rec ogevia.caregiver_records%rowtype;
begin
  select * into v_rec from ogevia.caregiver_records r
  where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null;
  if v_rec.id is null then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  if v_rec.status not in ('ready', 'active') then
    raise exception 'Only caregivers who are Ready to work or Active can be scheduled' using errcode = 'OGV22';
  end if;
  perform ogevia.lock_caregiver(v_rec.id);
  if exists (
    select 1 from ogevia.shifts s
    where s.organization_id = p_organization_id and s.id is distinct from p_exclude_shift
      and (s.caregiver_record_id = v_rec.id or (v_rec.linked_user_id is not null and s.caregiver_user_id = v_rec.linked_user_id))
      and s.status in ('scheduled', 'completed') and not ogevia.shift_is_called_out(s.id)
      and s.starts_at < p_ends and s.ends_at > p_starts)
     and not ogevia.override_active(p_organization_id, 'schedule', 'caregiver_overlap', 'caregiver', v_rec.id) then
    raise exception 'This caregiver already has a shift at that time' using errcode = 'OGC09';
  end if;
  perform ogevia.assert_ready_for_work(p_organization_id, v_rec.id, p_service_id, p_starts, p_ends,
    case when p_exclude_shift is null then 'shift' else 'reschedule' end, null, p_exclude_shift);
  return v_rec;
end;
$function$;

CREATE OR REPLACE FUNCTION ogevia.shifts_work_hours_guard()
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
  if v_issue is not null and not ogevia.override_active(new.organization_id, 'hours', 'hours_limit', 'caregiver', new.caregiver_record_id) then
    raise exception '%', ogevia.hour_limit_message(h.issue, h.actual_minutes, h.allowed_minutes) using errcode = 'OGR30', detail = 'hours:' || v_issue || '_hour_limit';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION ogevia.client_requirements_commit_guard()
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
    if not ogevia.override_active(new.organization_id, 'client_requirement', 'client_requirement', 'client_service', new.client_id) then
      perform ogevia.assert_client_requirements(new.organization_id, new.client_id, v_rec);
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION ogevia.client_gate_reservation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
declare
  v_msg text;
begin
  if new.shift_id is null then return new; end if;
  select ogevia.client_gate(sh.organization_id, sh.client_id, sh.service_id) into v_msg from ogevia.shifts sh where sh.id = new.shift_id;
  if v_msg is not null and not exists (select 1 from ogevia.shifts sh where sh.id = new.shift_id and ogevia.override_active(sh.organization_id, 'schedule', 'client_hold', 'client_service', sh.client_id)) then raise exception '%', v_msg using errcode = 'OGC09'; end if;
  return new;
end;
$function$;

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
    return query select 'background'::text, 'ok'::text, null::text, null::text, ogevia.readiness_enforced(p_organization_id, 'background', p_context, p_service_id);
  else
    return query select 'background'::text, 'blocked'::text, 'background_' || v_bg, ogevia.readiness_message('background', 'background_' || v_bg),
                        ogevia.readiness_enforced(p_organization_id, 'background', p_context, p_service_id);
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
      if not coalesce(v_allowed, false) and not ogevia.override_active(new.organization_id, 'concurrent_care', 'service_not_enabled', 'client_service', new.client_id) then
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


-- Action Needed: decisions in force and shifts that are saved without a reservation, so nothing hides behind an override.
create function ogevia_api.list_scheduling_exceptions(p_organization_id uuid) returns jsonb language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not (ogevia.has_permission(p_organization_id, 'shifts.update') or ogevia.has_permission(p_organization_id, 'visits.manage') or ogevia.has_permission(p_organization_id, 'overrides.manage')) then raise exception 'You do not have permission to see scheduling exceptions' using errcode = 'OGA03'; end if;
  return jsonb_build_object(
    'unreserved_shifts', (select coalesce(jsonb_agg(jsonb_build_object('shift_id', s.id, 'client_id', s.client_id, 'service_id', s.service_id, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'caregiver_record_id', s.caregiver_record_id) order by s.starts_at), '[]'::jsonb)
                            from ogevia.shifts s where s.organization_id = p_organization_id and s.status = 'scheduled' and s.ends_at > now()
                             and not exists (select 1 from ogevia.authorization_reservations r where r.shift_id = s.id and r.released_at is null)),
    'decisions', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'family', d.family, 'issue_key', d.issue_key, 'subject_type', d.subject_type, 'subject_id', d.subject_id, 'reason', d.reason, 'decided_at', d.decided_at, 'effective_until', d.effective_until) order by d.decided_at desc), '[]'::jsonb)
                    from ogevia.operational_override_decisions d where d.organization_id = p_organization_id and d.revoked_at is null and (d.effective_until is null or d.effective_until > now())));
end $$;
revoke all on function ogevia_api.list_scheduling_exceptions(uuid) from public;
grant execute on function ogevia_api.list_scheduling_exceptions(uuid) to ogevia_app;
