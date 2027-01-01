-- 0178 (PENDING: infra/aws/db/pending) | CLASS: FUNCTION + TRIGGER, one CHECK widened. No table, column or existing row is added, changed or removed. Needs 0124, 0170.
-- Verify Visit: one server calculation of Authorized, Used and Available for a client's service and month, built on ogevia.hours_breakdown, the same buckets as the office "Hours left".
-- The daily and weekly limits already held for scheduled shifts (0060) now also count visits actually worked:
--   * a NEW live visit is refused when the caregiver has no time left today or this week, or the authorization has no hours left. The words name no limit.
--   * ending a visit is NEVER refused and the real end time is kept (Owner, 2026-12-30). A visit that runs past a limit opens an 'over_limit' exception for the office.
-- Rollback: pending/rollback/0178_caregiver_visit_hours.down.sql

alter table ogevia.visit_exceptions drop constraint visit_exceptions_kind_check;
alter table ogevia.visit_exceptions add constraint visit_exceptions_kind_check
  check (kind in ('missing_punch', 'failed_punch', 'overdue_clock_out', 'location_issue', 'overlap', 'disputed_signature', 'correction_request', 'over_limit'));

-- Minutes actually worked by one caregiver on an agency-local date and in its Monday-Sunday week, across every client, service and office. A running visit counts up to now.
create function ogevia.caregiver_worked_load(p_organization_id uuid, p_caregiver_user_id uuid, p_local_date date)
returns table (day_minutes integer, week_minutes integer)
language sql stable set search_path = ogevia, pg_temp as $$
  with b as (
    select (p_local_date::timestamp at time zone o.timezone) as d_lo, ((p_local_date + 1)::timestamp at time zone o.timezone) as d_hi,
           (date_trunc('week', p_local_date::timestamp) at time zone o.timezone) as w_lo,
           ((date_trunc('week', p_local_date::timestamp) + interval '7 days') at time zone o.timezone) as w_hi
    from ogevia.organizations o where o.id = p_organization_id
  )
  select coalesce(sum(ogevia.overlap_minutes(v.time_in, coalesce(v.time_out, now()), b.d_lo, b.d_hi)), 0)::integer,
         coalesce(sum(ogevia.overlap_minutes(v.time_in, coalesce(v.time_out, now()), b.w_lo, b.w_hi)), 0)::integer
  from ogevia.service_visits v, b
  where v.organization_id = p_organization_id and v.caregiver_user_id = p_caregiver_user_id
    and v.status not in ('voided', 'corrected') and v.time_in < b.w_hi and coalesce(v.time_out, now()) > b.w_lo;
$$;
revoke all on function ogevia.caregiver_worked_load(uuid, uuid, date) from public;

-- Minutes counted against one authorization lineage in a month: every bucket of the office breakdown, plus visits still running that hold no reservation.
create function ogevia.authorization_counted_minutes(p_organization_id uuid, p_lineage_id uuid, p_date date, p_exclude_visit uuid default null)
returns integer
language sql stable set search_path = ogevia, pg_temp as $$
  select (
    coalesce((select h.signed_minutes + h.late_accepted_minutes + h.in_review_minutes + h.rounding_minutes + h.pending_held_minutes + h.pending_unreserved_minutes
                     + h.reserved_ahead_minutes + h.reserved_underway_minutes + h.reserved_reconcile_minutes
              from ogevia.hours_breakdown(p_organization_id, p_date) h where h.lineage_id = p_lineage_id), 0)
    + coalesce((select sum(greatest(floor(extract(epoch from (now() - v.time_in)) / 60), 0))
                from ogevia.service_visits v join ogevia.client_authorizations a on a.id = v.service_authorization_id
                where a.lineage_id = p_lineage_id and v.status = 'draft' and v.id is distinct from p_exclude_visit
                  and date_trunc('month', v.service_date::timestamp) = date_trunc('month', p_date::timestamp)
                  and not exists (select 1 from ogevia.authorization_reservations r where r.shift_id = v.scheduled_shift_id and r.released_at is null)), 0)
  )::integer;
