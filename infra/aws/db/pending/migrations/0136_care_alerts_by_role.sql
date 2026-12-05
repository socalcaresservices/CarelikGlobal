-- 0136 (PENDING) - New-request alerts go to EVERY active member whose role may manage care requests (Owner, Administrator, Manager, Scheduler).
-- Owner request 2026-12-05. Until now, as soon as ONE person was ticked as an alert recipient, only the ticked people were alerted and the role rule was a
-- fallback for an empty list; one saved recipient therefore silenced every other manager and scheduler. The alert recipient list no longer narrows who is alerted.
-- Only the recipient rule of two functions changes (public_create_care_request, public_cancel_care_request); everything else in them is the 0135 text.
-- Visibility and action are role based already (care_requests.read / care_requests.manage); nothing here changes a permission. The saved recipient rows are kept, unused.
-- Needs 0135 (its text is the base). Additive; rollback restores the 0135 functions.

create or replace function ogevia_api.public_create_care_request(p_token_hash text,p_service_id uuid,p_starts_at timestamptz,p_ends_at timestamptz,p_note text,p_request_key uuid)
returns table(request_id uuid,status ogevia.care_request_status,short_notice boolean)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_portal ogevia.client_care_portals%rowtype; v_auth ogevia.client_authorizations%rowtype; v_minutes integer; v_id uuid; v_short boolean;
begin
  v_portal := ogevia.care_portal_by_token(p_token_hash);
  if v_portal.id is null then raise exception 'This link is not valid or is no longer active' using errcode='OGN04'; end if;
  if p_ends_at<=p_starts_at or p_starts_at<=now() then raise exception 'Choose a future time range' using errcode='OGV22'; end if;
  v_minutes:=ceil(extract(epoch from(p_ends_at-p_starts_at))/60)::integer;
  if v_minutes>480 then raise exception 'Maximum request length is 8 hours.' using errcode='OGV22'; end if;
  if v_minutes<180 then raise exception 'Care requests must be at least 3 hours' using errcode='OGV22'; end if;
  select * into v_auth from ogevia.resolve_current_authorization(v_portal.organization_id,v_portal.client_id,p_service_id,ogevia.organization_local_date(v_portal.organization_id,p_starts_at)) limit 1;
  if v_auth.id is null then raise exception 'No active authorization covers this service date' using errcode='OGV22'; end if;
  v_short:=p_starts_at < now()+interval '72 hours';
  insert into ogevia.care_requests(organization_id,client_id,service_id,portal_id,authorization_lineage_id,starts_at,ends_at,requested_minutes,note,short_notice,request_key)
  values(v_portal.organization_id,v_portal.client_id,p_service_id,v_portal.id,v_auth.lineage_id,p_starts_at,p_ends_at,v_minutes,nullif(btrim(p_note),''),v_short,p_request_key)
  on conflict(portal_id,request_key) do update set updated_at=ogevia.care_requests.updated_at
  returning id into v_id;
  insert into ogevia.care_notifications(organization_id,care_request_id,recipient_type,recipient_user_id,event_key)
  select v_portal.organization_id,v_id,'staff',m.user_id,'care_request_created'
  from ogevia.organization_memberships m
  where m.organization_id=v_portal.organization_id and m.status='active'
    and exists(select 1 from ogevia.role_permissions rp where rp.role=m.role and rp.permission_key='care_requests.manage');
  return query select r.id,r.status,r.short_notice from ogevia.care_requests r where r.id=v_id;
end;$$;

create or replace function ogevia_api.public_cancel_care_request(p_token_hash text,p_request_id uuid,p_reason text default null)
returns ogevia.care_request_status language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare r ogevia.care_requests%rowtype;
begin
  select cr.* into r from ogevia.care_portal_by_token(p_token_hash) p join ogevia.care_requests cr on cr.client_id=p.client_id and cr.organization_id=p.organization_id
  where p.id is not null and cr.id=p_request_id for update of cr;
  if r.id is null then raise exception 'Request not found' using errcode='OGN04'; end if;
  if r.status in ('client_cancelled','filled','closed') then return r.status; end if;
  update ogevia.care_requests set status='client_cancelled',cancelled_at=now(),updated_at=now() where id=r.id;
  if r.assigned_shift_id is not null then
    update ogevia.shifts set status='cancelled',updated_at=now() where id=r.assigned_shift_id;
    update ogevia.authorization_reservations set released_at=now(),release_reason='client_cancelled' where care_request_id=r.id and released_at is null;
    update ogevia.care_request_offers set status='cancelled',updated_at=now() where care_request_id=r.id and status='assigned';
    insert into ogevia.care_request_events(organization_id,care_request_id,shift_id,event_key,reason,before_snapshot,after_snapshot)
    values(r.organization_id,r.id,r.assigned_shift_id,'client_cancelled',coalesce(nullif(btrim(p_reason),''),'Client cancelled'),jsonb_build_object('status','scheduled'),jsonb_build_object('status','cancelled'));
  end if;
  insert into ogevia.care_notifications(organization_id,care_request_id,recipient_type,caregiver_record_id,event_key)
  select r.organization_id,r.id,'caregiver',r.assigned_caregiver_record_id,'client_cancelled' where r.assigned_caregiver_record_id is not null;
  insert into ogevia.care_notifications(organization_id,care_request_id,recipient_type,recipient_user_id,event_key)
  select r.organization_id,r.id,'staff',m.user_id,case when r.starts_at < now()+interval '24 hours' then 'client_cancelled_short_notice' else 'client_cancelled' end
  from ogevia.organization_memberships m
  where m.organization_id=r.organization_id and m.status='active'
    and exists(select 1 from ogevia.role_permissions rp where rp.role=m.role and rp.permission_key='care_requests.manage');
  return 'client_cancelled';
end;$$;
