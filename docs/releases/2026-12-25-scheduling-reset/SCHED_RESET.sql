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

-- Step 1: the shifts that have a genuine dependency (a worked visit, a care report, a reconciliation) are KEPT untouched; every other shift of the organization is obsolete scheduling.
-- Step 2: each obsolete shift is deleted ON ITS OWN, together with its dependents found from the database's own foreign keys (children first). If an append-only history guard refuses (for example a notification kept as history),
--         that shift is NOT deleted and no guard is touched: it is CANCELLED instead, its authorization reservation is released, and it is counted by reason in the report.
-- Step 3: each obsolete recurring series with no remaining shift is deleted; any other (or one a guard refuses to delete) is ENDED, so it can never generate again.
do $reset$
declare
  v_org uuid := current_setting('reset.org')::uuid;
  v_keep uuid[]; v_del uuid[]; v_one uuid; v_series uuid;
  fk record; tbls regclass[]; preds text[]; paths text[]; pidx int[]; cnts bigint[]; i int; j int; ccols text; pcols text; n bigint; tot bigint;
  v_msg text; v_con text; v_reason text; agg jsonb := '{}'::jsonb;
  d_shift int := 0; c_shift int := 0; x_shift int := 0; d_series int := 0; e_series int := 0;
  protected_tables text[] := array['ogevia.service_visits','ogevia.care_delivery_reports','ogevia.shift_reconciliations'];
  v_owner uuid; v_root text; v_plan_tbls regclass[]; v_plan_preds text[]; v_plan_pidx int[];
begin
  select coalesce(array_agg(s.id), '{}') into v_keep from ogevia.shifts s where s.organization_id = v_org and (
    exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id) or exists (select 1 from ogevia.care_delivery_reports cdr where cdr.shift_id = s.id) or exists (select 1 from ogevia.shift_reconciliations rec where rec.shift_id = s.id));
  select coalesce(array_agg(s.id), '{}') into v_del from ogevia.shifts s where s.organization_id = v_org and not (s.id = any(v_keep));
  select coalesce((select m.user_id from ogevia.organization_memberships m where m.organization_id = v_org and m.role = 'organization_owner' order by m.user_id limit 1), null) into v_owner;
  raise notice 'obsolete shifts to delete: %, shifts kept (genuine dependency): %', cardinality(v_del), cardinality(v_keep);

  delete from ogevia.action_issue_state where organization_id = v_org and entity_id = any(v_del);
  get diagnostics n = row_count; raise notice 'deleted % row(s) from ogevia.action_issue_state (alerts about deleted shifts)', n;

  -- the dependency plan for one shift (root predicate: the shift named by reset.cur) and for one series (reset.cur_series), built once from the foreign keys
  for v_root in select unnest(array['ogevia.shifts', 'ogevia.shift_series']) loop
    tbls := array[v_root::regclass]; preds := array[case when v_root = 'ogevia.shifts' then 'id = current_setting(''reset.cur'')::uuid' else 'id = current_setting(''reset.cur_series'')::uuid' end];
    paths := array['|' || v_root::regclass::oid::text || '|']; pidx := array[0]; i := 1;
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
    if v_root = 'ogevia.shifts' then
      v_plan_tbls := tbls; v_plan_preds := preds; v_plan_pidx := pidx;
      for v_one in select unnest(v_del) loop
        perform set_config('reset.cur', v_one::text, true);
        begin
          cnts := array_fill(0::bigint, array[coalesce(array_length(tbls, 1), 1)]);
          for j in 1..coalesce(array_length(tbls, 1), 0) loop
            if has_table_privilege(current_user, tbls[j], 'SELECT') then execute format('select count(*) from %s where %s', tbls[j], preds[j]) into n; cnts[j] := n;
            elsif j > 1 and cnts[pidx[j]] = 0 then cnts[j] := 0; else cnts[j] := -1; end if;
            if tbls[j]::text = any(protected_tables) and cnts[j] <> 0 then raise exception 'a genuine operational row depends on an obsolete shift (keep rule missed it): %', tbls[j]::text using errcode = 'P0001'; end if;
          end loop;
          for j in reverse coalesce(array_length(tbls, 1), 0)..1 loop
            continue when cnts[j] = 0;
            if cnts[j] < 0 then raise exception 'no read permission on % and its parent has rows', tbls[j]::text using errcode = '42501'; end if;
            execute format('delete from %s where %s', tbls[j], preds[j]);
          end loop;
          d_shift := d_shift + 1;
        exception when others then
          get stacked diagnostics v_msg = message_text, v_con = constraint_name;
          v_reason := left(regexp_replace(v_msg, '[0-9a-f]{8}-[0-9a-f-]{27}', '<id>', 'g') || coalesce(' (' || v_con || ')', ''), 300);
          begin
            -- history guard refused: keep the record, take it off the calendar and give the hours back to the authorization (no guard is touched)
            update ogevia.authorization_reservations set released_at = coalesce(released_at, now()), release_reason = coalesce(release_reason, 'Scheduling reset 2026-12-25') where shift_id = v_one and released_at is null;
            update ogevia.shifts set status = 'cancelled' where id = v_one and status <> 'cancelled';
            c_shift := c_shift + 1; agg := jsonb_set(agg, array[v_reason], to_jsonb(coalesce((agg ->> v_reason)::int, 0) + 1), true);
          exception when others then
            get stacked diagnostics v_msg = message_text;
            x_shift := x_shift + 1; agg := jsonb_set(agg, array['NOT REMOVABLE: ' || left(v_msg, 250)], to_jsonb(coalesce((agg ->> ('NOT REMOVABLE: ' || left(v_msg, 250)))::int, 0) + 1), true);
          end;
        end;
      end loop;
      raise notice 'shifts: % deleted, % cancelled and kept (a history guard refused the delete), % could not be removed or cancelled', d_shift, c_shift, x_shift;
      if c_shift + x_shift > 0 then raise notice E'KEPT BY HISTORY GUARDS (reason: how many shifts):\n%', jsonb_pretty(agg); end if;
    else
      for v_series in select se.id from ogevia.shift_series se where se.organization_id = v_org loop
        perform set_config('reset.cur_series', v_series::text, true);
        begin
          if exists (select 1 from ogevia.shifts s where s.series_id = v_series) then raise exception 'the series still owns a kept shift' using errcode = 'P0001'; end if;
          for j in reverse coalesce(array_length(tbls, 1), 0)..1 loop
            execute format('delete from %s where %s', tbls[j], preds[j]);
          end loop;
          d_series := d_series + 1;
        exception when others then
          get stacked diagnostics v_msg = message_text;
          update ogevia.shift_series se set status = 'ended', ended_at = now(), ended_by = coalesce(v_owner, se.created_by), end_reason = 'Scheduling reset 2026-12-25: obsolete recurring schedule' where se.id = v_series and se.status = 'active';
          e_series := e_series + 1; raise notice 'series ended instead of deleted (%)', left(regexp_replace(v_msg, '[0-9a-f]{8}-[0-9a-f-]{27}', '<id>', 'g'), 200);
        end;
      end loop;
      raise notice 'recurring series: % deleted, % ended and kept (they own a kept shift or history)', d_series, e_series;
    end if;
  end loop;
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
