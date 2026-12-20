-- 0140 (PENDING) - Family / authorised-representative access (owner decisions F0-F8, 2026-12-20). Needs 0135, 0136, 0138, 0139.
-- WHAT: individual parent sign-in on the EXISTING Cognito pool, with no organization membership, so a family sign-in can never reach any staff function (every staff function
--   checks a membership permission; a representative has none, and invitation refuses an email that already belongs to staff or a caregiver).
--   family_representatives (one person per agency), family_entitlements (one row per client that person may see; hours flag; revoke), a PRIVATE per-entitlement care portal row
--   (client_care_portals.kind = 'representative', random hash nobody holds) so the signed-in family reuses every existing request, schedule and cancel rule unchanged,
--   family_notification_reads (in-app notifications are derived from request state, so a repeat can never create a duplicate alert).
--   Existing family links are untouched (kind = 'link'); the one-link and revoke-all-links functions now ignore representative rows (F2).
--   assign_care_request refuses a second confirmed visit for the same client at the same time (F4).
-- EXPOSED to a representative: client first name, agency name, schedule, caregiver FIRST name, request status and decision reason, visit dates and confirmation state, and (only with the
--   per-person hours flag) authorised / reserved / used / remaining minutes. NEVER rates, money, last names, payer or member identifiers, notes, or another client.
-- NOT applied anywhere. Rollback: rollback/0140_family_representatives.down.sql.

alter table ogevia.client_care_portals add column kind text not null default 'link' check (kind in ('link','representative'));

create table ogevia.family_representatives (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  user_id uuid not null references ogevia.app_users(id),
  login_email text not null,
  display_name text,
  status text not null default 'invited' check (status in ('invited','active','revoked')),
  invited_by uuid references ogevia.app_users(id),
  invited_at timestamptz not null default now(),
  last_sent_at timestamptz,
  send_count integer not null default 1,
  first_signed_in_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references ogevia.app_users(id),
  created_at timestamptz not null default now(),
  unique (organization_id, user_id),
  unique (id, organization_id)
);
create index family_representatives_user_idx on ogevia.family_representatives (user_id);
create table ogevia.family_entitlements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  representative_id uuid not null,
  client_id uuid not null,
  portal_id uuid not null references ogevia.client_care_portals(id),
  can_view_hours boolean not null default false,
  status text not null default 'active' check (status in ('active','revoked')),
  granted_by uuid references ogevia.app_users(id),
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references ogevia.app_users(id),
  foreign key (representative_id, organization_id) references ogevia.family_representatives (id, organization_id),
  foreign key (client_id, organization_id) references ogevia.clients (id, organization_id),
  check ((status = 'revoked') = (revoked_at is not null))
);
create unique index family_entitlements_one_active on ogevia.family_entitlements (representative_id, client_id) where status = 'active';
create index family_entitlements_client_idx on ogevia.family_entitlements (organization_id, client_id) where status = 'active';
create table ogevia.family_notification_reads (
  representative_id uuid not null references ogevia.family_representatives(id),
  care_request_id uuid not null references ogevia.care_requests(id),
  stage text not null,
  read_at timestamptz not null default now(),
  primary key (representative_id, care_request_id, stage)
);
alter table ogevia.family_representatives enable row level security;
alter table ogevia.family_entitlements enable row level security;
alter table ogevia.family_notification_reads enable row level security;
revoke all on ogevia.family_representatives, ogevia.family_entitlements, ogevia.family_notification_reads from public, ogevia_app, ogevia_readonly;

-- One-link and revoke-all-links ignore representative portals (F2): an administrator replacing a shared link must not cut off an individual, and vice versa.
-- A family sign-in can never ALSO become a staff, caregiver or agency member, whatever path creates the link later (the agency's own staff and caregiver invitation
-- functions included): the refusal sits on the membership, staff-profile and caregiver-link tables themselves, so no invitation function can bypass it.
create function ogevia.refuse_family_identity()
returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_user uuid;
begin
  v_user := nullif(to_jsonb(new) ->> case tg_table_name when 'caregiver_records' then 'linked_user_id' else 'user_id' end, '')::uuid;
  if v_user is not null and exists (select 1 from ogevia.family_representatives f where f.user_id = v_user and f.status <> 'revoked') then
    raise exception 'That sign-in belongs to a family member and cannot also be staff or a caregiver. Use a different email address.' using errcode = 'OGC09';
  end if;
  return new;