$$;
revoke all on function ogevia.authorization_counted_minutes(uuid, uuid, date, uuid) from public;

-- Hours left for this caregiver to work under the authorization: the shift being worked (or about to be) is not held against itself.
create function ogevia.authorization_left_for(p_organization_id uuid, p_lineage_id uuid, p_date date, p_cap integer, p_shift_id uuid, p_exclude_visit uuid default null)
returns integer
language sql stable set search_path = ogevia, pg_temp as $$
  select p_cap - ogevia.authorization_counted_minutes(p_organization_id, p_lineage_id, p_date, p_exclude_visit)
    + coalesce((select r.reserved_minutes from ogevia.authorization_reservations r
                where r.shift_id = p_shift_id and r.released_at is null and r.authorization_lineage_id = p_lineage_id
                  and date_trunc('month', r.service_date::timestamp) = date_trunc('month', p_date::timestamp)), 0)::integer;
$$;
revoke all on function ogevia.authorization_left_for(uuid, uuid, date, integer, uuid, uuid) from public;

-- What a caregiver's Verify Visit screens show. Daily and weekly limits are used but never returned: only whether the visit may start, the time to end by, and whether to remind.
--   no visit id, nothing running: the figures before a visit. Running visit: figures before this visit, with endBy. p_visit_id of an ended visit: figures after it.
create function ogevia_api.get_visit_hours(p_organization_id uuid, p_client_id uuid, p_service_id uuid, p_visit_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_org ogevia.organizations%rowtype;
  v_auth ogevia.client_authorizations%rowtype;
  v_visit ogevia.service_visits%rowtype;
  v_record uuid;
  v_shift uuid;
  v_date date;
  v_now timestamptz := now();
  v_left integer;
  v_own integer := 0;
  v_lim ogevia.caregiver_hour_limits%rowtype;
  v_day integer; v_week integer; v_room integer;
  v_end_by timestamptz;
  v_phase text := 'before';
begin
  select * into v_org from ogevia.organizations o where o.id = p_organization_id and o.status = 'active';
  if v_org.id is null or not ogevia.is_active_member(p_organization_id) then raise exception 'Organization is not active' using errcode = 'OGA03'; end if;
  if p_visit_id is not null then
    select * into v_visit from ogevia.service_visits v where v.id = p_visit_id and v.organization_id = p_organization_id;
  else
    select * into v_visit from ogevia.service_visits v where v.organization_id = p_organization_id and v.caregiver_user_id = v_actor and v.status = 'draft'
       and v.client_id = p_client_id and v.service_id = p_service_id;
  end if;
  if v_visit.id is not null then
    if v_visit.caregiver_user_id is distinct from v_actor and not ogevia.has_permission(p_organization_id, 'visits.manage') then
      raise exception 'Visit not found' using errcode = 'OGN04';
    end if;
    p_client_id := v_visit.client_id; p_service_id := v_visit.service_id;
  elsif p_visit_id is not null then
    raise exception 'Visit not found' using errcode = 'OGN04';
  elsif not ogevia.has_permission(p_organization_id, 'visits.manage')
        and not ogevia.caregiver_has_active_assignment(p_organization_id, p_client_id, p_service_id)
        and not ogevia.caregiver_has_current_shift(p_organization_id, p_client_id, p_service_id) then
    raise exception 'This client and service are not assigned to you' using errcode = 'OGA03';
  end if;

  select cr.id into v_record from ogevia.caregiver_records cr
   where cr.organization_id = p_organization_id and cr.linked_user_id = coalesce(v_visit.caregiver_user_id, v_actor) and cr.deleted_at is null
   order by case when cr.status in ('active', 'ready') then 0 else 1 end, cr.updated_at desc limit 1;
  v_date := coalesce(v_visit.service_date, ogevia.organization_local_date(p_organization_id, v_now));
  select * into v_auth from ogevia.resolve_current_authorization(p_organization_id, p_client_id, p_service_id, v_date);
  v_shift := coalesce(v_visit.scheduled_shift_id,
    case when v_visit.id is null and v_record is not null then ogevia.match_scheduled_shift_for_visit(p_organization_id, v_record, v_actor, p_client_id, p_service_id, v_now) end);

  if v_auth.id is not null then
    v_left := ogevia.authorization_left_for(p_organization_id, v_auth.lineage_id, v_date, v_auth.monthly_authorized_minutes, v_shift, v_visit.id);
    -- an ended visit: put back whatever it holds now, then show the figures after it
    if v_visit.id is not null and v_visit.status <> 'draft' then
      v_phase := 'after';
      v_own := case
        when coalesce(v_visit.billable_minutes, 0) > 0 then v_visit.billable_minutes
        else coalesce(v_visit.worked_minutes, 0) end;
      if not exists (select 1 from ogevia.authorization_reservations r where r.shift_id = v_visit.scheduled_shift_id and r.released_at is null) then
        v_left := v_left + case when coalesce(v_visit.billable_minutes, 0) > 0 then v_visit.billable_minutes else ogevia.visit_unreserved_pending_minutes(v_visit.id) end;
      end if;
      v_left := v_left - v_own;
    end if;
  end if;

  -- the earliest limit: today, this week, or the authorization
  select * into v_lim from ogevia.effective_hour_limit(p_organization_id, v_record);
  select w.day_minutes, w.week_minutes into v_day, v_week from ogevia.caregiver_worked_load(p_organization_id, coalesce(v_visit.caregiver_user_id, v_actor), v_date) w;
  v_room := greatest(coalesce(v_left, 0), 0);
  if v_lim.id is not null and v_lim.mode = 'block' then
    v_room := least(v_room, greatest(coalesce(v_lim.max_daily_minutes, 100000) - v_day, 0), greatest(coalesce(v_lim.max_weekly_minutes, 100000) - v_week, 0));
  end if;
  if v_visit.id is not null and v_visit.status = 'draft' then
    -- the running time is already inside today's and the week's figures, not inside the authorization (its reservation or itself is excluded above)
    v_room := greatest(coalesce(v_left, 0) - floor(extract(epoch from (v_now - v_visit.time_in)) / 60)::integer, 0);
    if v_lim.id is not null and v_lim.mode = 'block' then
      v_room := least(v_room, greatest(coalesce(v_lim.max_daily_minutes, 100000) - v_day, 0), greatest(coalesce(v_lim.max_weekly_minutes, 100000) - v_week, 0));
    end if;
    v_end_by := date_trunc('minute', v_now) + make_interval(mins => v_room);
  end if;

  return jsonb_build_object(
    'phase', v_phase,
    'month', to_char(date_trunc('month', v_date::timestamp), 'YYYY-MM'),
    'serviceName', (select s.name from ogevia.services s where s.id = p_service_id and s.organization_id = p_organization_id),
    'serviceCode', (select s.code from ogevia.services s where s.id = p_service_id and s.organization_id = p_organization_id),
    'authorizedMinutes', coalesce(v_auth.monthly_authorized_minutes, 0),
    'usedMinutes', case when v_auth.id is null then 0 else v_auth.monthly_authorized_minutes - v_left end,
    'availableMinutes', greatest(coalesce(v_left, 0), 0),
    'canStart', v_room > 0,
    'endBy', v_end_by,
    'remind', v_end_by is not null and v_end_by - v_now <= interval '30 minutes');
end;
$$;
revoke all on function ogevia_api.get_visit_hours(uuid, uuid, uuid, uuid) from public;
grant execute on function ogevia_api.get_visit_hours(uuid, uuid, uuid, uuid) to ogevia_app;

-- A new LIVE visit (not an office entry of a past record) needs time left today, this week and under the authorization. The message names none of them.
create function ogevia.visit_start_hours_guard() returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_lim ogevia.caregiver_hour_limits%rowtype;
  v_auth ogevia.client_authorizations%rowtype;
  v_day integer; v_week integer;
begin
  if new.status <> 'draft' or new.time_in < now() - interval '5 minutes' or new.caregiver_user_id is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('ogevia.hours:' || new.caregiver_user_id::text, 0));
  select * into v_lim from ogevia.effective_hour_limit(new.organization_id, new.caregiver_record_id);
  if v_lim.id is not null and v_lim.mode = 'block' then
    select w.day_minutes, w.week_minutes into v_day, v_week from ogevia.caregiver_worked_load(new.organization_id, new.caregiver_user_id, new.service_date) w;
    if v_day >= coalesce(v_lim.max_daily_minutes, 100000) or v_week >= coalesce(v_lim.max_weekly_minutes, 100000) then
      raise exception 'You cannot start this visit. Call the office.' using errcode = 'OGC09', detail = 'hours_unavailable';
    end if;
  end if;
  select * into v_auth from ogevia.client_authorizations a where a.id = new.service_authorization_id;
  if v_auth.id is not null then
    perform ogevia.lock_authorization_lineage(v_auth.lineage_id);
    if ogevia.authorization_left_for(new.organization_id, v_auth.lineage_id, new.service_date, v_auth.monthly_authorized_minutes, new.scheduled_shift_id) <= 0 then
      raise exception 'You cannot start this visit. Call the office.' using errcode = 'OGC09', detail = 'hours_unavailable';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function ogevia.visit_start_hours_guard() from public;
