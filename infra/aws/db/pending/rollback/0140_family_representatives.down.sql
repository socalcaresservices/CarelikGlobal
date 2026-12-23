-- Rollback of 0140. Representative sign-ins stop working at once (their private portals are revoked, then the tables dropped); links, requests and visits are untouched.
update ogevia.client_care_portals set is_active=false, revoked_at=coalesce(revoked_at,now()) where kind='representative';
do $$ declare f text; begin
  foreach f in array array[
    'family_me()','family_resolve_sticker(text)','family_home(uuid)','family_schedule(uuid,text)','family_services(uuid)','family_list_requests(uuid)',
    'family_check_request(uuid,uuid,timestamptz,timestamptz)','family_create_request(uuid,uuid,timestamptz,timestamptz,text,uuid)','family_cancel_request(uuid,uuid,text)',
    'family_visit_history(uuid)','family_hours(uuid)','family_notifications(uuid)','family_mark_notifications_read(uuid)',
    'begin_family_invitation(uuid,uuid,text)','complete_family_invitation(uuid,uuid,text,text,text,boolean)','list_family_access(uuid,uuid)',
    'set_family_hours_access(uuid,uuid,boolean)','revoke_family_access(uuid,uuid)','begin_family_resend(uuid,uuid)','record_family_invitation_resent(uuid,uuid)'
  ] loop execute format('drop function ogevia_api.%s', f); end loop;
end $$;
drop trigger organization_memberships_no_family on ogevia.organization_memberships;
drop trigger staff_profiles_no_family on ogevia.staff_profiles;
drop trigger caregiver_records_no_family on ogevia.caregiver_records;
drop function ogevia.refuse_family_identity();
drop function ogevia.family_guard(uuid);
drop function ogevia.family_portal_hash(uuid);
drop function ogevia.family_request_stage(ogevia.care_request_status,text);
drop table ogevia.family_notification_reads;
drop table ogevia.family_entitlements;
drop table ogevia.family_representatives;
create or replace function ogevia_api.get_or_create_client_family_link(p_organization_id uuid,p_client_id uuid,p_token_hash text,p_token text,p_replace boolean default false)
returns table(portal_id uuid, token text, created boolean, needs_replace boolean)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid; v_existing ogevia.client_care_portals%rowtype; v_stored text; v_id uuid; v_revoked integer := 0;
begin
  if not ogevia.has_permission(p_organization_id,'care_requests.manage') then raise exception 'Forbidden' using errcode='OGA03'; end if;
  v_actor := ogevia.require_actor();
  if p_token_hash !~ '^[0-9a-f]{64}$' or p_token !~ '^[0-9a-f]{64}$' or p_token_hash <> encode(sha256(decode(p_token,'hex')),'hex') then raise exception 'Invalid token' using errcode='OGV22'; end if;
  perform 1 from ogevia.clients where id=p_client_id and organization_id=p_organization_id and status='active' and deleted_at is null for update;
  if not found then raise exception 'Client not found' using errcode='OGN04'; end if;
  select * into v_existing from ogevia.client_care_portals p
   where p.organization_id=p_organization_id and p.client_id=p_client_id and p.is_active and p.revoked_at is null and (p.expires_at is null or p.expires_at>now())
   order by p.created_at desc limit 1;
  if v_existing.id is not null and not coalesce(p_replace,false) then
    select l.link_token into v_stored from ogevia.client_family_links l where l.portal_id=v_existing.id;
    return query select v_existing.id, v_stored, false, v_stored is null;
    return;
  end if;
  if coalesce(p_replace,false) then
    update ogevia.client_care_portals set is_active=false,revoked_at=now(),revoked_by=v_actor
     where organization_id=p_organization_id and client_id=p_client_id and revoked_at is null;
    get diagnostics v_revoked = row_count;
    if v_revoked>0 then perform ogevia.write_audit(p_organization_id,'care_portal.replaced','client',p_client_id,null,jsonb_build_object('revoked_links',v_revoked)); end if;
  end if;
  insert into ogevia.client_care_portals(organization_id,client_id,token_hash,label,created_by)
  values(p_organization_id,p_client_id,p_token_hash,'Family portal',v_actor) returning id into v_id;
  insert into ogevia.client_family_links(portal_id,organization_id,link_token) values(v_id,p_organization_id,p_token);
  perform ogevia.write_audit(p_organization_id,'care_portal.created','client',p_client_id,null,'{}'::jsonb);
  return query select v_id, p_token, true, false;
end;$$;
create or replace function ogevia_api.revoke_client_care_portals(p_organization_id uuid,p_client_id uuid)
returns integer language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); v_count integer;
begin
  if not ogevia.has_permission(p_organization_id,'care_requests.manage') then raise exception 'Forbidden' using errcode='OGA03'; end if;
  update ogevia.client_care_portals set is_active=false,revoked_at=now(),revoked_by=v_actor
  where organization_id=p_organization_id and client_id=p_client_id and revoked_at is null;
  get diagnostics v_count = row_count;
  if v_count>0 then
    perform ogevia.write_audit(p_organization_id,'care_portal.revoked','client',p_client_id,null,jsonb_build_object('revoked_links',v_count));
  end if;
  return v_count;
