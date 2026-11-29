-- 0127 (PENDING): Admin corrections to a caregiver's contact and sign-in, inside the existing Care Team profile.
-- Depends on 0025 (invitations), 0088 (contacts, readiness) and 0113 (alerts). Additive: one table, ten functions. No stored value is changed.
--
--   Contact email   Add, edit or CLEAR. One summary read that works for everyone who may manage the Care Team (the roster read needs staff.read,
--                   which a Manager does not have, so a saved value looked "reverted").
--   Pending         Change the invitation address (new invitation for the SAME caregiver record; the old one is withdrawn), or cancel it.
--   Active          Change the sign-in email only after the NEW address is verified (a one-time link sent to it, opened while signed in with the current login), and remove app access.
-- Everything is limited to the Admin's own agency (caregiver_admin_guard = caregivers.manage) and audited; audit rows never carry an email address.
-- Alert routing is unchanged (0113): the contact email first, then the sign-in email; with neither, the alert is skipped and says so.

create table ogevia.signin_email_changes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  caregiver_record_id uuid not null,
  user_id uuid not null references ogevia.app_users(id),
  new_email text not null check (length(new_email) <= 254),
  token_hash text not null unique,
  requested_by uuid not null references ogevia.app_users(id),
  requested_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  cancelled_at timestamptz,
  foreign key (caregiver_record_id, organization_id) references ogevia.caregiver_records (id, organization_id)
);
create unique index signin_email_changes_open_idx on ogevia.signin_email_changes (organization_id, caregiver_record_id) where used_at is null and cancelled_at is null;
alter table ogevia.signin_email_changes enable row level security;
revoke all on ogevia.signin_email_changes from public;

-- ---------------------------------------------------------------------------
-- Summary: what the profile shows, for anyone who may manage the Care Team. Returns the two addresses because the Admin edits them here.
-- ---------------------------------------------------------------------------
create function ogevia_api.get_caregiver_signin_summary(p_organization_id uuid, p_caregiver_record_id uuid)
returns table (contact_email text, signin_email text, signin_state text, first_signed_in_at timestamptz, alert_destination text, pending_change_email text, pending_change_expires_at timestamptz)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.caregiver_admin_guard(p_organization_id);
begin
  if not exists (select 1 from ogevia.caregiver_records r where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null) then
    raise exception 'Caregiver not found' using errcode = 'OGN04';
  end if;
  return query
  select c.contact_email, i.email,
         case when r.linked_user_id is null then 'none'
              when i.id is not null and i.first_signed_in_at is null then 'pending'
              when exists (select 1 from ogevia.organization_memberships m where m.organization_id = r.organization_id and m.user_id = r.linked_user_id and m.status = 'active')
                   and exists (select 1 from ogevia.app_users u where u.id = r.linked_user_id and u.status = 'active') then 'active'
              else 'removed' end,
         i.first_signed_in_at,
         case when c.contact_email is not null then 'contact' when i.email is not null and r.linked_user_id is not null then 'signin' else 'none' end,
         ch.new_email, ch.expires_at
    from ogevia.caregiver_records r
    left join ogevia.caregiver_contacts c on c.caregiver_record_id = r.id
    left join ogevia.caregiver_invitations i on i.organization_id = r.organization_id and i.caregiver_record_id = r.id
    left join ogevia.signin_email_changes ch on ch.organization_id = r.organization_id and ch.caregiver_record_id = r.id and ch.used_at is null and ch.cancelled_at is null and ch.expires_at > now()
   where r.id = p_caregiver_record_id and r.organization_id = p_organization_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Contact email: clear. (Adding and editing already work through set_caregiver_contact.) Phone is left as it is.
-- ---------------------------------------------------------------------------
create function ogevia_api.clear_caregiver_contact_email(p_organization_id uuid, p_caregiver_record_id uuid)
returns jsonb language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.caregiver_admin_guard(p_organization_id);
  v_had boolean;