end $$;
revoke all on function ogevia.refuse_family_identity() from public;
create trigger organization_memberships_no_family before insert or update of user_id on ogevia.organization_memberships for each row execute function ogevia.refuse_family_identity();
create trigger staff_profiles_no_family before insert or update of user_id on ogevia.staff_profiles for each row execute function ogevia.refuse_family_identity();
create trigger caregiver_records_no_family before insert or update of linked_user_id on ogevia.caregiver_records for each row execute function ogevia.refuse_family_identity();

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
   where p.kind='link' and p.organization_id=p_organization_id and p.client_id=p_client_id and p.is_active and p.revoked_at is null and (p.expires_at is null or p.expires_at>now())
   order by p.created_at desc limit 1;
  if v_existing.id is not null and not coalesce(p_replace,false) then
    select l.link_token into v_stored from ogevia.client_family_links l where l.portal_id=v_existing.id;
    return query select v_existing.id, v_stored, false, v_stored is null;
    return;
  end if;
  if coalesce(p_replace,false) then
    update ogevia.client_care_portals set is_active=false,revoked_at=now(),revoked_by=v_actor
     where kind='link' and organization_id=p_organization_id and client_id=p_client_id and revoked_at is null;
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
  where kind='link' and organization_id=p_organization_id and client_id=p_client_id and revoked_at is null;
  get diagnostics v_count = row_count;
  if v_count>0 then
    perform ogevia.write_audit(p_organization_id,'care_portal.revoked','client',p_client_id,null,jsonb_build_object('revoked_links',v_count));
  end if;
  return v_count;
end;$$;

-- assign_care_request: 0042 text plus ONE guard (never a second confirmed visit for the same client at the same time).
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
 -- 0140: never a second CONFIRMED booking for the same client at the same time. The office must change the other visit first (explicit review).
 if r.assigned_shift_id is null then perform pg_advisory_xact_lock(hashtextextended('client_booking|'||r.client_id::text,0)); end if;   -- held to commit: a concurrent assignment for the same client waits, then re-reads the shifts
 if r.assigned_shift_id is null and exists(select 1 from ogevia.shifts sh where sh.organization_id=p_organization_id and sh.client_id=r.client_id and sh.status='scheduled' and sh.starts_at<r.ends_at and sh.ends_at>r.starts_at) then raise exception 'This client already has a visit scheduled at that time. Review the schedule before assigning.' using errcode='OGC09'; end if;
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


-- ---------------------------------------------------------------------------
-- Family-side guards and helpers (internal; never granted to the API role)
-- ---------------------------------------------------------------------------
create function ogevia.family_request_stage(p_status ogevia.care_request_status, p_decision text)
returns text language sql immutable set search_path = ogevia, pg_temp as $$
  select case
    when p_decision = 'rejected' then 'declined'
    when p_status = 'client_cancelled' then 'cancelled'
    when p_status = 'assigned' then 'confirmed'
    when p_status in ('filled','closed') then 'closed'
    when p_decision = 'approved' or p_status in ('offering','accepted_pending_assignment','coverage_needed') then 'finding'
    else 'reviewing' end;
$$;

-- The caller's active entitlement for ONE client, or an error that says nothing about why (unknown client, other agency, revoked, never invited all look the same).
create function ogevia.family_guard(p_client_id uuid)
returns ogevia.family_entitlements language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); e ogevia.family_entitlements%rowtype;
begin
  select en.* into e from ogevia.family_entitlements en
    join ogevia.family_representatives fr on fr.id = en.representative_id and fr.organization_id = en.organization_id
    join ogevia.organizations o on o.id = en.organization_id and o.status = 'active'
    join ogevia.clients c on c.id = en.client_id and c.organization_id = en.organization_id and c.status = 'active' and c.deleted_at is null
    join ogevia.app_users u on u.id = fr.user_id and u.status = 'active'
   where fr.user_id = v_actor and fr.status in ('invited','active') and en.status = 'active' and en.client_id = p_client_id;
  if e.id is null then raise exception 'No access' using errcode = 'OGA03'; end if;
  return e;
