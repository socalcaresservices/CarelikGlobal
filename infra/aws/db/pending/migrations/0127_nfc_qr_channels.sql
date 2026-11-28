-- 0127 (PENDING): NFC and QR are different verification channels. Depends on 0124 and 0126. Not applied anywhere.
--   NFC = the operational check-in. A tap opens Ogevia, the person signs in, and when every check passes the clock-in is saved automatically (the web page does this once, with a retry key).
--   QR  = login and fallback access. It opens Ogevia and the verification page; the caregiver must press the button; nothing is saved by opening it.
-- A QR code can be photographed, emailed or copied; an NFC tag needs the phone at the home. So the two are different OPAQUE LINKS: a label keeps its NFC token in home_labels and gets a second,
-- unrelated QR token in home_label_qr_links. The channel is decided by WHICH token was presented, never by anything the caller says, so a photographed QR cannot be turned into an NFC tap.
-- (A static NFC tag can still be read by a phone held next to it; that residual is documented, and the assignment, time-window and location checks apply to both channels.)
-- Additive: one table, one column, one trigger, helper and new functions (resolve_home_label_code and register_home_labels are replaced, same signatures); preview_home_label and record_punch keep their names and signatures (the 0126 versions become *_core, internal).

create table ogevia.home_label_qr_links (
  label_id uuid primary key references ogevia.home_labels(id),
  organization_id uuid not null references ogevia.organizations(id),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  sealed_token text,                                  -- sealed by the API like the NFC link; null once the label is turned off or replaced
  created_at timestamptz not null default now()
);
alter table ogevia.home_label_qr_links enable row level security;
revoke all on ogevia.home_label_qr_links from public;

-- Every punch records the channel it came through. The column default reads a transaction-local setting that the wrappers below set, so the punch writer itself needs no change.
alter table ogevia.visit_punches add column channel text check (channel in ('nfc', 'qr'));
alter table ogevia.visit_punches alter column channel set default nullif(current_setting('ogevia.punch_channel', true), '');

-- Turning a label off or replacing it revokes its QR link as well.
create function ogevia.hl_revoke_qr()
returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
begin
  update ogevia.home_label_qr_links q set sealed_token = null where q.label_id = new.id and q.sealed_token is not null;
  return new;
end;
$$;
revoke all on function ogevia.hl_revoke_qr() from public;
create trigger home_labels_revoke_qr after update of status on ogevia.home_labels
  for each row when (new.status in ('disabled', 'replaced') and old.status is distinct from new.status) execute function ogevia.hl_revoke_qr();

-- Which label and which channel a presented token belongs to (one row, or none).
create function ogevia.label_channel(p_hash text)
returns table (nfc_hash text, channel text) language sql stable security definer set search_path = ogevia, pg_temp as $$
  select h.token_hash, 'nfc'::text from ogevia.home_labels h where h.token_hash = p_hash
  union all
  select h.token_hash, 'qr'::text from ogevia.home_label_qr_links q join ogevia.home_labels h on h.id = q.label_id where q.token_hash = p_hash
  limit 1
$$;
revoke all on function ogevia.label_channel(text) from public;

-- ---------------------------------------------------------------------------
-- Registering labels now creates BOTH links. Same signature; the 0124 body plus the QR token.
-- ---------------------------------------------------------------------------
create or replace function ogevia_api.register_home_labels(p_organization_id uuid, p_labels jsonb)
returns uuid language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_batch uuid := gen_random_uuid();
  v_item jsonb;
  v_id uuid;
begin
  if not ogevia.has_permission(p_organization_id, 'clients.manage') then raise exception 'You do not have permission to register labels' using errcode = 'OGA03'; end if;
  if jsonb_typeof(p_labels) <> 'array' or jsonb_array_length(p_labels) not between 1 and 500 then raise exception 'Register between 1 and 500 labels at a time' using errcode = 'OGV22'; end if;
  for v_item in select * from jsonb_array_elements(p_labels) loop
    if coalesce(v_item ->> 'qrHash', '') !~ '^[0-9a-f]{64}$' or coalesce(v_item ->> 'qrSealed', '') = '' or (v_item ->> 'qrHash') = (v_item ->> 'hash') then
      raise exception 'Every label needs its own QR link, different from its NFC link' using errcode = 'OGV22';
    end if;
    insert into ogevia.home_labels (organization_id, label_code, batch_id, token_hash, sealed_token, created_by)
    values (p_organization_id, v_item ->> 'code', v_batch, v_item ->> 'hash', v_item ->> 'sealed', v_actor)
    returning id into v_id;
    insert into ogevia.home_label_qr_links (label_id, organization_id, token_hash, sealed_token) values (v_id, p_organization_id, v_item ->> 'qrHash', v_item ->> 'qrSealed');
    insert into ogevia.home_label_events (organization_id, label_id, action, actor_user_id) values (p_organization_id, v_id, 'registered', v_actor);
  end loop;
  perform ogevia.write_audit(p_organization_id, 'home_labels.registered', 'home_labels', v_batch, null, jsonb_build_object('count', jsonb_array_length(p_labels), 'channels', jsonb_build_array('nfc', 'qr')), null);
  return v_batch;
end;
$$;

-- The QR link of a label (sealed). Same permission and agency boundary as the NFC link; the NFC call is the one that records the view.
create function ogevia_api.get_home_label_qr_link(p_organization_id uuid, p_label_id uuid)
returns text language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_sealed text;
begin
  perform ogevia.require_actor();
  if not ogevia.has_permission(p_organization_id, 'clients.manage') then raise exception 'You do not have permission to see labels' using errcode = 'OGA03'; end if;
  select q.sealed_token into v_sealed from ogevia.home_label_qr_links q where q.label_id = p_label_id and q.organization_id = p_organization_id;
  return v_sealed;      -- null: a label registered before QR links existed (add one), or a label that was turned off