create trigger visit_start_hours before insert on ogevia.service_visits for each row execute function ogevia.visit_start_hours_guard();

-- Ending is never refused. A visit that ran past a limit is flagged for the office with its real times.
create function ogevia.visit_over_limit_flag() returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_lim ogevia.caregiver_hour_limits%rowtype;
  v_auth ogevia.client_authorizations%rowtype;
  v_day integer; v_week integer;
  v_over text[] := '{}';
  v_id uuid;
begin
  if not (old.status = 'draft' and new.status <> 'draft' and new.status not in ('voided', 'corrected') and new.time_out is not null) then return null; end if;
  select * into v_lim from ogevia.effective_hour_limit(new.organization_id, new.caregiver_record_id);
  if v_lim.id is not null and v_lim.mode = 'block' then
    select w.day_minutes, w.week_minutes into v_day, v_week from ogevia.caregiver_worked_load(new.organization_id, new.caregiver_user_id, new.service_date) w;
    if v_day > v_lim.max_daily_minutes then v_over := array_append(v_over, 'daily'); end if;
    if v_week > v_lim.max_weekly_minutes then v_over := array_append(v_over, 'weekly'); end if;
  end if;
  select * into v_auth from ogevia.client_authorizations a where a.id = new.service_authorization_id;
  if v_auth.id is not null and ogevia.authorization_counted_minutes(new.organization_id, v_auth.lineage_id, new.service_date) > v_auth.monthly_authorized_minutes then
    v_over := array_append(v_over, 'authorization');
  end if;
  if cardinality(v_over) = 0 then return null; end if;
  insert into ogevia.visit_exceptions (organization_id, kind, dedupe_key, visit_id, shift_id, caregiver_user_id, client_id, detail)
  values (new.organization_id, 'over_limit', 'over_limit:' || new.id::text, new.id, new.scheduled_shift_id, new.caregiver_user_id, new.client_id,
          jsonb_build_object('over', to_jsonb(v_over), 'workedMinutes', new.worked_minutes))
  on conflict (organization_id, dedupe_key) where status in ('open', 'in_review') do nothing
  returning id into v_id;
  if v_id is not null then
    insert into ogevia.visit_exception_events (organization_id, exception_id, action, note) values (new.organization_id, v_id, 'opened', 'Visit ran past a limit');
  end if;
  return null;
end;
$$;
revoke all on function ogevia.visit_over_limit_flag() from public;
create trigger visit_over_limit after update of status on ogevia.service_visits for each row execute function ogevia.visit_over_limit_flag();