end;$$;
create function ogevia.family_portal_hash(p_portal_id uuid)
returns text language sql stable security definer set search_path = ogevia, pg_temp as $$ select token_hash from ogevia.client_care_portals where id = p_portal_id; $$;
revoke all on function ogevia.family_request_stage(ogevia.care_request_status,text) from public;
revoke all on function ogevia.family_guard(uuid) from public;
revoke all on function ogevia.family_portal_hash(uuid) from public;

-- ---------------------------------------------------------------------------
-- Who am I (empty for anyone who is not a representative: staff and caregivers are unaffected)
-- ---------------------------------------------------------------------------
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

-- Sticker: the signed-in family member's own client for this sticker, or nothing at all. Never says whether the sticker exists, whose it is, or why it was refused.
create function ogevia_api.family_resolve_sticker(p_token_hash text)
returns table(client_id uuid) language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor();
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then return; end if;
  return query
  select l.client_id from ogevia.home_labels l
   where l.token_hash = p_token_hash and l.status = 'active'
     and exists (select 1 from ogevia.family_entitlements en join ogevia.family_representatives fr on fr.id = en.representative_id and fr.organization_id = en.organization_id
                  where fr.user_id = v_actor and fr.status in ('invited','active') and en.status = 'active' and en.client_id = l.client_id and en.organization_id = l.organization_id);
  if found then
    update ogevia.home_labels set last_used_at = now() where token_hash = p_token_hash;
  end if;
end;$$;

-- ---------------------------------------------------------------------------
-- Home, schedule, requests: thin wrappers over the existing family-link functions, through the entitlement's private portal
-- ---------------------------------------------------------------------------
create function ogevia_api.family_home(p_client_id uuid)
returns table(organization_name text, client_name text, can_view_hours boolean, contact_phone text, contact_email text)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare e ogevia.family_entitlements%rowtype;
begin
  e := ogevia.family_guard(p_client_id);
  -- Help / Contact: the agency's own letterhead phone and email (0038, entered by the agency's Administrator); nothing else about the agency.
  return query select h.organization_name, h.client_name, e.can_view_hours, o.contact_phone, o.contact_email
    from ogevia_api.get_family_header(ogevia.family_portal_hash(e.portal_id)) h join ogevia.organizations o on o.id = e.organization_id;
end;$$;

create function ogevia_api.family_schedule(p_client_id uuid, p_scope text default 'upcoming')
returns table(starts_at timestamptz, ends_at timestamptz, coverage text, caregiver_first_name text, visit_state text)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare e ogevia.family_entitlements%rowtype;
begin
  e := ogevia.family_guard(p_client_id);
  if p_scope not in ('upcoming','past','cancelled') then raise exception 'Choose Upcoming, Past or Cancelled' using errcode = 'OGV22'; end if;
  return query
  select x.starts_at, x.ends_at, x.coverage, x.first_name, x.visit_state from (
    select s.starts_at, s.ends_at,
      case when s.status = 'cancelled' then 'cancelled'
           when s.caregiver_record_id is not null and not ogevia.shift_is_called_out(s.id) then 'covered' else 'not_covered' end coverage,
      case when s.status <> 'cancelled' and s.caregiver_record_id is not null and not ogevia.shift_is_called_out(s.id) then coalesce(nullif(btrim(cr.preferred_name),''), cr.first_name) end first_name,
      case when s.status = 'cancelled' then 'cancelled'
           when s.ends_at > now() then 'scheduled'
           when exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status in ('signed','administrator_review','corrected')) then 'completed'
           when exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status in ('awaiting_signature','draft')) then 'awaiting_confirmation'
           else 'ended' end visit_state
    from ogevia.shifts s
    left join ogevia.caregiver_records cr on cr.id = s.caregiver_record_id and cr.organization_id = s.organization_id
    where s.organization_id = e.organization_id and s.client_id = e.client_id
      and ((p_scope = 'upcoming' and s.status = 'scheduled' and s.ends_at > now() and s.starts_at < now() + interval '60 days')
        or (p_scope = 'past' and s.status in ('scheduled','completed') and s.ends_at <= now() and s.starts_at > now() - interval '90 days')
        or (p_scope = 'cancelled' and s.status = 'cancelled' and s.starts_at > now() - interval '90 days' and s.starts_at < now() + interval '60 days'))
  ) x order by case when p_scope = 'upcoming' then x.starts_at end asc, x.starts_at desc limit 100;
