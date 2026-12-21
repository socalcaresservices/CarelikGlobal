-- 0147 Monthly utilisation projection and checkpoints (TEST only; not applied anywhere).
-- CLASS: additive. One table (per-agency settings), two settings functions, one read function. Existing records and functions are untouched.
-- ONE source of truth: every minute figure comes from ogevia_api.list_monthly_service_summary (the 0079 "one bucket" accounting). This function only ADDS time-based
-- projection, pace, checkpoints and the caregiver-mix context. It does not recompute authorized, billable, pending or reserved minutes.
-- Definitions (per client and service authorization, agency-local month):
--   used_minutes       = Billable + Rounding + Pending  (verified/confirmed work plus work waiting for confirmation). Reserved/scheduled time is NOT used time.
--   scheduled_ahead    = reserved time still ahead or underway. Reserved time already in the past and not reconciled is reported separately and is never projected as delivered.
--   projected_minutes  = Fixed-schedule caregivers: used + scheduled_ahead.  Flexible/EOR caregivers: the month-to-date pace (used / days elapsed x days in month),
--                        because no schedule is expected. Mixed or unassigned: the schedule-based figure.
--   projected_unused   = max(authorized - projected, 0). No carry-over is assumed: unused time in a month is reported as unused.
-- Thresholds (at_risk_percent, behind_pace_percent) and checkpoint days are PER AGENCY and editable. The defaults (Day 10/15/20/25, 85%, 15%) are PROPOSED values, not payer rules.
-- A missed scheduled shift is never inferred from a missing schedule: EOR/flexible caregivers raise no missed-shift alert here or in 0145.
-- Rollback: rollback/0147_utilisation_projection.down.sql drops the functions and the table (refuses while any agency has saved settings).

create table ogevia.utilisation_settings (
  organization_id uuid primary key references ogevia.organizations(id),
  checkpoint_days integer[] not null default '{10,15,20,25}',
  at_risk_percent integer not null default 85 check (at_risk_percent between 1 and 100),
  behind_pace_percent integer not null default 15 check (behind_pace_percent between 1 and 100),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
alter table ogevia.utilisation_settings enable row level security;
revoke all on ogevia.utilisation_settings from public;

create function ogevia_api.get_utilisation_settings(p_organization_id uuid)
returns table (checkpoint_days integer[], at_risk_percent integer, behind_pace_percent integer, is_default boolean)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'visits.read') then raise exception 'Visit report access required' using errcode = 'OGA03'; end if;
  return query select coalesce(s.checkpoint_days, '{10,15,20,25}'::integer[]), coalesce(s.at_risk_percent, 85), coalesce(s.behind_pace_percent, 15), s.organization_id is null
    from (select 1) d left join ogevia.utilisation_settings s on s.organization_id = p_organization_id;
end;
$$;

create function ogevia_api.save_utilisation_settings(p_organization_id uuid, p_checkpoint_days integer[], p_at_risk_percent integer, p_behind_pace_percent integer)
returns void language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_i integer;
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'organization.update') then raise exception 'You do not have permission to change these settings' using errcode = 'OGA03'; end if;
  if p_checkpoint_days is null or coalesce(array_length(p_checkpoint_days, 1), 0) not between 1 and 6 then raise exception 'Choose 1 to 6 checkpoint days' using errcode = 'OGV22'; end if;
  for v_i in 1 .. array_length(p_checkpoint_days, 1) loop
    if p_checkpoint_days[v_i] is null or p_checkpoint_days[v_i] not between 1 and 28 then raise exception 'Checkpoint days must be between 1 and 28' using errcode = 'OGV22'; end if;
    if v_i > 1 and p_checkpoint_days[v_i] <= p_checkpoint_days[v_i - 1] then raise exception 'Checkpoint days must be in increasing order' using errcode = 'OGV22'; end if;
  end loop;
  if p_at_risk_percent is null or p_at_risk_percent not between 1 and 100 or p_behind_pace_percent is null or p_behind_pace_percent not between 1 and 100 then
    raise exception 'Percentages must be between 1 and 100' using errcode = 'OGV22';
  end if;
  insert into ogevia.utilisation_settings as s (organization_id, checkpoint_days, at_risk_percent, behind_pace_percent, updated_by)
  values (p_organization_id, p_checkpoint_days, p_at_risk_percent, p_behind_pace_percent, ogevia.current_user_id())
  on conflict (organization_id) do update set checkpoint_days = excluded.checkpoint_days, at_risk_percent = excluded.at_risk_percent,
    behind_pace_percent = excluded.behind_pace_percent, updated_by = excluded.updated_by, updated_at = now();
  perform ogevia.write_audit(p_organization_id, 'utilisation_settings.saved', 'organizations', p_organization_id, null,
    jsonb_build_object('checkpoint_days', p_checkpoint_days, 'at_risk_percent', p_at_risk_percent, 'behind_pace_percent', p_behind_pace_percent), null);
