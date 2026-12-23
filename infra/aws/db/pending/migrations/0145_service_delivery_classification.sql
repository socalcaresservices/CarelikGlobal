-- 0145 (PENDING: infra/aws/db/pending) | CLASS: ADDITIVE for tables (none) + one REPLACED function body | Not applied to any database.
-- Service delivery classification: ONE derived answer to "was this scheduled shift actually delivered?", used by the missed-visit list and the
-- Direct Hire coverage view, so scheduled time and actual time are compared in exactly one place.
--
-- WHY: the existing missed-visit list (0089) treated a shift as delivered only when a visit was LINKED to it. Care delivered at a client-requested
-- different time on the same day, without that link, left the shift listed as missed AND the visit as unscheduled (double count). Nothing compared
-- delivered minutes with scheduled minutes, and flexible-scheduling (EOR) caregivers were listed like fixed-schedule ones.
--
-- RULES (derived at read time; nothing is stored, no schedule or visit time is ever changed):
--  * A visit is evidence for a shift when it is LINKED (scheduled_shift_id), or, when unlinked, it is the ONE same-service, same-client, same-caregiver
--    visit on the shift's AGENCY-LOCAL calendar day AND that shift is the visit's only candidate. Any other candidate pattern (two visits for one shift,
--    one visit for two shifts) is 'needs_review_multiple_matches': never guessed, a visit is never matched to two shifts.
--  * Only a SIGNED (verified) visit makes a shift completed. A draft is 'in_progress'; awaiting signature or administrator review is 'unverified'.
--  * Signed visit: delivered minutes (worked_minutes) short of scheduled minutes by MORE than the agency's visit variance rule (0050) = 'partial_service';
--    otherwise start or end differing from the schedule by more than the agency's material-time-change setting (0124) = 'completed_time_changed';
--    otherwise 'completed'. A longer visit is not partial. Authorization limits are NOT bypassed: this function only reads.
--  * No evidence: cancelled shift = 'cancelled'; an office reconciliation decision (0067/0071) or a voided-as-not-delivered visit is honoured; a
--    recorded no-show = 'confirmed_missed'; a call-out = 'called_out'; before the start = 'upcoming'; within the agency's overdue-grace minutes after
--    the start = 'start_not_verified'; later but before the end = 'overdue_start'; after the end = 'possible_missed'.
--  * Scheduling mode: only FIXED-schedule caregivers raise schedule alerts (alert_eligible). A FLEXIBLE (EOR) caregiver's lack of a shift or visit is not a
--    missed shift; those caregivers are monitored by monthly utilisation instead. Hire type is returned for filtering; it never changes the rules.
--
-- CHANGES AN EXISTING FUNCTION: ogevia_api.list_missing_scheduled_visits (0089) keeps its signature and columns. It now lists a shift only when the
-- classification is possible_missed (fixed schedule), confirmed_missed, held_review, delivered_unverified or needs_review_multiple_matches. So a shift
-- delivered at another time no longer appears. Everything the old list showed for a shift with no evidence still appears. Rollback restores the 0089 body.
-- NEW: ogevia.service_delivery_rows (internal), ogevia_api.list_service_delivery (read-only, visits.read).