end;$$;

create function ogevia_api.family_services(p_client_id uuid)
returns table(service_id uuid, service_code text, service_name text, period_end date)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare e ogevia.family_entitlements%rowtype;
begin
  e := ogevia.family_guard(p_client_id);
  return query select g.service_id, g.service_code, g.service_name, g.period_end from ogevia_api.get_public_care_portal(ogevia.family_portal_hash(e.portal_id)) g;
end;$$;

create function ogevia_api.family_list_requests(p_client_id uuid)
returns table(request_id uuid, status ogevia.care_request_status, service_code text, service_name text, starts_at timestamptz, ends_at timestamptz, short_notice boolean, caregiver_name text, decision text, decision_reason text, stage text)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare e ogevia.family_entitlements%rowtype;
begin
  e := ogevia.family_guard(p_client_id);
  return query select l.request_id, l.status, l.service_code, l.service_name, l.starts_at, l.ends_at, l.short_notice, l.caregiver_name, l.decision, l.decision_reason,
                      ogevia.family_request_stage(l.status, l.decision)
                 from ogevia_api.public_list_care_requests(ogevia.family_portal_hash(e.portal_id)) l;
end;$$;

-- Before submit: 'visit' (refused), 'request' (another open request overlaps: warned), 'duplicate' (exactly the same request is already open), or 'none'.
create function ogevia_api.family_check_request(p_client_id uuid, p_service_id uuid, p_starts_at timestamptz, p_ends_at timestamptz)
returns text language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare e ogevia.family_entitlements%rowtype; v text;
begin
  e := ogevia.family_guard(p_client_id);
  if exists (select 1 from ogevia.care_requests r where r.client_id = e.client_id and r.organization_id = e.organization_id and r.service_id = p_service_id
              and r.starts_at = p_starts_at and r.ends_at = p_ends_at and r.status not in ('client_cancelled','closed','filled') and r.decision is distinct from 'rejected') then
    return 'duplicate';
  end if;
  select o.overlap into v from ogevia_api.public_check_care_request_overlap(ogevia.family_portal_hash(e.portal_id), p_starts_at, p_ends_at) o;
  return coalesce(v, 'none');
end;$$;

create function ogevia_api.family_create_request(p_client_id uuid, p_service_id uuid, p_starts_at timestamptz, p_ends_at timestamptz, p_note text, p_request_key uuid)
returns table(request_id uuid, status ogevia.care_request_status, short_notice boolean, overlaps_open_request boolean)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare e ogevia.family_entitlements%rowtype; v_hash text; v_id uuid; v_overlap boolean;
begin
  e := ogevia.family_guard(p_client_id);
  v_hash := ogevia.family_portal_hash(e.portal_id);
  perform pg_advisory_xact_lock(hashtextextended('client_request|' || e.client_id::text, 0));   -- held to commit: two submissions for one client are checked and inserted one after the other
  -- The same key from the same person is a retry: return what was made, add nothing (0139 enforces that inside the create function).
  if not exists (select 1 from ogevia.care_requests r where r.portal_id = e.portal_id and r.request_key = p_request_key) then
    if exists (select 1 from ogevia.care_requests r where r.client_id = e.client_id and r.organization_id = e.organization_id and r.service_id = p_service_id
                and r.starts_at = p_starts_at and r.ends_at = p_ends_at and r.status not in ('client_cancelled','closed','filled') and r.decision is distinct from 'rejected') then
      raise exception 'This request has already been submitted.' using errcode = 'OGV22';
    end if;
  end if;
  v_overlap := ogevia_api.public_check_care_request_overlap(v_hash, p_starts_at, p_ends_at) = 'request';
  return query select c.request_id, c.status, c.short_notice, v_overlap from ogevia_api.public_create_care_request(v_hash, p_service_id, p_starts_at, p_ends_at, p_note, p_request_key) c;
