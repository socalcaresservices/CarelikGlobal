-- ONE-TIME production scheduling reset for ONE organization (default: SoCal Care Services). Owner GO 2026-12-25.
-- Deletes obsolete shifts, recurring series and their SCHEDULING-ONLY dependents (reservations, alerts, readiness flags, pickup requests, care requests and their offers/notifications, SMS and in-app notifications about the shifts).
-- A shift with a GENUINE operational dependency (a service visit with its punches, signatures, billing, corrections; a care-delivery report; a reconciliation) is KEPT, together with everything attached to it, and reported.
-- A recurring series that still owns a kept shift is ENDED (it can never generate again) instead of deleted. Clients, caregivers, parent accounts, authorizations, documents, settings and audit rows are never touched.
-- ONE transaction as ogevia_owner. It never disables a trigger, RLS, an append-only guard or audit logging: a guard that refuses a delete is a BLOCKER, the transaction rolls back and nothing changes.
-- Variables (-v): mode=dryrun|run, org_name (default 'SoCal Care Services'), allow_local=0|1 (local tests only). Authorization availability is COMPUTED from reservations and visits, so removing the reservations is the recalculation.
\set ON_ERROR_STOP on
\if :{?org_name}
\else
\set org_name 'SoCal Care Services'
\endif
\pset pager off
\pset footer off
begin;
set local lock_timeout = '15s';
set local statement_timeout = '900s';
set local role ogevia_owner;
select set_config('reset.mode', :'mode', true) as m1, set_config('reset.allow_local', :'allow_local', true) as m2, set_config('reset.org_name', :'org_name', true) as m3 \gset
do $guard$
declare v_n int;
begin
  if current_database() <> 'ogevia_prd' and not (current_setting('reset.allow_local') = '1' and current_database() ~ '^ogevia_test_[0-9a-f]{12}$') then
    raise exception 'Refused: this script runs only on ogevia_prd (got %)', current_database();
  end if;
  if current_setting('reset.mode') not in ('dryrun', 'run') then raise exception 'mode must be dryrun or run'; end if;
  select count(*) into v_n from ogevia.organizations where display_name = current_setting('reset.org_name');
  if v_n <> 1 then raise exception 'Refused: expected exactly one organization named "%", found %', current_setting('reset.org_name'), v_n; end if;
  perform set_config('reset.org', (select id::text from ogevia.organizations where display_name = current_setting('reset.org_name')), true);
end
$guard$;

\echo == ORGANIZATION (the only one touched)
select o.slug, o.display_name, o.status from ogevia.organizations o where o.id = current_setting('reset.org')::uuid;


-- the counts shown before and after (this organization only); a psql variable holds the query so no temporary object is needed
\set counts 'select item, n from (select 1 o, ''shifts'' item, count(*) n from ogevia.shifts where organization_id = current_setting(''reset.org'')::uuid union all select 2, ''  of which have a genuine dependency (visit, care report, reconciliation)'', count(*) from ogevia.shifts s where s.organization_id = current_setting(''reset.org'')::uuid and (exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id) or exists (select 1 from ogevia.care_delivery_reports r where r.shift_id = s.id) or exists (select 1 from ogevia.shift_reconciliations r where r.shift_id = s.id)) union all select 3, ''recurring series (total)'', count(*) from ogevia.shift_series where organization_id = current_setting(''reset.org'')::uuid union all select 4, ''recurring series (active)'', count(*) from ogevia.shift_series where organization_id = current_setting(''reset.org'')::uuid and status = ''active'' union all select 5, ''held authorization reservations'', count(*) from ogevia.authorization_reservations where organization_id = current_setting(''reset.org'')::uuid and released_at is null union all select 6, ''held reservation minutes'', coalesce(sum(reserved_minutes), 0) from ogevia.authorization_reservations where organization_id = current_setting(''reset.org'')::uuid and released_at is null union all select 7, ''care requests tied to a shift'', count(*) from ogevia.care_requests where organization_id = current_setting(''reset.org'')::uuid and assigned_shift_id is not null union all select 8, ''cover alerts'', count(*) from ogevia.cover_alerts where organization_id = current_setting(''reset.org'')::uuid union all select 9, ''coverage readiness issues'', count(*) from ogevia.coverage_readiness_issues where organization_id = current_setting(''reset.org'')::uuid union all select 10, ''shift readiness flags'', count(*) from ogevia.shift_readiness_flags where organization_id = current_setting(''reset.org'')::uuid union all select 11, ''open-shift pickup requests'', count(*) from ogevia.shift_pickup_requests where organization_id = current_setting(''reset.org'')::uuid union all select 12, ''shift issue states (action list)'', count(*) from ogevia.action_issue_state a where a.organization_id = current_setting(''reset.org'')::uuid and a.entity_id in (select id from ogevia.shifts where organization_id = current_setting(''reset.org'')::uuid) union all select 20, ''PRESERVED: clients'', count(*) from ogevia.clients where organization_id = current_setting(''reset.org'')::uuid union all select 21, ''PRESERVED: caregivers'', count(*) from ogevia.caregiver_records where organization_id = current_setting(''reset.org'')::uuid union all select 22, ''PRESERVED: current authorizations'', count(*) from ogevia.client_authorizations where organization_id = current_setting(''reset.org'')::uuid and is_current and deleted_at is null union all select 23, ''PRESERVED: service visits'', count(*) from ogevia.service_visits where organization_id = current_setting(''reset.org'')::uuid union all select 24, ''PRESERVED: visit minutes worked (sum)'', coalesce(sum(worked_minutes), 0) from ogevia.service_visits where organization_id = current_setting(''reset.org'')::uuid and status <> ''voided'' union all select 25, ''PRESERVED: billing approvals'', count(*) from ogevia.billing_approvals where organization_id = current_setting(''reset.org'')::uuid union all select 26, ''PRESERVED: care delivery reports'', count(*) from ogevia.care_delivery_reports where organization_id = current_setting(''reset.org'')::uuid union all select 27, ''PRESERVED: operational override decisions'', count(*) from ogevia.operational_override_decisions where organization_id = current_setting(''reset.org'')::uuid union all select 28, ''PRESERVED: audit events'', count(*) from ogevia.audit_events where organization_id = current_setting(''reset.org'')::uuid) x order by o'

