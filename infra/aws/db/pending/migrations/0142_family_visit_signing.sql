-- 0142 (PENDING, TEST only): an authorised family member signs a completed visit in the Parent Portal. Builds on 0124, 0140 and 0141.
-- NOT a new timesheet-signing system: it extends the existing late-confirmation workflow (0036). A signed-in person the agency authorised to sign
-- (family_entitlements.can_sign, 0141) creates the same two records the secure link creates: a visit_confirmation_requests row (new channel
-- 'portal', no token and no six-digit code because the person is already authenticated) and a visit_late_confirmations row, through the same rules:
--   * only a visit in review without a client signature can be signed (the same rule as create_visit_confirmation_request);
--   * the visit must be exactly the revision the person saw (vv_revision_hash); a changed visit is refused and must be reviewed again;
--   * one answer per visit while a response is waiting for office review; a repeat with the same response key returns the first answer;
--   * any open secure link for the visit is revoked, so the same visit cannot be signed twice by two routes;
--   * the office still reviews the response (review_late_visit_confirmation): a signature changes no hours, payroll, billing approval or Sandata report.
-- Evidence of who signed: signer name, relationship and authority at the time, the signed-in identity (app user), the entitlement, time, method,
-- the drawn-signature file reference and hash, the exact visit snapshot and the attestation version (which names the language accepted).
-- Forward only; rollback/0142_family_visit_signing.down.sql refuses to run once a portal signature exists (evidence is never deleted).