end;$$;
create or replace function ogevia_api.assign_care_request(p_organization_id uuid,p_request_id uuid,p_offer_id uuid)
returns uuid language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare r ogevia.care_requests%rowtype; o ogevia.care_request_offers%rowtype; cr ogevia.caregiver_records%rowtype; a ogevia.client_authorizations%rowtype; v_shift uuid; v_pre uuid; v_used bigint; v_reserved bigint; v_date date;
begin
 if not ogevia.has_permission(p_organization_id,'care_requests.manage') then raise exception 'Forbidden' using errcode='OGA03'; end if;
 -- Take the caregiver lock BEFORE the request row so two requests for one caregiver serialise (the overlap race), in the same order as every other path.
 select o0.caregiver_record_id into v_pre from ogevia.care_request_offers o0 where o0.id=p_offer_id and o0.care_request_id=p_request_id and o0.organization_id=p_organization_id;
 if v_pre is not null then perform ogevia.lock_caregiver(v_pre); end if;
 select * into r from ogevia.care_requests where id=p_request_id and organization_id=p_organization_id for update;
 select * into o from ogevia.care_request_offers where id=p_offer_id and care_request_id=p_request_id and organization_id=p_organization_id and status='available' for update;
 if r.id is null or o.id is null then raise exception 'Request or accepted offer not found' using errcode='OGN04'; end if;
 select * into cr from ogevia.caregiver_records where id=o.caregiver_record_id and organization_id=p_organization_id and status in('ready','active') and deleted_at is null;
 if cr.id is null then raise exception 'Caregiver is no longer active' using errcode='OGV22'; end if;
 -- Recheck everything at commit time: status, documents, service approval and approved hours (an administrator override lifts only the hours).
 perform ogevia.assert_ready_for_work(p_organization_id,cr.id,r.service_id,r.starts_at,r.ends_at,'care_request',r.client_id);
 if exists(select 1 from ogevia.shifts sh where sh.organization_id=p_organization_id and sh.caregiver_record_id=cr.id and sh.id is distinct from r.assigned_shift_id and sh.status in('scheduled','completed') and sh.starts_at<r.ends_at and sh.ends_at>r.starts_at) then raise exception 'Caregiver is already scheduled at this time' using errcode='OGC09'; end if;
 v_date:=ogevia.organization_local_date(p_organization_id,r.starts_at);
 if r.assigned_shift_id is null then
   select * into a from ogevia.client_authorizations where lineage_id=r.authorization_lineage_id and is_current and deleted_at is null and v_date between period_start and period_end;
   if a.id is null then raise exception 'Authorization is no longer active' using errcode='OGV22'; end if;
   perform ogevia.lock_authorization_lineage(r.authorization_lineage_id);
   v_used:=ogevia.authorization_month_usage(r.authorization_lineage_id,v_date,null);
   v_reserved:=ogevia.care_request_reserved_usage(r.authorization_lineage_id,v_date,r.id);
   if v_used+v_reserved+r.requested_minutes>a.monthly_authorized_minutes then raise exception 'Not enough authorized time remains for this assignment' using errcode='OGC09'; end if;
   insert into ogevia.shifts(organization_id,client_id,service_id,caregiver_user_id,caregiver_record_id,starts_at,ends_at,status)
   values(p_organization_id,r.client_id,r.service_id,cr.linked_user_id,cr.id,r.starts_at,r.ends_at,'scheduled') returning id into v_shift;
   insert into ogevia.authorization_reservations(organization_id,authorization_lineage_id,care_request_id,shift_id,service_date,reserved_minutes)
   values(p_organization_id,r.authorization_lineage_id,r.id,v_shift,v_date,r.requested_minutes);
 else
   v_shift:=r.assigned_shift_id;
   insert into ogevia.shift_coverage_events(organization_id,shift_id,event_type,actor_user_id,original_caregiver_record_id,replacement_caregiver_record_id,reason,before_snapshot,after_snapshot)
   values(p_organization_id,v_shift,'reassigned',ogevia.require_actor(),r.assigned_caregiver_record_id,cr.id,'Coverage reassigned',jsonb_build_object('caregiver_record_id',r.assigned_caregiver_record_id),jsonb_build_object('caregiver_record_id',cr.id));
   insert into ogevia.care_request_events(organization_id,care_request_id,shift_id,event_key,actor_user_id,before_snapshot,after_snapshot)
   values(p_organization_id,r.id,v_shift,'reassigned',ogevia.require_actor(),jsonb_build_object('caregiver_record_id',r.assigned_caregiver_record_id),jsonb_build_object('caregiver_record_id',cr.id));
   update ogevia.shifts set caregiver_record_id=cr.id,caregiver_user_id=cr.linked_user_id,status='scheduled',updated_at=now() where id=v_shift;
 end if;
 update ogevia.care_requests set status='assigned',assigned_shift_id=v_shift,assigned_caregiver_record_id=cr.id,assigned_at=now(),updated_at=now() where id=r.id;
 update ogevia.care_request_offers set status=case when id=o.id then 'assigned'::ogevia.care_offer_status when status in('sent','available') then 'filled'::ogevia.care_offer_status else status end,updated_at=now() where care_request_id=r.id;
 insert into ogevia.care_notifications(organization_id,care_request_id,recipient_type,caregiver_record_id,event_key) values(p_organization_id,r.id,'caregiver',cr.id,'assignment_confirmed');
 insert into ogevia.care_notifications(organization_id,care_request_id,recipient_type,event_key) values(p_organization_id,r.id,'client_portal','assignment_confirmed');
 return v_shift;
end;$$;

alter table ogevia.client_care_portals drop column kind;
