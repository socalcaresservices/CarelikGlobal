-- READ-ONLY, TEST. Run BEFORE applying 0178. Counts only: no names, no IDs.
-- 1. Is the 8/40 limit set to block for each agency? 2. Who would be refused a new visit today?
begin transaction read only;
select 'agencies by 8/40 mode' as check, coalesce(p.mode, 'no policy recorded') as result, count(*) as n
  from ogevia.organizations o
  left join lateral (select x.mode from ogevia.organization_work_hour_policies x where x.organization_id = o.id and x.effective_from <= now() order by x.version desc limit 1) p on true
 where o.status = 'active' group by 2;
with d as (
  select o.id, (now() at time zone o.timezone)::date as today, o.timezone as tz from ogevia.organizations o where o.status = 'active'
), w as (
  select v.organization_id, v.caregiver_user_id,
         sum(ogevia.overlap_minutes(v.time_in, coalesce(v.time_out, now()), d.today::timestamp at time zone d.tz, (d.today + 1)::timestamp at time zone d.tz)) as day_min,
         sum(ogevia.overlap_minutes(v.time_in, coalesce(v.time_out, now()), date_trunc('week', d.today::timestamp) at time zone d.tz, (date_trunc('week', d.today::timestamp) + interval '7 days') at time zone d.tz)) as week_min
    from ogevia.service_visits v join d on d.id = v.organization_id
   where v.status not in ('voided', 'corrected') and v.caregiver_user_id is not null
   group by 1, 2
)
select 'caregivers at 8 hours today or 40 this week' as check, count(*) as n from w where day_min >= 480 or week_min >= 2400;
select 'current authorizations with no hours left this month' as check, count(*) as n
  from ogevia.organizations o
  cross join lateral ogevia.hours_breakdown(o.id, (now() at time zone o.timezone)::date) h
  join ogevia.client_authorizations a on a.organization_id = o.id and a.lineage_id = h.lineage_id and a.is_current and a.deleted_at is null
   and (now() at time zone o.timezone)::date between a.period_start and a.period_end
 where o.status = 'active'
   and h.signed_minutes + h.late_accepted_minutes + h.in_review_minutes + h.rounding_minutes + h.pending_held_minutes + h.pending_unreserved_minutes
       + h.reserved_ahead_minutes + h.reserved_underway_minutes + h.reserved_reconcile_minutes >= a.monthly_authorized_minutes;
rollback;
