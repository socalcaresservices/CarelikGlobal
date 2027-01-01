-- READ-ONLY verification of pending migrations 0113-0150. Writes nothing.
--   psql -X -At -F '|' -v mig=0113 -v expect=absent|present -f VERIFY_PENDING.sql
-- One row per check: name|t|detail (t = ok, f = FAILING). The wrapper counts rows and fails on any "|f|".
-- Tables: must exist (present) / not exist (absent). Functions (by schema + name): must exist, be SECURITY DEFINER, have a pinned
-- search_path and no PUBLIC execute (present) / not exist (absent). Ledger row: present after, absent before.
\set ON_ERROR_STOP on
with t(mig, rel) as (values
  ('0140','ogevia.family_representatives'),('0140','ogevia.family_entitlements'),('0140','ogevia.family_notification_reads'),
  ('0135','ogevia.client_family_links'),
  ('0113','ogevia.cover_notification_settings'),('0113','ogevia.cover_notification_office_audience'),('0113','ogevia.cover_alerts'),
  ('0113','ogevia.user_notifications'),('0113','ogevia.notification_preferences'),('0113','ogevia.notification_deliveries'),('0113','ogevia.notification_delivery_events'),
  ('0114','ogevia.office_branding'),
  ('0115','ogevia.import_batch_records'),('0115','ogevia.import_batch_rollbacks'),
  ('0116','ogevia.staff_merge_snapshots'),('0116','ogevia.staff_merge_reversals'),
  ('0117','ogevia.sms_settings'),('0117','ogevia.sms_contacts'),('0117','ogevia.sms_oncall'),('0117','ogevia.sms_messages'),('0117','ogevia.sms_inbound_log'),('0118','ogevia.zip_county_reference'),('0123','ogevia.caregiver_readiness_overrides'),('0126','ogevia.service_location_events'),('0127','ogevia.signin_email_changes'),('0134','ogevia.email_suppressions'),('0134','ogevia.email_events'),('0128','ogevia.coverage_readiness_settings'),('0131','ogevia.shift_series_date_decisions'),('0128','ogevia.coverage_readiness_issues'),('0128','ogevia.coverage_exception_reports'),('0128','ogevia.coverage_report_deliveries'),
  ('0124','ogevia.visit_verification_settings'),('0124','ogevia.client_service_locations'),('0124','ogevia.service_location_rules'),('0124','ogevia.shift_location_overrides'),('0124','ogevia.home_labels'),('0124','ogevia.home_label_events'),('0124','ogevia.visit_punches'),('0124','ogevia.visit_exceptions'),('0124','ogevia.visit_exception_events'),('0124','ogevia.visit_signature_followups'),('0124','ogevia.visit_signature_events'),('0124','ogevia.visit_signature_sessions'),('0124','ogevia.punch_correction_requests')
), f(mig, sch, fn) as (values
  ('0139','ogevia_api','public_check_care_request_overlap'),
  ('0141','ogevia_api','set_family_access_details'),
  ('0144','ogevia_api','get_my_language'),('0144','ogevia_api','set_my_language'),('0144','ogevia_api','system_family_signing_email_language'),
  ('0143','ogevia_api','get_family_signing_settings'),('0143','ogevia_api','set_family_signing_settings'),('0143','ogevia_api','family_signature_summary'),('0143','ogevia_api','system_family_signing_run'),('0143','ogevia_api','system_family_signing_email_claim'),('0143','ogevia_api','system_family_signing_email_record'),('0143','ogevia_api','list_checked_out_without_signature'),
  ('0142','ogevia_api','family_visit_for_signing'),('0142','ogevia_api','family_sign_visit'),
('0140','ogevia_api','family_me'),('0140','ogevia_api','family_resolve_sticker'),('0140','ogevia_api','family_home'),('0140','ogevia_api','family_schedule'),('0140','ogevia_api','family_services'),('0140','ogevia_api','family_list_requests'),('0140','ogevia_api','family_check_request'),('0140','ogevia_api','family_create_request'),('0140','ogevia_api','family_cancel_request'),('0140','ogevia_api','family_visit_history'),('0140','ogevia_api','family_hours'),('0140','ogevia_api','family_notifications'),('0140','ogevia_api','family_mark_notifications_read'),('0140','ogevia_api','begin_family_invitation'),('0140','ogevia_api','complete_family_invitation'),('0140','ogevia_api','list_family_access'),('0140','ogevia_api','set_family_hours_access'),('0140','ogevia_api','revoke_family_access'),('0140','ogevia_api','begin_family_resend'),('0140','ogevia_api','record_family_invitation_resent'),
  ('0138','ogevia_api','decide_care_request'),
  ('0135','ogevia_api','get_or_create_client_family_link'),('0135','ogevia_api','get_family_header'),('0135','ogevia_api','get_family_schedule'),
  ('0113','ogevia_api','get_cover_notification_settings'),('0113','ogevia_api','set_cover_notification_settings'),('0113','ogevia_api','set_cover_office_audience'),
  ('0113','ogevia_api','list_cover_office_audiences'),('0113','ogevia_api','notify_cover_shift'),('0113','ogevia_api','system_cover_notify_orgs'),
  ('0113','ogevia_api','list_user_notifications'),('0113','ogevia_api','mark_user_notifications'),('0113','ogevia_api','get_my_notification_preferences'),
  ('0113','ogevia_api','set_my_notification_preferences'),('0113','ogevia_api','list_cover_notification_history'),('0113','ogevia_api','system_email_claim'),('0113','ogevia_api','system_email_record'),
  ('0114','ogevia_api','set_office_branding'),('0114','ogevia_api','list_office_branding'),('0114','ogevia_api','get_invitation_look'),
  ('0115','ogevia_api','list_import_batches'),('0115','ogevia_api','rollback_import_batch'),
  ('0116','ogevia_api','preview_staff_merge'),('0116','ogevia_api','merge_staff_profiles_v2'),('0116','ogevia_api','unmerge_staff_profiles'),('0116','ogevia_api','list_staff_merges'),
  ('0117','ogevia_api','get_sms_settings'),('0117','ogevia_api','set_sms_settings'),('0117','ogevia_api','get_my_sms'),('0117','ogevia_api','set_my_sms'),('0117','ogevia_api','list_sms_oncall'),('0117','ogevia_api','set_sms_oncall'),
  ('0117','ogevia_api','list_sms_history'),('0117','ogevia_api','system_sms_escalate_orgs'),('0117','ogevia_api','system_sms_inbound'),('0117','ogevia_api','system_sms_claim'),('0117','ogevia_api','system_sms_record'),
  ('0118','ogevia_api','get_client_service_location'),('0118','ogevia_api','set_client_service_location'),
  ('0120','ogevia_api','get_cover_shift'),
  ('0123','ogevia_api','approve_readiness_override'),('0123','ogevia_api','revoke_readiness_override'),('0123','ogevia_api','list_readiness_overrides'),
  ('0130','ogevia_api','get_availability_attention'),('0131','ogevia_api','list_series_date_decisions'),('0131','ogevia_api','decide_series_dates'),
  ('0128','ogevia_api','list_coverage_readiness'),('0128','ogevia_api','scan_coverage_readiness'),('0128','ogevia_api','get_coverage_readiness_settings'),('0128','ogevia_api','set_coverage_readiness_settings'),('0128','ogevia_api','list_coverage_reports'),('0128','ogevia_api','system_coverage_scan_orgs'),('0128','ogevia_api','system_coverage_scan_org'),('0128','ogevia_api','system_coverage_digest_claim'),('0128','ogevia_api','system_coverage_digest_record'),
  ('0134','ogevia_api','system_email_event'),('0134','ogevia_api','email_is_suppressed'),('0134','ogevia_api','get_caregiver_email_status'),('0127','ogevia_api','get_caregiver_signin_summary'),('0127','ogevia_api','clear_caregiver_contact_email'),('0127','ogevia_api','begin_invitation_change'),('0127','ogevia_api','complete_invitation_change'),('0127','ogevia_api','begin_invitation_cancel'),('0127','ogevia_api','complete_invitation_cancel'),('0127','ogevia_api','request_signin_email_change'),('0127','ogevia_api','cancel_signin_email_change'),('0127','ogevia_api','peek_signin_email_change'),('0127','ogevia_api','begin_signin_email_change'),('0127','ogevia_api','complete_signin_email_change'),('0127','ogevia_api','remove_caregiver_app_access'),
  ('0126','ogevia_api','list_client_service_addresses'),('0126','ogevia_api','list_service_location_history'),('0126','ogevia_api','set_service_location_state'),('0126','ogevia_api','delete_service_location'),
  ('0124','ogevia_api','save_service_location'),('0124','ogevia_api','list_service_locations'),('0124','ogevia_api','set_service_location_rule'),('0124','ogevia_api','set_shift_location_override'),('0124','ogevia_api','get_expected_locations'),('0124','ogevia_api','save_verification_settings'),('0124','ogevia_api','get_verification_settings'),('0124','ogevia_api','register_home_labels'),('0124','ogevia_api','assign_home_label'),('0124','ogevia_api','deactivate_home_label'),('0124','ogevia_api','replace_home_label'),('0124','ogevia_api','get_home_label_link'),('0124','ogevia_api','list_home_labels'),('0124','ogevia_api','list_home_label_history'),('0124','ogevia_api','preview_home_label'),('0124','ogevia_api','record_punch'),('0124','ogevia_api','open_signature_session'),('0124','ogevia_api','check_signature_session'),('0124','ogevia_api','consume_signature_session'),('0124','ogevia_api','defer_visit_signature'),('0124','ogevia_api','set_signature_followup_owner'),('0124','ogevia_api','log_signature_delivery'),('0124','ogevia_api','flag_overdue_visits'),('0124','ogevia_api','list_visit_exceptions'),('0124','ogevia_api','resolve_visit_exception'),('0124','ogevia_api','list_visit_exception_history'),('0124','ogevia_api','request_punch_correction'),('0124','ogevia_api','decide_punch_correction'),('0124','ogevia_api','list_unsigned_checkouts'),('0124','ogevia_api','list_time_signature_register'),('0124','ogevia_api','list_corrections_audit'),('0124','ogevia_api','list_punch_billing_review'),('0124','ogevia_api','resolve_home_label_code'),('0124','ogevia_api','authorize_verification_export'),('0125','ogevia_api','list_authorization_worklist')
), p as (
  select f.mig, f.sch || '.' || f.fn as name, (select pr.oid from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace where n.nspname = f.sch and pr.proname = f.fn limit 1) as oid
  from f where f.mig = :'mig'
)
select 'table ' || rel || ' ' || :'expect', case when :'expect' = 'absent' then to_regclass(rel) is null else to_regclass(rel) is not null end, '' from t where mig = :'mig'
union all
select 'function ' || name || ' ' || :'expect', case when :'expect' = 'absent' then oid is null else oid is not null end, '' from p
union all
select 'definer + pinned search_path ' || name, case when :'expect' = 'absent' then true else oid is not null and (select prosecdef and coalesce(proconfig::text like '%search_path=%', false) from pg_proc where oid = p.oid) end, '' from p
union all
select 'no PUBLIC execute ' || name, case when :'expect' = 'absent' then true else oid is not null and not exists (select 1 from pg_proc x, aclexplode(coalesce(x.proacl, acldefault('f', x.proowner))) a where x.oid = p.oid and a.grantee = 0 and a.privilege_type = 'EXECUTE') end, '' from p
union all
select 'app role execute ' || name, case when :'expect' = 'absent' then true else oid is not null and has_function_privilege('ogevia_app', oid, 'execute') end, '' from p
union all
select 'index client_service_locations_one_current_home ' || :'expect', case when :'expect' = 'absent' then to_regclass('ogevia.client_service_locations_one_current_home') is null else to_regclass('ogevia.client_service_locations_one_current_home') is not null end, '' where :'mig' = '0126'
union all
select 'at most one current home address per client', ((xpath('/row/c/text()', query_to_xml('select count(*) as c from (select 1 from ogevia.client_service_locations l where l.kind = ''home'' and l.is_active group by l.organization_id, l.client_id having count(*) > 1) x', false, true, '')))[1]::text)::int = 0, '' where :'mig' = '0126' and :'expect' = 'present'
union all
select 'record_punch refuses an arrival at an address that is not current ' || :'expect',
       case when :'expect' = 'absent' then not coalesce(pg_get_functiondef(to_regprocedure('ogevia_api.record_punch(text,uuid,text,uuid,uuid,numeric,numeric,integer,uuid,boolean)')) like '%address_not_current%', false)
            else coalesce(pg_get_functiondef(to_regprocedure('ogevia_api.record_punch(text,uuid,text,uuid,uuid,numeric,numeric,integer,uuid,boolean)')) like '%address_not_current%', false) end, '' where :'mig' = '0126'
