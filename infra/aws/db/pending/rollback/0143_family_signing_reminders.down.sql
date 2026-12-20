-- Rollback 0143. BACKUP REQUIRED if reminder or email rows exist: the three tables are dropped (they are send history only; no signature, hours or billing record is touched).
drop function if exists ogevia_api.list_checked_out_without_signature(uuid, integer);
drop function if exists ogevia_api.system_family_signing_email_record(uuid, text, text, text);
drop function if exists ogevia_api.system_family_signing_email_claim(integer);
drop function if exists ogevia_api.system_family_signing_run();
drop function if exists ogevia_api.family_signature_summary(uuid);
drop function if exists ogevia_api.set_family_signing_settings(uuid, integer, integer, boolean);
drop function if exists ogevia_api.get_family_signing_settings(uuid);
drop table if exists ogevia.family_signing_emails;
drop table if exists ogevia.family_signing_reminders;
drop table if exists ogevia.family_signing_settings;
