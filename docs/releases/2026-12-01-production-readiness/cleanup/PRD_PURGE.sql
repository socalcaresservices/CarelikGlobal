-- ONE-TIME production test-data purge (owner GO 2026-12-01, approval reference OWNER-GO-PRD-SHIFT-PURGE-2026-12-01): hard delete ALL shifts, then every INACTIVE caregiver, with everything that depends on them.
-- Runs in ONE transaction as the table owner (ogevia_owner, the same role the migrations use). It NEVER disables a trigger, RLS, an append-only guard or audit logging: where a guard refuses a delete, that is reported
-- as a BLOCKER (table and message) and, in run mode, the whole transaction is rolled back (nothing changes). audit_events is never touched: audit rows stay as history.
-- Variables (set by PRD_DELETE_SHIFTS.sh with -v): mode=dryrun|run, skip_blocked=0|1 (1 = a caregiver whose delete is blocked is skipped and reported; the shift purge is always all-or-nothing),
--   keep_user_rows=0|1 (1 = if a caregiver's sign-in row is referenced by audit history, keep that row, disabled, with no membership), allow_local=0|1 (local tests only).
-- How dependents are found: from the database's own foreign keys (pg_constraint), children first, so nothing is hard-coded from a stale schema; every statement is printed.
\set ON_ERROR_STOP on
\pset pager off
\pset footer off
begin;
set local lock_timeout = '15s';
set local statement_timeout = '900s';
set local role ogevia_owner;
select set_config('purge.mode', :'mode', true) as m1, set_config('purge.skip_blocked', :'skip_blocked', true) as m2, set_config('purge.keep_user_rows', :'keep_user_rows', true) as m3, set_config('purge.allow_local', :'allow_local', true) as m4 \gset
do $guard$
begin
  if current_database() <> 'ogevia_prd' and not (current_setting('purge.allow_local') = '1' and current_database() ~ '^ogevia_test_[0-9a-f]{12}$') then
    raise exception 'Refused: this script runs only on ogevia_prd (got %)', current_database();
  end if;
  if current_setting('purge.mode') not in ('dryrun', 'run') then raise exception 'mode must be dryrun or run'; end if;
end
$guard$;

-- Finds every table that depends on p_root (through foreign keys, children first) and deletes the rows that depend on the rows of p_root matching p_pred, then those rows themselves.
-- Returns the list of failures (empty = everything deleted). Each statement runs in its own sub-transaction so one blocker does not hide the others.
create function pg_temp.run_purge(p_root regclass, p_pred text, p_label text) returns text[]
language plpgsql as $fn$
declare
  tbls regclass[] := array[p_root]; preds text[] := array[p_pred]; paths text[] := array['|' || p_root::oid::text || '|'];
  i int := 1; j int; fk record; ccols text; pcols text; failures text[] := '{}'; n bigint; v_msg text; v_state text; v_table text; v_con text;
begin
  while i <= coalesce(array_length(tbls, 1), 0) loop
    for fk in select c.conrelid, c.confrelid, c.conkey, c.confkey from pg_constraint c
               where c.contype = 'f' and c.confrelid = tbls[i] and c.connamespace = 'ogevia'::regnamespace order by c.conrelid::regclass::text, c.conname loop
      continue when fk.conrelid = fk.confrelid;                                   -- a self-reference is removed by the same statement
      continue when fk.conrelid::regclass::text in ('ogevia.audit_events', 'audit_events');   -- audit history is never deleted
      continue when position('|' || fk.conrelid::oid::text || '|' in paths[i]) > 0;   -- no cycles
      select string_agg(quote_ident(a.attname), ', ' order by k.ord) into ccols from unnest(fk.conkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = fk.conrelid and a.attnum = k.attnum;
      select string_agg(quote_ident(a.attname), ', ' order by k.ord) into pcols from unnest(fk.confkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = fk.confrelid and a.attnum = k.attnum;
      tbls := tbls || fk.conrelid::regclass; paths := paths || (paths[i] || fk.conrelid::oid::text || '|');
      preds := preds || format('(%s) in (select %s from %s where %s)', ccols, pcols, tbls[i], preds[i]);
    end loop;
    i := i + 1;
  end loop;
  for j in reverse coalesce(array_length(tbls, 1), 0)..1 loop                    -- deepest dependents first
    begin
      execute format('delete from %s where %s', tbls[j], preds[j]);
      get diagnostics n = row_count;
      if n > 0 then raise notice '[%] deleted % row(s) from %', p_label, n, tbls[j]; end if;
    exception when others then
      get stacked diagnostics v_msg = message_text, v_table = table_name, v_con = constraint_name;
      v_state := sqlstate;
      failures := failures || format('%s: [%s] %s%s', tbls[j], v_state, v_msg, case when v_con is not null then ' (constraint ' || v_con || ')' else '' end);
    end;
  end loop;
  return failures;
end
$fn$;

\echo == BEFORE (inside the transaction)
select 'shifts' as item, count(*) as n from ogevia.shifts union all select 'inactive caregivers', count(*) from ogevia.caregiver_records where status = 'inactive' union all select 'active caregivers', count(*) from ogevia.caregiver_records where status = 'active';

do $purge$
declare
  f text[]; cr record; blockers text[] := '{}'; ok int := 0; skipped int := 0; roots text[];
  v_skip boolean := current_setting('purge.skip_blocked') = '1'; v_keep boolean := current_setting('purge.keep_user_rows') = '1';
begin
  -- 1. ALL shifts (all-or-nothing)
  raise notice '--- shifts';
  f := pg_temp.run_purge('ogevia.shifts'::regclass, 'true', 'shifts');
  if array_length(f, 1) is not null then blockers := blockers || array_prepend('SHIFTS BLOCKED:', f); end if;
  -- shift series: every series only generated test shifts; delete them (and their skipped-date rows) once the shifts are gone
  if array_length(f, 1) is null then
    raise notice '--- shift series';
    f := pg_temp.run_purge('ogevia.shift_series'::regclass, 'true', 'shift series');
    if array_length(f, 1) is not null then blockers := blockers || array_prepend('SHIFT SERIES BLOCKED:', f); end if;
  end if;
  if array_length(blockers, 1) is not null and current_setting('purge.mode') = 'run' then
    raise exception E'BLOCKED, nothing was changed:\n%', array_to_string(blockers, E'\n') using errcode = 'P0001';
  end if;
  -- 2. INACTIVE caregivers, one at a time (a blocker rolls back only that caregiver)
  raise notice '--- inactive caregivers';
  for cr in select id, caregiver_code, linked_user_id, organization_id from ogevia.caregiver_records where status = 'inactive' order by organization_id, caregiver_code loop
    begin
      f := pg_temp.run_purge('ogevia.caregiver_records'::regclass, format('id = %L', cr.id), cr.caregiver_code);
      if array_length(f, 1) is not null then raise exception 'delete blocked' using detail = array_to_string(f, E'\n'); end if;
      if cr.linked_user_id is not null then
        delete from ogevia.organization_memberships where user_id = cr.linked_user_id and organization_id = cr.organization_id and role = 'caregiver';
        if not exists (select 1 from ogevia.organization_memberships m where m.user_id = cr.linked_user_id) then
          begin
            delete from ogevia.app_users where id = cr.linked_user_id;
          exception when foreign_key_violation then
            if v_keep then
              update ogevia.app_users set status = 'disabled', updated_at = now() where id = cr.linked_user_id;
              raise notice '[%] sign-in row kept (disabled, no membership): it is referenced by history', cr.caregiver_code;
            else
              raise exception 'sign-in row is referenced by history and cannot be deleted' using detail = 'app_users referenced by audit/history rows; rerun with keep_user_rows=1 to keep the row disabled';
            end if;
          end;
        end if;
      end if;
      ok := ok + 1;
    exception when others then
      declare v_msg text; v_det text; begin
        get stacked diagnostics v_msg = message_text, v_det = pg_exception_detail;
        blockers := blockers || format('CAREGIVER %s BLOCKED: %s%s', cr.caregiver_code, v_msg, case when v_det is not null then E'\n    ' || replace(v_det, E'\n', E'\n    ') else '' end);
        skipped := skipped + 1;
      end;
      if not v_skip and current_setting('purge.mode') = 'run' then
        raise exception E'BLOCKED, nothing was changed:\n%', array_to_string(blockers, E'\n') using errcode = 'P0001';
      end if;
    end;
  end loop;
  raise notice 'inactive caregivers deleted: %, skipped (blocked): %', ok, skipped;
  if array_length(blockers, 1) is not null then raise notice E'BLOCKERS AND SKIPPED CAREGIVERS (kept, with the reason):\n%', array_to_string(blockers, E'\n'); end if;
end
$purge$;

\echo == AFTER (inside the transaction)
select 'shifts' as item, count(*) as n from ogevia.shifts union all select 'open shifts', count(*) from ogevia.shifts where caregiver_record_id is null and status <> 'cancelled' union all select 'shift series', count(*) from ogevia.shift_series
 union all select 'held authorization reservations', count(*) from ogevia.authorization_reservations where released_at is null union all select 'inactive caregivers', count(*) from ogevia.caregiver_records where status = 'inactive' union all select 'active caregivers', count(*) from ogevia.caregiver_records where status = 'active'
 union all select 'audit events', count(*) from ogevia.audit_events;
\echo == AUTHORIZATIONS after: remaining equals authorized when held minutes and counted visits are 0
select count(*) as current_authorizations, coalesce(sum(a.monthly_authorized_minutes), 0) as monthly_authorized_minutes_total,
       coalesce((select sum(r.reserved_minutes) from ogevia.authorization_reservations r where r.released_at is null), 0) as held_minutes_total,
       (select count(*) from ogevia.service_visits v where v.status <> 'voided') as visits_counted
  from ogevia.client_authorizations a where a.is_current and a.deleted_at is null;
select (:'mode' = 'run') as is_run \gset
\if :is_run
commit;
\echo COMMITTED
\else
rollback;
\echo DRY RUN: everything above was rolled back, NOTHING changed
\endif
