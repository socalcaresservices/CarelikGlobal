-- READ-ONLY pre-checks for applying 0145-0149 to TEST (ogevia_sv_test). Writes nothing. Run through TEST_DB_SESSION.sh (see PRECHECK_0145_0149.sh).
-- Output: name|t or f|detail. Any f = STOP. Variables (psql -v): expected_0139_0144 = '0139=<sha>,0140=<sha>,...' computed by the runner from the release checkout.
\set ON_ERROR_STOP on
begin read only;
select 'target database is ogevia_sv_test, not production', current_database() = 'ogevia_sv_test' and current_database() not like '%prd%', current_database();
select 'ledger table exists', to_regclass('ogevia_meta.schema_migrations') is not null, '';

-- 1. Ledger rows for 0139-0144 exist and carry the expected checksums.
with exp as (select split_part(x, '=', 1) as version, split_part(x, '=', 2) as sha from unnest(string_to_array(:'expected_0139_0144', ',')) x)
select 'ledger ' || e.version || ' present with the expected checksum', coalesce(m.checksum = e.sha, false),
       case when m.version is null then 'NOT IN LEDGER' when m.checksum = e.sha then '' else 'ledger has ' || left(m.checksum, 12) || ', expected ' || left(e.sha, 12) end
from exp e left join ogevia_meta.schema_migrations m on m.version = e.version order by e.version;

-- 2. The ledger is contiguous where it must be, and nothing at or above 0145 is recorded yet.
select 'no ledger row at 0145 or higher (target absent)', not exists (select 1 from ogevia_meta.schema_migrations where version >= '0145'), coalesce((select string_agg(version, ',') from ogevia_meta.schema_migrations where version >= '0145'), '');
with ev as (select unnest(string_to_array(:'expected_versions', ',')) as version)
select 'every release migration 0103-0144 is in the ledger', not exists (select 1 from ev where ev.version not in (select version from ogevia_meta.schema_migrations)),
       coalesce((select string_agg(ev.version, ',') from ev where ev.version not in (select version from ogevia_meta.schema_migrations)), 'none missing');
with ev as (select unnest(string_to_array(:'expected_versions', ',')) as version)
select 'no ledger row from 0103 to 0144 that the release does not contain', not exists (select 1 from ogevia_meta.schema_migrations m where m.version between '0103' and '0144' and m.version not in (select version from ev)),
       coalesce((select string_agg(m.version, ',') from ogevia_meta.schema_migrations m where m.version between '0103' and '0144' and m.version not in (select version from ev)), 'none extra');
select 'no duplicate ledger versions', not exists (select 1 from ogevia_meta.schema_migrations group by version having count(*) > 1), '';
select 'prerequisite ledger versions 0102, 0124, 0126, 0133 recorded', (select count(*) from ogevia_meta.schema_migrations where version in ('0102', '0124', '0126', '0133')) = 4, '';
select 'ledger summary', true, count(*) || ' rows, latest ' || max(version) from ogevia_meta.schema_migrations;

-- 3. Objects the five migrations REPLACE or extend are present in the shape they expect.
select 'present ' || s, to_regprocedure(s) is not null, '' from unnest(array[
  'ogevia_api.record_punch(text,uuid,text,uuid,uuid,numeric,numeric,integer,uuid,boolean)',
  'ogevia_api.preview_home_label(text)',
  'ogevia_api.client_qr_checkin(text,uuid,uuid,uuid)',
  'ogevia_api.list_missing_scheduled_visits(uuid,date,date,uuid,uuid,uuid)',
  'ogevia_api.record_missing_scheduled_visit(uuid,uuid,timestamptz,timestamptz,text,uuid)',
  'ogevia_api.list_assigned_visit_clients(uuid)',
  'ogevia_api.save_verification_settings(uuid,integer,integer,integer,integer,integer,boolean,boolean)']) s;
select 'present function ogevia.start_service_visit', exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ogevia' and p.proname = 'start_service_visit'), '';
select 'present function ogevia_api.list_monthly_service_summary', exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ogevia_api' and p.proname = 'list_monthly_service_summary'), '';
select 'present table ' || t, to_regclass(t) is not null, '' from unnest(array['ogevia.visit_punches', 'ogevia.home_labels', 'ogevia.client_qr_cards', 'ogevia.client_service_locations', 'ogevia.visit_verification_settings', 'ogevia.shifts', 'ogevia.caregiver_records']) t;
select 'present column caregiver_records.' || c, exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'caregiver_records' and column_name = c), '' from unnest(array['hire_type', 'scheduling_mode']) c;

-- 4. Nothing from 0145-0149 exists yet (no half-applied state, no name conflict).
select 'absent ' || t, to_regclass(t) is null, '' from unnest(array['ogevia.visit_time_change_notes', 'ogevia.utilisation_settings', 'ogevia.utilisation_plans']) t;
select 'absent column visit_punches.channel', not exists (select 1 from information_schema.columns where table_schema = 'ogevia' and table_name = 'visit_punches' and column_name = 'channel'), '';
select 'absent ' || s, to_regprocedure(s) is null, '' from unnest(array[
  'ogevia_api.list_service_delivery(uuid,date,date,uuid,uuid,uuid,text,boolean)', 'ogevia.service_delivery_rows(uuid,date,date)',
  'ogevia.shift_same_day_arrival_ok(uuid,timestamptz)', 'ogevia_api.record_visit_time_change(uuid,uuid,text,boolean,uuid)', 'ogevia_api.list_visit_time_change_notes(uuid,uuid)',
  'ogevia_api.get_monthly_utilisation(uuid,date,date,uuid,uuid)', 'ogevia_api.save_utilisation_settings(uuid,integer[],integer,integer)', 'ogevia_api.save_utilisation_plan(uuid,uuid,uuid,integer,text)',
  'ogevia_api.record_punch(text,uuid,text,uuid,uuid,numeric,numeric,integer,uuid,boolean,text)', 'ogevia_api.client_qr_checkin(text,uuid,uuid,uuid,numeric,numeric,integer,boolean)']) s;
select 'list_assigned_visit_clients still has no next_scheduled_shift_id (0149 absent)', not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ogevia_api' and p.proname = 'list_assigned_visit_clients' and pg_get_function_result(p.oid) like '%next_scheduled_shift_id%'), '';

-- 5. Information only: size of the data the new checks will read (no PHI).
select 'info visit_punches rows', true, count(*)::text from ogevia.visit_punches;
select 'info open scheduled shifts', true, count(*)::text from ogevia.shifts where status = 'scheduled';
rollback;
