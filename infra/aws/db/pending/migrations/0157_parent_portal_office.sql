-- 0157 (PENDING) - The Owner/Management "Parent Portal" section (owner requirement of 2026-12-23): one place to see every parent and what they have done, and a READ-ONLY preview of the existing Parent Portal.
-- Nothing here changes who may sign in, what a parent sees, or how anything is signed or requested. It adds four read-only lists, one "last seen" timestamp, and a preview switch.
--   1. family_representatives.last_seen_at: when the parent last opened the portal (written at most once every 15 minutes, never during a preview).
--   2. ogevia_api.family_me(): unchanged for a parent, except it records last_seen_at and records NOTHING during a preview (a preview must never mark an invited parent as signed in).
--   3. list_family_parents / list_family_responses / list_family_activity: organization-wide, read-only, permission-checked (care_requests.manage; responses need visits.read like the existing signing report).
--   4. begin_family_preview(representative, record): called by the API after the staff member is authenticated. It checks care_requests.manage IN THE PARENT'S ORGANIZATION, audits the start of a preview, then makes the rest of THAT transaction run as the parent,
--      READ-ONLY. A staff member of another agency, a caregiver, or anyone without the permission gets the same refusal as for a parent that does not exist.
-- Rollback: pending/rollback/0157_parent_portal_office.down.sql (restores family_me from 0141, drops the new functions and the column).

alter table ogevia.family_representatives add column last_seen_at timestamptz;

create or replace function ogevia_api.family_me()
returns table(representative_id uuid, display_name text, organization_name text, client_id uuid, client_first_name text, can_view_hours boolean, relationship text, relationship_other text, can_sign boolean)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_preview boolean := coalesce(current_setting('ogevia.family_preview', true), '') = 'on';
begin
  if not v_preview then
    update ogevia.family_representatives fr set first_signed_in_at = coalesce(fr.first_signed_in_at, now()), status = case when fr.status = 'invited' then 'active' else fr.status end
     where fr.user_id = v_actor and fr.status in ('invited','active') and fr.first_signed_in_at is null;
    update ogevia.family_representatives fr set last_seen_at = now()
     where fr.user_id = v_actor and fr.status in ('invited','active') and (fr.last_seen_at is null or fr.last_seen_at < now() - interval '15 minutes');
  end if;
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

-- Every parent with active access, one row per parent and client. The same people the per-client Family access card shows, across all clients.
create function ogevia_api.list_family_parents(p_organization_id uuid)
returns table(representative_id uuid, entitlement_id uuid, client_id uuid, client_code text, display_name text, login_email text, status text, can_view_hours boolean, can_sign boolean, relationship text, relationship_other text,
              invited_at timestamptz, last_sent_at timestamptz, send_count integer, first_signed_in_at timestamptz, last_seen_at timestamptz)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.has_permission(p_organization_id, 'care_requests.manage') then raise exception 'You do not have permission to see parent access' using errcode = 'OGA03'; end if;
  return query
  select fr.id, en.id, c.id, c.client_code, fr.display_name, fr.login_email, case when fr.status = 'invited' and fr.first_signed_in_at is not null then 'active' else fr.status end, en.can_view_hours, en.can_sign, en.relationship, en.relationship_other,
         fr.invited_at, fr.last_sent_at, fr.send_count, fr.first_signed_in_at, fr.last_seen_at
  from ogevia.family_entitlements en
  join ogevia.family_representatives fr on fr.id = en.representative_id and fr.organization_id = en.organization_id
  join ogevia.clients c on c.id = en.client_id and c.organization_id = en.organization_id
  where en.organization_id = p_organization_id and en.status = 'active' and fr.status <> 'revoked'
  order by coalesce(nullif(btrim(fr.display_name), ''), fr.login_email), c.client_code;
end;$$;

