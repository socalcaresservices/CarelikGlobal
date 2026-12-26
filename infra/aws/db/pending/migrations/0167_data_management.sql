-- 0167: permanent data management. One pattern for obsolete or mistaken records: nothing that holds worked time, payroll, EVV, billing, a signature or a compliance record is
-- ever deleted. A record is cancelled / voided / closed through the existing function, then ARCHIVED (hidden from the active views, kept with its reason and actor) and can be
-- RESTORED from Records history. Every action needs a reason, writes an audit entry, is scoped to the agency, and releases unused authorization reservations by reusing cancel_shift.

alter table ogevia.shifts
  add column archived_at timestamptz,
  add column archived_by uuid references ogevia.app_users(id),
  add column archive_reason text;
create index shifts_archived_idx on ogevia.shifts (organization_id, archived_at) where archived_at is not null;

-- list_shifts (0075) with one added condition: archived shifts are not in the active schedule.
create or replace function ogevia_api.list_shifts(p_organization_id uuid, p_from date, p_to date, p_client_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(shift_id uuid, starts_at timestamp with time zone, ends_at timestamp with time zone, local_date date, coverage_state text, shift_status text, client_id uuid, client_code text, client_name text, service_id uuid, service_code text, service_name text, caregiver_record_id uuid, caregiver_code text, caregiver_name text, has_sign_in boolean, reserved_minutes integer, from_care_request boolean, has_visit boolean, last_callout_reason text, series_id uuid, availability_override boolean, availability_override_reason text, makeup_for_shift_id uuid, visit_status text, visit_worked_minutes integer, scheduled_minutes integer, display_state text, reconciliation_outcome text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 set search_path = ogevia, pg_temp
AS $$
  with ctx as (
    select ogevia.require_actor() as actor,
           ogevia.is_active_member(p_organization_id)
             and (ogevia.has_permission(p_organization_id, 'shifts.manage') or ogevia.has_permission(p_organization_id, 'visits.manage')) as can_list,
           ogevia.has_permission(p_organization_id, 'clients.names.read') as can_names,
           o.timezone as tz
    from ogevia.organizations o where o.id = p_organization_id
  )
  select s.id, s.starts_at, s.ends_at, (s.starts_at at time zone ctx.tz)::date, ogevia.shift_coverage_state(s), s.status::text,
         c.id, c.client_code,
         case when ctx.can_names then nullif(btrim(coalesce(n.legal_first_name, '') || ' ' || coalesce(n.legal_last_name, '')), '') end,
         sv.id, sv.code, sv.name,
         cr.id, cr.caregiver_code, case when cr.id is not null then coalesce(cr.preferred_name, cr.first_name) || ' ' || cr.last_name end,
         cr.linked_user_id is not null,
         r.reserved_minutes, ogevia.shift_is_care_request(s.id),
         exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected')),
         (select e.reason from ogevia.shift_coverage_events e where e.shift_id = s.id and e.event_type = 'called_out' order by e.created_at desc limit 1),
         s.series_id, (ov.id is not null), ov.reason, s.makeup_for_shift_id,
         vv.vstatus, vv.worked, (extract(epoch from (s.ends_at - s.starts_at)) / 60)::integer,
         case
           when s.status::text = 'cancelled' then 'cancelled'
           when s.status::text = 'no_show' then 'no_show'
           when vv.vstatus is not null then
             case vv.vstatus
               when 'draft' then 'in_progress'
               when 'awaiting_signature' then 'verification_pending'
               when 'administrator_review' then 'in_review'
               else case when vv.worked is not null and vv.worked < (extract(epoch from (s.ends_at - s.starts_at)) / 60)::integer
                              - (select x.minutes from ogevia.effective_visit_variance_rule(p_organization_id, (s.starts_at at time zone ctx.tz)::date) x limit 1)
                         then 'partial' else 'completed' end
             end
           when s.ends_at < now() then
             case rc.outcome when 'no_service_delivered' then 'not_delivered'
                             when 'delivered_unverified' then 'delivered_not_verified'
                             when 'hold_service_may_have_occurred' then 'awaiting_record'
                             else 'missed' end
           else ogevia.shift_coverage_state(s)
         end,
         rc.outcome
  from ctx
  join ogevia.shifts s on s.organization_id = p_organization_id
  join ogevia.clients c on c.id = s.client_id
  left join ogevia.services sv on sv.id = s.service_id
  left join ogevia.caregiver_records cr on cr.organization_id = s.organization_id and cr.deleted_at is null
    and (cr.id = s.caregiver_record_id or (s.caregiver_record_id is null and cr.linked_user_id = s.caregiver_user_id))
  left join ogevia.client_private_names n on n.client_id = c.id
  -- 0047: the Admin availability override this shift was assigned under, if any (staff who can list shifts see that it happened and why).
  left join lateral (select o.id, o.reason from ogevia.availability_overrides o
                     where o.shift_id = s.id and o.consumed_at is not null order by o.consumed_at desc limit 1) ov on true
  -- 0032: only a reservation still held (a cancelled shift, or one whose visit was signed, holds nothing).
  left join ogevia.authorization_reservations r on r.shift_id = s.id and r.released_at is null
  -- 0075: the visit on this shift (never a voided or corrected one) and the latest reconciliation decision, so a past shift says what happened
  left join lateral (select v.status::text as vstatus, v.worked_minutes as worked from ogevia.service_visits v
                     where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected') order by v.created_at desc limit 1) vv on true
  left join lateral (select x.outcome from ogevia.shift_reconciliations x where x.shift_id = s.id order by x.decided_at desc limit 1) rc on true
  where ctx.actor is not null and ctx.can_list
    and p_from is not null and p_to is not null and p_to >= p_from and p_to - p_from <= 62
    and (s.starts_at at time zone ctx.tz)::date between p_from and p_to
    and (p_client_id is null or s.client_id = p_client_id)
    and s.archived_at is null   -- 0167: an archived shift is out of the active schedule (it is in Records history, where it can be restored)
  order by s.starts_at, c.client_code;
$$;

-- Cancel many scheduled shifts at once (each through the existing cancel_shift: reservation released, audit written). A shift with a visit, one already cancelled or over is skipped and counted.
create function ogevia_api.bulk_cancel_shifts(p_organization_id uuid, p_shift_ids uuid[], p_reason text, p_archive boolean default false)
returns table (cancelled integer, archived integer, skipped integer, released_minutes integer)
language plpgsql security definer set search_path = ogevia, pg_temp
as $$
#variable_conflict use_column
declare
  v_actor uuid := ogevia.shift_admin_guard(p_organization_id);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_ids uuid[];
  v_id uuid; v_s ogevia.shifts%rowtype;
  v_c integer := 0; v_a integer := 0; v_k integer := 0; v_m integer := 0; v_n integer;
begin
  if length(v_reason) not between 3 and 500 then raise exception 'Give the reason' using errcode = 'OGV22'; end if;
  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(coalesce(p_shift_ids, '{}')) x;
  if coalesce(array_length(v_ids, 1), 0) not between 1 and 200 then raise exception 'Choose between 1 and 200 shifts' using errcode = 'OGV22'; end if;
  for v_id in select x from unnest(v_ids) x order by x loop
    select * into v_s from ogevia.shifts s where s.id = v_id and s.organization_id = p_organization_id for update;
    if v_s.id is null or v_s.archived_at is not null then v_k := v_k + 1; continue; end if;
    if v_s.status = 'scheduled' then
      begin
        v_n := ogevia_api.cancel_shift(p_organization_id, v_s.id, v_reason, null);
        v_c := v_c + 1; v_m := v_m + coalesce(v_n, 0); v_s.status := 'cancelled';
      exception when sqlstate 'OGC09' then v_k := v_k + 1; continue; end;
    end if;
    if p_archive and v_s.status in ('cancelled', 'no_show') then
      update ogevia.shifts set archived_at = now(), archived_by = v_actor, archive_reason = v_reason, updated_at = now() where id = v_s.id;
      perform ogevia.write_audit(p_organization_id, 'shift.archived', 'shifts', v_s.id, jsonb_build_object('archived', false), jsonb_build_object('archived', true), v_reason);
      v_a := v_a + 1;
    elsif v_s.status not in ('cancelled', 'no_show') then v_k := v_k + 1;
    end if;
  end loop;
  return query select v_c, v_a, v_k, v_m;
end;
$$;

-- Hide cancelled shifts (or shifts marked no-show) from the active schedule.
create function ogevia_api.archive_shifts(p_organization_id uuid, p_shift_ids uuid[], p_reason text)
returns table (archived integer, skipped integer)
language plpgsql security definer set search_path = ogevia, pg_temp
as $$
#variable_conflict use_column
declare
  v_actor uuid := ogevia.shift_admin_guard(p_organization_id);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_ids uuid[]; v_id uuid; v_a integer := 0; v_k integer := 0;
begin
  if length(v_reason) not between 3 and 500 then raise exception 'Give the reason' using errcode = 'OGV22'; end if;
  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(coalesce(p_shift_ids, '{}')) x;
  if coalesce(array_length(v_ids, 1), 0) not between 1 and 200 then raise exception 'Choose between 1 and 200 shifts' using errcode = 'OGV22'; end if;
  for v_id in select x from unnest(v_ids) x order by x loop
    update ogevia.shifts set archived_at = now(), archived_by = v_actor, archive_reason = v_reason, updated_at = now()
     where id = v_id and organization_id = p_organization_id and archived_at is null and status in ('cancelled', 'no_show');
    if found then
      perform ogevia.write_audit(p_organization_id, 'shift.archived', 'shifts', v_id, jsonb_build_object('archived', false), jsonb_build_object('archived', true), v_reason);
      v_a := v_a + 1;
    else v_k := v_k + 1; end if;
  end loop;
  return query select v_a, v_k;
end;
$$;

-- Put archived shifts back in the schedule. A restored shift is still cancelled: restoring never re-books or re-reserves anything.
create function ogevia_api.restore_shifts(p_organization_id uuid, p_shift_ids uuid[], p_reason text)
returns table (restored integer, skipped integer)
language plpgsql security definer set search_path = ogevia, pg_temp
as $$
#variable_conflict use_column
declare
  v_actor uuid := ogevia.shift_admin_guard(p_organization_id);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_ids uuid[]; v_id uuid; v_r integer := 0; v_k integer := 0;
begin
  if length(v_reason) not between 3 and 500 then raise exception 'Give the reason' using errcode = 'OGV22'; end if;
  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(coalesce(p_shift_ids, '{}')) x;
  if coalesce(array_length(v_ids, 1), 0) not between 1 and 200 then raise exception 'Choose between 1 and 200 shifts' using errcode = 'OGV22'; end if;
  for v_id in select x from unnest(v_ids) x order by x loop
    update ogevia.shifts set archived_at = null, archived_by = null, archive_reason = null, updated_at = now()
     where id = v_id and organization_id = p_organization_id and archived_at is not null;
    if found then
      perform ogevia.write_audit(p_organization_id, 'shift.restored', 'shifts', v_id, jsonb_build_object('archived', true), jsonb_build_object('archived', false), v_reason);
      v_r := v_r + 1;
    else v_k := v_k + 1; end if;
  end loop;
  return query select v_r, v_k;
end;
$$;

-- Authorization versions stay immutable. The one added allowance: voiding or restoring a whole authorization (deleted_at alone), only from inside the two functions below.
create or replace function ogevia.client_authorizations_guard_update()
returns trigger
language plpgsql
set search_path = ogevia, pg_temp
as $$
begin
  if old.is_current
     and not new.is_current
     and old.superseded_by_id is null
     and (to_jsonb(new) - array['is_current', 'superseded_by_id', 'updated_at'])
         = (to_jsonb(old) - array['is_current', 'superseded_by_id', 'updated_at'])
  then
    return new;
  end if;
  if old.superseded_by_id is null
     and new.superseded_by_id is not null
     and not old.is_current and not new.is_current
     and (to_jsonb(new) - array['superseded_by_id', 'updated_at'])
         = (to_jsonb(old) - array['superseded_by_id', 'updated_at'])
  then
    return new;
  end if;
  if coalesce(current_setting('ogevia.authorization_void', true), '') = 'on'
     and (to_jsonb(new) - array['deleted_at', 'updated_at']) = (to_jsonb(old) - array['deleted_at', 'updated_at'])
  then
    return new;
  end if;
  raise exception 'Authorization versions are immutable; amend to create a new version'
    using errcode = 'OGC09';
end;
$$;

-- A mistaken authorization: voided (every version of it, kept) only when nothing was ever used against it. Otherwise amend it (existing, versioned).
create function ogevia.authorization_void_blockers(p_organization_id uuid, p_authorization_id uuid)
returns table (lineage_id uuid, client_id uuid, visits integer, held_shifts integer)
language sql stable security definer set search_path = ogevia, pg_temp
as $$
  select a.lineage_id, a.client_id,
         (select count(*)::integer from ogevia.service_visits v
           where v.organization_id = a.organization_id and v.client_id = a.client_id and v.service_id = a.service_id and v.status <> 'voided'
             and v.service_date between (select min(x.period_start) from ogevia.client_authorizations x where x.lineage_id = a.lineage_id)
                                    and (select max(x.period_end) from ogevia.client_authorizations x where x.lineage_id = a.lineage_id)),
         (select count(*)::integer from ogevia.authorization_reservations r where r.authorization_lineage_id = a.lineage_id and r.released_at is null)
  from ogevia.client_authorizations a
  where a.id = p_authorization_id and a.organization_id = p_organization_id;
$$;

create function ogevia_api.void_client_authorization(p_organization_id uuid, p_authorization_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ogevia, pg_temp
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_b record; v_n integer;
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'authorizations.update') then raise exception 'You do not have permission to change authorizations' using errcode = 'OGA03'; end if;
  if length(v_reason) not between 3 and 500 then raise exception 'Give the reason' using errcode = 'OGV22'; end if;
  select * into v_b from ogevia.authorization_void_blockers(p_organization_id, p_authorization_id);
  if v_b.lineage_id is null then raise exception 'Authorization not found' using errcode = 'OGN04'; end if;
  if v_b.visits > 0 then raise exception 'Visits were recorded under this authorization; amend it instead of voiding it' using errcode = 'OGC09'; end if;
  if v_b.held_shifts > 0 then raise exception 'Scheduled shifts still hold hours on this authorization; cancel them first' using errcode = 'OGC09'; end if;
  perform set_config('ogevia.authorization_void', 'on', true);
  update ogevia.client_authorizations set deleted_at = now(), updated_at = now() where lineage_id = v_b.lineage_id and deleted_at is null;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'This authorization is already voided' using errcode = 'OGC09'; end if;
  perform ogevia.write_audit(p_organization_id, 'authorization.voided', 'client_authorizations', p_authorization_id, jsonb_build_object('voided', false), jsonb_build_object('voided', true, 'versions', v_n), v_reason);
end;
$$;

create function ogevia_api.restore_client_authorization(p_organization_id uuid, p_authorization_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ogevia, pg_temp
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_lineage uuid; v_n integer;
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'authorizations.update') then raise exception 'You do not have permission to change authorizations' using errcode = 'OGA03'; end if;
  if length(v_reason) not between 3 and 500 then raise exception 'Give the reason' using errcode = 'OGV22'; end if;
  select a.lineage_id into v_lineage from ogevia.client_authorizations a where a.id = p_authorization_id and a.organization_id = p_organization_id and a.deleted_at is not null;
  if v_lineage is null then raise exception 'Authorization not found' using errcode = 'OGN04'; end if;
  perform set_config('ogevia.authorization_void', 'on', true);
  update ogevia.client_authorizations set deleted_at = null, updated_at = now() where lineage_id = v_lineage and deleted_at is not null;   -- the exclusion constraint refuses an overlap with a newer one
  get diagnostics v_n = row_count;
  perform ogevia.write_audit(p_organization_id, 'authorization.restored', 'client_authorizations', p_authorization_id, jsonb_build_object('voided', true), jsonb_build_object('voided', false, 'versions', v_n), v_reason);
end;
$$;

-- Client service closure: what ending a client's service touches, then one action that sets the status through the existing set_client_status and, when asked, ends the future work
-- through the existing functions (series end, shift cancel with reservation release, assignment end). The client profile, visits, signatures, billing and documents are untouched.
create function ogevia_api.client_closure_impact(p_organization_id uuid, p_client_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ogevia, pg_temp
as $$
declare v_today date; v_r jsonb;
begin
  perform ogevia.client_admin_guard(p_organization_id);
  v_today := ogevia.organization_local_date(p_organization_id, now());
  if not exists (select 1 from ogevia.clients c where c.id = p_client_id and c.organization_id = p_organization_id and c.deleted_at is null) then raise exception 'Client not found' using errcode = 'OGN04'; end if;
  select jsonb_build_object(
    'futureShifts', (select count(*) from ogevia.shifts s where s.organization_id = p_organization_id and s.client_id = p_client_id and s.status = 'scheduled' and s.starts_at >= now() and s.archived_at is null
                       and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected'))),
    'heldMinutes', coalesce((select sum(r.reserved_minutes) from ogevia.authorization_reservations r join ogevia.shifts s on s.id = r.shift_id
                       where s.organization_id = p_organization_id and s.client_id = p_client_id and r.released_at is null and s.starts_at >= now()), 0),
    'openSeries', (select count(*) from ogevia.shift_series x where x.organization_id = p_organization_id and x.client_id = p_client_id and x.status = 'active'),
    'activeAssignments', (select count(*) from ogevia.caregiver_assignments a where a.organization_id = p_organization_id and a.client_id = p_client_id and a.is_active and (a.effective_end is null or a.effective_end > v_today)),
    'draftVisits', (select count(*) from ogevia.service_visits v where v.organization_id = p_organization_id and v.client_id = p_client_id and v.status = 'draft'))
  into v_r;
  return v_r;
end;
$$;

create function ogevia_api.close_client_service(p_organization_id uuid, p_client_id uuid, p_status ogevia.client_status, p_reason text, p_end_future_work boolean default true)
returns table (shifts_cancelled integer, series_ended integer, assignments_ended integer, released_minutes integer)
language plpgsql security definer set search_path = ogevia, pg_temp
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_today date; v_sc integer := 0; v_se integer := 0; v_ae integer := 0; v_rm integer := 0;
  v_row record; v_n integer;
begin
  perform ogevia.client_admin_guard(p_organization_id);
  if p_status = 'active' then raise exception 'Use Reactivate to return a client to service' using errcode = 'OGV22'; end if;
  v_today := ogevia.organization_local_date(p_organization_id, now());
  if p_end_future_work then
    for v_row in select x.id from ogevia.shift_series x where x.organization_id = p_organization_id and x.client_id = p_client_id and x.status = 'active' order by x.id loop
      perform ogevia_api.end_shift_series(p_organization_id, v_row.id, v_today, v_reason, null); v_se := v_se + 1;
    end loop;
    for v_row in select s.id from ogevia.shifts s where s.organization_id = p_organization_id and s.client_id = p_client_id and s.status = 'scheduled' and s.starts_at >= now() order by s.starts_at loop
      begin
        v_n := ogevia_api.cancel_shift(p_organization_id, v_row.id, v_reason, null); v_sc := v_sc + 1; v_rm := v_rm + coalesce(v_n, 0);
      exception when sqlstate 'OGC09' then null; end;
    end loop;
    for v_row in select a.id from ogevia.caregiver_assignments a where a.organization_id = p_organization_id and a.client_id = p_client_id and a.is_active and (a.effective_end is null or a.effective_end >= v_today) order by a.id loop
      begin perform ogevia_api.end_assignment(p_organization_id, v_row.id, v_today, v_reason, null); v_ae := v_ae + 1;
      exception when sqlstate 'OGC09' then null; end;
    end loop;
  end if;
  -- the status last: a shift cannot be changed once its client is no longer active. A visit in progress refuses the status, and the whole closure rolls back.
  perform ogevia_api.set_client_status(p_organization_id, p_client_id, p_status, v_reason, null);   -- refuses a visit in progress; audit written
  return query select v_sc, v_se, v_ae, v_rm;
end;
$$;

-- Records history: one list across the kinds that can be put away, with the reason and whether it can be restored here.
create function ogevia_api.list_records_history(p_organization_id uuid, p_kind text, p_from date, p_to date, p_client_id uuid default null, p_caregiver_record_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = ogevia, pg_temp
as $$
declare v_tz text; v_out jsonb;
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if p_kind not in ('shifts', 'authorizations', 'clients', 'caregivers', 'exceptions') then raise exception 'Choose what to show' using errcode = 'OGV22'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'Choose a date range of up to a year' using errcode = 'OGV22'; end if;
  select o.timezone into v_tz from ogevia.organizations o where o.id = p_organization_id;
  if p_kind = 'shifts' then
    if not (ogevia.has_permission(p_organization_id, 'shifts.manage') or ogevia.has_permission(p_organization_id, 'visits.manage')) then raise exception 'You do not have permission to see this' using errcode = 'OGA03'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'kind', 'shift', 'date', (s.starts_at at time zone v_tz)::date, 'status', case when s.archived_at is not null then 'archived' else s.status::text end,
             'clientCode', c.client_code, 'serviceName', sv.name, 'caregiverName', case when cr.id is not null then coalesce(cr.preferred_name, cr.first_name) || ' ' || cr.last_name end,
             'reason', coalesce(s.archive_reason, s.cancel_reason), 'archivedAt', s.archived_at, 'restorable', s.archived_at is not null) order by s.starts_at desc), '[]'::jsonb) into v_out
    from ogevia.shifts s join ogevia.clients c on c.id = s.client_id left join ogevia.services sv on sv.id = s.service_id
    left join ogevia.caregiver_records cr on cr.organization_id = s.organization_id and cr.deleted_at is null and (cr.id = s.caregiver_record_id or (s.caregiver_record_id is null and cr.linked_user_id = s.caregiver_user_id))
    where s.organization_id = p_organization_id and (s.status in ('cancelled', 'no_show') or s.archived_at is not null)
      and (s.starts_at at time zone v_tz)::date between p_from and p_to
      and (p_client_id is null or s.client_id = p_client_id) and (p_caregiver_record_id is null or cr.id = p_caregiver_record_id);
  elsif p_kind = 'authorizations' then
    if not ogevia.has_permission(p_organization_id, 'authorizations.read') then raise exception 'You do not have permission to see this' using errcode = 'OGA03'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'kind', 'authorization', 'date', a.period_start, 'status', 'voided', 'clientCode', c.client_code, 'serviceName', sv.name,
             'reason', (select l.reason from ogevia.audit_events l where l.organization_id = a.organization_id and l.entity_id = a.id and l.action = 'authorization.voided' order by l.occurred_at desc limit 1),
             'archivedAt', a.deleted_at, 'restorable', true) order by a.deleted_at desc), '[]'::jsonb) into v_out
    from ogevia.client_authorizations a join ogevia.clients c on c.id = a.client_id left join ogevia.services sv on sv.id = a.service_id
    where a.organization_id = p_organization_id and a.deleted_at is not null and a.is_current and a.period_start <= p_to and a.period_end >= p_from and (p_client_id is null or a.client_id = p_client_id);
  elsif p_kind = 'clients' then
    if not ogevia.has_permission(p_organization_id, 'clients.manage') then raise exception 'You do not have permission to see this' using errcode = 'OGA03'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', 'client', 'date', (c.updated_at at time zone v_tz)::date, 'status', c.status::text, 'clientCode', c.client_code,
             'reason', (select l.reason from ogevia.audit_events l where l.organization_id = c.organization_id and l.entity_id = c.id and l.action = 'client.status_changed' order by l.occurred_at desc limit 1),
             'restorable', true) order by c.updated_at desc), '[]'::jsonb) into v_out
    from ogevia.clients c where c.organization_id = p_organization_id and c.deleted_at is null and c.status <> 'active' and (c.updated_at at time zone v_tz)::date between p_from and p_to and (p_client_id is null or c.id = p_client_id);
  elsif p_kind = 'caregivers' then
    if not ogevia.has_permission(p_organization_id, 'caregivers.manage') then raise exception 'You do not have permission to see this' using errcode = 'OGA03'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'kind', 'caregiver', 'date', coalesce(r.separation_effective_date, (r.employment_changed_at at time zone v_tz)::date), 'status', r.employment_status,
             'caregiverName', coalesce(r.preferred_name, r.first_name) || ' ' || r.last_name, 'reason', r.employment_reason, 'restorable', true) order by r.employment_changed_at desc nulls last), '[]'::jsonb) into v_out
    from ogevia.caregiver_records r where r.organization_id = p_organization_id and r.deleted_at is null and r.employment_status <> 'active'
      and coalesce(r.separation_effective_date, (r.employment_changed_at at time zone v_tz)::date, p_from) between p_from and p_to and (p_caregiver_record_id is null or r.id = p_caregiver_record_id);
  else
    if not ogevia.has_permission(p_organization_id, 'visits.manage') then raise exception 'You do not have permission to see this' using errcode = 'OGA03'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'kind', 'exception', 'date', (e.opened_at at time zone v_tz)::date, 'status', case when e.resolution_code = 'not_applicable' then 'not_applicable' else e.status::text end,
             'exceptionKind', e.kind, 'reason', e.resolution, 'restorable', false) order by e.opened_at desc), '[]'::jsonb) into v_out
    from ogevia.visit_exceptions e where e.organization_id = p_organization_id and e.status in ('resolved', 'dismissed') and (e.opened_at at time zone v_tz)::date between p_from and p_to;
  end if;
  return jsonb_build_object('records', v_out);
end;
$$;

do $$
declare f text;
begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'ogevia_api' and p.proname in ('bulk_cancel_shifts', 'archive_shifts', 'restore_shifts', 'void_client_authorization', 'restore_client_authorization',
                                                              'client_closure_impact', 'close_client_service', 'list_records_history') loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to ogevia_app', f);
  end loop;
end $$;
