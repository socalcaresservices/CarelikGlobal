-- READ-ONLY production pre-flight for the January release (migrations 0170-0185, 0187, 0188; 0186 held). Names of database objects and counts only: no row data.
-- Run it days before the release and again on the night:   bash PRD_READONLY_SQL.sh PRD_JANUARY_PREFLIGHT.sql
-- 1. The ledger must read 168 rows, last 0169, before the release.
-- 2. TABLES the release changes that ogevia_owner (the role the migrations run as) does not own. A row here makes its migration stop with "must be owner of table"
--    (nothing is changed when that happens) UNLESS the table is one the tool hands over. Found on production 01/01/2027: ogevia.client_qr_cards and
--    ogevia.missing_visit_reason_labels, both owned by the admin login. PRD_PENDING_LEDGER.sh hands exactly these two to ogevia_owner inside 0171's own transaction
--    when OGEVIA_ALIGN_TABLE_OWNER=tables is set. ANY OTHER TABLE in this list: stop and report it before the release night.
-- 3. FUNCTIONS the release changes that ogevia_owner does not own. Rows here are EXPECTED and handled: PRD_PENDING_LEDGER.sh hands each one to ogevia_owner inside
--    the migration's own transaction when OGEVIA_ALIGN_OWNER=functions is set (the same step as every release since 0145).
-- 4. For the two tables of point 2: who owns each, and whether the hand-over will go through. "hand-over will proceed" means the present owner can act as
--    ogevia_owner, so its own functions keep reading the table under 0171's row rules. "hand-over will STOP ..." means the tool refuses and changes nothing.
-- 5. Functions of that owner that use either table (information: these are the ones the check in point 4 protects, for example QR check-in and visit start).
-- The two lists are derived from the migrations themselves and kept true by infra/aws/db/test/prd-january-objects.db.test.ts.
begin read only;
select 'ledger (rows/last)' as check, count(*)::text || '/' || max(version) as value from ogevia_meta.schema_migrations
union all select 'January migrations already recorded', count(*)::text from ogevia_meta.schema_migrations where version >= '0170';
select 'TABLE NOT OWNED BY ogevia_owner (expect only the two the tool hands over)' as finding, n.nspname || '.' || c.relname as object, c.relowner::regrole::text as owner
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where c.relkind = 'r' and c.relowner <> 'ogevia_owner'::regrole and n.nspname || '.' || c.relname in (
    'ogevia.action_issue_state', 'ogevia.assignment_readiness_flags', 'ogevia.audit_events', 'ogevia.authorization_amendment_impacts', 'ogevia.authorization_reservations',
    'ogevia.availability_overrides', 'ogevia.availability_requests', 'ogevia.billing_approvals', 'ogevia.billing_rounding_adjustments', 'ogevia.care_delivery_reports',
    'ogevia.care_notifications', 'ogevia.care_request_events', 'ogevia.care_request_offers', 'ogevia.care_requests', 'ogevia.caregiver_assignments',
    'ogevia.caregiver_availability_state', 'ogevia.caregiver_availability_windows', 'ogevia.caregiver_background_check_events', 'ogevia.caregiver_background_checks', 'ogevia.caregiver_compliance_holds',
    'ogevia.caregiver_contacts', 'ogevia.caregiver_cpr_tb_extensions', 'ogevia.caregiver_document_receipts', 'ogevia.caregiver_employment_history', 'ogevia.caregiver_experience',
    'ogevia.caregiver_experience_reviews', 'ogevia.caregiver_hour_limits', 'ogevia.caregiver_invitations', 'ogevia.caregiver_onboarding_items', 'ogevia.caregiver_readiness_overrides',
    'ogevia.caregiver_records', 'ogevia.caregiver_service_approvals', 'ogevia.caregiver_service_counties', 'ogevia.caregiver_signin_overrides', 'ogevia.caregiver_unavailable_dates',
    'ogevia.caregiver_work_approvals', 'ogevia.caregiver_zip', 'ogevia.client_authorizations', 'ogevia.client_care_portals', 'ogevia.client_document_versions',
    'ogevia.client_documents', 'ogevia.client_experience_requirements', 'ogevia.client_preparation', 'ogevia.client_private_names', 'ogevia.client_qr_cards',
    'ogevia.client_service_holds', 'ogevia.client_service_locations', 'ogevia.client_service_zip', 'ogevia.clients', 'ogevia.concurrent_care_approvals',
    'ogevia.cover_alerts', 'ogevia.coverage_readiness_issues', 'ogevia.document_types', 'ogevia.document_versions', 'ogevia.family_entitlements',
    'ogevia.family_signing_reminders', 'ogevia.home_labels', 'ogevia.issue_notifications', 'ogevia.missing_visit_reason_labels', 'ogevia.office_assignments',
    'ogevia.operational_override_decisions', 'ogevia.outage_visit_records', 'ogevia.punch_correction_requests', 'ogevia.service_location_events', 'ogevia.service_visits',
    'ogevia.shift_coverage_events', 'ogevia.shift_location_overrides', 'ogevia.shift_pickup_requests', 'ogevia.shift_readiness_flags', 'ogevia.shift_reconciliations',
    'ogevia.shift_series', 'ogevia.shift_series_date_decisions', 'ogevia.shift_series_skipped_dates', 'ogevia.shifts', 'ogevia.signin_email_changes',
    'ogevia.sms_messages', 'ogevia.staff_documents', 'ogevia.user_notifications', 'ogevia.utilisation_plans', 'ogevia.visit_authorization_reviews',
    'ogevia.visit_billing_proposals', 'ogevia.visit_confirmation_requests', 'ogevia.visit_confirmations', 'ogevia.visit_continuity_flags', 'ogevia.visit_corrections',
    'ogevia.visit_evidence', 'ogevia.visit_exception_events', 'ogevia.visit_exceptions', 'ogevia.visit_late_confirmation_reviews', 'ogevia.visit_late_confirmations',
    'ogevia.visit_punches', 'ogevia.visit_review_decisions', 'ogevia.visit_rule_evaluations', 'ogevia.visit_signature_events', 'ogevia.visit_signature_followups',
    'ogevia.visit_signature_sessions', 'ogevia.visit_time_change_notes', 'ogevia.worker_clearance_documentation_flags'
 ) order by 2;