create function ogevia.service_delivery_rows(p_org uuid, p_from date, p_to date)
returns table (
  shift_id uuid, client_id uuid, service_id uuid, caregiver_user_id uuid, caregiver_record_id uuid,
  starts_at timestamptz, ends_at timestamptz, shift_status text, scheduled_minutes integer,
  hire_type text, scheduling_mode text, alert_eligible boolean,
  visit_id uuid, visit_status text, match_basis text,
  actual_start timestamptz, actual_end timestamptz, delivered_minutes integer,
  status text, time_changed boolean, shortfall_minutes integer, needs_attention boolean
)
language sql stable security definer set search_path = ogevia, pg_temp as $$
  with cfg as (
    select (q.x).overdue_grace_minutes as grace, (q.x).material_time_change_minutes as material
    from (select ogevia.vv_settings(p_org) as x) q
  ), sh as (
    select s.id, s.client_id, s.service_id, s.caregiver_user_id, s.caregiver_record_id, s.starts_at, s.ends_at, s.status::text as shift_status,
           ogevia.organization_local_date(s.organization_id, s.starts_at) as ldate,
           floor(extract(epoch from s.ends_at - s.starts_at) / 60)::integer as sched_min,
           cr.hire_type, coalesce(cr.scheduling_mode, 'fixed') as scheduling_mode
    from ogevia.shifts s
    left join lateral (
      select r.hire_type, r.scheduling_mode from ogevia.caregiver_records r
      where r.organization_id = s.organization_id and r.deleted_at is null
        and (r.id = s.caregiver_record_id or (s.caregiver_record_id is null and r.linked_user_id = s.caregiver_user_id))
      limit 1) cr on true
    where s.organization_id = p_org
      and (p_from is null or ogevia.organization_local_date(s.organization_id, s.starts_at) >= p_from)
      and (p_to is null or ogevia.organization_local_date(s.organization_id, s.starts_at) <= p_to)
  ), vis as (
    select v.* from ogevia.service_visits v
    where v.organization_id = p_org and v.status not in ('voided', 'corrected')
      and (p_from is null or v.service_date >= p_from - 1) and (p_to is null or v.service_date <= p_to + 1)
  ), linked as (
    select distinct on (v.scheduled_shift_id) v.scheduled_shift_id as shift_id, v.id as visit_id
    from vis v join sh on sh.id = v.scheduled_shift_id
    order by v.scheduled_shift_id, v.created_at desc, v.id desc
  ), cand as (
    select sh.id as shift_id, v.id as visit_id
    from sh join vis v on v.scheduled_shift_id is null
      and v.client_id = sh.client_id and v.service_id = sh.service_id and v.service_date = sh.ldate
      and ((sh.caregiver_user_id is not null and v.caregiver_user_id = sh.caregiver_user_id)
        or (sh.caregiver_record_id is not null and v.caregiver_record_id = sh.caregiver_record_id))
    where sh.shift_status <> 'cancelled' and sh.service_id is not null
      and not exists (select 1 from linked l where l.shift_id = sh.id)
  ), cand_n as (
    select c.shift_id, c.visit_id,
           count(*) over (partition by c.shift_id) as per_shift, count(*) over (partition by c.visit_id) as per_visit
    from cand c
  ), pick as (
    select l.shift_id, l.visit_id, 'linked'::text as basis from linked l
    union all
    select n.shift_id, n.visit_id, 'same_day_match' from cand_n n where n.per_shift = 1 and n.per_visit = 1
    union all
    select distinct n.shift_id, null::uuid, 'ambiguous' from cand_n n where not (n.per_shift = 1 and n.per_visit = 1)
  ), j as (
    select sh.*, p.basis, v.id as vid, v.status::text as vstatus, v.time_in, v.time_out,
           coalesce(v.worked_minutes, case when v.time_out is not null then floor(extract(epoch from v.time_out - v.time_in) / 60)::integer end) as delivered,
           (select min(e.minutes) from ogevia.effective_visit_variance_rule(p_org, sh.ldate) e) as variance,
           (select d.outcome from ogevia.shift_reconciliations d where d.shift_id = sh.id order by d.decided_at desc, d.id desc limit 1) as recon,
           exists (select 1 from ogevia.service_visits x join ogevia.audit_events e on e.entity_id = x.id
                    where x.scheduled_shift_id = sh.id and x.status = 'voided' and e.action = 'service_visit.voided' and e.after_state ->> 'service_delivered' = 'false') as voided_undelivered
    from sh left join pick p on p.shift_id = sh.id left join vis v on v.id = p.visit_id
  ), k as (
    select j.*, cfg.grace, cfg.material,
           (j.vid is not null and (abs(extract(epoch from j.time_in - j.starts_at)) > cfg.material * 60
              or (j.time_out is not null and abs(extract(epoch from j.time_out - j.ends_at)) > cfg.material * 60))) as tchg
    from j cross join cfg
  ), z as (
    select k.*,
      case
        when k.shift_status = 'cancelled' then 'cancelled'
        when k.vid is not null and k.vstatus = 'draft' then 'in_progress'
        when k.vid is not null and k.vstatus = 'signed' then
          case when k.delivered is not null and k.sched_min - k.delivered > k.variance then 'partial_service'
               when k.tchg then 'completed_time_changed' else 'completed' end
        when k.vid is not null then 'unverified'
        when k.basis = 'ambiguous' then 'needs_review_multiple_matches'
        when k.recon = 'no_service_delivered' or k.voided_undelivered then 'reviewed_not_delivered'
        when k.recon = 'delivered_unverified' then 'delivered_unverified'
        when k.recon = 'hold_service_may_have_occurred' then 'held_review'
        when k.shift_status = 'no_show' then 'confirmed_missed'
        when ogevia.shift_is_called_out(k.id) then 'called_out'
        when now() < k.starts_at then 'upcoming'
        when now() < k.starts_at + make_interval(mins => k.grace) then 'start_not_verified'
        when now() < k.ends_at then 'overdue_start'
        else 'possible_missed'
      end as st
    from k
  )
  select z.id, z.client_id, z.service_id, z.caregiver_user_id, z.caregiver_record_id, z.starts_at, z.ends_at, z.shift_status, z.sched_min,
         z.hire_type, z.scheduling_mode, z.scheduling_mode = 'fixed',
         z.vid, z.vstatus, coalesce(z.basis, 'none'), z.time_in, z.time_out, z.delivered,
         z.st, coalesce(z.tchg, false),
         case when z.delivered is not null then z.sched_min - z.delivered end,
         (z.scheduling_mode = 'fixed' and z.st in ('possible_missed', 'overdue_start', 'partial_service', 'needs_review_multiple_matches', 'held_review'))
  from z
