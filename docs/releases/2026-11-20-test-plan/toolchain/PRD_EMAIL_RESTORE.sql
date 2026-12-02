-- PRODUCTION WRITE (ogevia_prd), run only by PRD_EMAIL_HOLD.sh restore after a typed confirmation. Puts HELD rows (and only those) back to queued so the email function sends them.
-- Use only after the owner decides the held backlog should go out (for example after recipients are opened up). Counts only; nothing is read or printed beyond counts.
begin;
set local row_security = off;
set local lock_timeout = '10s';
with r as (
  update ogevia.notification_deliveries set status = 'queued', last_error_code = null, next_attempt_at = now(), updated_at = now()
   where channel = 'email' and status = 'skipped' and last_error_code = 'held_before_email' returning 1
)
select '1 RESTORED notification email deliveries' as check, count(*)::text as value from r;
with r as (
  update ogevia.coverage_report_deliveries set status = 'queued', last_error_code = null, next_attempt_at = now(), updated_at = now()
   where status = 'skipped' and last_error_code = 'held_before_email' returning 1
)
select '2 RESTORED coverage digest deliveries' as check, count(*)::text as value from r;
commit;