union all
select 'request_signin_email_change accepts a sign-in without an invitation record ' || :'expect',
       case when :'expect' = 'absent' then not coalesce(pg_get_functiondef(to_regprocedure('ogevia_api.request_signin_email_change(uuid,uuid,text,text)')) ilike '%without an invitation record%', false)
            else coalesce(pg_get_functiondef(to_regprocedure('ogevia_api.request_signin_email_change(uuid,uuid,text,text)')) ilike '%without an invitation record%', false) end, '' where :'mig' = '0129'
union all
select 'get_utilisation_overview accepts a location (uuid, date, uuid, boolean) ' || :'expect', case when :'expect' = 'absent' then to_regprocedure('ogevia_api.get_utilisation_overview(uuid,date,uuid,boolean)') is null
       else to_regprocedure('ogevia_api.get_utilisation_overview(uuid,date,uuid,boolean)') is not null and not has_function_privilege('public', 'ogevia_api.get_utilisation_overview(uuid,date,uuid,boolean)', 'execute')
            and has_function_privilege('ogevia_app', 'ogevia_api.get_utilisation_overview(uuid,date,uuid,boolean)', 'execute') end, '' where :'mig' = '0132'
union all
select 'shift length guards (triggers on shifts and shift_series) ' || :'expect', case when :'expect' = 'absent' then not exists (select 1 from pg_trigger t where t.tgname in ('shifts_length_guard', 'shift_series_length_guard'))
       else (select count(*) from pg_trigger t where t.tgname in ('shifts_length_guard', 'shift_series_length_guard')) = 2 end, '' where :'mig' = '0133'
