-- Rollback 0144. The stored language choices are discarded (a display preference only; people fall back to their browser's language).
drop function if exists ogevia_api.system_family_signing_email_language(uuid);
drop function if exists ogevia_api.set_my_language(text);
drop function if exists ogevia_api.get_my_language();
alter table ogevia.app_users drop column if exists preferred_language;
