-- Rollback of 0142. Refuses to run once a portal signature exists: that is evidence and is never deleted.
do $$ begin
  if exists (select 1 from ogevia.visit_confirmation_requests where channel = 'portal') then
    raise exception 'Portal signatures exist and are evidence; they are not removed. Keep 0142 in place.' using errcode = 'OGC09';
  end if;
end $$;
drop function if exists ogevia_api.family_sign_visit(uuid, uuid, text, text, text, text, boolean, text, uuid, text, text, integer, text, uuid, text, text);
drop function if exists ogevia_api.family_visit_for_signing(uuid, uuid);
drop function if exists ogevia_api.family_visit_history(uuid);
create function ogevia_api.family_visit_history(p_client_id uuid)
returns table(visit_id uuid, service_date date, time_in timestamptz, time_out timestamptz, worked_minutes integer, service_name text, caregiver_first_name text, confirmation text)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare e ogevia.family_entitlements%rowtype;
begin
  e := ogevia.family_guard(p_client_id);
  return query
  select v.id, v.service_date, v.time_in, v.time_out, v.worked_minutes, s.name,
         coalesce(nullif(btrim(cr.preferred_name),''), cr.first_name),
         case when v.status in ('signed','corrected') then 'confirmed' when v.status = 'administrator_review' then 'under_review' when v.status = 'awaiting_signature' then 'awaiting_confirmation' else 'in_progress' end
  from ogevia.service_visits v
  join ogevia.services s on s.id = v.service_id and s.organization_id = v.organization_id
  left join ogevia.caregiver_records cr on cr.id = v.caregiver_record_id and cr.organization_id = v.organization_id
  where v.organization_id = e.organization_id and v.client_id = e.client_id and v.status not in ('voided','draft','corrected')   -- 'corrected' = the superseded original; its replacement row is the visit
    and v.service_date > ogevia.organization_local_date(e.organization_id, now()) - 90
  order by v.time_in desc limit 100;
end;$$;
drop function if exists ogevia.family_signature_state(uuid);
alter table ogevia.visit_late_confirmations drop column if exists attestation_text;
alter table ogevia.visit_confirmation_requests
  drop constraint if exists visit_confirmation_requests_link_shape,
  drop constraint if exists visit_confirmation_requests_channel_check,
  drop column if exists signer_relationship_other, drop column if exists signer_relationship, drop column if exists signer_user_id, drop column if exists family_entitlement_id,
  add constraint visit_confirmation_requests_channel_check check (channel in ('link', 'paper')),
  add constraint visit_confirmation_requests_link_shape check (
    (channel = 'link' and token_hash is not null and code_hash is not null and identity_check is not null)
    or (channel = 'paper' and token_hash is null and code_hash is null));
