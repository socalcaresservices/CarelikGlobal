-- Production-only difference (found 2026-12-05): ogevia.start_service_visit was created by hand under the admin login, so the API's caller
-- ogevia_api.start_ad_hoc_service_visit (SECURITY DEFINER, owner ogevia_owner) is refused: "permission denied for function start_service_visit" (SQLSTATE 42501).
-- This hands that ONE function to ogevia_owner (as it is meant to be). Run as the admin login, in ONE transaction. Idempotent. Changes no data and no other object.
do $$
declare
  c_fn constant regprocedure := 'ogevia.start_service_visit(uuid,uuid,uuid,text[],text,uuid,text,uuid)'::regprocedure;
  v_owner text := (select p.proowner::regrole::text from pg_proc p where p.oid = c_fn);
begin
  if v_owner = 'ogevia_owner' then
    raise notice 'ogevia.start_service_visit is already owned by ogevia_owner; nothing to do';
  elsif v_owner = 'ogevia_admin' then
    alter function ogevia.start_service_visit(uuid,uuid,uuid,text[],text,uuid,text,uuid) owner to ogevia_owner;
    raise notice 'ownership of ogevia.start_service_visit aligned: ogevia_admin -> ogevia_owner';
  else
    raise exception 'ogevia.start_service_visit is owned by % (expected ogevia_admin or ogevia_owner); stopping, nothing changed', v_owner;
  end if;
  if (select p.proowner::regrole::text from pg_proc p where p.oid = c_fn) <> 'ogevia_owner'
     or not has_function_privilege('ogevia_owner', c_fn, 'execute')
     or not (select p.prosecdef from pg_proc p where p.oid = c_fn) then
    raise exception 'post-check failed: owner, execute right or SECURITY DEFINER is wrong; rolling back';
  end if;
end $$;
