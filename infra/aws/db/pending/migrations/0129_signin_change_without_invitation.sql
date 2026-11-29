-- 0129 (PENDING): a caregiver whose sign-in is linked WITHOUT an invitation record can have the sign-in email changed.
-- Found in TEST acceptance 2026-11-29 ("This caregiver has no sign-in to change" on a caregiver shown as Signed in): 0127 required a caregiver_invitations row, but a caregiver linked outside the invitation
-- flow (migrated, relinked, or created by an operator) has none, because that row is where an invitation's address is stored. The sign-in itself is intact (linked, active, Cognito identity unchanged).
-- Only request_signin_email_change changes: no invitation row = no stored address to compare with and an established person; a PENDING invitation is still refused. Everything else is as 0127.
-- Depends on 0127. Rollback restores the 0127 definition exactly.

create or replace function ogevia_api.request_signin_email_change(p_organization_id uuid, p_caregiver_record_id uuid, p_email text, p_token_hash text)
returns table (new_email text, expires_at timestamptz)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.caregiver_admin_guard(p_organization_id);
  v_email text := ogevia.normalize_invitation_email(p_email);
  v_rec ogevia.caregiver_records%rowtype;
  v_inv ogevia.caregiver_invitations%rowtype;
  v_exp timestamptz := now() + interval '24 hours';
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid request' using errcode = 'OGV22'; end if;
  select * into v_rec from ogevia.caregiver_records r where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null for update;
  if v_rec.id is null then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  select * into v_inv from ogevia.caregiver_invitations i where i.organization_id = p_organization_id and i.caregiver_record_id = p_caregiver_record_id;
  if v_rec.linked_user_id is null then raise exception 'This caregiver has no sign-in to change' using errcode = 'OGC09'; end if;
  -- 0129: a sign-in linked WITHOUT an invitation record (migrated, relinked or created outside the invitation flow) has no stored address to compare with; the person is established, so it may change.
  if v_inv.id is not null and v_inv.first_signed_in_at is null then raise exception 'This invitation has not been used yet. Use Change invitation email' using errcode = 'OGC09'; end if;
  if not exists (select 1 from ogevia.organization_memberships m where m.organization_id = p_organization_id and m.user_id = v_rec.linked_user_id and m.status = 'active') then
    raise exception 'App access was removed for this caregiver' using errcode = 'OGC09';
  end if;
  if v_inv.id is not null and v_inv.email = v_email then raise exception 'That is already the sign-in email' using errcode = 'OGC09'; end if;
  if exists (select 1 from ogevia.caregiver_invitations i where i.organization_id = p_organization_id and i.email = v_email and i.caregiver_record_id <> v_rec.id) then
    raise exception 'That email is already used by another caregiver in this agency' using errcode = 'OGC09';
  end if;
  update ogevia.signin_email_changes set cancelled_at = now() where organization_id = p_organization_id and caregiver_record_id = v_rec.id and used_at is null and cancelled_at is null;
  insert into ogevia.signin_email_changes (organization_id, caregiver_record_id, user_id, new_email, token_hash, requested_by, expires_at)
  values (p_organization_id, v_rec.id, v_rec.linked_user_id, v_email, p_token_hash, v_actor, v_exp);
  perform ogevia.write_audit(p_organization_id, 'caregiver.signin_email_change_requested', 'caregiver_records', v_rec.id, null, jsonb_build_object('expires_at', v_exp), null);
  return query select v_email, v_exp;
end;
$$;

revoke all on function ogevia_api.request_signin_email_change(uuid, uuid, text, text) from public;
grant execute on function ogevia_api.request_signin_email_change(uuid, uuid, text, text) to ogevia_app;
