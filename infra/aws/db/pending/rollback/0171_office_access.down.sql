-- Rollback of 0171. Removing enforcement WIDENS what staff see, so it is refused while any agency has it on: that agency's Owner turns it off first.
-- Grants and the switch are dropped; their history stays in audit_events.
do $down$
declare f record; v_app boolean;
begin
  if exists (select 1 from ogevia.office_access_settings where enforced) then
    raise exception '0171 rollback refused: office access limits are turned on for at least one agency' using errcode = 'OGV22';
  end if;
  for f in select p.proname, substr(p.proname, 10) as name, pg_get_function_identity_arguments(p.oid) as args from pg_proc p join pg_namespace n on n.oid = p.pronamespace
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
drop function ogevia_api.list_office_access_history(uuid, uuid);
drop function ogevia_api.get_office_access(uuid);
drop function ogevia_api.set_office_access_enforcement(uuid, boolean);
drop function ogevia_api.set_office_access(uuid, uuid, uuid, text);
drop function ogevia_api.office_select(uuid);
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
