-- READ-ONLY trace for two TEST findings (owner decision 2026-12-22): "7 worked / 3 vs 4 billable" and "approved 0.07 h / $2.13 shows zero billable".
-- Changes nothing: one read-only transaction, SELECT only. Shows visit numbers and dates only: no names, no client codes, no contact details.
-- Edit the two dates below (the month the owner saw), then run every statement in order in a psql session on the AWS TEST database:
--   psql "$TEST_DATABASE_URL" -v from=2026-12-01 -v to=2026-12-31 -f TEST_READONLY_BILLING_TRACE.sql
-- The figures use the SAME rules as the screens: Monthly chain "Billable" = visit.billable_minutes + accepted late-confirmation minutes over visits in any state (0081, usage CTE);
-- Hours "Billable" = billable minutes of SIGNED visits only; in-review visits are shown as Pending (0081, vagg CTE).
begin read only;

\echo '=== A. One row per visit: every figure the two reports use ==='
select v.visit_number_snapshot as visit, v.service_date, v.status,
       coalesce(v.worked_minutes, 0)   as worked,
       coalesce(v.verified_minutes, 0) as verified,
       coalesce(v.billable_minutes, 0) as billable_on_visit,
       coalesce(l.late_accepted, 0)    as late_accepted,
       coalesce(v.billable_minutes, 0) + coalesce(l.late_accepted, 0)                                   as chain_billable,
       case when v.status = 'signed' then coalesce(v.billable_minutes, 0) else 0 end                      as hours_billable_signed,
       case when v.status = 'administrator_review' then coalesce(v.billable_minutes, 0) else 0 end        as hours_in_review,
       a.approved_minutes, a.billable_minutes_at_approval, a.rate_cents, a.amount_cents
  from ogevia.service_visits v
  left join lateral (select sum(d.accepted_minutes)::int as late_accepted from ogevia.visit_review_decisions d
                      where d.visit_id = v.id and d.revoked_at is null and d.decision = 'accept_late_confirmation') l on true
  left join lateral (select b.approved_minutes, b.billable_minutes_at_approval, b.rate_cents, b.amount_cents from ogevia.billing_approvals b
                      where b.visit_id = v.id and b.voided_at is null order by b.approved_at desc limit 1) a on true
 where v.service_date between :'from' and :'to'
   and v.status in ('signed', 'administrator_review', 'awaiting_signature')
 order by v.service_date, v.visit_number_snapshot;

\echo '=== B. The same month by authorization: Chain Billable against Hours Billable, Pending and Rounding ==='
select x.lineage_id,
       sum(x.worked) as worked,
       sum(x.billable + x.late)                                         as chain_billable,
       sum(x.billable) filter (where x.status = 'signed')                as hours_billable_signed,
       sum(x.late) filter (where x.status = 'administrator_review')     as hours_late_accepted,
       sum(x.billable) filter (where x.status = 'administrator_review') as hours_in_review,
       coalesce(max(r.rounding), 0)                                     as rounding_adjustment
  from (select va.lineage_id, v.status, coalesce(v.worked_minutes, 0) as worked, coalesce(v.billable_minutes, 0) as billable,
               coalesce((select sum(d.accepted_minutes) from ogevia.visit_review_decisions d where d.visit_id = v.id and d.revoked_at is null and d.decision = 'accept_late_confirmation'), 0)::int as late
          from ogevia.service_visits v join ogevia.client_authorizations va on va.id = v.service_authorization_id
         where v.service_date between :'from' and :'to' and v.status in ('signed', 'administrator_review', 'awaiting_signature')) x
  left join (select authorization_lineage_id as lineage_id, sum(adjustment_minutes)::int as rounding from ogevia.billing_rounding_adjustments
              where voided_at is null and service_date between :'from' and :'to' group by 1) r on r.lineage_id = x.lineage_id
 group by x.lineage_id order by x.lineage_id;

\echo '=== C. The approval of $2.13 / 4 minutes (0.07 h): its visit, any late-confirmation decision, and what the visit record says ==='
select b.id as approval, b.approved_at, b.approved_minutes, b.billable_minutes_at_approval, b.rate_cents, b.amount_cents, b.voided_at,
       v.visit_number_snapshot as visit, v.service_date, v.status, v.worked_minutes, v.billable_minutes as billable_on_visit,
       d.decision, d.accepted_minutes, d.revoked_at as decision_revoked_at
  from ogevia.billing_approvals b
  join ogevia.service_visits v on v.id = b.visit_id
  left join ogevia.visit_review_decisions d on d.visit_id = v.id and d.revoked_at is null
 where b.amount_cents = 213 or b.approved_minutes = 4
 order by b.approved_at desc;

\echo '=== D. Every active review decision on visits in review this month (what makes a visit billing-eligible) ==='
select v.visit_number_snapshot as visit, v.status, d.decision, d.accepted_minutes, d.decided_at, d.revoked_at
  from ogevia.service_visits v
  left join ogevia.visit_review_decisions d on d.visit_id = v.id and d.revoked_at is null
 where v.service_date between :'from' and :'to' and v.status = 'administrator_review'
 order by v.service_date, v.visit_number_snapshot;

rollback;