begin
  if not exists (select 1 from ogevia.caregiver_records r where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null) then
    raise exception 'Caregiver not found' using errcode = 'OGN04';
  end if;
  select c.contact_email is not null into v_had from ogevia.caregiver_contacts c where c.caregiver_record_id = p_caregiver_record_id;
  update ogevia.caregiver_contacts set contact_email = null, updated_by = v_actor, updated_at = now() where caregiver_record_id = p_caregiver_record_id;
  if coalesce(v_had, false) then
    perform ogevia.write_audit(p_organization_id, 'caregiver.contact_cleared', 'caregiver_records', p_caregiver_record_id, jsonb_build_object('email_set', true), jsonb_build_object('email_set', false), null);
  end if;
  return jsonb_build_object('cleared', coalesce(v_had, false));
end;
$$;

-- ---------------------------------------------------------------------------
-- Pending invitation: change the address / cancel. The caregiver record, assignments and history stay; only the sign-in behind it is replaced.
-- Step 1 validates and names the old sign-in; the API then creates the new sign-in; step 2 relinks in one transaction; the API then withdraws the old one.
-- ---------------------------------------------------------------------------
create function ogevia_api.begin_invitation_change(p_organization_id uuid, p_caregiver_record_id uuid, p_email text)
returns table (old_sub text, new_email text, withdraw_old boolean)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.caregiver_admin_guard(p_organization_id);
  v_email text := ogevia.normalize_invitation_email(p_email);
  v_rec ogevia.caregiver_records%rowtype;
  v_inv ogevia.caregiver_invitations%rowtype;
  v_sub text;
begin
  select * into v_rec from ogevia.caregiver_records r where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null;
  if v_rec.id is null then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  select * into v_inv from ogevia.caregiver_invitations i where i.organization_id = p_organization_id and i.caregiver_record_id = p_caregiver_record_id;
  if v_rec.linked_user_id is null or v_inv.id is null then raise exception 'This caregiver has no pending invitation' using errcode = 'OGC09'; end if;
  if v_inv.first_signed_in_at is not null then
    raise exception 'This caregiver has already signed in. Use Change sign-in email, which verifies the new address first' using errcode = 'OGC09';
  end if;
  if v_inv.email = v_email then raise exception 'That is already the invitation address. Use Resend invitation' using errcode = 'OGC09'; end if;
  if exists (select 1 from ogevia.caregiver_invitations i where i.organization_id = p_organization_id and i.email = v_email and i.caregiver_record_id <> v_rec.id) then
    raise exception 'That email is already used by another caregiver in this agency' using errcode = 'OGC09';
  end if;
  select u.cognito_sub into v_sub from ogevia.app_users u where u.id = v_rec.linked_user_id;
  -- A sign-in the person already had elsewhere (existing_account) is never withdrawn; only this agency's link to it is removed.
  return query select v_sub, v_email, not v_inv.existing_account;
end;
$$;

create function ogevia_api.complete_invitation_change(p_organization_id uuid, p_caregiver_record_id uuid, p_email text, p_cognito_sub text, p_existing_account boolean)
returns table (invitation_id uuid, existing_account boolean)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
#variable_conflict use_column
declare
  v_actor uuid := ogevia.caregiver_admin_guard(p_organization_id);
  v_email text := ogevia.normalize_invitation_email(p_email);
  v_rec ogevia.caregiver_records%rowtype;
  v_inv ogevia.caregiver_invitations%rowtype;
  v_user ogevia.app_users%rowtype;
  v_member ogevia.organization_memberships%rowtype;
  v_old uuid;