end;$$;

create function ogevia_api.family_cancel_request(p_client_id uuid, p_request_id uuid, p_reason text default null)
returns ogevia.care_request_status language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare e ogevia.family_entitlements%rowtype;
begin
  e := ogevia.family_guard(p_client_id);
  return ogevia_api.public_cancel_care_request(ogevia.family_portal_hash(e.portal_id), p_request_id, p_reason);
end;$$;

-- ---------------------------------------------------------------------------
-- Visit history (confirmation state only; times come from the server record, never edited here)
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- Authorised hours (only for a person the agency allowed). Minutes, this month, mirroring the office's own balance formula (0081 list_caregiver_hours_balances).
--   authorised = the monthly authorised minutes   used = confirmed + accepted-late + rounding
--   scheduled_reserved = time held for booked visits   under_review = visits awaiting confirmation or office review
--   remaining = authorised minus used, scheduled/reserved and under review (never negative). No rates, no money.
-- ---------------------------------------------------------------------------
create function ogevia_api.family_hours(p_client_id uuid)
returns table(service_name text, authorised_minutes bigint, scheduled_reserved_minutes bigint, used_minutes bigint, under_review_minutes bigint, remaining_minutes bigint)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare e ogevia.family_entitlements%rowtype; v_today date;
begin
  e := ogevia.family_guard(p_client_id);
  if not e.can_view_hours then raise exception 'No access' using errcode = 'OGA03'; end if;
  v_today := ogevia.organization_local_date(e.organization_id, now());
  return query
  with hb as (select h.* from ogevia.hours_breakdown(e.organization_id, v_today) h)
  select s.name, a.monthly_authorized_minutes::bigint,
         (coalesce(h.reserved_ahead_minutes,0) + coalesce(h.reserved_underway_minutes,0) + coalesce(h.reserved_reconcile_minutes,0) + coalesce(h.closed_not_billable_held_minutes,0))::bigint,
         (coalesce(h.signed_minutes,0) + coalesce(h.late_accepted_minutes,0) + coalesce(h.rounding_minutes,0))::bigint,
         (coalesce(h.in_review_minutes,0) + coalesce(h.pending_held_minutes,0) + coalesce(h.pending_unreserved_minutes,0))::bigint,
         greatest(0, a.monthly_authorized_minutes - (coalesce(h.signed_minutes,0) + coalesce(h.late_accepted_minutes,0) + coalesce(h.in_review_minutes,0) + coalesce(h.rounding_minutes,0)
           + coalesce(h.pending_held_minutes,0) + coalesce(h.pending_unreserved_minutes,0)
           + coalesce(h.reserved_ahead_minutes,0) + coalesce(h.reserved_underway_minutes,0) + coalesce(h.reserved_reconcile_minutes,0) + coalesce(h.closed_not_billable_held_minutes,0)))::bigint
  from ogevia.client_authorizations a
  join ogevia.services s on s.id = a.service_id and s.organization_id = a.organization_id and s.deleted_at is null
  left join hb h on h.lineage_id = a.lineage_id
  where a.organization_id = e.organization_id and a.client_id = e.client_id and a.is_current and a.deleted_at is null and v_today between a.period_start and a.period_end
  order by s.name;
end;$$;

