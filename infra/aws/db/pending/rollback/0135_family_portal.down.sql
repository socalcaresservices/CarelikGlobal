-- 0135 rollback (PENDING). BACKUP REQUIRED: drops ogevia.client_family_links (stored link tokens: every family link keeps working, but an administrator can no longer be
-- shown it again) and the care_requests.office_review_flag column (the review flags on requests over 8 hours). Requests, links, shifts and audit rows are untouched.
-- Restores the 0011 and 0012 definitions (request history by link again, no maximum length).
drop function if exists ogevia_api.get_or_create_client_family_link(uuid,uuid,text,text,boolean);
drop function if exists ogevia_api.get_family_header(text);
drop function if exists ogevia_api.get_family_schedule(text);
drop function ogevia_api.list_care_requests(uuid,ogevia.care_request_status);
create function ogevia_api.list_care_requests(p_organization_id uuid,p_status ogevia.care_request_status default null)
returns table(request_id uuid,client_code text,service_id uuid,service_code text,service_name text,starts_at timestamptz,ends_at timestamptz,requested_minutes integer,status ogevia.care_request_status,short_notice boolean,available_count bigint,awaiting_count bigint,assigned_caregiver_name text)
language sql stable security definer set search_path = ogevia, pg_temp as $$
  select r.id,c.client_code,s.id,s.code,s.name,r.starts_at,r.ends_at,r.requested_minutes,r.status,r.short_notice,
    count(o.id) filter(where o.status='available'),count(o.id) filter(where o.status='sent'),coalesce(cr.preferred_name,cr.first_name)
  from ogevia.care_requests r join ogevia.clients c on c.id=r.client_id join ogevia.services s on s.id=r.service_id
  left join ogevia.care_request_offers o on o.care_request_id=r.id
  left join ogevia.caregiver_records cr on cr.id=r.assigned_caregiver_record_id
  where r.organization_id=p_organization_id and ogevia.has_permission(p_organization_id,'care_requests.read') and (p_status is null or r.status=p_status)
  group by r.id,c.client_code,s.id,s.code,s.name,cr.preferred_name,cr.first_name order by r.starts_at;
$$;
revoke all on function ogevia_api.list_care_requests(uuid,ogevia.care_request_status) from public;
grant execute on function ogevia_api.list_care_requests(uuid,ogevia.care_request_status) to ogevia_app;
create or replace function ogevia_api.public_create_care_request(p_token_hash text,p_service_id uuid,p_starts_at timestamptz,p_ends_at timestamptz,p_note text,p_request_key uuid)
returns table(request_id uuid,status ogevia.care_request_status,short_notice boolean)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_portal ogevia.client_care_portals%rowtype; v_auth ogevia.client_authorizations%rowtype; v_minutes integer; v_id uuid; v_short boolean;
begin
  v_portal := ogevia.care_portal_by_token(p_token_hash);
  if v_portal.id is null then raise exception 'This link is not valid or is no longer active' using errcode='OGN04'; end if;
  if p_ends_at<=p_starts_at or p_starts_at<=now() then raise exception 'Choose a future time range' using errcode='OGV22'; end if;
  v_minutes:=ceil(extract(epoch from(p_ends_at-p_starts_at))/60)::integer;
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
    and (exists(select 1 from ogevia.care_request_alert_recipients ar where ar.organization_id=m.organization_id and ar.user_id=m.user_id)
      or (not exists(select 1 from ogevia.care_request_alert_recipients ar where ar.organization_id=m.organization_id)
          and exists(select 1 from ogevia.role_permissions rp where rp.role=m.role and rp.permission_key='care_requests.manage')));
  return query select r.id,r.status,r.short_notice from ogevia.care_requests r where r.id=v_id;
end;$$;
create or replace function ogevia_api.public_get_care_request(p_token_hash text,p_request_id uuid)
returns table(request_id uuid,status ogevia.care_request_status,service_code text,service_name text,starts_at timestamptz,ends_at timestamptz,caregiver_name text)
language sql security definer set search_path = ogevia, pg_temp as $$
  select r.id,r.status,s.code,s.name,r.starts_at,r.ends_at,
    case when r.status='assigned' then coalesce(cr.preferred_name,cr.first_name) else null end
  from ogevia.care_portal_by_token(p_token_hash) p join ogevia.care_requests r on r.portal_id=p.id
  join ogevia.services s on s.id=r.service_id
  left join ogevia.caregiver_records cr on cr.id=r.assigned_caregiver_record_id
  where p.id is not null and r.id=p_request_id;
$$;
create or replace function ogevia_api.public_cancel_care_request(p_token_hash text,p_request_id uuid,p_reason text default null)
returns ogevia.care_request_status language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare r ogevia.care_requests%rowtype;
begin
  select cr.* into r from ogevia.care_portal_by_token(p_token_hash) p join ogevia.care_requests cr on cr.portal_id=p.id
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
    and (exists(select 1 from ogevia.care_request_alert_recipients ar where ar.organization_id=m.organization_id and ar.user_id=m.user_id)
      or (not exists(select 1 from ogevia.care_request_alert_recipients ar where ar.organization_id=m.organization_id)
          and exists(select 1 from ogevia.role_permissions rp where rp.role=m.role and rp.permission_key='care_requests.manage')));
  return 'client_cancelled';
end;$$;
create or replace function ogevia_api.public_list_care_requests(p_token_hash text)
returns table(request_id uuid,status ogevia.care_request_status,service_code text,service_name text,starts_at timestamptz,ends_at timestamptz,short_notice boolean,caregiver_name text)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_portal ogevia.client_care_portals%rowtype;
begin
  v_portal := ogevia.care_portal_by_token(p_token_hash);
  if v_portal.id is null then raise exception 'This link is not valid or is no longer active' using errcode='OGN04'; end if;
  return query
    select r.id,r.status,s.code,s.name,r.starts_at,r.ends_at,r.short_notice,
      case when r.status='assigned' then coalesce(cr.preferred_name,cr.first_name) else null end
    from ogevia.care_requests r
    join ogevia.services s on s.id=r.service_id
    left join ogevia.caregiver_records cr on cr.id=r.assigned_caregiver_record_id
    where r.portal_id=v_portal.id and r.organization_id=v_portal.organization_id and r.ends_at>now()
    order by r.starts_at
    limit 50;
end;$$;
alter table ogevia.care_requests drop constraint if exists care_requests_max_length_check;
alter table ogevia.care_requests drop column if exists office_review_flag;
drop table if exists ogevia.client_family_links;
