-- 0128 rollback (PENDING). SAFE for alerts: the migration never sent, changed or suppressed an alert; it only recorded problems and reports.
-- It drops its tables WITH their rows (issue history, daily reports, digest deliveries, settings). Audit rows already written stay (audit_events is not touched).
drop function if exists ogevia_api.list_coverage_reports(uuid, integer);
drop function if exists ogevia_api.set_coverage_readiness_settings(uuid, boolean, integer);
drop function if exists ogevia_api.get_coverage_readiness_settings(uuid);
drop function if exists ogevia_api.scan_coverage_readiness(uuid);
drop function if exists ogevia_api.list_coverage_readiness(uuid);
drop function if exists ogevia_api.system_coverage_digest_record(uuid, text, text, text);
drop function if exists ogevia_api.system_coverage_digest_claim(integer);
drop function if exists ogevia_api.system_coverage_scan_org(uuid);
drop function if exists ogevia_api.system_coverage_scan_orgs();
drop function if exists ogevia.coverage_guard(uuid);
drop function if exists ogevia.coverage_scan(uuid);
drop function if exists ogevia.coverage_check(uuid, uuid);
drop function if exists ogevia.coverage_issue_text(text);
drop table if exists ogevia.coverage_report_deliveries;
drop table if exists ogevia.coverage_exception_reports;
drop table if exists ogevia.coverage_readiness_issues;
drop table if exists ogevia.coverage_readiness_settings;