-- ---------------------------------------------------------------------------
-- In-app notifications: one item per request and stage (derived, so a repeat can never double an alert)
-- ---------------------------------------------------------------------------
create function ogevia_api.family_notifications(p_client_id uuid)
returns table(request_id uuid, stage text, service_name text, starts_at timestamptz, reason text, changed_at timestamptz, unread boolean)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare e ogevia.family_entitlements%rowtype;
begin
  e := ogevia.family_guard(p_client_id);
  return query
  select r.id, ogevia.family_request_stage(r.status, r.decision), s.name, r.starts_at,
         case when r.decision = 'rejected' then r.decision_reason end, greatest(r.updated_at, coalesce(r.decided_at, r.updated_at)),
         not exists (select 1 from ogevia.family_notification_reads nr where nr.representative_id = e.representative_id and nr.care_request_id = r.id and nr.stage = ogevia.family_request_stage(r.status, r.decision))
  from ogevia.care_requests r join ogevia.services s on s.id = r.service_id
  where r.client_id = e.client_id and r.organization_id = e.organization_id and r.updated_at > now() - interval '30 days'
  order by 6 desc limit 50;
end;$$;

create function ogevia_api.family_mark_notifications_read(p_client_id uuid)
returns integer language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare e ogevia.family_entitlements%rowtype; n integer;
begin
  e := ogevia.family_guard(p_client_id);
  insert into ogevia.family_notification_reads (representative_id, care_request_id, stage)
  select e.representative_id, r.id, ogevia.family_request_stage(r.status, r.decision)
    from ogevia.care_requests r where r.client_id = e.client_id and r.organization_id = e.organization_id and r.updated_at > now() - interval '30 days'
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end;$$;

-- ---------------------------------------------------------------------------
-- Agency side (permission care_requests.manage: Owner, Administrator, Manager, Scheduler, Coordinator; the database decides)
-- ---------------------------------------------------------------------------
create function ogevia_api.begin_family_invitation(p_organization_id uuid, p_client_id uuid, p_email text)
returns text language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_email text;
begin
  if not ogevia.has_permission(p_organization_id, 'care_requests.manage') then raise exception 'Forbidden' using errcode = 'OGA03'; end if;
  v_email := ogevia.normalize_invitation_email(p_email);
  perform 1 from ogevia.clients where id = p_client_id and organization_id = p_organization_id and status = 'active' and deleted_at is null;
  if not found then raise exception 'Client not found' using errcode = 'OGN04'; end if;
  return v_email;
end;$$;

