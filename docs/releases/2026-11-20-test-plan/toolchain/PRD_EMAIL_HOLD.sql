-- PRODUCTION WRITE (ogevia_prd), run only by PRD_EMAIL_HOLD.sh after a typed confirmation. HOLDS the existing email backlog so the new email function never sends or fails it.
-- Every queued, retrying or stale-sending email delivery (notification emails and coverage digests) becomes status 'skipped' with last_error_code 'held_before_email'. Rows are kept, not deleted.
-- No message text, address or name is read or printed: counts only. One transaction; the check at the end rolls everything back if any held-eligible row remains.
begin;
set local row_security = off;
set local lock_timeout = '10s';
select '1 BEFORE notification email deliveries' as check, status as value, count(*)::text as detail from ogevia.notification_deliveries where channel = 'email' and status in ('queued', 'retry', 'sending') group by status order by status;
select '2 BEFORE coverage digest deliveries' as check, status as value, count(*)::text as detail from ogevia.coverage_report_deliveries where status in ('queued', 'retry', 'sending') group by status order by status;
with held as (
  update ogevia.notification_deliveries set status = 'skipped', last_error_code = 'held_before_email', updated_at = now()
   where channel = 'email' and status in ('queued', 'retry', 'sending') returning id, organization_id, attempts
), ev as (
  insert into ogevia.notification_delivery_events (organization_id, delivery_id, event, detail, attempt) select organization_id, id, 'skipped', 'held_before_email', attempts from held returning 1
)
select '3 HELD notification email deliveries' as check, (select count(*) from held)::text as value, (select count(*) from ev)::text as detail;
with held as (
  update ogevia.coverage_report_deliveries set status = 'skipped', last_error_code = 'held_before_email', updated_at = now()
   where status in ('queued', 'retry', 'sending') returning 1
)
select '4 HELD coverage digest deliveries' as check, count(*)::text as value, '' as detail from held;
do $$ begin
  if exists (select 1 from ogevia.notification_deliveries where channel = 'email' and status in ('queued', 'retry', 'sending'))
     or exists (select 1 from ogevia.coverage_report_deliveries where status in ('queued', 'retry', 'sending')) then
    raise exception 'a deliverable email row remains after the hold; rolled back';
  end if;
end $$;
select '5 AFTER total held (all time)' as check, 'notification email' as value, count(*)::text as detail from ogevia.notification_deliveries where last_error_code = 'held_before_email'
union all select '5 AFTER total held (all time)', 'coverage digest', count(*)::text from ogevia.coverage_report_deliveries where last_error_code = 'held_before_email';
commit;
