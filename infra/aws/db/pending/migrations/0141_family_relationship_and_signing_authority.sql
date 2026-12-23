-- 0141 (PENDING, TEST only): who each authorised family member is, and whether the agency lets them sign completed visits.
-- Builds on 0140 (family_representatives, family_entitlements). One entitlement = one person for one client, so the relationship and the
-- permissions are recorded independently for each client a person is linked to. Nothing here creates a second family-account structure.
--   * relationship: client_self, mother, father, legal_guardian, authorised_representative, other (+ free text for 'other').
--   * can_sign: the agency's explicit authority to sign completed visits. It is NEVER derived from the relationship (a mother or guardian
--     gets no signing authority until the agency ticks it) and it is separate from can_view_hours.
--   * every change (relationship, signing, hours) writes an audit entry holding the before and after values; a revoked entitlement keeps
--     its history and a new grant starts again with signing off.
-- Forward only; rollback is rollback/0141_family_relationship_and_signing_authority.down.sql.

alter table ogevia.family_entitlements
  add column relationship text,
  add column relationship_other text,
  add column can_sign boolean not null default false,
  add column details_changed_at timestamptz,
  add column details_changed_by uuid references ogevia.app_users(id),
  add constraint family_entitlements_relationship_check
    check (relationship is null or relationship in ('client_self','mother','father','legal_guardian','authorised_representative','other')),
  add constraint family_entitlements_other_text
    check (coalesce(relationship = 'other', false) = (relationship_other is not null)),
  add constraint family_entitlements_other_length
    check (relationship_other is null or length(btrim(relationship_other)) between 2 and 100),
  add constraint family_entitlements_sign_needs_relationship
    check (can_sign = false or relationship is not null);

-- The signer role the existing visit-confirmation structures already use (visit_signer_role). Used when a signature is recorded.
create function ogevia.family_signer_role(p_relationship text)
returns ogevia.visit_signer_role language sql immutable set search_path = ogevia, pg_temp as $$
  select case p_relationship
    when 'client_self' then 'client'::ogevia.visit_signer_role
    when 'mother' then 'parent'::ogevia.visit_signer_role
    when 'father' then 'parent'::ogevia.visit_signer_role
    when 'legal_guardian' then 'guardian'::ogevia.visit_signer_role
    else 'authorized_representative'::ogevia.visit_signer_role end;
$$;
revoke all on function ogevia.family_signer_role(text) from public;

-- Agency: set relationship, signing authority and hours visibility for ONE person and ONE client, atomically, with an audit entry holding before and after.
create function ogevia_api.set_family_access_details(p_organization_id uuid, p_entitlement_id uuid, p_relationship text, p_relationship_other text, p_can_sign boolean, p_can_view_hours boolean)
returns void language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid; en ogevia.family_entitlements%rowtype; v_other text := nullif(btrim(coalesce(p_relationship_other, '')), ''); v_sign boolean := coalesce(p_can_sign, false); v_hours boolean := coalesce(p_can_view_hours, false);
begin
  if not ogevia.has_permission(p_organization_id, 'care_requests.manage') then raise exception 'Forbidden' using errcode = 'OGA03'; end if;
  v_actor := ogevia.require_actor();
  if p_relationship is null or p_relationship not in ('client_self','mother','father','legal_guardian','authorised_representative','other') then
    raise exception 'Choose how this person is related to the client' using errcode = 'OGV22'; end if;
  if p_relationship = 'other' and (v_other is null or length(v_other) not between 2 and 100) then raise exception 'Say how this person is related to the client' using errcode = 'OGV22'; end if;
  if p_relationship <> 'other' then v_other := null; end if;
  select * into en from ogevia.family_entitlements where id = p_entitlement_id and organization_id = p_organization_id and status = 'active' for update;
  if en.id is null then raise exception 'Not found' using errcode = 'OGN04'; end if;
  if en.relationship is not distinct from p_relationship and en.relationship_other is not distinct from v_other and en.can_sign = v_sign and en.can_view_hours = v_hours then return; end if;   -- nothing changed
  update ogevia.family_entitlements set relationship = p_relationship, relationship_other = v_other, can_sign = v_sign, can_view_hours = v_hours, details_changed_at = now(), details_changed_by = v_actor where id = en.id;
  perform ogevia.write_audit(p_organization_id, 'family_access.details_changed', 'clients', en.client_id,
    jsonb_build_object('representative_id', en.representative_id, 'entitlement_id', en.id, 'relationship', en.relationship, 'relationship_other', en.relationship_other, 'can_sign', en.can_sign, 'can_view_hours', en.can_view_hours),
    jsonb_build_object('representative_id', en.representative_id, 'entitlement_id', en.id, 'relationship', p_relationship, 'relationship_other', v_other, 'can_sign', v_sign, 'can_view_hours', v_hours));