create function ogevia_api.complete_family_invitation(p_organization_id uuid, p_client_id uuid, p_email text, p_cognito_sub text, p_display_name text, p_can_view_hours boolean)
returns table(representative_id uuid, entitlement_id uuid, created boolean)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid; v_email text; v_user ogevia.app_users%rowtype; fr ogevia.family_representatives%rowtype; v_portal uuid; v_ent uuid; v_created boolean := false;
begin
  if not ogevia.has_permission(p_organization_id, 'care_requests.manage') then raise exception 'Forbidden' using errcode = 'OGA03'; end if;
  v_actor := ogevia.require_actor(); v_email := ogevia.normalize_invitation_email(p_email);
  if p_cognito_sub is null or p_cognito_sub !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Invalid sign-in identifier' using errcode = 'OGV22'; end if;
  perform 1 from ogevia.clients where id = p_client_id and organization_id = p_organization_id and status = 'active' and deleted_at is null for share;
  if not found then raise exception 'Client not found' using errcode = 'OGN04'; end if;
  perform pg_advisory_xact_lock(hashtextextended('cognito_sub|' || p_cognito_sub, 0));
  select * into v_user from ogevia.app_users u where u.cognito_sub = p_cognito_sub;
  if v_user.id is null then insert into ogevia.app_users (cognito_sub, display_name) values (p_cognito_sub, nullif(btrim(p_display_name),'')) returning * into v_user; end if;
  -- A family sign-in is NEVER also a staff, caregiver or agency member sign-in: refuse, so no permission can ever be inherited.
  if exists (select 1 from ogevia.organization_memberships m where m.user_id = v_user.id)
     or exists (select 1 from ogevia.staff_profiles p where p.user_id = v_user.id)
     or exists (select 1 from ogevia.caregiver_records r where r.linked_user_id = v_user.id and r.deleted_at is null) then
    raise exception 'That email already belongs to a staff or caregiver sign-in. Use a different email for the family member.' using errcode = 'OGC09';
  end if;
  select * into fr from ogevia.family_representatives x where x.organization_id = p_organization_id and x.user_id = v_user.id for update;
  if fr.id is null then
    insert into ogevia.family_representatives (organization_id, user_id, login_email, display_name, invited_by, last_sent_at) values (p_organization_id, v_user.id, v_email, nullif(btrim(p_display_name),''), v_actor, now()) returning * into fr;
    v_created := true;
  elsif fr.status = 'revoked' then
    update ogevia.family_representatives set status = 'invited', revoked_at = null, revoked_by = null, invited_by = v_actor, invited_at = now(), last_sent_at = now(), send_count = 1, first_signed_in_at = null where id = fr.id;
  end if;
  if exists (select 1 from ogevia.family_entitlements en where en.representative_id = fr.id and en.client_id = p_client_id and en.status = 'active') then
    update ogevia.family_entitlements set can_view_hours = coalesce(p_can_view_hours, false) where representative_id = fr.id and client_id = p_client_id and status = 'active' returning id into v_ent;
  else
    insert into ogevia.client_care_portals (organization_id, client_id, token_hash, label, kind, created_by)
    values (p_organization_id, p_client_id, encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex'), 'Representative', 'representative', v_actor) returning id into v_portal;
    insert into ogevia.family_entitlements (organization_id, representative_id, client_id, portal_id, can_view_hours, granted_by)
    values (p_organization_id, fr.id, p_client_id, v_portal, coalesce(p_can_view_hours, false), v_actor) returning id into v_ent;
  end if;
  perform ogevia.write_audit(p_organization_id, 'family_access.granted', 'clients', p_client_id, null, jsonb_build_object('representative_id', fr.id, 'view_hours', coalesce(p_can_view_hours, false)));
  return query select fr.id, v_ent, v_created;
end;$$;

create function ogevia_api.list_family_access(p_organization_id uuid, p_client_id uuid)
returns table(representative_id uuid, entitlement_id uuid, display_name text, login_email text, status text, can_view_hours boolean, invited_at timestamptz, last_sent_at timestamptz, send_count integer, first_signed_in_at timestamptz)
language sql stable security definer set search_path = ogevia, pg_temp as $$
  select fr.id, en.id, fr.display_name, fr.login_email, case when fr.status = 'invited' and fr.first_signed_in_at is not null then 'active' else fr.status end, en.can_view_hours, fr.invited_at, fr.last_sent_at, fr.send_count, fr.first_signed_in_at
  from ogevia.family_entitlements en join ogevia.family_representatives fr on fr.id = en.representative_id and fr.organization_id = en.organization_id
  where en.organization_id = p_organization_id and en.client_id = p_client_id and en.status = 'active' and fr.status <> 'revoked'
    and ogevia.has_permission(p_organization_id, 'care_requests.manage')
  order by fr.invited_at;
$$;

create function ogevia_api.set_family_hours_access(p_organization_id uuid, p_entitlement_id uuid, p_can_view_hours boolean)
returns void language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare en ogevia.family_entitlements%rowtype;
begin
  if not ogevia.has_permission(p_organization_id, 'care_requests.manage') then raise exception 'Forbidden' using errcode = 'OGA03'; end if;
  update ogevia.family_entitlements set can_view_hours = coalesce(p_can_view_hours, false) where id = p_entitlement_id and organization_id = p_organization_id and status = 'active' returning * into en;
  if en.id is null then raise exception 'Not found' using errcode = 'OGN04'; end if;
  perform ogevia.write_audit(p_organization_id, 'family_access.hours_changed', 'clients', en.client_id, null, jsonb_build_object('representative_id', en.representative_id, 'view_hours', coalesce(p_can_view_hours, false)));
end;$$;

-- Revokes one client for one person. When that was their last client in the agency the person is revoked and the API switches the sign-in off (returned: cognito_sub, disable).
create function ogevia_api.revoke_family_access(p_organization_id uuid, p_entitlement_id uuid)
returns table(cognito_sub text, disable_sign_in boolean)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid; en ogevia.family_entitlements%rowtype; fr ogevia.family_representatives%rowtype; v_left integer; v_other integer; v_sub text;
begin
  if not ogevia.has_permission(p_organization_id, 'care_requests.manage') then raise exception 'Forbidden' using errcode = 'OGA03'; end if;
  v_actor := ogevia.require_actor();
  select * into en from ogevia.family_entitlements where id = p_entitlement_id and organization_id = p_organization_id for update;
  if en.id is null then raise exception 'Not found' using errcode = 'OGN04'; end if;
  if en.status = 'active' then
    update ogevia.family_entitlements set status = 'revoked', revoked_at = now(), revoked_by = v_actor where id = en.id;
    update ogevia.client_care_portals set is_active = false, revoked_at = now(), revoked_by = v_actor where id = en.portal_id and revoked_at is null;
    perform ogevia.write_audit(p_organization_id, 'family_access.revoked', 'clients', en.client_id, null, jsonb_build_object('representative_id', en.representative_id));
  end if;
  select * into fr from ogevia.family_representatives where id = en.representative_id for update;
  select count(*) into v_left from ogevia.family_entitlements x where x.representative_id = fr.id and x.status = 'active';
  if v_left = 0 and fr.status <> 'revoked' then
    update ogevia.family_representatives set status = 'revoked', revoked_at = now(), revoked_by = v_actor where id = fr.id;
  end if;
  select count(*) into v_other from ogevia.family_representatives x where x.user_id = fr.user_id and x.status <> 'revoked' and x.id <> fr.id;
  select u.cognito_sub into v_sub from ogevia.app_users u where u.id = fr.user_id;
  return query select v_sub, (v_left = 0 and v_other = 0);
end;$$;

create function ogevia_api.begin_family_resend(p_organization_id uuid, p_representative_id uuid)
returns text language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare fr ogevia.family_representatives%rowtype;
begin
  if not ogevia.has_permission(p_organization_id, 'care_requests.manage') then raise exception 'Forbidden' using errcode = 'OGA03'; end if;
  select * into fr from ogevia.family_representatives where id = p_representative_id and organization_id = p_organization_id;
  if fr.id is null or fr.status = 'revoked' then raise exception 'Not found' using errcode = 'OGN04'; end if;
  if fr.first_signed_in_at is not null then raise exception 'This person has already signed in; they can use "Forgot password" on the sign-in page.' using errcode = 'OGC09'; end if;
  if fr.last_sent_at is not null and fr.last_sent_at > now() - interval '1 minute' then raise exception 'An invitation was just sent. Wait a minute and try again.' using errcode = 'OGC09'; end if;
  return fr.login_email;
end;$$;
create function ogevia_api.record_family_invitation_resent(p_organization_id uuid, p_representative_id uuid)
returns integer language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare n integer;
begin
  if not ogevia.has_permission(p_organization_id, 'care_requests.manage') then raise exception 'Forbidden' using errcode = 'OGA03'; end if;
  update ogevia.family_representatives set last_sent_at = now(), send_count = send_count + 1 where id = p_representative_id and organization_id = p_organization_id returning send_count into n;
  return n;
end;$$;

do $$ declare f text; begin
  foreach f in array array[
    'family_me()','family_resolve_sticker(text)','family_home(uuid)','family_schedule(uuid,text)','family_services(uuid)','family_list_requests(uuid)',
    'family_check_request(uuid,uuid,timestamptz,timestamptz)','family_create_request(uuid,uuid,timestamptz,timestamptz,text,uuid)','family_cancel_request(uuid,uuid,text)',
    'family_visit_history(uuid)','family_hours(uuid)','family_notifications(uuid)','family_mark_notifications_read(uuid)',
    'begin_family_invitation(uuid,uuid,text)','complete_family_invitation(uuid,uuid,text,text,text,boolean)','list_family_access(uuid,uuid)',
    'set_family_hours_access(uuid,uuid,boolean)','revoke_family_access(uuid,uuid)','begin_family_resend(uuid,uuid)','record_family_invitation_resent(uuid,uuid)'
  ] loop
    execute format('revoke all on function ogevia_api.%s from public', f);
    execute format('grant execute on function ogevia_api.%s to ogevia_app', f);
  end loop;
end $$;