union all
select 'system_email_claim skips a suppressed address ' || :'expect',
       case when :'expect' = 'absent' then not coalesce(pg_get_functiondef(to_regprocedure('ogevia_api.system_email_claim(integer)')) ilike '%email_is_suppressed%', false)
            else coalesce(pg_get_functiondef(to_regprocedure('ogevia_api.system_email_claim(integer)')) ilike '%email_is_suppressed%', false) end, '' where :'mig' = '0134'
union all
select 'availability request notification trigger ' || :'expect', case when :'expect' = 'absent' then not exists (select 1 from pg_trigger t where t.tgname = 'availability_requests_notify') else exists (select 1 from pg_trigger t where t.tgname = 'availability_requests_notify' and not t.tgisinternal) end, '' where :'mig' = '0130'

union all
select 'care_requests.office_review_flag column and the 8-hour check ' || :'expect',
       case when :'expect' = 'absent' then not exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'care_requests' and column_name = 'office_review_flag')
            else exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'care_requests' and column_name = 'office_review_flag')
             and exists (select 1 from pg_constraint where conname = 'care_requests_max_length_check') end, '' where :'mig' = '0135'
union all
select 'no care request over 8 hours is left without the review flag ' || :'expect',
       case when :'expect' = 'absent' then true else not exists (select 1 from ogevia.care_requests r where r.requested_minutes > 480 and to_jsonb(r) ->> 'office_review_flag' is null) end, '' where :'mig' = '0135'
union all
select 'the stored family link tokens are unreadable to the app and read-only roles ' || :'expect',
       case when :'expect' = 'absent' then true else to_regclass('ogevia.client_family_links') is not null
            and not has_table_privilege('ogevia_app', 'ogevia.client_family_links', 'select') and not has_table_privilege('ogevia_readonly', 'ogevia.client_family_links', 'select') end, '' where :'mig' = '0135'
union all
select 'new-request alerts follow the role, not the saved recipient list ' || :'expect',
       case when :'expect' = 'absent' then true
            else coalesce(pg_get_functiondef(to_regprocedure('ogevia_api.public_create_care_request(text,uuid,timestamptz,timestamptz,text,uuid)')) not like '%care_request_alert_recipients%', false)
             and coalesce(pg_get_functiondef(to_regprocedure('ogevia_api.public_cancel_care_request(text,uuid,text)')) not like '%care_request_alert_recipients%', false) end, '' where :'mig' = '0136'
union all
select 'a started shift with no visit can be re-timed ' || :'expect',
       case when :'expect' = 'absent' then not coalesce(pg_get_functiondef(to_regprocedure('ogevia_api.reschedule_shift(uuid,uuid,date,time,time,text,uuid)')) like '%shift_already_started%', false)
            else coalesce(pg_get_functiondef(to_regprocedure('ogevia_api.reschedule_shift(uuid,uuid,date,time,time,text,uuid)')) like '%shift_already_started%', false) end, '' where :'mig' = '0137'
union all
select 'care request decision columns and family/staff functions ' || :'expect',
       case when :'expect' = 'absent' then not exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'care_requests' and column_name = 'decision')
            else exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'care_requests' and column_name = 'decision_reason')
             and coalesce(pg_get_functiondef(to_regprocedure('ogevia_api.public_list_care_requests(text)')) like '%decision_reason%', false)
             and coalesce(pg_get_functiondef(to_regprocedure('ogevia_api.list_care_requests(uuid,ogevia.care_request_status)')) like '%decision_reason%', false)
             and not has_function_privilege('public', 'ogevia_api.decide_care_request(uuid,uuid,text,text)', 'execute') end, '' where :'mig' = '0138'
union all
select 'function ogevia.cover_key exists', to_regprocedure('ogevia.cover_key(ogevia.shifts)') is not null, '' where :'mig' = '0119'
union all
select 'round 0 keeps the original key (0119) ' || :'expect',
       case when :'expect' = 'absent' then true else coalesce(pg_get_functiondef(to_regprocedure('ogevia.cover_key(ogevia.shifts)')) like '%0119 legacy key for round 0%', false) end, '' where :'mig' = '0119'
union all
select 'cover_key is defined exactly once', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ogevia' and p.proname = 'cover_key') = 1, '' where :'mig' = '0119'
union all
select 'function ogevia.cover_shift_summary exists, not callable by the app role directly ' || :'expect',
       case when :'expect' = 'absent' then to_regprocedure('ogevia.cover_shift_summary(uuid,uuid,uuid)') is null
            else to_regprocedure('ogevia.cover_shift_summary(uuid,uuid,uuid)') is not null
                 and not has_function_privilege('ogevia_app', to_regprocedure('ogevia.cover_shift_summary(uuid,uuid,uuid)'), 'execute') end, '' where :'mig' = '0120'
union all
select 'alert link rule allows the exact-shift link only ' || :'expect',
       case when :'expect' = 'absent' then coalesce((select pg_get_constraintdef(c.oid) not like '%my-shifts%' from pg_constraint c where c.conrelid = to_regclass('ogevia.user_notifications') and c.conname = 'user_notifications_link_check'), false)
            else coalesce((select pg_get_constraintdef(c.oid) like '%my-shifts%' from pg_constraint c where c.conrelid = to_regclass('ogevia.user_notifications') and c.conname = 'user_notifications_link_check'), false) end, '' where :'mig' = '0120'
union all
select 'new alerts carry the exact-shift link ' || :'expect',
       case when :'expect' = 'absent' then coalesce(pg_get_functiondef(to_regprocedure('ogevia.cover_notify(uuid,uuid,uuid,uuid,boolean)')) not like '%/my-shifts?shift=%', false)
            else coalesce(pg_get_functiondef(to_regprocedure('ogevia.cover_notify(uuid,uuid,uuid,uuid,boolean)')) like '%/my-shifts?shift=%', false) end, '' where :'mig' = '0120'
union all
select 'function ogevia.email_used_by_other exists ' || :'expect',
       case when :'expect' = 'absent' then to_regprocedure('ogevia.email_used_by_other(uuid,text,uuid,uuid)') is null
            else to_regprocedure('ogevia.email_used_by_other(uuid,text,uuid,uuid)') is not null end, '' where :'mig' = '0121'