end;$$;

-- The agency list, with the new fields.
drop function ogevia_api.list_family_access(uuid, uuid);
create function ogevia_api.list_family_access(p_organization_id uuid, p_client_id uuid)
returns table(representative_id uuid, entitlement_id uuid, display_name text, login_email text, status text, can_view_hours boolean, invited_at timestamptz, last_sent_at timestamptz, send_count integer, first_signed_in_at timestamptz,
              relationship text, relationship_other text, can_sign boolean, details_changed_at timestamptz)
language sql stable security definer set search_path = ogevia, pg_temp as $$
  select fr.id, en.id, fr.display_name, fr.login_email, case when fr.status = 'invited' and fr.first_signed_in_at is not null then 'active' else fr.status end, en.can_view_hours, fr.invited_at, fr.last_sent_at, fr.send_count, fr.first_signed_in_at,
         en.relationship, en.relationship_other, en.can_sign, en.details_changed_at
  from ogevia.family_entitlements en join ogevia.family_representatives fr on fr.id = en.representative_id and fr.organization_id = en.organization_id
  where en.organization_id = p_organization_id and en.client_id = p_client_id and en.status = 'active' and fr.status <> 'revoked'
    and ogevia.has_permission(p_organization_id, 'care_requests.manage')
  order by fr.invited_at;
$$;

-- Who am I, with the relationship and signing authority for each client (the person's own My access screen).
drop function ogevia_api.family_me();
create function ogevia_api.family_me()
returns table(representative_id uuid, display_name text, organization_name text, client_id uuid, client_first_name text, can_view_hours boolean, relationship text, relationship_other text, can_sign boolean)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor();
begin
  update ogevia.family_representatives fr set first_signed_in_at = coalesce(fr.first_signed_in_at, now()), status = case when fr.status = 'invited' then 'active' else fr.status end
   where fr.user_id = v_actor and fr.status in ('invited','active') and fr.first_signed_in_at is null;
  return query
  select fr.id, coalesce(nullif(btrim(fr.display_name),''), fr.login_email), o.display_name, c.id,
         coalesce(nullif(btrim(n.legal_first_name),''), c.client_code), en.can_view_hours, en.relationship, en.relationship_other, en.can_sign
  from ogevia.family_representatives fr
  join ogevia.family_entitlements en on en.representative_id = fr.id and en.status = 'active'
  join ogevia.organizations o on o.id = fr.organization_id and o.status = 'active'
  join ogevia.clients c on c.id = en.client_id and c.organization_id = en.organization_id and c.status = 'active' and c.deleted_at is null
  left join ogevia.client_private_names n on n.client_id = c.id and n.organization_id = c.organization_id
  where fr.user_id = v_actor and fr.status in ('invited','active')
  order by c.client_code;
end;$$;

revoke all on function ogevia_api.set_family_access_details(uuid, uuid, text, text, boolean, boolean) from public;
revoke all on function ogevia_api.list_family_access(uuid, uuid) from public;
revoke all on function ogevia_api.family_me() from public;
grant execute on function ogevia_api.set_family_access_details(uuid, uuid, text, text, boolean, boolean) to ogevia_app;
grant execute on function ogevia_api.list_family_access(uuid, uuid) to ogevia_app;
grant execute on function ogevia_api.family_me() to ogevia_app;
