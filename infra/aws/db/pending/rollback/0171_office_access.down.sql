-- Rollback of 0171. Removing enforcement WIDENS what staff see, so it is refused while any agency has it on: that agency's Owner turns it off first.
-- Grants and the switch are dropped; their history stays in audit_events.
do $down$
declare f record; v_app boolean;
begin
  if exists (select 1 from ogevia.office_access_settings where enforced) then
    raise exception '0171 rollback refused: office access limits are turned on for at least one agency' using errcode = 'OGV22';
  end if;
  for f in select p.proname, case p.proname when 'unscoped_list_cov_snapshots' then 'list_coverage_reports' else substr(p.proname, 10) end as name, pg_get_function_identity_arguments(p.oid) as args from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'ogevia' and p.proname like 'unscoped\_%' loop
    select has_function_privilege('ogevia_app', w.oid, 'execute') into v_app from pg_proc w join pg_namespace wn on wn.oid = w.pronamespace
     where wn.nspname = 'ogevia_api' and w.proname = f.name and pg_get_function_identity_arguments(w.oid) = f.args;   -- the wrapper holds the grant the original had
    execute format('drop function ogevia_api.%I(%s)', f.name, f.args);
    execute format('alter function ogevia.%I(%s) set schema ogevia_api', f.proname, f.args);
    execute format('alter function ogevia_api.%I(%s) rename to %I', f.proname, f.args, f.name);
    if v_app then execute format('grant execute on function ogevia_api.%I(%s) to ogevia_app', f.name, f.args); end if;
  end loop;
end;
$down$;
do $policies$
declare t record;
begin
  for t in select p.tablename from pg_policies p where p.schemaname = 'ogevia' and p.policyname = 'office_scope' loop
    execute format('drop policy office_scope on ogevia.%I', t.tablename);
    execute format('drop policy office_owner_all on ogevia.%I', t.tablename);
    execute format('alter table ogevia.%I no force row level security', t.tablename);
  end loop;
end;
$policies$;
create or replace function ogevia.has_permission(p_organization_id uuid, p_permission text) returns boolean language sql stable set search_path = ogevia, pg_temp as $$
  select exists (
    select 1
    from ogevia.organization_memberships m
    join ogevia.role_permissions rp on rp.role in (m.role, m.caregiver_office_role)
    join ogevia.organizations o on o.id = m.organization_id
    where m.organization_id = p_organization_id
      and m.user_id = ogevia.current_user_id()
      and m.status = 'active'
      and o.status = 'active'
      and rp.permission_key = p_permission
  );
$$;
drop function ogevia.office_reader(uuid);
drop function ogevia_api.office_begin_read(uuid);
drop function ogevia.scope_caregivers();
drop function ogevia.scope_clients();
drop function ogevia.scope_offices();
drop function ogevia.scope_open_orgs();
drop function ogevia.scope_on();
drop function ogevia_api.list_office_access_history(uuid, uuid);
drop function ogevia_api.get_office_access(uuid);
drop function ogevia_api.set_office_access_enforcement(uuid, boolean);
drop function ogevia_api.set_office_access(uuid, uuid, uuid, text);
drop function ogevia_api.office_select(uuid);
drop function ogevia_api.office_own_work(text, uuid);
drop function ogevia_api.office_record_gate(text, uuid, boolean);
drop function ogevia_api.office_route_gate(boolean);
drop function ogevia.office_for_new_record(uuid);
drop function ogevia.office_access_role(uuid);
drop function ogevia.require_record(uuid, text, uuid, boolean);
drop function ogevia.record_listed(uuid, text, uuid);
drop function ogevia.selected_office();
drop function ogevia.record_access(uuid, text, uuid, boolean);
drop function ogevia.record_office_ids(uuid, text, uuid);
drop function ogevia.office_granted(uuid, uuid, boolean);
drop function ogevia.office_all(uuid, boolean);
drop function ogevia.office_applies(uuid);
drop table ogevia.office_access_grants;
drop table ogevia.office_access_settings;
