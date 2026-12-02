-- 0127 rollback (PENDING). SAFE for earlier behaviour: the migration changed no stored value in an existing table.
-- It drops the new functions and the new table. A pending sign-in email change that was never confirmed is lost (the Admin sends a new one).
-- Invitations changed or cancelled and access removed while 0127 was live keep their audit rows (audit_events is not touched).
drop function if exists ogevia_api.remove_caregiver_app_access(uuid, uuid, text);
drop function if exists ogevia_api.complete_signin_email_change(text);
drop function if exists ogevia_api.begin_signin_email_change(text);
drop function if exists ogevia_api.peek_signin_email_change(text);
drop function if exists ogevia_api.cancel_signin_email_change(uuid, uuid);
drop function if exists ogevia_api.request_signin_email_change(uuid, uuid, text, text);
drop function if exists ogevia_api.complete_invitation_cancel(uuid, uuid);
drop function if exists ogevia_api.begin_invitation_cancel(uuid, uuid);
drop function if exists ogevia_api.complete_invitation_change(uuid, uuid, text, text, boolean);
drop function if exists ogevia_api.begin_invitation_change(uuid, uuid, text);
drop function if exists ogevia_api.clear_caregiver_contact_email(uuid, uuid);
drop function if exists ogevia_api.get_caregiver_signin_summary(uuid, uuid);
drop table if exists ogevia.signin_email_changes;