end;
$$;

create function ogevia_api.get_monthly_utilisation(p_organization_id uuid, p_month_start date, p_as_of date default null, p_client_id uuid default null, p_service_id uuid default null)
returns table (
  client_id uuid, client_code text, service_id uuid, service_code text, service_name text, authorization_lineage_id uuid,
  service_model text,                       -- direct_fixed | eor_flexible | mixed | unassigned
  month_start date, as_of date, days_in_month integer, days_elapsed integer, month_closed boolean,
  authorized_minutes integer, used_minutes integer, billable_minutes integer, rounding_minutes integer, pending_minutes integer,
  scheduled_ahead_minutes integer, needs_reconciliation_minutes integer, hours_left_minutes integer,
  expected_by_now_minutes integer, pace_gap_minutes integer,
  projected_minutes integer, projection_basis text, projected_unused_minutes integer, projected_utilisation_percent integer,
  last_checkpoint_day integer, next_checkpoint_day integer, checkpoint_reached boolean,
  unsigned_visit_count integer, review_visit_count integer,
  status text, needs_attention boolean, attention_reasons text[]
)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare
  v_m0 date := date_trunc('month', p_month_start::timestamp)::date;
  v_m1 date;
  v_today date := ogevia.organization_local_date(p_organization_id, now());
  v_asof date;
  v_dim integer; v_elapsed integer; v_closed boolean;
  v_days integer[]; v_risk integer; v_behind integer;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'visits.read') then raise exception 'Visit report access required' using errcode = 'OGA03'; end if;
  v_m1 := (v_m0 + interval '1 month')::date; v_dim := v_m1 - v_m0;
  v_asof := coalesce(p_as_of, v_today);
  v_closed := v_asof >= v_m1;
  v_elapsed := greatest(0, least(v_asof, v_m1 - 1) - v_m0 + 1);
  select coalesce(s.checkpoint_days, '{10,15,20,25}'::integer[]), coalesce(s.at_risk_percent, 85), coalesce(s.behind_pace_percent, 15)
    into v_days, v_risk, v_behind from (select 1) d left join ogevia.utilisation_settings s on s.organization_id = p_organization_id;
  return query
  with base as (
    select s.*, 
      (s.hours_billable_minutes + s.hours_rounding_minutes + s.hours_pending_minutes) as used,
      (s.reserved_ahead_minutes + s.reserved_underway_minutes) as ahead
    from ogevia_api.list_monthly_service_summary(p_organization_id, v_m0, p_client_id) s
    where p_service_id is null or s.service_id = p_service_id
  ),
  mix as (
    select b.client_id, b.service_id,
      bool_or(coalesce(cr.scheduling_mode, 'fixed') = 'fixed') as has_fixed,
      bool_or(cr.scheduling_mode = 'flexible') as has_flexible,
      count(a.id) as n
    from base b
    left join ogevia.caregiver_assignments a on a.organization_id = p_organization_id and a.client_id = b.client_id and a.service_id = b.service_id and a.is_active
         and a.effective_start < v_m1 and (a.effective_end is null or a.effective_end >= v_m0)
    left join ogevia.caregiver_records cr on cr.organization_id = p_organization_id and cr.linked_user_id = a.caregiver_user_id and cr.deleted_at is null
    group by b.client_id, b.service_id
  ),
  vis as (
    select v.client_id, v.service_id,
      count(*) filter (where v.status = 'awaiting_signature')::integer as unsigned_n,
      count(*) filter (where v.status = 'administrator_review')::integer as review_n
    from ogevia.service_visits v
    where v.organization_id = p_organization_id and v.service_date >= v_m0 and v.service_date < v_m1 and v.status in ('awaiting_signature', 'administrator_review')
    group by v.client_id, v.service_id
  ),
  calc as (
    select b.*, 
      case when m.n is null or m.n = 0 then 'unassigned' when m.has_flexible and not m.has_fixed then 'eor_flexible' when m.has_flexible and m.has_fixed then 'mixed' else 'direct_fixed' end as model,
      coalesce(x.unsigned_n, 0) as unsigned_n, coalesce(x.review_n, 0) as review_n
    from base b left join mix m on m.client_id = b.client_id and m.service_id = b.service_id left join vis x on x.client_id = b.client_id and x.service_id = b.service_id
  ),
  proj as (
    select c.*,
      case when v_closed then c.used
           when c.model = 'eor_flexible' then case when v_elapsed > 0 then round(c.used::numeric / v_elapsed * v_dim)::integer else 0 end
           else c.used + c.ahead end as projected,
      case when v_closed then 'month_closed' when c.model = 'eor_flexible' then 'month_to_date_pace' else 'schedule' end as basis,
      round(c.authorized_minutes::numeric * v_elapsed / v_dim)::integer as expected
    from calc c
  )
  select p.client_id, p.client_code, p.service_id, p.service_code, p.service_name, p.authorization_lineage_id, p.model,
    v_m0, v_asof, v_dim, v_elapsed, v_closed,
    p.authorized_minutes, p.used, p.hours_billable_minutes, p.hours_rounding_minutes, p.hours_pending_minutes,
    p.ahead, p.reserved_reconcile_minutes, p.hours_left_minutes,
    p.expected, p.used - p.expected,
    p.projected, p.basis, greatest(p.authorized_minutes - p.projected, 0),
    case when p.authorized_minutes > 0 then round(p.projected * 100.0 / p.authorized_minutes)::integer end,
    (select max(d) from unnest(v_days) d where d <= v_elapsed), (select min(d) from unnest(v_days) d where d > v_elapsed and not v_closed),
    exists (select 1 from unnest(v_days) d where d <= v_elapsed),
    p.unsigned_n, p.review_n,
    st.status,
    cardinality(st.reasons) > 0, st.reasons
  from proj p
  cross join lateral (
    select s.status,
      array_remove(array[
        case when s.status in ('over_authorization', 'projected_over', 'at_risk', 'behind_pace') then s.status end,
        case when p.unsigned_n > 0 then 'unsigned_visits' end,
        case when p.review_n > 0 then 'visits_in_review' end,
        case when p.reserved_reconcile_minutes > 0 then 'needs_reconciliation' end], null) as reasons
    from (select case
        when p.authorized_minutes = 0 then 'no_authorized_time'
        when v_elapsed = 0 and not v_closed then 'not_started'
        when p.used > p.authorized_minutes then 'over_authorization'
        when v_closed then 'month_closed'
        when p.projected > p.authorized_minutes then 'projected_over'
        when not exists (select 1 from unnest(v_days) d where d <= v_elapsed) then 'monitoring'
        when p.projected * 100 < v_risk::bigint * p.authorized_minutes then 'at_risk'
        when p.used * 100 < (100 - v_behind)::bigint * p.expected then 'behind_pace'
        else 'on_track' end as status) s
  ) st
  order by p.client_code, p.service_name, p.authorization_lineage_id;
end;
$$;

revoke all on function ogevia_api.get_utilisation_settings(uuid) from public;
revoke all on function ogevia_api.save_utilisation_settings(uuid, integer[], integer, integer) from public;
revoke all on function ogevia_api.get_monthly_utilisation(uuid, date, date, uuid, uuid) from public;
grant execute on function ogevia_api.get_utilisation_settings(uuid) to ogevia_app;
grant execute on function ogevia_api.save_utilisation_settings(uuid, integer[], integer, integer) to ogevia_app;
grant execute on function ogevia_api.get_monthly_utilisation(uuid, date, date, uuid, uuid) to ogevia_app;