begin
  if p_cognito_sub is null or p_cognito_sub !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Invalid sign-in identifier' using errcode = 'OGV22';
  end if;
  select * into v_rec from ogevia.caregiver_records r where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null for update;
  if v_rec.id is null then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  select * into v_inv from ogevia.caregiver_invitations i where i.organization_id = p_organization_id and i.caregiver_record_id = p_caregiver_record_id for update;
  if v_rec.linked_user_id is null or v_inv.id is null or v_inv.first_signed_in_at is not null then
    raise exception 'This caregiver has no pending invitation' using errcode = 'OGC09';
  end if;
  v_old := v_rec.linked_user_id;

  perform pg_advisory_xact_lock(hashtextextended('cognito_sub|' || p_cognito_sub, 0));
  select * into v_user from ogevia.app_users u where u.cognito_sub = p_cognito_sub;
  if v_user.id is null then
    insert into ogevia.app_users (cognito_sub) values (p_cognito_sub) returning * into v_user;
  elsif v_user.status <> 'active' then
    raise exception 'That sign-in is disabled' using errcode = 'OGC09';
  end if;
  if v_user.id = v_old then raise exception 'That is already the invitation address' using errcode = 'OGC09'; end if;
  select * into v_member from ogevia.organization_memberships m where m.organization_id = p_organization_id and m.user_id = v_user.id for update;
  if v_member.id is not null and v_member.role <> 'caregiver' then
    raise exception 'That email already signs in to this agency with a staff role; caregivers need their own sign-in' using errcode = 'OGC09';
  end if;
  if exists (select 1 from ogevia.caregiver_records r where r.organization_id = p_organization_id and r.linked_user_id = v_user.id and r.deleted_at is null and r.id <> v_rec.id) then
    raise exception 'That sign-in is already linked to another caregiver in this agency' using errcode = 'OGC09';
  end if;
  if v_member.id is null then
    insert into ogevia.organization_memberships (organization_id, user_id, role, status) values (p_organization_id, v_user.id, 'caregiver', 'active');
  elsif v_member.status in ('revoked', 'suspended') then
    raise exception 'That sign-in was removed from this agency; ask the Administrator to review it' using errcode = 'OGC09';
  elsif v_member.status = 'invited' then
    update ogevia.organization_memberships set status = 'active', updated_at = now() where id = v_member.id;
  end if;

  -- The old sign-in loses its link to this agency in the same transaction, so the old invitation stops working here even before Cognito is told.
  update ogevia.organization_memberships set status = 'revoked', updated_at = now()
   where organization_id = p_organization_id and user_id = v_old and role = 'caregiver' and status <> 'revoked';
  update ogevia.caregiver_records set linked_user_id = v_user.id, updated_at = now() where id = v_rec.id;   -- the assignment-access trigger re-points assignments
  update ogevia.caregiver_invitations
     set user_id = v_user.id, email = v_email, existing_account = coalesce(p_existing_account, false), invited_by = v_actor,
         invited_at = now(), last_sent_at = now(), send_count = 1, first_signed_in_at = null
   where id = v_inv.id;
  update ogevia.signin_email_changes set cancelled_at = now() where organization_id = p_organization_id and caregiver_record_id = v_rec.id and used_at is null and cancelled_at is null;
  perform ogevia.write_audit(p_organization_id, 'caregiver.invitation_changed', 'caregiver_records', v_rec.id,
    jsonb_build_object('invitation_id', v_inv.id, 'user_id', v_old), jsonb_build_object('invitation_id', v_inv.id, 'user_id', v_user.id, 'existing_account', coalesce(p_existing_account, false)), null);
  return query select v_inv.id, coalesce(p_existing_account, false);
end;
$$;

create function ogevia_api.begin_invitation_cancel(p_organization_id uuid, p_caregiver_record_id uuid)
returns table (old_sub text, withdraw_old boolean)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.caregiver_admin_guard(p_organization_id);
  v_rec ogevia.caregiver_records%rowtype;
  v_inv ogevia.caregiver_invitations%rowtype;
  v_sub text;
begin
  select * into v_rec from ogevia.caregiver_records r where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null;
  if v_rec.id is null then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  select * into v_inv from ogevia.caregiver_invitations i where i.organization_id = p_organization_id and i.caregiver_record_id = p_caregiver_record_id;
  if v_rec.linked_user_id is null or v_inv.id is null or v_inv.first_signed_in_at is not null then
    raise exception 'This caregiver has no pending invitation' using errcode = 'OGC09';
  end if;
  select u.cognito_sub into v_sub from ogevia.app_users u where u.id = v_rec.linked_user_id;
  return query select v_sub, not v_inv.existing_account;