end;
$$;


-- Capturing a sticker by pasting or scanning its link: either of its two links names the same sticker.
create or replace function ogevia_api.resolve_home_label_code(p_organization_id uuid, p_token_hash text)
returns table (label_id uuid, label_code text, status text)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.has_permission(p_organization_id, 'clients.manage') then raise exception 'You do not have permission to assign labels' using errcode = 'OGA03'; end if;
  return query select h.id, h.label_code, h.status from ogevia.home_labels h
    where h.organization_id = p_organization_id and (h.token_hash = p_token_hash or exists (select 1 from ogevia.home_label_qr_links q where q.label_id = h.id and q.token_hash = p_token_hash));
  if not found then raise exception 'Label not found for your agency' using errcode = 'OGN04'; end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Preview and punch: the 0126 functions become internal (*_core, no application access); the public names are channel-aware wrappers.
-- ---------------------------------------------------------------------------
alter function ogevia_api.preview_home_label(text) rename to preview_home_label_core;
alter function ogevia_api.record_punch(text, uuid, text, uuid, uuid, numeric, numeric, integer, uuid, boolean) rename to record_punch_core;
revoke all on function ogevia_api.preview_home_label_core(text) from public, ogevia_app;
revoke all on function ogevia_api.record_punch_core(text, uuid, text, uuid, uuid, numeric, numeric, integer, uuid, boolean) from public, ogevia_app;

create function ogevia_api.preview_home_label(p_label_hash text)
returns jsonb language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare
  v_nfc text; v_channel text; r jsonb;
  v_denied constant text := 'Access denied. You are not authorized to use this visit verification label.';
begin
  select c.nfc_hash, c.channel into v_nfc, v_channel from ogevia.label_channel(p_label_hash) c;
  if v_nfc is null then return ogevia_api.preview_home_label_core(p_label_hash); end if;     -- an unknown token: the core answers "cannot be used"
  r := ogevia_api.preview_home_label_core(v_nfc) || jsonb_build_object('channel', v_channel);
  -- Uniform, client-free refusal for a person who is not allowed to use the label (account, caregiver status, assignment); the reason code stays for the office.
  if (r ->> 'state' = 'unavailable' and r ->> 'reason' = 'not_authorized') or (r ->> 'state' = 'ready' and r ->> 'action' = 'none' and r ->> 'reason' = 'not_assigned') then
    r := r || jsonb_build_object('denied', true, 'message', v_denied);
  end if;
  -- Only an NFC tap may save an arrival without a button press, and only when exactly one visit matches.
  return r || jsonb_build_object('autoClockIn', v_channel = 'nfc' and r ->> 'state' = 'ready' and r ->> 'action' = 'arrival');
end;
$$;

create function ogevia_api.record_punch(
  p_label_hash text, p_organization_id uuid, p_intent text, p_shift_id uuid, p_visit_id uuid,
  p_latitude numeric, p_longitude numeric, p_accuracy_m integer, p_idempotency_key uuid, p_confirm boolean default false)
returns jsonb language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_nfc text; v_channel text; r jsonb;
  v_denied constant text := 'Access denied. You are not authorized to use this visit verification label.';
begin
  if p_label_hash is not null then
    select c.nfc_hash, c.channel into v_nfc, v_channel from ogevia.label_channel(p_label_hash) c;
    v_nfc := coalesce(v_nfc, p_label_hash);                                     -- an unknown token: the core answers "cannot be used"
  end if;
  perform set_config('ogevia.punch_channel', coalesce(v_channel, ''), true);    -- read by visit_punches.channel's default
  r := ogevia_api.record_punch_core(v_nfc, p_organization_id, p_intent, p_shift_id, p_visit_id, p_latitude, p_longitude, p_accuracy_m, p_idempotency_key, p_confirm);
  perform set_config('ogevia.punch_channel', '', true);
  if v_channel is not null then r := r || jsonb_build_object('channel', v_channel); end if;
  -- The same uniform refusal when the person is not eligible: not an active caregiver of the agency, not assigned, or blocked by a compliance hold / readiness (CPR, TB, documents, background, service approval).
  -- The readiness gate refuses with a message only (the core keeps no error code), so the eligibility cases are recognised by their canned wording; scheduling reasons (hours, availability, double booking) and authorization reasons keep their own message.
  if r ->> 'outcome' = 'not_saved' and (r ->> 'reason' in ('label_unavailable', 'not_authorized', 'not_assigned')
     or (r ->> 'reason' = 'start_refused' and coalesce(r ->> 'message', '') !~* 'authorization'
         and coalesce(r ->> 'message', '') ~* '(compliance hold|record not set up|document|expired|missing|service approval|not approved for this service|caregiver is not active|background|clearance|training|\mcpr\M|\mtb\M)')) then
    r := r || jsonb_build_object('denied', true, 'detail', r -> 'message', 'message', v_denied);
  end if;
  return r;
end;
$$;

revoke all on function ogevia_api.get_home_label_qr_link(uuid, uuid) from public;
revoke all on function ogevia_api.preview_home_label(text) from public;
revoke all on function ogevia_api.record_punch(text, uuid, text, uuid, uuid, numeric, numeric, integer, uuid, boolean) from public;
grant execute on function ogevia_api.get_home_label_qr_link(uuid, uuid) to ogevia_app;
grant execute on function ogevia_api.preview_home_label(text) to ogevia_app;
grant execute on function ogevia_api.record_punch(text, uuid, text, uuid, uuid, numeric, numeric, integer, uuid, boolean) to ogevia_app;
