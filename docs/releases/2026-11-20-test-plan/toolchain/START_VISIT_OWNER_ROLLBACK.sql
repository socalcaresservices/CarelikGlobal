-- Undo: give ogevia.start_service_visit back to the admin login (the state before 2026-12-05's alignment). Run as the admin login, one transaction. Idempotent.
do $$
declare c_fn constant regprocedure := 'ogevia.start_service_visit(uuid,uuid,uuid,text[],text,uuid,text,uuid)'::regprocedure;
begin
  if (select p.proowner::regrole::text from pg_proc p where p.oid = c_fn) = 'ogevia_owner' then
    alter function ogevia.start_service_visit(uuid,uuid,uuid,text[],text,uuid,text,uuid) owner to ogevia_admin;
    raise notice 'ogevia.start_service_visit returned to ogevia_admin';
  else
    raise notice 'ogevia.start_service_visit is not owned by ogevia_owner; nothing to undo';
  end if;
end $$;