select 'function to be handed to ogevia_owner by the migration step' as finding, n.nspname || '.' || p.proname as object, p.proowner::regrole::text as owner
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where p.proowner <> 'ogevia_owner'::regrole and n.nspname || '.' || p.proname in (
    'ogevia.assert_legal_ready_for_visit', 'ogevia.availability_request_notify', 'ogevia.can_override', 'ogevia.caregiver_hour_load', 'ogevia.caregiver_readiness',
    'ogevia.cc_notify', 'ogevia.client_requirements_commit_guard', 'ogevia.compliance_blockers', 'ogevia.compliance_commit_guard', 'ogevia.compliance_evaluate',
    'ogevia.compliance_grace_for', 'ogevia.cover_in_audience', 'ogevia.cover_notify', 'ogevia.cover_tell_office', 'ogevia.coverage_check',
    'ogevia.has_permission', 'ogevia.hour_limit_detail', 'ogevia.override_active', 'ogevia.readiness_checks', 'ogevia.readiness_checks_before_0173',
    'ogevia.readiness_message', 'ogevia.scope_caregivers', 'ogevia.scope_clients', 'ogevia.scope_offices', 'ogevia.scope_open_orgs',
    'ogevia.series_evaluate', 'ogevia.shifts_end_one_shift_exception', 'ogevia.shifts_work_hours_guard', 'ogevia.start_service_visit', 'ogevia.unscoped_list_offices',
    'ogevia.visit_continuity_flag_writer', 'ogevia.visit_review_reasons', 'ogevia_api.approve_caregiver_for_work', 'ogevia_api.approve_readiness_override', 'ogevia_api.approve_signin_override',
    'ogevia_api.assign_shift_caregiver', 'ogevia_api.cancel_shift', 'ogevia_api.clear_caregiver_contact_email', 'ogevia_api.client_closure_impact', 'ogevia_api.close_client_service',
    'ogevia_api.confirm_service_visit', 'ogevia_api.create_assignment', 'ogevia_api.create_caregiver', 'ogevia_api.create_client', 'ogevia_api.create_client_authorization',
    'ogevia_api.create_shift', 'ogevia_api.create_shift_series', 'ogevia_api.ensure_client_document', 'ogevia_api.extend_cpr_tb_due_date', 'ogevia_api.get_caregiver_compliance',
    'ogevia_api.get_caregiver_email_status', 'ogevia_api.get_caregiver_employment', 'ogevia_api.get_caregiver_experience', 'ogevia_api.get_caregiver_readiness', 'ogevia_api.get_caregiver_signin_summary',
    'ogevia_api.get_client_experience_requirements', 'ogevia_api.get_client_issue_history', 'ogevia_api.get_client_readiness', 'ogevia_api.get_client_service_location', 'ogevia_api.get_expected_locations',
    'ogevia_api.get_matching_zip', 'ogevia_api.get_my_context', 'ogevia_api.get_onboarding', 'ogevia_api.get_readiness_status', 'ogevia_api.get_utilisation_overview',
    'ogevia_api.list_assignment_history', 'ogevia_api.list_authorization_worklist', 'ogevia_api.list_caregiver_employment', 'ogevia_api.list_caregiver_service_approvals', 'ogevia_api.list_caregivers',
    'ogevia_api.list_caregivers_on_hold', 'ogevia_api.list_client_audit', 'ogevia_api.list_client_authorizations', 'ogevia_api.list_client_directory', 'ogevia_api.list_client_documents',
    'ogevia_api.list_client_offices', 'ogevia_api.list_client_service_addresses', 'ogevia_api.list_clients', 'ogevia_api.list_cover_office_audiences', 'ogevia_api.list_coverage_reports',
    'ogevia_api.list_cpr_tb_extensions', 'ogevia_api.list_family_access', 'ogevia_api.list_office_branding', 'ogevia_api.list_offices', 'ogevia_api.list_onboarding_overview',
    'ogevia_api.list_people_facets', 'ogevia_api.list_service_location_history', 'ogevia_api.list_service_locations', 'ogevia_api.list_shift_coverage', 'ogevia_api.list_shifts',
    'ogevia_api.list_staff', 'ogevia_api.match_caregivers', 'ogevia_api.notify_cover_shift', 'ogevia_api.office_begin_read', 'ogevia_api.open_client_service_hold',
    'ogevia_api.record_onboarding_item', 'ogevia_api.record_operational_override', 'ogevia_api.record_shift_callout', 'ogevia_api.reschedule_shift', 'ogevia_api.review_caregiver_experience',
    'ogevia_api.save_service_location', 'ogevia_api.schedule_makeup_shift', 'ogevia_api.set_caregiver_color', 'ogevia_api.set_caregiver_contact', 'ogevia_api.set_caregiver_employment',
    'ogevia_api.set_caregiver_employment_status', 'ogevia_api.set_caregiver_hire_date', 'ogevia_api.set_caregiver_service_counties', 'ogevia_api.set_caregiver_status', 'ogevia_api.set_caregiver_zip',
    'ogevia_api.set_client_experience_requirements', 'ogevia_api.set_client_legal_name', 'ogevia_api.set_client_office', 'ogevia_api.set_client_preparation', 'ogevia_api.set_client_service_county',
    'ogevia_api.set_client_service_location', 'ogevia_api.set_client_service_zip', 'ogevia_api.set_client_status', 'ogevia_api.set_override_delegation', 'ogevia_api.set_person_offices',
    'ogevia_api.set_shift_location_override', 'ogevia_api.set_worker_requirement_rule', 'ogevia_api.start_onboarding', 'ogevia_api.system_coverage_digest_claim', 'ogevia_api.update_caregiver',
    'ogevia_api.update_client', 'ogevia_api.verify_background_check'
 ) order by 2;
