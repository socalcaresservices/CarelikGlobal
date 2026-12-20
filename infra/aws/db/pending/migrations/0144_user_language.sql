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

-- R65 + R66: the reminder email is written in the language of the person it goes to. Called by the notify sweep only (ogevia_app), by delivery id; it returns 'es' only when that
-- person chose Spanish, otherwise 'en'. It reads no other column and exposes nothing but the code. Needs 0143 (family_signing_emails).
create function ogevia_api.system_family_signing_email_language(p_delivery_id uuid)
returns text language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin   -- plpgsql so that this file loads on its own; the table it reads comes from 0143 (the release ledger requires 0143 first)
  return coalesce((select u.preferred_language from ogevia.family_signing_emails m
                     join ogevia.family_representatives fr on fr.id = m.representative_id
                     join ogevia.app_users u on u.id = fr.user_id
                    where m.id = p_delivery_id), 'en');
end;$$;

revoke all on function ogevia_api.get_my_language() from public;
revoke all on function ogevia_api.set_my_language(text) from public;
grant execute on function ogevia_api.get_my_language() to ogevia_app;
grant execute on function ogevia_api.set_my_language(text) to ogevia_app;
revoke all on function ogevia_api.system_family_signing_email_language(uuid) from public;
grant execute on function ogevia_api.system_family_signing_email_language(uuid) to ogevia_app;
