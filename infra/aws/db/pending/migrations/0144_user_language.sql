-- 0144 (R66, switch language): one language preference per PERSON (English or US Spanish), kept with the user identity so it follows them across sessions and devices
-- and across agencies. A person reads and sets only their own. It is a display preference: it changes no record, no permission and no stored signature wording.
-- NULL means "not chosen yet" (the browser's language is used). Additive only; rollback drops the column.

alter table ogevia.app_users add column preferred_language text check (preferred_language in ('en', 'es'));

create function ogevia_api.get_my_language()
returns text language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor();
begin
  return (select u.preferred_language from ogevia.app_users u where u.id = v_actor);
end;$$;

create function ogevia_api.set_my_language(p_language text)
returns text language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor();
begin
  if p_language is null or p_language not in ('en', 'es') then raise exception 'Choose English or Spanish' using errcode = 'OGV22'; end if;
  update ogevia.app_users set preferred_language = p_language, updated_at = now() where id = v_actor and preferred_language is distinct from p_language;
  return p_language;
end;$$;

revoke all on function ogevia_api.get_my_language() from public;
revoke all on function ogevia_api.set_my_language(text) from public;
grant execute on function ogevia_api.get_my_language() to ogevia_app;
grant execute on function ogevia_api.set_my_language(text) to ogevia_app;