union all
select 'the caregiver contact, staff and invitation writes use it ' || :'expect',
       case when :'expect' = 'absent' then (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ogevia_api' and p.proname in ('set_caregiver_contact','begin_caregiver_invitation','begin_staff_invitation','create_staff','update_staff') and pg_get_functiondef(p.oid) like '%email_used_by_other%') = 0
            else (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ogevia_api' and p.proname in ('set_caregiver_contact','begin_caregiver_invitation','begin_staff_invitation','create_staff','update_staff') and pg_get_functiondef(p.oid) like '%email_used_by_other%') = 5 end, '' where :'mig' = '0121'
union all
select 'function ogevia.caregiver_has_work_approval exists ' || :'expect',
       case when :'expect' = 'absent' then to_regprocedure('ogevia.caregiver_has_work_approval(uuid,uuid)') is null
            else to_regprocedure('ogevia.caregiver_has_work_approval(uuid,uuid)') is not null end, '' where :'mig' = '0122'
union all
select 'the scheduling check, the compliance hold rule and the profile read use it ' || :'expect',
       case when :'expect' = 'absent' then (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ogevia' and p.proname in ('readiness_checks','compliance_blockers','caregiver_readiness') and pg_get_functiondef(p.oid) like '%caregiver_has_work_approval%') = 0
            else (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ogevia' and p.proname in ('readiness_checks','compliance_blockers','caregiver_readiness') and pg_get_functiondef(p.oid) like '%caregiver_has_work_approval%') = 3 end, '' where :'mig' = '0122'
union all
select 'the scheduling check, the compliance hold rule and the profile read honour an override ' || :'expect',
       case when :'expect' = 'absent' then (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ogevia' and p.proname in ('readiness_checks','compliance_blockers','caregiver_readiness') and pg_get_functiondef(p.oid) like '%readiness_override%') = 0
            else (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ogevia' and p.proname in ('readiness_checks','compliance_blockers','caregiver_readiness') and (pg_get_functiondef(p.oid) like '%readiness_override_for%' or pg_get_functiondef(p.oid) like '%caregiver_readiness_overrides%')) = 3 end, '' where :'mig' = '0123'
union all
select 'the follow-up queue layer exists ' || :'expect',
       case when :'expect' = 'absent' then to_regprocedure('ogevia.action_issue_rows_pre0123(uuid,boolean,boolean,boolean,boolean,boolean,integer)') is null
            else to_regprocedure('ogevia.action_issue_rows_pre0123(uuid,boolean,boolean,boolean,boolean,boolean,integer)') is not null end, '' where :'mig' = '0123'
union all
select 'family_entitlements relationship, signing authority columns and the signing-needs-relationship rule ' || :'expect',
       case when :'expect' = 'absent' then not exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'family_entitlements' and column_name = 'can_sign')
            else (select count(*) from information_schema.columns where table_schema = 'ogevia' and table_name = 'family_entitlements' and column_name in ('relationship','relationship_other','can_sign','details_changed_at','details_changed_by')) = 5
             and exists (select 1 from pg_constraint where conname = 'family_entitlements_sign_needs_relationship') end, '' where :'mig' = '0141'
union all
select 'visit_confirmation_requests portal signer columns ' || :'expect',
       case when :'expect' = 'absent' then not exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'visit_confirmation_requests' and column_name = 'family_entitlement_id')
            else (select count(*) from information_schema.columns where table_schema = 'ogevia' and table_name = 'visit_confirmation_requests' and column_name in ('family_entitlement_id','signer_user_id','signer_relationship','signer_relationship_other')) = 4
             and to_regprocedure('ogevia.family_signature_state(uuid)') is not null end, '' where :'mig' = '0142'
union all
select 'family signing reminder tables ' || :'expect',
       case when :'expect' = 'absent' then to_regclass('ogevia.family_signing_reminders') is null and to_regclass('ogevia.family_signing_emails') is null and to_regclass('ogevia.family_signing_settings') is null
            else to_regclass('ogevia.family_signing_reminders') is not null and to_regclass('ogevia.family_signing_emails') is not null and to_regclass('ogevia.family_signing_settings') is not null end, '' where :'mig' = '0143'
union all
select 'app_users preferred_language ' || :'expect',
       case when :'expect' = 'absent' then not exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'app_users' and column_name = 'preferred_language')
            else exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'app_users' and column_name = 'preferred_language') end, '' where :'mig' = '0144'
-- Release 3 (0145-0149). 0145 and 0146 and 0148 REPLACE earlier functions, so their checks name only the objects they ADD or the signature they change.
union all
select 'function ' || sig || ' ' || :'expect',
       case when :'expect' = 'absent' then to_regprocedure(sig) is null else to_regprocedure(sig) is not null end, ''
  from (values ('ogevia.service_delivery_rows(uuid,date,date)')) v(sig) where :'mig' = '0145'
union all
select 'api function ' || sig || ' ' || :'expect',
       case when :'expect' = 'absent' then to_regprocedure(sig) is null
            else to_regprocedure(sig) is not null and coalesce((select p.prosecdef and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%') and not has_function_privilege('public', p.oid, 'execute') from pg_proc p where p.oid = to_regprocedure(sig)), false) end, ''
  from (values ('ogevia_api.list_service_delivery(uuid,date,date,uuid,uuid,uuid,text,boolean)')) v(sig) where :'mig' = '0145'
union all
select 'function ' || sig || ' ' || :'expect',
       case when :'expect' = 'absent' then to_regprocedure(sig) is null else to_regprocedure(sig) is not null end, ''
  from (values ('ogevia.shift_same_day_arrival_ok(uuid,timestamptz)')) v(sig) where :'mig' = '0146'
union all
select 'table ' || rel || ' ' || :'expect',
       case when :'expect' = 'absent' then to_regclass(rel) is null else to_regclass(rel) is not null end, ''
  from (values ('ogevia.visit_time_change_notes')) v(rel) where :'mig' = '0146'
union all
select 'api function ' || sig || ' ' || :'expect',
       case when :'expect' = 'absent' then to_regprocedure(sig) is null
            else to_regprocedure(sig) is not null and coalesce((select p.prosecdef and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%') and not has_function_privilege('public', p.oid, 'execute') from pg_proc p where p.oid = to_regprocedure(sig)), false) end, ''
  from (values ('ogevia_api.record_visit_time_change(uuid,uuid,text,boolean,uuid)'),('ogevia_api.list_visit_time_change_notes(uuid,uuid)')) v(sig) where :'mig' = '0146'
union all
select 'table ' || rel || ' ' || :'expect',
       case when :'expect' = 'absent' then to_regclass(rel) is null else to_regclass(rel) is not null end, ''
  from (values ('ogevia.utilisation_settings'),('ogevia.utilisation_plans')) v(rel) where :'mig' = '0147'
union all
select 'api function ' || sig || ' ' || :'expect',
       case when :'expect' = 'absent' then to_regprocedure(sig) is null
            else to_regprocedure(sig) is not null and coalesce((select p.prosecdef and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%') and not has_function_privilege('public', p.oid, 'execute') from pg_proc p where p.oid = to_regprocedure(sig)), false) end, ''
  from (values ('ogevia_api.save_utilisation_plan(uuid,uuid,uuid,integer,text)'),('ogevia_api.get_utilisation_settings(uuid)'),('ogevia_api.save_utilisation_settings(uuid,integer[],integer,integer)'),('ogevia_api.get_monthly_utilisation(uuid,date,date,uuid,uuid)')) v(sig) where :'mig' = '0147'
union all
select 'api function ' || sig || ' ' || :'expect',
       case when :'expect' = 'absent' then to_regprocedure(sig) is null
            else to_regprocedure(sig) is not null and coalesce((select p.prosecdef and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%') and not has_function_privilege('public', p.oid, 'execute') from pg_proc p where p.oid = to_regprocedure(sig)), false) end, ''
  from (values ('ogevia_api.record_punch(text,uuid,text,uuid,uuid,numeric,numeric,integer,uuid,boolean,text)'),('ogevia_api.client_qr_checkin(text,uuid,uuid,uuid,numeric,numeric,integer,boolean)')) v(sig) where :'mig' = '0148'
union all
select 'visit_punches.channel ' || :'expect',
       (exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'visit_punches' and column_name = 'channel')) = (:'expect' = 'present'), '' where :'mig' = '0148'
union all
select 'client_qr_checkin 4-argument form ' || case when :'expect' = 'present' then 'replaced' else 'still present' end,
       (to_regprocedure('ogevia_api.client_qr_checkin(text,uuid,uuid,uuid)') is not null) = (:'expect' = 'absent'), '' where :'mig' = '0148'
union all
select 'list_assigned_visit_clients returns next_scheduled_shift_id ' || :'expect',
       (coalesce(pg_get_function_result(to_regprocedure('ogevia_api.list_assigned_visit_clients(uuid)')), '') like '%next_scheduled_shift_id%') = (:'expect' = 'present'), '' where :'mig' = '0149'
union all
select 'api function ' || sig || ' ' || :'expect',
       case when :'expect' = 'absent' then to_regprocedure(sig) is null
            else to_regprocedure(sig) is not null and coalesce((select p.prosecdef and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%') and not has_function_privilege('public', p.oid, 'execute') from pg_proc p where p.oid = to_regprocedure(sig)), false) end, ''
  from (values ('ogevia_api.record_unscheduled_manual_start(uuid,uuid,uuid,text,numeric,numeric,integer,uuid)', '0150'), ('ogevia_api.list_my_pickup_decisions(uuid)', '0151')) v(sig, m) where :'mig' = m
union all
select 'trigger shifts_no_exact_duplicate ' || :'expect',
       case when :'expect' = 'absent' then not exists (select 1 from pg_trigger where tgname = 'shifts_no_exact_duplicate' and not tgisinternal)
            else exists (select 1 from pg_trigger where tgname = 'shifts_no_exact_duplicate' and not tgisinternal) end, ''
 where :'mig' = '0152'
union all
select 'service checks need reviewed approvals ' || :'expect',
       case when :'expect' = 'absent' then not coalesce((select pg_get_functiondef(p.oid) like '%have no current approval%' from pg_proc p where p.oid = to_regprocedure('ogevia_api.set_service_checks(uuid,boolean,text)')), false)
            else coalesce((select pg_get_functiondef(p.oid) like '%have no current approval%' from pg_proc p where p.oid = to_regprocedure('ogevia_api.set_service_checks(uuid,boolean,text)')), false) end, ''
 where :'mig' = '0153'
union all
select 'concurrent care rule ' || :'expect',
       case when :'expect' = 'absent' then not exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'services' and column_name = 'allows_concurrent_care')
                                           and to_regprocedure('ogevia_api.set_service_concurrent_care(uuid,uuid,boolean,text)') is null
            else exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'services' and column_name = 'allows_concurrent_care')
                 and to_regprocedure('ogevia_api.set_service_concurrent_care(uuid,uuid,boolean,text)') is not null
                 and to_regprocedure('ogevia_api.list_service_concurrent_care(uuid)') is not null end, ''
 where :'mig' = '0154'
union all
select 'chain categories and rounding reason ' || :'expect',
       case when :'expect' = 'absent' then not coalesce((select pg_get_function_result(p.oid) like '%pending_reviewer_accepted_minutes%' from pg_proc p where p.oid = to_regprocedure('ogevia_api.get_monthly_chain_report(uuid,date,uuid)')), false)
                                           and not coalesce((select pg_get_functiondef(p.oid) like '%Give the reason for this rounding adjustment%' from pg_proc p where p.oid = to_regprocedure('ogevia_api.approve_billing_rounding_adjustment(uuid,uuid,uuid,date,text,uuid)')), false)
            else coalesce((select pg_get_function_result(p.oid) like '%pending_reviewer_accepted_minutes%' from pg_proc p where p.oid = to_regprocedure('ogevia_api.get_monthly_chain_report(uuid,date,uuid)')), false)
                 and coalesce((select pg_get_functiondef(p.oid) like '%Give the reason for this rounding adjustment%' from pg_proc p where p.oid = to_regprocedure('ogevia_api.approve_billing_rounding_adjustment(uuid,uuid,uuid,date,text,uuid)')), false) end, ''
 where :'mig' = '0155'
union all
select 'appearance refused for caregivers ' || :'expect',
       case when :'expect' = 'absent' then not coalesce((select pg_get_functiondef(p.oid) like '%Appearance settings are not available for caregivers%' from pg_proc p where p.oid = to_regprocedure('ogevia_api.set_my_appearance(uuid,text,text,text,text,text,text)')), false)
            else coalesce((select pg_get_functiondef(p.oid) like '%Appearance settings are not available for caregivers%' from pg_proc p where p.oid = to_regprocedure('ogevia_api.set_my_appearance(uuid,text,text,text,text,text,text)')), false) end, ''
 where :'mig' = '0156'
union all
select 'parent portal office section ' || :'expect',
       case when :'expect' = 'absent' then to_regprocedure('ogevia_api.begin_family_preview(uuid,boolean)') is null
            else to_regprocedure('ogevia_api.begin_family_preview(uuid,boolean)') is not null and to_regprocedure('ogevia_api.list_family_parents(uuid)') is not null and to_regprocedure('ogevia_api.list_family_responses(uuid,integer)') is not null and to_regprocedure('ogevia_api.list_family_activity(uuid,integer)') is not null
              and exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'family_representatives' and column_name = 'last_seen_at') end, ''
 where :'mig' = '0157'
union all
select 'care offer notifies the caregiver ' || :'expect',
       case when :'expect' = 'absent' then not coalesce((select pg_get_functiondef(p.oid) like '%care_offer:%' from pg_proc p where p.oid = to_regprocedure('ogevia_api.send_care_offer(uuid,uuid,uuid,text)')), false)
            else coalesce((select pg_get_functiondef(p.oid) like '%care_offer:%' from pg_proc p where p.oid = to_regprocedure('ogevia_api.send_care_offer(uuid,uuid,uuid,text)')), false)
              and exists (select 1 from pg_constraint c where c.conrelid = to_regclass('ogevia.user_notifications') and c.conname = 'user_notifications_category_check' and pg_get_constraintdef(c.oid) like '%care_offer%') end, ''
 where :'mig' = '0158'
union all
select 'close request decision ' || :'expect',
       case when :'expect' = 'absent' then not coalesce((select pg_get_functiondef(p.oid) like '%request_closed_by_office%' from pg_proc p where p.oid = to_regprocedure('ogevia_api.decide_care_request(uuid,uuid,text,text)')), false)
            else coalesce((select pg_get_functiondef(p.oid) like '%request_closed_by_office%' from pg_proc p where p.oid = to_regprocedure('ogevia_api.decide_care_request(uuid,uuid,text,text)')), false)
              and exists (select 1 from pg_constraint c where c.conrelid = to_regclass('ogevia.care_requests') and c.conname = 'care_requests_decision_check' and pg_get_constraintdef(c.oid) like '%closed%') end, ''
 where :'mig' = '0159'
union all
select 'close request refused when a shift exists ' || :'expect',
       case when :'expect' = 'absent' then not coalesce((select pg_get_functiondef(p.oid) like '%still has a shift%' from pg_proc p where p.oid = to_regprocedure('ogevia_api.decide_care_request(uuid,uuid,text,text)')), false)
            else coalesce((select pg_get_functiondef(p.oid) like '%still has a shift%' from pg_proc p where p.oid = to_regprocedure('ogevia_api.decide_care_request(uuid,uuid,text,text)')), false) end, ''
 where :'mig' = '0160'
union all
select 'concurrent care approvals ' || :'expect',
       case when :'expect' = 'absent' then to_regclass('ogevia.concurrent_care_approvals') is null and to_regprocedure('ogevia_api.get_concurrent_care_overview(uuid)') is null
            else to_regclass('ogevia.concurrent_care_approvals') is not null and to_regclass('ogevia.concurrent_care_reasons') is not null
              and to_regprocedure('ogevia_api.get_concurrent_care_overview(uuid)') is not null and to_regprocedure('ogevia_api.list_visit_time_change_history(uuid,uuid)') is not null
              and exists (select 1 from pg_constraint c where c.conrelid = to_regclass('ogevia.user_notifications') and pg_get_constraintdef(c.oid) like '%concurrent_care%') end, ''
 where :'mig' = '0161'
union all
select 'care continuity ' || :'expect',
       case when :'expect' = 'absent' then to_regclass('ogevia.care_delivery_reports') is null and to_regclass('ogevia.visit_continuity_flags') is null and to_regprocedure('ogevia_api.start_care_report(uuid,uuid,uuid,text,text,uuid)') is null
            else to_regclass('ogevia.care_delivery_reports') is not null and to_regclass('ogevia.visit_continuity_flags') is not null
              and to_regprocedure('ogevia_api.start_care_report(uuid,uuid,uuid,text,text,uuid)') is not null and to_regprocedure('ogevia_api.list_continuity_exceptions(uuid)') is not null
              and to_regprocedure('ogevia.assert_legal_ready_for_visit(uuid,uuid,uuid,timestamptz,timestamptz,uuid)') is not null
              and coalesce((select pg_get_functiondef(p.oid) like '%assert_legal_ready_for_visit%' from pg_proc p where p.oid = to_regprocedure('ogevia.new_live_visit_readiness_guard()')), false)
              and coalesce((select pg_get_functiondef(p.oid) like '%no date limit%' from pg_proc p where p.oid = to_regprocedure('ogevia.shifts_no_exact_duplicate()')), false) end, ''
 where :'mig' = '0162'
union all
select 'override framework ' || :'expect',
       case when :'expect' = 'absent' then to_regclass('ogevia.operational_override_decisions') is null and to_regclass('ogevia.organization_work_hour_policies') is null
            else to_regclass('ogevia.operational_override_decisions') is not null and to_regclass('ogevia.override_delegations') is not null and to_regclass('ogevia.organization_work_hour_policies') is not null
              and to_regclass('ogevia.worker_requirement_rules') is not null and to_regprocedure('ogevia.override_active(uuid,text,text,text,uuid)') is not null
              and exists (select 1 from ogevia.permissions where key = 'overrides.manage')
              and exists (select 1 from ogevia.role_permissions where role = 'organization_owner' and permission_key = 'overrides.manage') end, ''
 where :'mig' = '0163'
union all
select 'scheduling overrides ' || :'expect',
       case when :'expect' = 'absent' then to_regprocedure('ogevia_api.list_scheduling_exceptions(uuid)') is null
            else to_regprocedure('ogevia_api.list_scheduling_exceptions(uuid)') is not null
              and coalesce((select pg_get_functiondef(p.oid) like '%override_active%' from pg_proc p where p.oid = to_regprocedure('ogevia.shifts_work_hours_guard()')), false)
              and coalesce((select pg_get_functiondef(p.oid) like '%override_active%' from pg_proc p where p.oid = to_regprocedure('ogevia.client_gate_reservation()')), false) end, ''
 where :'mig' = '0164'
union all
select 'exception management ' || :'expect',
       case when :'expect' = 'absent' then to_regprocedure('ogevia_api.bulk_resolve_visit_exceptions(uuid,uuid[],text,text)') is null
            else to_regprocedure('ogevia_api.bulk_resolve_visit_exceptions(uuid,uuid[],text,text)') is not null and to_regprocedure('ogevia.vv_close_exception(uuid,uuid,uuid,text,text)') is not null
              and exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'visit_exceptions' and column_name = 'resolution_code') end, ''
 where :'mig' = '0165'
union all
select 'caregiver employment status ' || :'expect',
       case when :'expect' = 'absent' then to_regclass('ogevia.caregiver_employment_history') is null and to_regprocedure('ogevia_api.system_apply_due_employment()') is null
            else to_regclass('ogevia.caregiver_employment_history') is not null and to_regprocedure('ogevia_api.system_apply_due_employment()') is not null
              and exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'caregiver_records' and column_name = 'employment_status') end, ''
 where :'mig' = '0166'
union all
select 'data management ' || :'expect',
       case when :'expect' = 'absent' then to_regprocedure('ogevia_api.list_records_history(uuid,text,date,date,uuid,uuid)') is null
            else to_regprocedure('ogevia_api.list_records_history(uuid,text,date,date,uuid,uuid)') is not null and to_regprocedure('ogevia_api.bulk_cancel_shifts(uuid,uuid[],text,boolean)') is not null
              and exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'shifts' and column_name = 'archived_at') end, ''
 where :'mig' = '0167'
union all
select 'billing review adjustments ' || :'expect',
       case when :'expect' = 'absent' then to_regclass('ogevia.visit_billing_proposals') is null and to_regprocedure('ogevia_api.approve_visit_billing_adjusted(uuid,integer,timestamptz,timestamptz,text,text,uuid)') is null
            else to_regclass('ogevia.visit_billing_proposals') is not null and to_regprocedure('ogevia_api.approve_visit_billing_adjusted(uuid,integer,timestamptz,timestamptz,text,text,uuid)') is not null
              and to_regprocedure('ogevia_api.list_billing_adjustment_context(uuid,date,date)') is not null and to_regprocedure('ogevia.short_visit_minutes()') is not null
              and exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'billing_rounding_adjustments' and column_name = 'adjustment_kind') end, ''
 where :'mig' = '0168'
union all
select 'records history archived-by ' || :'expect',
       case when :'expect' = 'absent' then position('archivedBy' in coalesce(pg_get_functiondef(to_regprocedure('ogevia_api.list_records_history(uuid,text,date,date,uuid,uuid)')), '')) = 0
            else position('archivedBy' in coalesce(pg_get_functiondef(to_regprocedure('ogevia_api.list_records_history(uuid,text,date,date,uuid,uuid)')), '')) > 0 end, ''
 where :'mig' = '0169'
union all
select 'CPR/TB and background blocks ' || :'expect',
       case when :'expect' = 'absent' then to_regclass('ogevia.caregiver_document_receipts') is null and to_regproc('ogevia_api.mark_cpr_tb_received') is null and to_regproc('ogevia.caregiver_shift_blocks') is null
            else to_regclass('ogevia.caregiver_document_receipts') is not null and to_regproc('ogevia_api.mark_cpr_tb_received') is not null and to_regproc('ogevia.caregiver_shift_blocks') is not null end, ''
 where :'mig' = '0170'
union all
select 'office access ' || :'expect',
       case when :'expect' = 'absent' then to_regclass('ogevia.office_access_settings') is null and to_regclass('ogevia.office_access_grants') is null and to_regproc('ogevia_api.set_office_access') is null
            else to_regclass('ogevia.office_access_settings') is not null and to_regclass('ogevia.office_access_grants') is not null and to_regproc('ogevia_api.set_office_access') is not null end, ''
 where :'mig' = '0171'
union all
select 'office profile ' || :'expect',
       case when :'expect' = 'absent' then to_regclass('ogevia.caregiver_travel_preferences') is null and to_regclass('ogevia.service_office_offerings') is null and to_regproc('ogevia_api.get_office_profile') is null
            else to_regclass('ogevia.caregiver_travel_preferences') is not null and to_regclass('ogevia.service_office_offerings') is not null and to_regproc('ogevia_api.get_office_profile') is not null end, ''
 where :'mig' = '0172'
union all
select 'one-shift exception ' || :'expect',
       case when :'expect' = 'absent' then to_regproc('ogevia_api.record_shift_exception') is null and to_regproc('ogevia.one_shift_exception_covers') is null and to_regclass('ogevia.operational_override_one_shift_ix') is null
            else to_regproc('ogevia_api.record_shift_exception') is not null and to_regproc('ogevia.one_shift_exception_covers') is not null and to_regclass('ogevia.operational_override_one_shift_ix') is not null end, ''
 where :'mig' = '0173'
union all
select 'override rules ' || :'expect',
       case when :'expect' = 'absent' then to_regproc('ogevia.never_overridable') is null and to_regproc('ogevia.shift_override_active') is null
            else to_regproc('ogevia.never_overridable') is not null and to_regproc('ogevia.shift_override_active') is not null end, ''
 where :'mig' = '0174'
union all
select 'office gaps ' || :'expect',
       case when :'expect' = 'absent' then to_regproc('ogevia.office_eligibility_issue') is null and to_regproc('ogevia_api.office_target_gate') is null and not exists (select 1 from pg_trigger where tgname = 'shifts_office_eligibility' and tgrelid = to_regclass('ogevia.shifts'))
            else to_regproc('ogevia.office_eligibility_issue') is not null and to_regproc('ogevia_api.office_target_gate') is not null and exists (select 1 from pg_trigger where tgname = 'shifts_office_eligibility' and tgrelid = to_regclass('ogevia.shifts')) end, ''
 where :'mig' = '0175'
union all
select 'override in the shift save ' || :'expect',
       case when :'expect' = 'absent' then to_regproc('ogevia_api.save_shift_with_override') is null and to_regproc('ogevia_api.shift_override_available') is null and not exists (select 1 from pg_trigger where tgname = 'shifts_0_end_approvals' and tgrelid = to_regclass('ogevia.shifts'))
            else to_regproc('ogevia_api.save_shift_with_override') is not null and to_regproc('ogevia_api.shift_override_available') is not null and exists (select 1 from pg_trigger where tgname = 'shifts_0_end_approvals' and tgrelid = to_regclass('ogevia.shifts')) end, ''
 where :'mig' = '0176'
union all
select 'client has one office ' || :'expect',
       case when :'expect' = 'absent' then to_regproc('ogevia.client_one_office_guard') is null and to_regproc('ogevia.client_keeps_office_guard') is null and not exists (select 1 from pg_trigger where tgname = 'client_only_office_default' and tgrelid = to_regclass('ogevia.clients'))
            else to_regproc('ogevia.client_one_office_guard') is not null and to_regproc('ogevia.client_keeps_office_guard') is not null and exists (select 1 from pg_trigger where tgname = 'client_only_office_default' and tgrelid = to_regclass('ogevia.clients')) end, ''
 where :'mig' = '0177'
union all
select 'caregiver visit hours ' || :'expect',
       case when :'expect' = 'absent' then to_regproc('ogevia_api.get_visit_hours') is null and to_regproc('ogevia.visit_start_hours_guard') is null and to_regproc('ogevia.visit_over_limit_flag') is null
                 and not exists (select 1 from pg_trigger where tgname in ('visit_start_hours', 'visit_over_limit') and tgrelid = to_regclass('ogevia.service_visits'))
                 and not exists (select 1 from pg_constraint where conname = 'visit_exceptions_kind_check' and position('over_limit' in pg_get_constraintdef(oid)) > 0)
            else to_regproc('ogevia_api.get_visit_hours') is not null and to_regproc('ogevia.visit_start_hours_guard') is not null and to_regproc('ogevia.visit_over_limit_flag') is not null
                 and (select count(*) from pg_trigger where tgname in ('visit_start_hours', 'visit_over_limit') and tgrelid = to_regclass('ogevia.service_visits') and tgenabled <> 'D') = 2
                 and exists (select 1 from pg_constraint where conname = 'visit_exceptions_kind_check' and position('over_limit' in pg_get_constraintdef(oid)) > 0)
                 and coalesce(has_function_privilege('ogevia_app', to_regproc('ogevia_api.get_visit_hours')::oid, 'execute'), false) end, ''
 where :'mig' = '0178'
union all
select 'schedule-free EOR visits ' || :'expect',
       case when :'expect' = 'absent' then to_regproc('ogevia.is_schedule_free') is null and to_regproc('ogevia_api.is_schedule_free') is null and to_regproc('ogevia.visit_skips_review') is null
                 and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('ogevia', 'ogevia_api')
                                  and p.proname in ('start_service_visit', 'confirm_service_visit', 'visit_review_reasons') and (position('is_schedule_free' in p.prosrc) > 0 or position('visit_skips_review' in p.prosrc) > 0))
            else to_regproc('ogevia.is_schedule_free') is not null and to_regproc('ogevia_api.is_schedule_free') is not null and to_regproc('ogevia.visit_skips_review') is not null
                 and (select count(distinct p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('ogevia', 'ogevia_api')
                        and p.proname in ('start_service_visit', 'confirm_service_visit', 'visit_review_reasons') and (position('is_schedule_free' in p.prosrc) > 0 or position('visit_skips_review' in p.prosrc) > 0)) = 3
                 and coalesce(has_function_privilege('ogevia_app', to_regproc('ogevia_api.is_schedule_free')::oid, 'execute'), false) end, ''
 where :'mig' = '0179'
union all
select 'CPR/TB extension allows work ' || :'expect',
       case when :'expect' = 'absent' then to_regclass('ogevia.caregiver_cpr_tb_extension_stops') is null and to_regproc('ogevia.cpr_tb_extended_to') is null and to_regproc('ogevia_api.stop_cpr_tb_extension') is null
                 and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ogevia'
                                  and p.proname in ('readiness_checks_before_0173', 'compliance_blockers', 'compliance_grace_for', 'caregiver_readiness')
                                  and (position('cpr_tb_extended_to' in p.prosrc) > 0 or position('cpr_tb_extension_stops' in p.prosrc) > 0))
            else to_regclass('ogevia.caregiver_cpr_tb_extension_stops') is not null and to_regproc('ogevia.cpr_tb_extended_to') is not null and to_regproc('ogevia_api.stop_cpr_tb_extension') is not null
                 and (select count(distinct p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ogevia'
                        and p.proname in ('readiness_checks_before_0173', 'compliance_blockers', 'compliance_grace_for', 'caregiver_readiness')
                        and (position('cpr_tb_extended_to' in p.prosrc) > 0 or position('cpr_tb_extension_stops' in p.prosrc) > 0)) = 4
                 and coalesce(has_function_privilege('ogevia_app', to_regproc('ogevia_api.stop_cpr_tb_extension')::oid, 'execute'), false) end, ''
 where :'mig' = '0180'
union all
select 'Caregiver reinstatement ' || :'expect',
       case when :'expect' = 'absent' then to_regclass('ogevia.caregiver_reinstatements') is null and to_regproc('ogevia_api.record_caregiver_reinstatement') is null
                 and to_regproc('ogevia_api.get_caregiver_reinstatement') is null and to_regproc('ogevia.caregiver_reinstatement_guard') is null
                 and not exists (select 1 from pg_trigger t where t.tgrelid = 'ogevia.caregiver_records'::regclass and t.tgname = 'caregiver_reinstatement_guard')
                 and not exists (select 1 from information_schema.columns c where c.table_schema = 'ogevia' and c.table_name = 'document_types' and c.column_name = 'reinstatement_form')
            else to_regclass('ogevia.caregiver_reinstatements') is not null
                 and exists (select 1 from pg_trigger t where t.tgrelid = 'ogevia.caregiver_records'::regclass and t.tgname = 'caregiver_reinstatement_guard' and t.tgenabled = 'O')
                 and exists (select 1 from information_schema.columns c where c.table_schema = 'ogevia' and c.table_name = 'document_types' and c.column_name = 'reinstatement_form')
                 and coalesce(has_function_privilege('ogevia_app', to_regproc('ogevia_api.record_caregiver_reinstatement')::oid, 'execute'), false)
                 and coalesce(has_function_privilege('ogevia_app', to_regproc('ogevia_api.get_caregiver_reinstatement')::oid, 'execute'), false) end, ''
 where :'mig' = '0181'
union all
select 'Caregiver own hire type ' || :'expect',
       case when :'expect' = 'absent' then to_regprocedure('ogevia_api.my_hire_type(uuid)') is null
            else coalesce(has_function_privilege('ogevia_app', to_regprocedure('ogevia_api.my_hire_type(uuid)')::oid, 'execute'), false)
                 and not coalesce(has_function_privilege('public', to_regprocedure('ogevia_api.my_hire_type(uuid)')::oid, 'execute'), true) end, ''
 where :'mig' = '0182'
union all
select 'Assignment change requests ' || :'expect',
       case when :'expect' = 'absent' then to_regclass('ogevia.assignment_change_requests') is null and to_regproc('ogevia_api.submit_assignment_change_request') is null
                 and to_regproc('ogevia_api.list_assignment_change_requests') is null and to_regproc('ogevia_api.decide_assignment_change_request') is null
                 and to_regproc('ogevia_api.reply_assignment_change_request') is null
            else to_regclass('ogevia.assignment_change_requests') is not null
                 and (select c.relrowsecurity from pg_class c where c.oid = to_regclass('ogevia.assignment_change_requests'))
                 and coalesce(has_function_privilege('ogevia_app', to_regproc('ogevia_api.submit_assignment_change_request')::oid, 'execute'), false)
                 and coalesce(has_function_privilege('ogevia_app', to_regproc('ogevia_api.reply_assignment_change_request')::oid, 'execute'), false)
                 and coalesce(has_function_privilege('ogevia_app', to_regproc('ogevia_api.list_assignment_change_requests')::oid, 'execute'), false)
                 and coalesce(has_function_privilege('ogevia_app', to_regproc('ogevia_api.decide_assignment_change_request')::oid, 'execute'), false) end, ''
 where :'mig' = '0183'
union all
select 'Status words (readiness wording) ' || :'expect',
       case when :'expect' = 'absent' then position(' not uploaded.' in pg_get_functiondef('ogevia.readiness_message(text,text)'::regprocedure)) = 0
            else position(' not uploaded.' in pg_get_functiondef('ogevia.readiness_message(text,text)'::regprocedure)) > 0
                 and position('Background check not cleared.' in pg_get_functiondef('ogevia.readiness_message(text,text)'::regprocedure)) > 0 end, ''
 where :'mig' = '0184'
union all
select 'Cover alert eligibility (availability and office) ' || :'expect',
       case when :'expect' = 'absent' then to_regproc('ogevia.cover_alert_gate') is null
            else to_regproc('ogevia.cover_alert_gate') is not null
                 and coalesce(position('cover_alert_gate(' in pg_get_functiondef(to_regprocedure('ogevia.cover_notify(uuid,uuid,uuid,uuid,boolean)'))) > 0, false)
                 and coalesce(position('cover_alert_gate(' in pg_get_functiondef(to_regprocedure('ogevia.coverage_check(uuid,uuid)'))) > 0, false)
                 and coalesce(position('office_eligibility_issue' in pg_get_functiondef(to_regprocedure('ogevia.cover_in_audience(uuid,ogevia.shifts,uuid)'))) > 0, false) end, ''
 where :'mig' = '0185'
union all
select 'Shift swap (one function, app may run it) ' || :'expect',
       case when :'expect' = 'absent' then to_regproc('ogevia_api.swap_shift_caregivers') is null
            else to_regproc('ogevia_api.swap_shift_caregivers') is not null
                 and coalesce(has_function_privilege('ogevia_app', to_regproc('ogevia_api.swap_shift_caregivers')::oid, 'execute'), false) end, ''
 where :'mig' = '0186'
union all
select 'Preview counts a shared caregiver (two helpers, app may not run them) ' || :'expect',
       case when :'expect' = 'absent' then to_regproc('ogevia.caregiver_busy') is null and to_regproc('ogevia.hour_limit_detail_in_scope') is null
            else to_regproc('ogevia.caregiver_busy') is not null and to_regproc('ogevia.caregiver_minutes_between') is not null
                 and to_regproc('ogevia.hour_limit_detail_in_scope') is not null and to_regproc('ogevia.caregiver_hour_load_in_scope') is not null
                 and not coalesce(has_function_privilege('ogevia_app', to_regproc('ogevia.caregiver_busy')::oid, 'execute'), true) end, ''
 where :'mig' = '0187'
union all
select 'Office scope worked out once (kept answer, app may not run the helpers) ' || :'expect',
       case when :'expect' = 'absent' then to_regproc('ogevia.scope_remember') is null and to_regproc('ogevia.scope_clients_live') is null
            else to_regproc('ogevia.scope_remember') is not null and to_regproc('ogevia.scope_offices_live') is not null and to_regproc('ogevia.scope_open_orgs_live') is not null
                 and to_regproc('ogevia.scope_clients_live') is not null and to_regproc('ogevia.scope_caregivers_live') is not null
                 and not coalesce(has_function_privilege('ogevia_app', to_regproc('ogevia.scope_remember')::oid, 'execute'), true)
                 and coalesce(position('scope_remember' in pg_get_functiondef(to_regproc('ogevia_api.office_begin_read')::oid)) > 0, false) end, ''
 where :'mig' = '0188'
union all
select 'ledger row ' || :'mig' || ' ' || :'expect',
       case when :'expect' = 'absent' then not exists (select 1 from ogevia_meta.schema_migrations where version = :'mig')
            else (select count(*) from ogevia_meta.schema_migrations where version = :'mig') = 1 end, '';