select n.nspname || '.' || c.relname as table_to_hand_over, c.relowner::regrole::text as owner, o.rolsuper as owner_is_superuser, o.rolbypassrls as owner_skips_row_rules,
       pg_has_role(c.relowner, 'ogevia_owner'::regrole, 'USAGE') as owner_acts_as_ogevia_owner,
       case when o.rolsuper or o.rolbypassrls or pg_has_role(c.relowner, 'ogevia_owner'::regrole, 'USAGE') then 'hand-over will proceed'
            when exists (select 1 from pg_proc p join pg_namespace pn on pn.oid = p.pronamespace where pn.nspname in ('ogevia', 'ogevia_api') and p.proowner = c.relowner and p.prosrc ~ ('\m' || c.relname || '\M'))
            then 'hand-over will STOP: the owner has functions that use the table and cannot act as ogevia_owner' else 'hand-over will proceed' end as verdict
  from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_roles o on o.oid = c.relowner
 where c.relkind = 'r' and n.nspname = 'ogevia' and c.relname = any (string_to_array('client_qr_cards missing_visit_reason_labels', ' ')) and c.relowner <> 'ogevia_owner'::regrole order by 1;
select c.relname as table_used, pn.nspname || '.' || p.proname as function_of_the_table_owner, p.prosecdef as runs_as_its_owner
  from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_proc p on p.proowner = c.relowner join pg_namespace pn on pn.oid = p.pronamespace
 where c.relkind = 'r' and n.nspname = 'ogevia' and c.relname = any (string_to_array('client_qr_cards missing_visit_reason_labels', ' ')) and c.relowner <> 'ogevia_owner'::regrole
   and pn.nspname in ('ogevia', 'ogevia_api') and p.prosrc ~ ('\m' || c.relname || '\M') order by 1, 2;
rollback;
