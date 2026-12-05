-- 0135 (PENDING) - Permanent Family Portal: one link per client, schedule and coverage beside requests, 8-hour request limit.
-- Owner request 2026-12-03. What changes:
--  1. ONE active family link per client. ogevia_api.get_or_create_client_family_link returns the existing link (never a second one) and creates a
--     new one only when none is active or the administrator explicitly replaces it (the old links are revoked, audited). The client row is locked
--     so two simultaneous clicks cannot create two links. Links that already exist stay valid (a family's bookmark is never broken by this release).
--  2. The link token is kept ONLY so an administrator can be shown the same link again: ogevia.client_family_links has no grant to any role and RLS
--     with no policy; only the security-definer function above (care_requests.manage) reads it. The public side still sees only SHA-256(token).
--     Links created before this release have no stored token: they cannot be shown again; the administrator replaces them once.
--  3. Request history follows the CLIENT, not the link: list / get / cancel resolve the client through any active link, so a replaced link does not
--     hide earlier requests.
--  4. get_family_header and get_family_schedule: client FIRST name (the client code when no first name is stored; never the last name), agency name, and the client's upcoming visits with coverage (covered / not covered /
--     cancelled) and the caregiver FIRST name only. No ids, no last names, no authorization or billing information.
--  5. Hard 8-hour maximum request length in public_create_care_request ('Maximum request length is 8 hours.', OGV22) and a table check.
--  6. Existing requests longer than 8 hours are NOT deleted: they get office_review_flag = 'Duration exceeds 8-hour policy', returned only by the
--     staff function list_care_requests (care_requests.read). The check constraint allows a long request only when it carries the flag.

