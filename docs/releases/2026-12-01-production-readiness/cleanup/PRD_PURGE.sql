-- ONE-TIME production test-data purge (owner GO 2026-12-01, approval reference OWNER-GO-PRD-SHIFT-PURGE-2026-12-01): hard delete ALL shifts, then every INACTIVE caregiver, with everything that depends on them.
-- Runs in ONE transaction as the table owner (ogevia_owner, the same role the migrations use). It NEVER disables a trigger, RLS, an append-only guard or audit logging: where a guard refuses a delete, that is reported
-- as a BLOCKER (table and message) and, in run mode, the whole transaction is rolled back (nothing changes). audit_events is never touched: audit rows stay as history.
-- Variables (set by PRD_DELETE_SHIFTS.sh with -v): mode=dryrun|run, scope=all|each (all = every shift and series in one all-or-nothing step; each = one shift / one series at a time, protected ones kept and counted by reason), skip_blocked=0|1 (1 = a caregiver whose delete is blocked is skipped and reported; the shift purge is always all-or-nothing),
--   keep_user_rows=0|1 (1 = if a caregiver's sign-in row is referenced by audit history, keep that row, disabled, with no membership), allow_local=0|1 (local tests only).
-- How dependents are found: from the database's own foreign keys (pg_constraint), children first, so nothing is hard-coded from a stale schema; every statement is printed.
\set ON_ERROR_STOP on
\pset pager off
\pset footer off
begin;
set local lock_timeout = '15s';
set local statement_timeout = '900s';
set local role ogevia_owner;
select set_config('purge.mode', :'mode', true) as m1, set_config('purge.skip_blocked', :'skip_blocked', true) as m2, set_config('purge.keep_user_rows', :'keep_user_rows', true) as m3, set_config('purge.allow_local', :'allow_local', true) as m4, set_config('purge.scope', :'scope', true) as m5 \gset
do $guard$
begin
  if current_database() <> 'ogevia_prd' and not (current_setting('purge.allow_local') = '1' and current_database() ~ '^ogevia_test_[0-9a-f]{12}$') then
    raise exception 'Refused: this script runs only on ogevia_prd (got %)', current_database();
  end if;
  if current_setting('purge.mode') not in ('dryrun', 'run') then raise exception 'mode must be dryrun or run'; end if;
  if current_setting('purge.scope') not in ('all', 'each') then raise exception 'scope must be all or each'; end if;
end
$guard$;

\echo == BEFORE (inside the transaction)
select 'shifts' as item, count(*) as n from ogevia.shifts union all select 'inactive caregivers', count(*) from ogevia.caregiver_records where status = 'inactive' union all select 'active caregivers', count(*) from ogevia.caregiver_records where status = 'active';

-- No temporary objects are created (production does not grant the owner role TEMP): everything below is one anonymous block.
-- For each root (all shifts; all shift series; each inactive caregiver) it finds every table that depends on the root rows through foreign keys (children first) and deletes those rows, then the root rows.
-- Each statement runs in its own sub-transaction so one blocker does not hide the others; a root whose delete is blocked is rolled back as a whole.
do $purge$
declare
  r record; fk record; tbls regclass[]; preds text[]; paths text[]; pidx int[]; cnts bigint[]; i int; j int; ccols text; pcols text; failures text[]; n bigint;
  v_msg text; v_table text; v_con text; v_state text; v_det text;
  blockers text[] := '{}'; ok int := 0; skipped int := 0; each_ok int := 0; each_skipped int := 0; agg jsonb := '{}'::jsonb; ln text; v_scope text := current_setting('purge.scope');
  v_mode text := current_setting('purge.mode'); v_skip boolean := current_setting('purge.skip_blocked') = '1'; v_keep boolean := current_setting('purge.keep_user_rows') = '1';
begin
  for r in
    select 1 as ord, 'shifts' as label, 'ogevia.shifts'::regclass as root, 'true' as pred, null::uuid as user_id, null::uuid as org_id, 'all' as kind where v_scope = 'all'
    union all select 1, 'shift ' || sh.id::text, 'ogevia.shifts'::regclass, format('id = %L', sh.id), null::uuid, null::uuid, 'each' from ogevia.shifts sh where v_scope = 'each'
    union all select 2, 'shift series', 'ogevia.shift_series'::regclass, 'true', null::uuid, null::uuid, 'all' where v_scope = 'all'
    union all select 2, 'series ' || se.id::text, 'ogevia.shift_series'::regclass, format('id = %L', se.id), null::uuid, null::uuid, 'each' from ogevia.shift_series se where v_scope = 'each'
    union all select 3, c.caregiver_code, 'ogevia.caregiver_records'::regclass, format('id = %L', c.id), c.linked_user_id, c.organization_id, 'caregiver'
      from ogevia.caregiver_records c where c.status = 'inactive'
    order by 1, 2
  loop
    if r.kind <> 'each' then raise notice '--- %', r.label; end if;
    begin
      -- the plan: the root, then its dependents breadth-first (tbls/preds/paths are parallel arrays)
      tbls := array[r.root]; preds := array[r.pred]; paths := array['|' || r.root::oid::text || '|']; pidx := array[0]; failures := '{}'; i := 1;
      while i <= coalesce(array_length(tbls, 1), 0) loop
        for fk in select c.conrelid, c.confrelid, c.conkey, c.confkey from pg_constraint c
                   where c.contype = 'f' and c.confrelid = tbls[i] and c.connamespace = 'ogevia'::regnamespace order by c.conrelid::regclass::text, c.conname loop
          continue when fk.conrelid = fk.confrelid;                                      -- a self-reference is removed by the same statement
          continue when fk.conrelid::regclass::text in ('ogevia.audit_events', 'audit_events');   -- audit history is never deleted
          continue when position('|' || fk.conrelid::oid::text || '|' in paths[i]) > 0;      -- no cycles
          select string_agg(quote_ident(a.attname), ', ' order by k.ord) into ccols from unnest(fk.conkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = fk.conrelid and a.attnum = k.attnum;
          select string_agg(quote_ident(a.attname), ', ' order by k.ord) into pcols from unnest(fk.confkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = fk.confrelid and a.attnum = k.attnum;
          tbls := tbls || fk.conrelid::regclass; paths := paths || (paths[i] || fk.conrelid::oid::text || '|'); pidx := pidx || i;
          preds := preds || format('(%s) in (select %s from %s where %s)', ccols, pcols, tbls[i], preds[i]);
        end loop;
        i := i + 1;
      end loop;
      -- how many rows each table has to lose, computed BEFORE anything is deleted (parents first). A table the purge role may not read is still known to be empty when the table it depends on has no matching rows:
      -- a row cannot reference a parent row that does not exist (production has no service visits, so the visit-label table owned by ogevia_admin is provably empty without reading it).
      cnts := array_fill(0::bigint, array[coalesce(array_length(tbls, 1), 1)]);
      for j in 1..coalesce(array_length(tbls, 1), 0) loop
        if has_table_privilege(current_user, tbls[j], 'SELECT') then
          execute format('select count(*) from %s where %s', tbls[j], preds[j]) into n; cnts[j] := n;
        elsif j > 1 and cnts[pidx[j]] = 0 then
          cnts[j] := 0;
        else
          cnts[j] := -1;                                                                   -- unknown: no read permission and the parent has rows
        end if;
      end loop;
      for j in reverse coalesce(array_length(tbls, 1), 0)..1 loop                       -- deepest dependents first
        begin
          if cnts[j] = 0 then continue; end if;                                          -- nothing to delete (checked or provably empty)
          if cnts[j] < 0 then
            raise exception 'the purge role has NO read permission on % (owner %), so it cannot check whether rows exist, and the table it depends on has rows', tbls[j]::text, (select relowner::regrole::text from pg_class where oid = tbls[j]) using errcode = '42501';
          end if;
          if not has_table_privilege(current_user, tbls[j], 'DELETE') then
            raise exception 'the purge role has NO delete permission on % (owner %) and % row(s) need deleting', tbls[j]::text, (select relowner::regrole::text from pg_class where oid = tbls[j]), cnts[j] using errcode = '42501';
          end if;
          execute format('delete from %s where %s', tbls[j], preds[j]);
          get diagnostics n = row_count;
          raise notice '[%] deleted % row(s) from %', r.label, n, tbls[j];
        exception when others then
          get stacked diagnostics v_msg = message_text, v_con = constraint_name;
          v_state := sqlstate;
          failures := failures || format('%s: [%s] %s%s', tbls[j], v_state, v_msg, case when v_con is not null then ' (constraint ' || v_con || ')' else '' end);
        end;
      end loop;
      if array_length(failures, 1) is not null then raise exception 'delete blocked' using detail = array_to_string(failures, E'\n'); end if;
      if r.kind = 'caregiver' and r.user_id is not null then                              -- the sign-in: membership, then the user row if nothing else needs it
        delete from ogevia.organization_memberships where user_id = r.user_id and organization_id = r.org_id and role = 'caregiver';
        if not exists (select 1 from ogevia.organization_memberships m where m.user_id = r.user_id) then
          begin
            delete from ogevia.app_users where id = r.user_id;
          exception when foreign_key_violation then
            if v_keep then
              update ogevia.app_users set status = 'disabled', updated_at = now() where id = r.user_id;
              raise notice '[%] sign-in row kept (disabled, no membership): it is referenced by history', r.label;
            else
              raise exception 'sign-in row is referenced by history and cannot be deleted' using detail = 'app_users referenced by audit/history rows; rerun with keep_user_rows=1 to keep the row disabled';
            end if;
          end;
        end if;
      end if;
      if r.kind = 'caregiver' then ok := ok + 1; elsif r.kind = 'each' then each_ok := each_ok + 1; end if;
    exception when others then
      get stacked diagnostics v_msg = message_text, v_det = pg_exception_detail;
      if r.kind = 'each' then                                            -- one shift / one series: keep it, count the reasons instead of listing every row
        each_skipped := each_skipped + 1;
        for ln in select distinct trim(x) from unnest(string_to_array(coalesce(v_det, v_msg), E'\n')) x where trim(x) <> '' loop
          agg := jsonb_set(agg, array[left(ln, 300)], to_jsonb(coalesce((agg ->> left(ln, 300))::int, 0) + 1), true);
        end loop;
      else
        blockers := blockers || format('%s BLOCKED: %s%s', upper(r.label), v_msg, case when v_det is not null then E'\n    ' || replace(v_det, E'\n', E'\n    ') else '' end);
        if r.kind = 'caregiver' then skipped := skipped + 1; end if;
        -- run mode: a blocked all-or-nothing purge, or a blocked caregiver unless skip_blocked is set, stops everything (the whole transaction rolls back, nothing changes)
        if v_mode = 'run' and (r.kind = 'all' or not v_skip) then
          raise exception E'BLOCKED, nothing was changed:\n%', array_to_string(blockers, E'\n') using errcode = 'P0001';
        end if;
      end if;
    end;
  end loop;
  if v_scope = 'each' then
    raise notice 'shifts and series one at a time: % deleted, % kept (protected records). Reasons and how many each blocked: %', each_ok, each_skipped, agg;
  end if;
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
