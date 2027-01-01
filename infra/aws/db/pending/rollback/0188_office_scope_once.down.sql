-- Rollback of 0188 (PENDING). The office scope is worked out by every statement again, as in 0171.
do $do$
declare v_def text; n text;
begin
  if to_regprocedure('ogevia.scope_offices_live()') is null then return; end if;
  v_def := regexp_replace(pg_get_functiondef('ogevia_api.office_begin_read(uuid)'::regprocedure), E'\\n\\s*perform ogevia\\.scope_remember\\(\\);[^\\n]*', '', 'g');
  if position('scope_remember' in v_def) > 0 then raise exception '0188 rollback: could not restore office_begin_read'; end if;
  execute v_def;
  foreach n in array array['scope_offices', 'scope_open_orgs', 'scope_clients', 'scope_caregivers'] loop
    v_def := pg_get_functiondef(('ogevia.' || n || '_live()')::regprocedure);
    execute replace(v_def, 'FUNCTION ogevia.' || n || '_live()', 'FUNCTION ogevia.' || n || '()');   -- the calculation goes back into the function the rules point at
    execute format('drop function ogevia.%I()', n || '_live');
  end loop;
  drop function ogevia.scope_remember();
  drop function ogevia.scope_kept(text); drop function ogevia.scope_key();
end
$do$;