-- What parents answered when asked to sign a visit: confirmed (with or without a drawn signature) or a problem reported, with the parent's own words. Newest first.
create function ogevia_api.list_family_responses(p_organization_id uuid, p_limit integer default 200)
returns table(late_confirmation_id uuid, visit_id uuid, visit_number text, service_date date, client_id uuid, client_code text, outcome text, method text, signer_name text, signer_relationship text, dispute_reason text,
              responded_at timestamptz, has_signature_image boolean)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.has_permission(p_organization_id, 'visits.read') then raise exception 'You do not have permission to see these responses' using errcode = 'OGA03'; end if;
  p_limit := greatest(1, least(coalesce(p_limit, 200), 500));
  return query
  select lc.id, v.id, v.visit_number_snapshot, v.service_date, v.client_id, c.client_code, lc.outcome, lc.method, lc.signer_name,
         case when r.signer_relationship = 'other' then coalesce(nullif(btrim(r.signer_relationship_other), ''), 'other') else r.signer_relationship end,
         lc.dispute_reason, coalesce(r.responded_at, lc.received_at), (lc.evidence_object_key is not null)
  from ogevia.visit_late_confirmations lc
  join ogevia.visit_confirmation_requests r on r.id = lc.request_id and r.organization_id = lc.organization_id and r.channel = 'portal'
  join ogevia.service_visits v on v.id = lc.visit_id and v.organization_id = lc.organization_id
  join ogevia.clients c on c.id = v.client_id and c.organization_id = v.organization_id
  where lc.organization_id = p_organization_id
  order by coalesce(r.responded_at, lc.received_at) desc, lc.id
  limit p_limit;
end;$$;

-- Access and activity: who was invited, hours or signing authority changed, access ended, a portal previewed, and a visit answered, newest first. From the audit trail the system already writes.
create function ogevia_api.list_family_activity(p_organization_id uuid, p_limit integer default 100)
returns table(occurred_at timestamptz, action text, representative_id uuid, representative_name text, client_id uuid, outcome text)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.has_permission(p_organization_id, 'care_requests.manage') then raise exception 'You do not have permission to see parent activity' using errcode = 'OGA03'; end if;
  p_limit := greatest(1, least(coalesce(p_limit, 100), 500));
  return query
  select a.occurred_at, a.action,
         fr.id, coalesce(nullif(btrim(fr.display_name), ''), fr.login_email),
         case when a.entity_type = 'clients' then a.entity_id else nullif(a.after_state->>'client_id', '')::uuid end,
         a.after_state->>'outcome'
  from ogevia.audit_events a
  left join ogevia.family_representatives fr on fr.organization_id = a.organization_id
       and fr.id = case when a.entity_type = 'family_representatives' then a.entity_id else nullif(a.after_state->>'representative_id', '')::uuid end
  where a.organization_id = p_organization_id
    and a.action in ('family_access.granted', 'family_access.details_changed', 'family_access.hours_changed', 'family_access.revoked', 'family_access.previewed', 'visit.family_confirmation_received')
  order by a.occurred_at desc, a.id desc
  limit p_limit;
end;$$;

-- The preview switch. Called by the API right after it has authenticated the STAFF member; from this statement on, the rest of the transaction is the parent's, read-only.
create function ogevia_api.begin_family_preview(p_representative_id uuid, p_record boolean default false)
returns void
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  fr ogevia.family_representatives%rowtype;
begin
  perform ogevia.require_actor();
  select * into fr from ogevia.family_representatives x where x.id = p_representative_id;
  -- one refusal for "no such parent", "ended access" and "not your agency's parent": nothing can be learned from the difference
  if fr.id is null or fr.status = 'revoked' or not ogevia.has_permission(fr.organization_id, 'care_requests.manage') then
    raise exception 'You do not have permission to preview this portal' using errcode = 'OGA03';
  end if;
  if p_record then
    perform ogevia.write_audit(fr.organization_id, 'family_access.previewed', 'family_representatives', fr.id, null, jsonb_build_object('representative_id', fr.id, 'read_only', true));
  end if;
  perform set_config('ogevia.family_preview', 'on', true);
  perform set_config('ogevia.actor_user_id', fr.user_id::text, true);
  perform set_config('transaction_read_only', 'on', true);
end;$$;

revoke all on function ogevia_api.list_family_parents(uuid) from public;
revoke all on function ogevia_api.list_family_responses(uuid, integer) from public;
revoke all on function ogevia_api.list_family_activity(uuid, integer) from public;
revoke all on function ogevia_api.begin_family_preview(uuid, boolean) from public;
grant execute on function ogevia_api.list_family_parents(uuid) to ogevia_app;
grant execute on function ogevia_api.list_family_responses(uuid, integer) to ogevia_app;
grant execute on function ogevia_api.list_family_activity(uuid, integer) to ogevia_app;
grant execute on function ogevia_api.begin_family_preview(uuid, boolean) to ogevia_app;
