-- Rollback of 0141: restores the 0140 list_family_access and family_me, drops the new function and columns. The audit entries it wrote stay.
drop function if exists ogevia_api.set_family_access_details(uuid, uuid, text, text, boolean, boolean);
drop function if exists ogevia_api.list_family_access(uuid, uuid);
drop function if exists ogevia_api.family_me();
create function ogevia_api.list_family_access(p_organization_id uuid, p_client_id uuid)
returns table(representative_id uuid, entitlement_id uuid, display_name text, login_email text, status text, can_view_hours boolean, invited_at timestamptz, last_sent_at timestamptz, send_count integer, first_signed_in_at timestamptz)
language sql stable security definer set search_path = ogevia, pg_temp as $$
  select fr.id, en.id, fr.display_name, fr.login_email, case when fr.status = 'invited' and fr.first_signed_in_at is not null then 'active' else fr.status end, en.can_view_hours, fr.invited_at, fr.last_sent_at, fr.send_count, fr.first_signed_in_at
  from ogevia.family_entitlements en join ogevia.family_representatives fr on fr.id = en.representative_id and fr.organization_id = en.organization_id
  where en.organization_id = p_organization_id and en.client_id = p_client_id and en.status = 'active' and fr.status <> 'revoked'
    and ogevia.has_permission(p_organization_id, 'care_requests.manage')
  order by fr.invited_at;
$$;
create function ogevia_api.family_me()
returns table(representative_id uuid, display_name text, organization_name text, client_id uuid, client_first_name text, can_view_hours boolean)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor();
begin
  update ogevia.family_representatives fr set first_signed_in_at = coalesce(fr.first_signed_in_at, now()), status = case when fr.status = 'invited' then 'active' else fr.status end
   where fr.user_id = v_actor and fr.status in ('invited','active') and fr.first_signed_in_at is null;
  return query
  select fr.id, coalesce(nullif(btrim(fr.display_name),''), fr.login_email), o.display_name, c.id,
         coalesce(nullif(btrim(n.legal_first_name),''), c.client_code), en.can_view_hours
  from ogevia.family_representatives fr
  join ogevia.family_entitlements en on en.representative_id = fr.id and en.status = 'active'
  join ogevia.organizations o on o.id = fr.organization_id and o.status = 'active'
  join ogevia.clients c on c.id = en.client_id and c.organization_id = en.organization_id and c.status = 'active' and c.deleted_at is null
  left join ogevia.client_private_names n on n.client_id = c.id and n.organization_id = c.organization_id
  where fr.user_id = v_actor and fr.status in ('invited','active')
  order by c.client_code;
end;$$;
drop function if exists ogevia.family_signer_role(text);
alter table ogevia.family_entitlements
  drop constraint if exists family_entitlements_sign_needs_relationship,
  drop constraint if exists family_entitlements_other_length,
  drop constraint if exists family_entitlements_other_text,
  drop constraint if exists family_entitlements_relationship_check,
  drop column if exists details_changed_by, drop column if exists details_changed_at, drop column if exists can_sign, drop column if exists relationship_other, drop column if exists relationship;
