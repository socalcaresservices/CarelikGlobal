-- Rollback of 0157: family_me back to the 0141 body, the new functions and the column removed. Nothing a parent signed, requested or was granted is touched; only the last_seen_at timestamps are lost.
drop function if exists ogevia_api.begin_family_preview(uuid, boolean);
drop function if exists ogevia_api.list_family_activity(uuid, integer);
drop function if exists ogevia_api.list_family_responses(uuid, integer);
drop function if exists ogevia_api.list_family_parents(uuid);
create or replace function ogevia_api.family_me()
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
alter table ogevia.family_representatives drop column if exists last_seen_at;