\echo == BEFORE (inside the transaction; this organization only)
:counts;

-- Step 1: the shifts that have a genuine dependency are KEPT; every other shift of the organization is obsolete scheduling.
-- Step 2: each root (obsolete shifts, then obsolete series) is deleted together with its dependents, found from the database's own foreign keys (children first). A dependent table that is not scheduling-only and has rows is a BLOCKER.
do $reset$
declare
  v_org uuid := current_setting('reset.org')::uuid; v_mode text := current_setting('reset.mode');
  v_keep uuid[]; v_del uuid[]; v_series_del uuid[]; v_series_end uuid[];
  r record; fk record; tbls regclass[]; preds text[]; paths text[]; pidx int[]; cnts bigint[]; i int; j int; ccols text; pcols text; n bigint; failures text[];
  v_msg text; v_con text; v_state text; blockers text[] := '{}';
  protected_tables text[] := array['ogevia.service_visits','ogevia.care_delivery_reports','ogevia.shift_reconciliations'];
begin
  select coalesce(array_agg(s.id), '{}') into v_keep from ogevia.shifts s where s.organization_id = v_org and (
    exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id) or exists (select 1 from ogevia.care_delivery_reports cdr where cdr.shift_id = s.id) or exists (select 1 from ogevia.shift_reconciliations rec where rec.shift_id = s.id));
  select coalesce(array_agg(s.id), '{}') into v_del from ogevia.shifts s where s.organization_id = v_org and not (s.id = any(v_keep));
  select coalesce(array_agg(se.id), '{}') into v_series_del from ogevia.shift_series se where se.organization_id = v_org and not exists (select 1 from ogevia.shifts s where s.series_id = se.id and s.id = any(v_keep));
  select coalesce(array_agg(se.id), '{}') into v_series_end from ogevia.shift_series se where se.organization_id = v_org and not (se.id = any(v_series_del));
  raise notice 'obsolete shifts to delete: %, shifts kept (genuine dependency): %, series to delete: %, series with a kept shift (will be ENDED, never deleted): %', cardinality(v_del), cardinality(v_keep), cardinality(v_series_del), cardinality(v_series_end);
  perform set_config('reset.del', array_to_string(v_del, ','), true); perform set_config('reset.series_del', array_to_string(v_series_del, ','), true);

  -- the issue-list state rows about the deleted shifts (derived list state, no FK): remove so no stale alert remains
  delete from ogevia.action_issue_state where organization_id = v_org and entity_id = any(v_del);
  get diagnostics n = row_count; raise notice 'deleted % row(s) from ogevia.action_issue_state (alerts about deleted shifts)', n;

  for r in
    select 1 as ord, 'obsolete shifts' as label, 'ogevia.shifts'::regclass as root, 'organization_id = ' || quote_literal(v_org::text) || ' and id = any(string_to_array(current_setting(''reset.del''), '','')::uuid[])' as pred where cardinality(v_del) > 0
    union all select 2, 'obsolete recurring series', 'ogevia.shift_series'::regclass, 'organization_id = ' || quote_literal(v_org::text) || ' and id = any(string_to_array(current_setting(''reset.series_del''), '','')::uuid[])' where cardinality(v_series_del) > 0
    order by 1
  loop
    raise notice '--- %', r.label;
    tbls := array[r.root]; preds := array[r.pred]; paths := array['|' || r.root::oid::text || '|']; pidx := array[0]; failures := '{}'; i := 1;
    while i <= coalesce(array_length(tbls, 1), 0) loop
      for fk in select c.conrelid, c.confrelid, c.conkey, c.confkey from pg_constraint c where c.contype = 'f' and c.confrelid = tbls[i] and c.connamespace = 'ogevia'::regnamespace order by c.conrelid::regclass::text, c.conname loop
        continue when fk.conrelid = fk.confrelid;
        continue when fk.conrelid::regclass::text in ('ogevia.audit_events', 'audit_events');
        continue when position('|' || fk.conrelid::oid::text || '|' in paths[i]) > 0;
        select string_agg(quote_ident(a.attname), ', ' order by k.ord) into ccols from unnest(fk.conkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = fk.conrelid and a.attnum = k.attnum;
        select string_agg(quote_ident(a.attname), ', ' order by k.ord) into pcols from unnest(fk.confkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = fk.confrelid and a.attnum = k.attnum;
        tbls := tbls || fk.conrelid::regclass; paths := paths || (paths[i] || fk.conrelid::oid::text || '|'); pidx := pidx || i;
        preds := preds || format('(%s) in (select %s from %s where %s)', ccols, pcols, tbls[i], preds[i]);
      end loop;
      i := i + 1;
    end loop;
    cnts := array_fill(0::bigint, array[coalesce(array_length(tbls, 1), 1)]);
    for j in 1..coalesce(array_length(tbls, 1), 0) loop
      if has_table_privilege(current_user, tbls[j], 'SELECT') then execute format('select count(*) from %s where %s', tbls[j], preds[j]) into n; cnts[j] := n;
      elsif j > 1 and cnts[pidx[j]] = 0 then cnts[j] := 0;
      else cnts[j] := -1; end if;
    end loop;
    -- a genuine operational table with rows under an obsolete root would mean the keep rule missed something: refuse
    for j in 1..coalesce(array_length(tbls, 1), 0) loop
      if tbls[j]::text = any(protected_tables) and cnts[j] <> 0 then failures := failures || format('%s: %s genuine operational row(s) depend on an obsolete root (the keep rule should have preserved them)', tbls[j], cnts[j]); end if;
    end loop;
    if array_length(failures, 1) is not null then raise exception 'delete blocked' using detail = array_to_string(failures, E'\n'); end if;
    for j in reverse coalesce(array_length(tbls, 1), 0)..1 loop
      begin
        if cnts[j] = 0 then continue; end if;
        if cnts[j] < 0 then raise exception 'the reset role has NO read permission on % (owner %) and the table it depends on has rows', tbls[j]::text, (select relowner::regrole::text from pg_class where oid = tbls[j]) using errcode = '42501'; end if;
        if not has_table_privilege(current_user, tbls[j], 'DELETE') then raise exception 'the reset role has NO delete permission on % (owner %) and % row(s) need deleting', tbls[j]::text, (select relowner::regrole::text from pg_class where oid = tbls[j]), cnts[j] using errcode = '42501'; end if;
        execute format('delete from %s where %s', tbls[j], preds[j]);
        get diagnostics n = row_count;
        raise notice '[%] deleted % row(s) from %', r.label, n, tbls[j];
      exception when others then
        get stacked diagnostics v_msg = message_text, v_con = constraint_name; v_state := sqlstate;
        failures := failures || format('%s: [%s] %s%s', tbls[j], v_state, v_msg, case when v_con is not null then ' (constraint ' || v_con || ')' else '' end);
      end;
    end loop;
    if array_length(failures, 1) is not null then blockers := blockers || (r.label || ' BLOCKED:' || E'\n    ' || array_to_string(failures, E'\n    ')); end if;
  end loop;
  if array_length(blockers, 1) is not null then raise exception E'BLOCKED, nothing was changed:\n%', array_to_string(blockers, E'\n') using errcode = 'P0001'; end if;

  -- a series that still owns a kept shift can never generate again: END it
  update ogevia.shift_series se set status = 'ended', ended_at = now(), ended_by = coalesce((select m.user_id from ogevia.organization_memberships m where m.organization_id = v_org and m.role = 'organization_owner' order by m.user_id limit 1), se.created_by), end_reason = 'Scheduling reset 2026-12-25: obsolete recurring schedule' where se.id = any(v_series_end) and se.status = 'active';
  get diagnostics n = row_count; raise notice 'ended % recurring series that still own a kept shift', n;
end
$reset$;

\echo == AFTER (inside the transaction; this organization only)
:counts;
\echo == CHECK: no active recurring series remains that could generate shifts, and no held reservation points at a missing shift
select (select count(*) from ogevia.shift_series where organization_id = current_setting('reset.org')::uuid and status = 'active') as active_series_left,
       (select count(*) from ogevia.authorization_reservations r where r.organization_id = current_setting('reset.org')::uuid and r.released_at is null and not exists (select 1 from ogevia.shifts s where s.id = r.shift_id)) as orphan_held_reservations;
\echo == REPORTED (kept, not deleted): amendment-impact and override-decision records that name a shift (they are authorization / decision history)
select (select count(*) from ogevia.authorization_amendment_impacts where organization_id = current_setting('reset.org')::uuid and shift_id is not null) as amendment_impacts_naming_a_shift,
       (select count(*) from ogevia.operational_override_decisions where organization_id = current_setting('reset.org')::uuid) as override_decisions;

select (current_setting('reset.mode') = 'run') as is_run \gset
\if :is_run
commit;
\echo COMMITTED
\else
rollback;
\echo DRY RUN: everything above was rolled back, NOTHING changed
\endif