end;
$$;

create function ogevia_api.complete_invitation_cancel(p_organization_id uuid, p_caregiver_record_id uuid)
returns jsonb language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.caregiver_admin_guard(p_organization_id);
  v_rec ogevia.caregiver_records%rowtype;
  v_inv ogevia.caregiver_invitations%rowtype;
begin
  select * into v_rec from ogevia.caregiver_records r where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null for update;
  if v_rec.id is null then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  select * into v_inv from ogevia.caregiver_invitations i where i.organization_id = p_organization_id and i.caregiver_record_id = p_caregiver_record_id for update;
  if v_rec.linked_user_id is null or v_inv.id is null or v_inv.first_signed_in_at is not null then
    raise exception 'This caregiver has no pending invitation' using errcode = 'OGC09';
  end if;
  update ogevia.organization_memberships set status = 'revoked', updated_at = now()
   where organization_id = p_organization_id and user_id = v_rec.linked_user_id and role = 'caregiver' and status <> 'revoked';
  update ogevia.caregiver_records set linked_user_id = null, updated_at = now() where id = v_rec.id;
  delete from ogevia.caregiver_invitations where id = v_inv.id;
  update ogevia.signin_email_changes set cancelled_at = now() where organization_id = p_organization_id and caregiver_record_id = v_rec.id and used_at is null and cancelled_at is null;
  perform ogevia.write_audit(p_organization_id, 'caregiver.invitation_cancelled', 'caregiver_records', v_rec.id,
    jsonb_build_object('invitation_id', v_inv.id, 'user_id', v_inv.user_id), jsonb_build_object('linked', false), null);
  return jsonb_build_object('cancelled', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Active sign-in: change the email only after the NEW address proves it is reachable. The link goes ONLY to the new address; opening it and confirming
-- switches the login (same Cognito identity, same app user, so assignments, visits, documents and history stay attached). Until then nothing changes.
-- ---------------------------------------------------------------------------
create function ogevia_api.request_signin_email_change(p_organization_id uuid, p_caregiver_record_id uuid, p_email text, p_token_hash text)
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
  if v_rec.linked_user_id is null or v_inv.id is null then raise exception 'This caregiver has no sign-in to change' using errcode = 'OGC09'; end if;
  if v_inv.first_signed_in_at is null then raise exception 'This invitation has not been used yet. Use Change invitation email' using errcode = 'OGC09'; end if;
  if not exists (select 1 from ogevia.organization_memberships m where m.organization_id = p_organization_id and m.user_id = v_rec.linked_user_id and m.status = 'active') then
    raise exception 'App access was removed for this caregiver' using errcode = 'OGC09';
  end if;
  if v_inv.email = v_email then raise exception 'That is already the sign-in email' using errcode = 'OGC09'; end if;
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

create function ogevia_api.cancel_signin_email_change(p_organization_id uuid, p_caregiver_record_id uuid)
returns jsonb language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.caregiver_admin_guard(p_organization_id);
  v_n integer;
begin
  update ogevia.signin_email_changes set cancelled_at = now()
   where organization_id = p_organization_id and caregiver_record_id = p_caregiver_record_id and used_at is null and cancelled_at is null;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform ogevia.write_audit(p_organization_id, 'caregiver.signin_email_change_cancelled', 'caregiver_records', p_caregiver_record_id, null, null, null);
  end if;
  return jsonb_build_object('cancelled', v_n > 0);
end;
$$;

-- The caregiver's side (signed in with the CURRENT login): the link in the new inbox only counts for the person it was issued for. Possession of the link proves the new address is
-- reachable; the signed-in session proves it is the same person. No unauthenticated route is needed.
create function ogevia_api.peek_signin_email_change(p_token_hash text)
returns table (valid boolean, agency_name text, new_email text)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor();
begin
  return query
  select true, o.display_name::text, ch.new_email
    from ogevia.signin_email_changes ch join ogevia.organizations o on o.id = ch.organization_id
   where ch.token_hash = p_token_hash and ch.user_id = v_actor and ch.used_at is null and ch.cancelled_at is null and ch.expires_at > now();
  if not found then return query select false, null::text, null::text; end if;
end;
$$;

-- Step 1: validates the link for THIS signed-in person and names their own sign-in. Nothing is changed yet.
create function ogevia_api.begin_signin_email_change(p_token_hash text)
returns table (cognito_sub text, new_email text)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_ch ogevia.signin_email_changes%rowtype;
  v_sub text;
begin
  select * into v_ch from ogevia.signin_email_changes ch where ch.token_hash = p_token_hash and ch.user_id = v_actor and ch.used_at is null and ch.cancelled_at is null and ch.expires_at > now();
  if v_ch.id is null then raise exception 'This link is not valid for your sign-in, or it has expired. Ask your agency to send a new one' using errcode = 'OGN04'; end if;
  if not exists (select 1 from ogevia.caregiver_records r where r.id = v_ch.caregiver_record_id and r.organization_id = v_ch.organization_id and r.linked_user_id = v_ch.user_id and r.deleted_at is null)
     or not exists (select 1 from ogevia.organization_memberships m where m.organization_id = v_ch.organization_id and m.user_id = v_ch.user_id and m.status = 'active') then
    raise exception 'This link is not valid for your sign-in, or it has expired. Ask your agency to send a new one' using errcode = 'OGN04';
  end if;
  select u.cognito_sub into v_sub from ogevia.app_users u where u.id = v_ch.user_id;
  return query select v_sub, v_ch.new_email;
end;
$$;

-- Step 2 (after the sign-in service switched the login): record it. Single use.
create function ogevia_api.complete_signin_email_change(p_token_hash text)
returns jsonb language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_ch ogevia.signin_email_changes%rowtype;
begin
  select * into v_ch from ogevia.signin_email_changes ch where ch.token_hash = p_token_hash and ch.user_id = v_actor and ch.used_at is null and ch.cancelled_at is null and ch.expires_at > now() for update;
  if v_ch.id is null then raise exception 'This link is not valid for your sign-in, or it has expired. Ask your agency to send a new one' using errcode = 'OGN04'; end if;
  update ogevia.signin_email_changes set used_at = now() where id = v_ch.id;
  update ogevia.caregiver_invitations set email = v_ch.new_email
   where organization_id = v_ch.organization_id and caregiver_record_id = v_ch.caregiver_record_id;
  perform ogevia.write_audit(v_ch.organization_id, 'caregiver.signin_email_changed', 'caregiver_records', v_ch.caregiver_record_id, null,
    jsonb_build_object('user_id', v_ch.user_id, 'verified', true, 'requested_by', v_ch.requested_by), 'New address verified by the caregiver');
  return jsonb_build_object('changed', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Remove app access (active sign-in): the caregiver record, assignments, visits, documents and history stay; the sign-in stops working.
-- Database first (blocked at once); the API then switches the Cognito sign-in off when this was the person's last active access anywhere.
-- ---------------------------------------------------------------------------
create function ogevia_api.remove_caregiver_app_access(p_organization_id uuid, p_caregiver_record_id uuid, p_reason text)
returns table (cognito_sub text, disable_sign_in boolean)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.caregiver_admin_guard(p_organization_id);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_rec ogevia.caregiver_records%rowtype;
  v_m ogevia.organization_memberships%rowtype;
  v_u ogevia.app_users%rowtype;
  v_disable boolean;
begin
  if length(v_reason) < 3 then raise exception 'Enter a reason for removing app access' using errcode = 'OGV22'; end if;
  select * into v_rec from ogevia.caregiver_records r where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null for update;
  if v_rec.id is null then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  if v_rec.linked_user_id is null then raise exception 'This caregiver has no app sign-in' using errcode = 'OGC09'; end if;
  if v_rec.linked_user_id = v_actor then raise exception 'You cannot remove your own app access' using errcode = 'OGC09'; end if;
  if exists (select 1 from ogevia.service_visits v where v.organization_id = p_organization_id and v.caregiver_user_id = v_rec.linked_user_id and v.status = 'draft') then
    raise exception 'This caregiver has a visit in progress. End or void it first' using errcode = 'OGC09';
  end if;
  select * into v_m from ogevia.organization_memberships m where m.organization_id = p_organization_id and m.user_id = v_rec.linked_user_id and m.role = 'caregiver' and m.status <> 'revoked' for update;
  if v_m.id is null or v_m.status = 'suspended' then raise exception 'App access was already removed' using errcode = 'OGC09'; end if;
  select * into v_u from ogevia.app_users u where u.id = v_rec.linked_user_id for update;
  update ogevia.organization_memberships set status = 'suspended', updated_at = now() where id = v_m.id;   -- the assignment-access trigger ends access to shifts
  v_disable := not exists (select 1 from ogevia.organization_memberships o where o.user_id = v_rec.linked_user_id and o.id <> v_m.id and o.status = 'active');
  if v_disable and v_u.status <> 'disabled' then update ogevia.app_users set status = 'disabled', updated_at = now() where id = v_u.id; end if;
  update ogevia.caregiver_records set updated_at = now() where id = v_rec.id;
  perform ogevia.write_audit(p_organization_id, 'caregiver.app_access_removed', 'caregiver_records', v_rec.id,
    jsonb_build_object('membership_status', v_m.status), jsonb_build_object('membership_status', 'suspended', 'user_id', v_u.id, 'sign_in_switched_off', v_disable), v_reason);
  return query select v_u.cognito_sub, v_disable;
end;
$$;

revoke all on function ogevia_api.get_caregiver_signin_summary(uuid, uuid) from public;
revoke all on function ogevia_api.clear_caregiver_contact_email(uuid, uuid) from public;
revoke all on function ogevia_api.begin_invitation_change(uuid, uuid, text) from public;
revoke all on function ogevia_api.complete_invitation_change(uuid, uuid, text, text, boolean) from public;
revoke all on function ogevia_api.begin_invitation_cancel(uuid, uuid) from public;
revoke all on function ogevia_api.complete_invitation_cancel(uuid, uuid) from public;
revoke all on function ogevia_api.request_signin_email_change(uuid, uuid, text, text) from public;
revoke all on function ogevia_api.cancel_signin_email_change(uuid, uuid) from public;
revoke all on function ogevia_api.peek_signin_email_change(text) from public;
revoke all on function ogevia_api.begin_signin_email_change(text) from public;
revoke all on function ogevia_api.complete_signin_email_change(text) from public;
revoke all on function ogevia_api.remove_caregiver_app_access(uuid, uuid, text) from public;
grant execute on function ogevia_api.get_caregiver_signin_summary(uuid, uuid) to ogevia_app;
grant execute on function ogevia_api.clear_caregiver_contact_email(uuid, uuid) to ogevia_app;
grant execute on function ogevia_api.begin_invitation_change(uuid, uuid, text) to ogevia_app;
grant execute on function ogevia_api.complete_invitation_change(uuid, uuid, text, text, boolean) to ogevia_app;
grant execute on function ogevia_api.begin_invitation_cancel(uuid, uuid) to ogevia_app;
grant execute on function ogevia_api.complete_invitation_cancel(uuid, uuid) to ogevia_app;
grant execute on function ogevia_api.request_signin_email_change(uuid, uuid, text, text) to ogevia_app;
grant execute on function ogevia_api.cancel_signin_email_change(uuid, uuid) to ogevia_app;
grant execute on function ogevia_api.peek_signin_email_change(text) to ogevia_app;
grant execute on function ogevia_api.begin_signin_email_change(text) to ogevia_app;
grant execute on function ogevia_api.complete_signin_email_change(text) to ogevia_app;
grant execute on function ogevia_api.remove_caregiver_app_access(uuid, uuid, text) to ogevia_app;
