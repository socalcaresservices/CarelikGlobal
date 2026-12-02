-- READ-ONLY production check before the email stage (ogevia_prd). Counts only; no name, address, message or client record is returned. Writes nothing.
--   run through the approved access window:  bash PRD_READONLY_SQL.sh PRD_EMAIL_BACKLOG.sql
-- Answers: how many email deliveries are already queued (they would be attempted within 5 minutes of the email function existing), and does migration 0134 exist yet.
begin read only;
select '1 notification email deliveries' as check, status as value, count(*)::text as detail from ogevia.notification_deliveries where channel = 'email' group by status order by status;
select '2 coverage digest deliveries' as check, status as value, count(*)::text as detail from ogevia.coverage_report_deliveries group by status order by status;
select '3 migration 0134 recorded' as check, count(*)::text as value, '' as detail from ogevia_meta.schema_migrations where version::text like '0134%';
rollback;