$$;
revoke all on function ogevia.service_delivery_rows(uuid, date, date) from public;

create function ogevia_api.list_service_delivery(
  p_organization_id uuid, p_from date, p_to date,
  p_client_id uuid default null, p_service_id uuid default null, p_caregiver_user_id uuid default null,
  p_status text default null, p_attention_only boolean default false
)
returns table (
  shift_id uuid, client_id uuid, client_code text, service_id uuid, service_name text, caregiver_user_id uuid, caregiver_name text,
  hire_type text, scheduling_mode text, starts_at timestamptz, ends_at timestamptz, scheduled_minutes integer,
  status text, match_basis text, visit_id uuid, visit_status text, actual_start timestamptz, actual_end timestamptz,
  delivered_minutes integer, shortfall_minutes integer, time_changed boolean, needs_attention boolean, alert_eligible boolean
)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'visits.read') then raise exception 'Visit report access required' using errcode = 'OGA03'; end if;
  if p_from is not null and p_to is not null and p_to < p_from then raise exception 'Choose a valid date range' using errcode = 'OGV22'; end if;
  return query
  select d.shift_id, d.client_id, c.client_code, d.service_id, sv.name, d.caregiver_user_id,
         coalesce(nullif(btrim(concat_ws(' ', cr.first_name, cr.last_name)), ''), u.display_name, 'Unassigned'),
         d.hire_type, d.scheduling_mode, d.starts_at, d.ends_at, d.scheduled_minutes,
         d.status, d.match_basis, d.visit_id, d.visit_status, d.actual_start, d.actual_end,
         d.delivered_minutes, d.shortfall_minutes, d.time_changed, d.needs_attention, d.alert_eligible
  from ogevia.service_delivery_rows(p_organization_id, p_from, p_to) d
  join ogevia.clients c on c.id = d.client_id
  left join ogevia.services sv on sv.id = d.service_id
  left join ogevia.caregiver_records cr on cr.id = d.caregiver_record_id
  left join ogevia.app_users u on u.id = d.caregiver_user_id
  where (p_client_id is null or d.client_id = p_client_id)
    and (p_service_id is null or d.service_id = p_service_id)
    and (p_caregiver_user_id is null or d.caregiver_user_id = p_caregiver_user_id)
    and (p_status is null or d.status = p_status)
    and (not p_attention_only or d.needs_attention)
  order by d.starts_at, d.shift_id;
end;
$$;
revoke all on function ogevia_api.list_service_delivery(uuid, date, date, uuid, uuid, uuid, text, boolean) from public;
grant execute on function ogevia_api.list_service_delivery(uuid, date, date, uuid, uuid, uuid, text, boolean) to ogevia_app;

-- The missed-visit list now reads the SAME classification (same signature and columns as 0089).
create or replace function ogevia_api.list_missing_scheduled_visits(
  p_organization_id uuid, p_from date, p_to date,
  p_client_id uuid default null, p_service_id uuid default null, p_caregiver_user_id uuid default null
)
returns table (shift_id uuid, client_id uuid, client_code text, service_name text,
  caregiver_name text, starts_at timestamptz, ends_at timestamptz, can_record boolean)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'visits.read') then raise exception 'Visit report access required' using errcode = 'OGA03'; end if;
  if p_from is not null and p_to is not null and p_to < p_from then raise exception 'Choose a valid date range' using errcode = 'OGV22'; end if;
  return query select d.shift_id, d.client_id, c.client_code, sv.name,
    coalesce(nullif(btrim(concat_ws(' ', cr.first_name, cr.last_name)), ''), u.display_name, 'Unassigned'),
    d.starts_at, d.ends_at, d.service_id is not null and (d.caregiver_record_id is not null or d.caregiver_user_id is not null)
  from ogevia.service_delivery_rows(p_organization_id, p_from, p_to) d
  join ogevia.clients c on c.id = d.client_id
  left join ogevia.services sv on sv.id = d.service_id
  left join ogevia.caregiver_records cr on cr.id = d.caregiver_record_id
  left join ogevia.app_users u on u.id = d.caregiver_user_id
  where d.ends_at < now()
    and (d.status in ('confirmed_missed', 'held_review', 'delivered_unverified', 'needs_review_multiple_matches') or (d.status = 'possible_missed' and d.alert_eligible))
    and (p_client_id is null or d.client_id = p_client_id)
    and (p_service_id is null or d.service_id = p_service_id)
    and (p_caregiver_user_id is null or d.caregiver_user_id = p_caregiver_user_id)
  order by d.starts_at, d.shift_id;
end;
$$;
revoke all on function ogevia_api.list_missing_scheduled_visits(uuid,date,date,uuid,uuid,uuid) from public;
grant execute on function ogevia_api.list_missing_scheduled_visits(uuid,date,date,uuid,uuid,uuid) to ogevia_app;
