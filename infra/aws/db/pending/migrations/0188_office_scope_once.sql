-- 0188 (PENDING): a person's office scope is worked out once per request, not once per statement.
--
-- 0171 narrows every read to the person's offices with four functions (offices, clients, caregivers, agencies not narrowed). Each row-scope rule calls them, and a
-- list that runs a check per caregiver ran them again for every inner statement: at 70 caregivers a Manager limited to one office waited about 9 seconds for the
-- caregiver list (`list-scale-i7`), 80 seconds at 320. From here ogevia_api.office_begin_read works the four answers out once, keeps them for the transaction, and
-- the four functions return the kept answer. WHO SEES WHAT IS UNCHANGED: the kept answer is the same calculation, made at the start of the read.
--
-- The kept answer is used only while its key (the signed-in person and the office chosen in the header) still matches; otherwise the live calculation runs, as before.
-- It is kept in transaction-local settings, exactly like the scope switch and the chosen office themselves (0171), so it adds no new trust. Reads do not write, so
-- nothing the answer depends on changes between the start of a read and its end. No table, column or row changes.
-- The row-scope rules point at the four functions themselves, so each keeps its place and gets the new body; its calculation is copied, unchanged, to <name>_live.
do $r$
declare n text; v_def text;
begin
  foreach n in array array['scope_offices', 'scope_open_orgs', 'scope_clients', 'scope_caregivers'] loop
    if to_regprocedure('ogevia.' || n || '_live()') is not null then continue; end if;   -- already applied
    v_def := pg_get_functiondef(('ogevia.' || n || '()')::regprocedure);
    if position('FUNCTION ogevia.' || n || '()' in v_def) = 0 then raise exception '0188: unexpected definition of %', n; end if;
    execute replace(v_def, 'FUNCTION ogevia.' || n || '()', 'FUNCTION ogevia.' || n || '_live()');
    execute format('revoke all on function ogevia.%I() from public', n || '_live');
  end loop;
end $r$;

create or replace function ogevia.scope_key() returns text language sql stable set search_path = ogevia, pg_temp as $$
  select coalesce(ogevia.current_user_id()::text, '') || '|' || coalesce(current_setting('ogevia.selected_office', true), '');
$$;
create or replace function ogevia.scope_kept(p_name text) returns uuid[] language sql stable set search_path = ogevia, pg_temp as $$
  select case when nullif(current_setting('ogevia.scope_key', true), '') = ogevia.scope_key() then nullif(current_setting('ogevia.scope_kept_' || p_name, true), '')::uuid[] end;
$$;
create or replace function ogevia.scope_offices() returns uuid[] language sql stable security definer set search_path = ogevia, pg_temp as $$
  select coalesce(ogevia.scope_kept('offices'), ogevia.scope_offices_live());
$$;
create or replace function ogevia.scope_open_orgs() returns uuid[] language sql stable security definer set search_path = ogevia, pg_temp as $$
  select coalesce(ogevia.scope_kept('open_orgs'), ogevia.scope_open_orgs_live());
$$;
create or replace function ogevia.scope_clients() returns uuid[] language sql stable security definer set search_path = ogevia, pg_temp as $$
  select coalesce(ogevia.scope_kept('clients'), ogevia.scope_clients_live());
$$;
create or replace function ogevia.scope_caregivers() returns uuid[] language sql stable security definer set search_path = ogevia, pg_temp as $$
  select coalesce(ogevia.scope_kept('caregivers'), ogevia.scope_caregivers_live());
$$;

-- Works the four answers out, in the order they depend on each other, and keeps them. An empty answer is kept as '{}' (not as "nothing kept").
create or replace function ogevia.scope_remember() returns void language plpgsql security definer set search_path = ogevia, pg_temp as $$
begin
  perform set_config('ogevia.scope_key', '', true);
  perform set_config('ogevia.scope_kept_offices', '', true); perform set_config('ogevia.scope_kept_open_orgs', '', true);
  perform set_config('ogevia.scope_kept_clients', '', true); perform set_config('ogevia.scope_kept_caregivers', '', true);
  perform set_config('ogevia.scope_key', ogevia.scope_key(), true);
  perform set_config('ogevia.scope_kept_offices', ogevia.scope_offices_live()::text, true);
  perform set_config('ogevia.scope_kept_open_orgs', ogevia.scope_open_orgs_live()::text, true);
  perform set_config('ogevia.scope_kept_clients', ogevia.scope_clients_live()::text, true);
  perform set_config('ogevia.scope_kept_caregivers', ogevia.scope_caregivers_live()::text, true);
end;
$$;
revoke all on function ogevia.scope_key(), ogevia.scope_kept(text), ogevia.scope_remember(), ogevia.scope_offices(), ogevia.scope_open_orgs(), ogevia.scope_clients(), ogevia.scope_caregivers() from public;

do $do$
declare v_def text := pg_get_functiondef('ogevia_api.office_begin_read(uuid)'::regprocedure);
        v_old text := $q$perform set_config('ogevia.office_scope', 'on', true);$q$;
begin
  if position('ogevia.scope_remember()' in v_def) > 0 then return; end if;
  if position(v_old in v_def) = 0 then raise exception '0188: expected line not found in office_begin_read'; end if;
  execute replace(v_def, v_old, v_old || E'\n    perform ogevia.scope_remember();   -- 0188');
end
$do$;