-- The exact words the signer was shown and accepted (server-rendered in the signer's language; the version tag pins the template). Null for secure-link and paper responses.
alter table ogevia.visit_late_confirmations add column attestation_text text check (attestation_text is null or length(attestation_text) <= 600);

alter table ogevia.visit_confirmation_requests
  drop constraint visit_confirmation_requests_channel_check,
  drop constraint visit_confirmation_requests_link_shape,
  add column family_entitlement_id uuid references ogevia.family_entitlements(id),
  add column signer_user_id uuid references ogevia.app_users(id),
  add column signer_relationship text,
  add column signer_relationship_other text,
  add constraint visit_confirmation_requests_channel_check check (channel in ('link', 'paper', 'portal')),
  add constraint visit_confirmation_requests_link_shape check (
    (channel = 'link' and token_hash is not null and code_hash is not null and identity_check is not null)
    or (channel = 'paper' and token_hash is null and code_hash is null)
    or (channel = 'portal' and token_hash is null and code_hash is null and identity_check is not null
        and family_entitlement_id is not null and signer_user_id is not null and signer_relationship is not null));

-- What the family sees for a visit: needs_signature / reported (a problem was reported, the office is reviewing) / signed / none.
create function ogevia.family_signature_state(p_visit_id uuid)
returns text language sql stable security definer set search_path = ogevia, pg_temp as $$
  select case
    when v.status in ('voided', 'draft', 'corrected') then 'none'
    when v.status = 'signed' then 'signed'
    when exists (select 1 from ogevia.visit_late_confirmations lc where lc.visit_id = v.id and lc.outcome = 'confirmed'
                 and not exists (select 1 from ogevia.visit_late_confirmation_reviews rv where rv.late_confirmation_id = lc.id and rv.outcome = 'rejected')) then 'signed'
    when exists (select 1 from ogevia.visit_late_confirmations lc where lc.visit_id = v.id and lc.outcome = 'disputed'
                 and not exists (select 1 from ogevia.visit_late_confirmation_reviews rv where rv.late_confirmation_id = lc.id)) then 'reported'
    when v.status = 'administrator_review' and 'no_client_signature' = any (coalesce(ogevia.visit_review_reasons(v.id), array[]::text[]))
         and not exists (select 1 from ogevia.visit_review_decisions d where d.visit_id = v.id and d.revoked_at is null)
         and ogevia.visit_recovery_state(v.id) is distinct from 'response_to_review' then 'needs_signature'
    else 'none' end
  from ogevia.service_visits v where v.id = p_visit_id;
$$;
revoke all on function ogevia.family_signature_state(uuid) from public;

-- Visit History with the signature state and whether THIS person may sign (the button is for authorised signers only).
drop function ogevia_api.family_visit_history(uuid);
create function ogevia_api.family_visit_history(p_client_id uuid)
returns table(visit_id uuid, service_date date, time_in timestamptz, time_out timestamptz, worked_minutes integer, service_name text, caregiver_first_name text, confirmation text, signature_state text, can_sign boolean)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare e ogevia.family_entitlements%rowtype;
begin
  e := ogevia.family_guard(p_client_id);
  return query
  select v.id, v.service_date, v.time_in, v.time_out, v.worked_minutes, s.name,
         coalesce(nullif(btrim(cr.preferred_name),''), cr.first_name),
         case when v.status in ('signed','corrected') then 'confirmed' when v.status = 'administrator_review' then 'under_review' when v.status = 'awaiting_signature' then 'awaiting_confirmation' else 'in_progress' end,
         ogevia.family_signature_state(v.id), (e.can_sign and e.relationship is not null)
  from ogevia.service_visits v
  join ogevia.services s on s.id = v.service_id and s.organization_id = v.organization_id
  left join ogevia.caregiver_records cr on cr.id = v.caregiver_record_id and cr.organization_id = v.organization_id
  where v.organization_id = e.organization_id and v.client_id = e.client_id and v.status not in ('voided','draft','corrected')
    and v.service_date > ogevia.organization_local_date(e.organization_id, now()) - 90
  order by v.time_in desc limit 100;
end;$$;

-- Opens one visit for review and signing. Refuses a person who is not an authorised signer with the same generic answer as any other refusal.
create function ogevia_api.family_visit_for_signing(p_client_id uuid, p_visit_id uuid)
returns table(organization_id uuid, visit_id uuid, agency_name text, client_first_name text, caregiver_name text, service_name text, service_date date, time_in timestamptz, time_out timestamptz,
              worked_minutes integer, timezone text, revision_hash text, signer_name text, relationship text, relationship_other text)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare e ogevia.family_entitlements%rowtype; v ogevia.service_visits%rowtype;
begin
  e := ogevia.family_guard(p_client_id);
  if not e.can_sign or e.relationship is null then raise exception 'No access' using errcode = 'OGA03'; end if;
  select * into v from ogevia.service_visits sv where sv.id = p_visit_id and sv.organization_id = e.organization_id and sv.client_id = e.client_id;
  if v.id is null then raise exception 'No access' using errcode = 'OGA03'; end if;
  if ogevia.family_signature_state(v.id) <> 'needs_signature' then raise exception 'This visit is not waiting for a signature' using errcode = 'OGC09'; end if;
  return query
  select e.organization_id, v.id, o.display_name, coalesce(nullif(btrim(n.legal_first_name),''), c.client_code), v.caregiver_name_snapshot, s.name, v.service_date, v.time_in, v.time_out, v.worked_minutes, o.timezone,
         ogevia.vv_revision_hash(v.id), coalesce(nullif(btrim(fr.display_name),''), fr.login_email), e.relationship, e.relationship_other
  from ogevia.organizations o
  join ogevia.clients c on c.id = v.client_id and c.organization_id = o.id
  left join ogevia.client_private_names n on n.client_id = c.id and n.organization_id = c.organization_id
  join ogevia.services s on s.id = v.service_id
  join ogevia.family_representatives fr on fr.id = e.representative_id
  where o.id = e.organization_id;
end;$$;

-- Records the signature (or a reported problem). The signer's identity, relationship and authority come from the database, never from the request.
create function ogevia_api.family_sign_visit(p_client_id uuid, p_visit_id uuid, p_outcome text, p_method text, p_signer_name text, p_dispute_reason text, p_attested boolean, p_revision_hash text,
  p_late_confirmation_id uuid, p_evidence_object_key text, p_evidence_version_id text, p_evidence_byte_size integer, p_evidence_sha256 text, p_response_key uuid, p_language text default 'en', p_attestation_text text default null)
returns table(status text, late_confirmation_id uuid, outcome text)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.require_actor(); e ogevia.family_entitlements%rowtype; v ogevia.service_visits%rowtype; fr ogevia.family_representatives%rowtype;
  v_prior ogevia.visit_late_confirmations%rowtype; v_name text := btrim(coalesce(p_signer_name, '')); v_req uuid; v_check text; v_lang text := coalesce(nullif(btrim(p_language), ''), 'en');
begin
  if p_response_key is null or p_late_confirmation_id is null then raise exception 'Missing response key' using errcode = 'OGV22'; end if;
  e := ogevia.family_guard(p_client_id);
  if not e.can_sign or e.relationship is null then raise exception 'No access' using errcode = 'OGA03'; end if;
  if v_lang not in ('en', 'es') then raise exception 'Unsupported language' using errcode = 'OGV22'; end if;
  perform pg_advisory_xact_lock(hashtextextended('family_sign|' || p_visit_id::text, 0));
  -- A retry of an answer already recorded for this person and key: the first answer is the answer.
  select lc.* into v_prior from ogevia.visit_late_confirmations lc join ogevia.visit_confirmation_requests r on r.id = lc.request_id
   where lc.visit_id = p_visit_id and r.signer_user_id = v_actor and lc.response_key = p_response_key;
  if v_prior.id is not null then return query select 'ok'::text, v_prior.id, v_prior.outcome; return; end if;
  select * into v from ogevia.service_visits sv where sv.id = p_visit_id and sv.organization_id = e.organization_id and sv.client_id = e.client_id for update;
  if v.id is null then raise exception 'No access' using errcode = 'OGA03'; end if;
  if ogevia.family_signature_state(v.id) <> 'needs_signature' then raise exception 'This visit is not waiting for a signature. It may already have been signed or reported.' using errcode = 'OGC09'; end if;
  if p_revision_hash is distinct from ogevia.vv_revision_hash(v.id) then raise exception 'The visit changed after you opened it. Open it again and review the new details before signing.' using errcode = 'OGC09'; end if;
  if p_outcome is null or p_outcome not in ('confirmed', 'disputed') then raise exception 'Choose whether you confirm the visit or report a problem' using errcode = 'OGV22'; end if;
  if length(v_name) not between 2 and 200 then raise exception 'Enter your full name' using errcode = 'OGV22'; end if;
  if p_outcome = 'confirmed' then
    if p_method is null or p_method not in ('draw', 'typed') then raise exception 'Sign with your finger or type your full name' using errcode = 'OGV22'; end if;
    if coalesce(p_attested, false) is not true then raise exception 'Confirm that the visit took place as shown' using errcode = 'OGV22'; end if;
    if p_method = 'draw' and (p_evidence_object_key is null or p_evidence_object_key <> e.organization_id::text || '/' || p_late_confirmation_id::text || '/client-signature.png') then
      raise exception 'A drawn signature is required' using errcode = 'OGV22'; end if;
  elsif length(btrim(coalesce(p_dispute_reason, ''))) not between 3 and 1000 then raise exception 'Describe what is wrong with this visit' using errcode = 'OGV22'; end if;
  select * into fr from ogevia.family_representatives x where x.id = e.representative_id;
  v_check := 'Signed in to the family portal as ' || coalesce(nullif(btrim(fr.display_name), ''), fr.login_email);
  -- Two routes cannot both sign one visit: any open secure link is ended.
  update ogevia.visit_confirmation_requests r set revoked_at = now(), revoked_by = v_actor, revoke_reason = 'The visit was answered in the family portal'
   where r.visit_id = v.id and r.responded_at is null and r.revoked_at is null;
  insert into ogevia.visit_confirmation_requests (organization_id, visit_id, channel, recipient_name, recipient_role, identity_check, visit_snapshot, expires_at, responded_at, created_by,
                                                  family_entitlement_id, signer_user_id, signer_relationship, signer_relationship_other)
  values (e.organization_id, v.id, 'portal', v_name, ogevia.family_signer_role(e.relationship), v_check, ogevia.visit_snapshot_for_confirmation(v.id), now() + interval '1 minute', now(), v_actor,
          e.id, v_actor, e.relationship, e.relationship_other)
  returning id into v_req;
  insert into ogevia.visit_late_confirmations (id, organization_id, visit_id, request_id, outcome, method, signer_name, signer_role, dispute_reason, attestation_version, confirmed_visit_snapshot,
    evidence_object_key, evidence_version_id, evidence_content_type, evidence_byte_size, evidence_sha256, response_key, request_id_header, attestation_text)
  values (p_late_confirmation_id, e.organization_id, v.id, v_req, p_outcome, case when p_outcome = 'confirmed' then p_method end, v_name, ogevia.family_signer_role(e.relationship),
    case when p_outcome = 'disputed' then btrim(p_dispute_reason) end, 'portal-signing-v1:' || v_lang, ogevia.visit_snapshot_for_confirmation(v.id),
    case when p_outcome = 'confirmed' and p_method = 'draw' then p_evidence_object_key end, case when p_outcome = 'confirmed' and p_method = 'draw' then p_evidence_version_id end,
    case when p_outcome = 'confirmed' and p_method = 'draw' then 'image/png' end, case when p_outcome = 'confirmed' and p_method = 'draw' then p_evidence_byte_size end,
    case when p_outcome = 'confirmed' and p_method = 'draw' then p_evidence_sha256 end, p_response_key, ogevia.current_request_id(),
    case when p_outcome = 'confirmed' then left(btrim(p_attestation_text), 600) end);
  perform ogevia.write_audit(e.organization_id, 'visit.family_confirmation_received', 'visit_late_confirmations', p_late_confirmation_id, null,
    jsonb_build_object('visit_id', v.id, 'request_id', v_req, 'outcome', p_outcome, 'method', p_method, 'signer_role', ogevia.family_signer_role(e.relationship),
      'relationship', e.relationship, 'entitlement_id', e.id, 'attestation_version', 'portal-signing-v1:' || v_lang), null);
  perform ogevia.vv_sync_followups(e.organization_id);
  return query select 'ok'::text, p_late_confirmation_id, p_outcome;
end;$$;

revoke all on function ogevia_api.family_visit_history(uuid) from public;
revoke all on function ogevia_api.family_visit_for_signing(uuid, uuid) from public;
revoke all on function ogevia_api.family_sign_visit(uuid, uuid, text, text, text, text, boolean, text, uuid, text, text, integer, text, uuid, text, text) from public;
grant execute on function ogevia_api.family_visit_history(uuid) to ogevia_app;
grant execute on function ogevia_api.family_visit_for_signing(uuid, uuid) to ogevia_app;
grant execute on function ogevia_api.family_sign_visit(uuid, uuid, text, text, text, text, boolean, text, uuid, text, text, integer, text, uuid, text, text) to ogevia_app;