create table ogevia.client_family_links (
  portal_id uuid primary key references ogevia.client_care_portals(id),
  organization_id uuid not null references ogevia.organizations(id),
  link_token text not null check (link_token ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
alter table ogevia.client_family_links enable row level security;
revoke all on table ogevia.client_family_links from public, ogevia_app, ogevia_readonly;

alter table ogevia.care_requests add column office_review_flag text;
update ogevia.care_requests set office_review_flag = 'Duration exceeds 8-hour policy' where requested_minutes > 480 and office_review_flag is null;
alter table ogevia.care_requests add constraint care_requests_max_length_check check (requested_minutes <= 480 or office_review_flag is not null);

create function ogevia_api.get_or_create_client_family_link(p_organization_id uuid,p_client_id uuid,p_token_hash text,p_token text,p_replace boolean default false)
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

create function ogevia_api.get_family_header(p_token_hash text)
returns table(organization_name text, client_name text)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_portal ogevia.client_care_portals%rowtype;
begin
  v_portal := ogevia.care_portal_by_token(p_token_hash);
  if v_portal.id is null then raise exception 'This link is not valid or is no longer active' using errcode='OGN04'; end if;
  return query
  select o.display_name,
         coalesce(nullif(btrim(n.legal_first_name),''),c.client_code)
  from ogevia.organizations o
  join ogevia.clients c on c.id=v_portal.client_id and c.organization_id=o.id
  left join ogevia.client_private_names n on n.client_id=c.id and n.organization_id=o.id
  where o.id=v_portal.organization_id;
end;$$;

create function ogevia_api.get_family_schedule(p_token_hash text)
returns table(starts_at timestamptz, ends_at timestamptz, coverage text, caregiver_first_name text)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_portal ogevia.client_care_portals%rowtype;
begin
  v_portal := ogevia.care_portal_by_token(p_token_hash);
  if v_portal.id is null then raise exception 'This link is not valid or is no longer active' using errcode='OGN04'; end if;
  return query
  select x.starts_at,x.ends_at,x.coverage,x.first_name from (
    select s.starts_at,s.ends_at,
      case when s.status='cancelled' then 'cancelled'
           when s.caregiver_record_id is not null and not ogevia.shift_is_called_out(s.id) then 'covered'
           else 'not_covered' end coverage,
      case when s.status<>'cancelled' and s.caregiver_record_id is not null and not ogevia.shift_is_called_out(s.id) then coalesce(nullif(btrim(cr.preferred_name),''),cr.first_name) end first_name
    from ogevia.shifts s
    left join ogevia.caregiver_records cr on cr.id=s.caregiver_record_id and cr.organization_id=s.organization_id
    where s.organization_id=v_portal.organization_id and s.client_id=v_portal.client_id
      and s.status in ('scheduled','cancelled') and s.ends_at>now() and s.starts_at<now()+interval '14 days'
  ) x order by x.starts_at limit 100;
end;$$;

-- Request history follows the client (any active link), and is no longer limited to requests that have not ended.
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
    where r.client_id=v_portal.client_id and r.organization_id=v_portal.organization_id and r.ends_at>now()-interval '90 days'
    order by r.starts_at desc
    limit 50;
end;$$;

create or replace function ogevia_api.public_get_care_request(p_token_hash text,p_request_id uuid)
returns table(request_id uuid,status ogevia.care_request_status,service_code text,service_name text,starts_at timestamptz,ends_at timestamptz,caregiver_name text)
language sql security definer set search_path = ogevia, pg_temp as $$
  select r.id,r.status,s.code,s.name,r.starts_at,r.ends_at,
    case when r.status='assigned' then coalesce(cr.preferred_name,cr.first_name) else null end
  from ogevia.care_portal_by_token(p_token_hash) p join ogevia.care_requests r on r.client_id=p.client_id and r.organization_id=p.organization_id
  join ogevia.services s on s.id=r.service_id
  left join ogevia.caregiver_records cr on cr.id=r.assigned_caregiver_record_id
  where p.id is not null and r.id=p_request_id;
$$;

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
    and (exists(select 1 from ogevia.care_request_alert_recipients ar where ar.organization_id=m.organization_id and ar.user_id=m.user_id)
      or (not exists(select 1 from ogevia.care_request_alert_recipients ar where ar.organization_id=m.organization_id)
          and exists(select 1 from ogevia.role_permissions rp where rp.role=m.role and rp.permission_key='care_requests.manage')));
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
    and (exists(select 1 from ogevia.care_request_alert_recipients ar where ar.organization_id=m.organization_id and ar.user_id=m.user_id)
      or (not exists(select 1 from ogevia.care_request_alert_recipients ar where ar.organization_id=m.organization_id)
          and exists(select 1 from ogevia.role_permissions rp where rp.role=m.role and rp.permission_key='care_requests.manage')));
  return 'client_cancelled';
end;$$;

-- Staff list gains the review flag (staff-only: care_requests.read). Return type changes, so the function is dropped and recreated.
drop function ogevia_api.list_care_requests(uuid,ogevia.care_request_status);
create function ogevia_api.list_care_requests(p_organization_id uuid,p_status ogevia.care_request_status default null)
returns table(request_id uuid,client_code text,service_id uuid,service_code text,service_name text,starts_at timestamptz,ends_at timestamptz,requested_minutes integer,status ogevia.care_request_status,short_notice boolean,available_count bigint,awaiting_count bigint,assigned_caregiver_name text,office_review_flag text)
language sql stable security definer set search_path = ogevia, pg_temp as $$
  select r.id,c.client_code,s.id,s.code,s.name,r.starts_at,r.ends_at,r.requested_minutes,r.status,r.short_notice,
    count(o.id) filter(where o.status='available'),count(o.id) filter(where o.status='sent'),coalesce(cr.preferred_name,cr.first_name),r.office_review_flag
  from ogevia.care_requests r join ogevia.clients c on c.id=r.client_id join ogevia.services s on s.id=r.service_id
  left join ogevia.care_request_offers o on o.care_request_id=r.id
  left join ogevia.caregiver_records cr on cr.id=r.assigned_caregiver_record_id
  where r.organization_id=p_organization_id and ogevia.has_permission(p_organization_id,'care_requests.read') and (p_status is null or r.status=p_status)
  group by r.id,c.client_code,s.id,s.code,s.name,cr.preferred_name,cr.first_name,r.office_review_flag order by r.starts_at;
$$;

revoke all on function ogevia_api.get_or_create_client_family_link(uuid,uuid,text,text,boolean) from public;
revoke all on function ogevia_api.get_family_header(text) from public;
revoke all on function ogevia_api.get_family_schedule(text) from public;
revoke all on function ogevia_api.list_care_requests(uuid,ogevia.care_request_status) from public;
grant execute on function ogevia_api.get_or_create_client_family_link(uuid,uuid,text,text,boolean) to ogevia_app;
grant execute on function ogevia_api.get_family_header(text) to ogevia_app;
grant execute on function ogevia_api.get_family_schedule(text) to ogevia_app;
grant execute on function ogevia_api.list_care_requests(uuid,ogevia.care_request_status) to ogevia_app;
