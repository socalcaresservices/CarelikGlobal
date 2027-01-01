-- Rollback of 0177 (PENDING). Removes the one-office guards and counts any associated office again. No data is deleted: offices already given to new clients stay.
drop trigger client_needs_office_guard on ogevia.clients;
drop trigger client_only_office_default on ogevia.clients;
drop trigger client_keeps_office_guard on ogevia.office_assignments;
drop trigger client_one_office_guard on ogevia.office_assignments;
drop function ogevia.client_needs_office_guard();
drop function ogevia.client_only_office_default();
drop function ogevia.client_keeps_office_guard();
drop function ogevia.client_one_office_guard();

do $g12$
declare f record; v_def text;
begin
  for f in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('ogevia', 'ogevia_api') and (position('oa.office_id = p_office_id and oa.is_primary' in p.prosrc) > 0 or position('/*0177*/' in p.prosrc) > 0 or position('a.is_primary and c.deleted_at is null' in p.prosrc) > 0)
  loop
    v_def := pg_get_functiondef(f.oid);
    v_def := replace(v_def, 'oa.office_id = p_office_id and oa.is_primary', 'oa.office_id = p_office_id');
    v_def := regexp_replace(v_def, '\n[ ]*/\*0177\*/[^\n]*', '', 'g');
    v_def := replace(v_def, 'a.is_primary and c.deleted_at is null', 'c.deleted_at is null');
    execute v_def;
  end loop;
end;
$g12$;
