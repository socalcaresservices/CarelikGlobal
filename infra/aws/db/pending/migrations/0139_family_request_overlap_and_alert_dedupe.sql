-- 0139 (PENDING) - Family requests: no duplicate staff alerts on a retried submit (DEF-003) and no request that overlaps a visit already scheduled for the same client (DEF-007).
-- Owner brief 2026-12-20 (Parent & Family Portal). Needs 0135, 0136 and 0138 (0136's text is the base: recipient rule, 3 to 8 hour limits and authorization check are unchanged; 0138 adds the decision column read below).
--  1. A repeat of the same (portal, request_key) returns the request already made and writes NO notification. Before, the insert into care_notifications ran on every call.
--     The cancel function is already safe: a second cancel returns at its "already closed" test before any notification (so the earlier note that the cancel path duplicates alerts does not hold).
--  2. A request that overlaps a SCHEDULED shift of the same client is refused (errcode OGV22). Only the family's own client is examined; nothing about another client is read or returned.
--  3. public_check_care_request_overlap lets the form warn BEFORE submit: 'visit' (would be refused), 'request' (overlaps another open request: allowed, warned) or 'none'.
-- Same signatures (create or replace), so existing grants stay. Rollback restores the 0136 function and drops the check function.

create or replace function ogevia_api.public_create_care_request(p_token_hash text,p_service_id uuid,p_starts_at timestamptz,p_ends_at timestamptz,p_note text,p_request_key uuid)
returns table(request_id uuid,status ogevia.care_request_status,short_notice boolean)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_portal ogevia.client_care_portals%rowtype; v_auth ogevia.client_authorizations%rowtype; v_minutes integer; v_id uuid; v_short boolean; v_new boolean;
begin
  v_portal := ogevia.care_portal_by_token(p_token_hash);
  if v_portal.id is null then raise exception 'This link is not valid or is no longer active' using errcode='OGN04'; end if;
  -- Retry of the same request key: return the request already made, add nothing (DEF-003: a retry used to add another staff alert).
  select r.id into v_id from ogevia.care_requests r where r.portal_id=v_portal.id and r.request_key=p_request_key;
  if v_id is not null then return query select r.id,r.status,r.short_notice from ogevia.care_requests r where r.id=v_id; return; end if;
  if p_ends_at<=p_starts_at or p_starts_at<=now() then raise exception 'Choose a future time range' using errcode='OGV22'; end if;
  v_minutes:=ceil(extract(epoch from(p_ends_at-p_starts_at))/60)::integer;
  if v_minutes>480 then raise exception 'Maximum request length is 8 hours.' using errcode='OGV22'; end if;
  if v_minutes<180 then raise exception 'Care requests must be at least 3 hours' using errcode='OGV22'; end if;
  select * into v_auth from ogevia.resolve_current_authorization(v_portal.organization_id,v_portal.client_id,p_service_id,ogevia.organization_local_date(v_portal.organization_id,p_starts_at)) limit 1;
  if v_auth.id is null then raise exception 'No active authorization covers this service date' using errcode='OGV22'; end if;
  if exists(select 1 from ogevia.shifts s where s.organization_id=v_portal.organization_id and s.client_id=v_portal.client_id and s.status='scheduled'
            and s.starts_at<p_ends_at and s.ends_at>p_starts_at) then
    raise exception 'That time overlaps a visit already scheduled for this client.' using errcode='OGV22';
  end if;
  v_short:=p_starts_at < now()+interval '72 hours';
  insert into ogevia.care_requests(organization_id,client_id,service_id,portal_id,authorization_lineage_id,starts_at,ends_at,requested_minutes,note,short_notice,request_key)
  values(v_portal.organization_id,v_portal.client_id,p_service_id,v_portal.id,v_auth.lineage_id,p_starts_at,p_ends_at,v_minutes,nullif(btrim(p_note),''),v_short,p_request_key)
  on conflict(portal_id,request_key) do update set updated_at=ogevia.care_requests.updated_at
  returning id,(xmax=0) into v_id,v_new;
  if v_new then
  insert into ogevia.care_notifications(organization_id,care_request_id,recipient_type,recipient_user_id,event_key)
  select v_portal.organization_id,v_id,'staff',m.user_id,'care_request_created'
  from ogevia.organization_memberships m
  where m.organization_id=v_portal.organization_id and m.status='active'
    and exists(select 1 from ogevia.role_permissions rp where rp.role=m.role and rp.permission_key='care_requests.manage');
  end if;
  return query select r.id,r.status,r.short_notice from ogevia.care_requests r where r.id=v_id;
end;$$;


create or replace function ogevia_api.public_check_care_request_overlap(p_token_hash text,p_starts_at timestamptz,p_ends_at timestamptz)
returns table(overlap text)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_portal ogevia.client_care_portals%rowtype;
begin
  v_portal := ogevia.care_portal_by_token(p_token_hash);
  if v_portal.id is null then raise exception 'This link is not valid or is no longer active' using errcode='OGN04'; end if;
  if p_ends_at<=p_starts_at then raise exception 'Choose a future time range' using errcode='OGV22'; end if;
  if exists(select 1 from ogevia.shifts s where s.organization_id=v_portal.organization_id and s.client_id=v_portal.client_id and s.status='scheduled'
            and s.starts_at<p_ends_at and s.ends_at>p_starts_at) then return query select 'visit'::text; return; end if;
  if exists(select 1 from ogevia.care_requests r where r.organization_id=v_portal.organization_id and r.client_id=v_portal.client_id
            and r.status in ('requested','offering','accepted_pending_assignment','coverage_needed') and coalesce(r.decision::text,'')<>'rejected'
            and r.starts_at<p_ends_at and r.ends_at>p_starts_at) then return query select 'request'::text; return; end if;
  return query select 'none'::text;
end;$$;
revoke all on function ogevia_api.public_check_care_request_overlap(text,timestamptz,timestamptz) from public;
grant execute on function ogevia_api.public_check_care_request_overlap(text,timestamptz,timestamptz) to ogevia_app;
