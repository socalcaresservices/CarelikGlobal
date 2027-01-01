-- 0171 (PENDING: infra/aws/db/pending) | CLASS: ADDITIVE (two tables, one schema) + FUNCTION WRAPPING. Not applied to any shared database.
-- Owner requirement (2026-12-28, offices): which offices a staff member may VIEW and may EDIT, enforced on the server.
--   * OFF for every agency until its Owner turns it on. While off, every wrapped function behaves exactly as before.
--   * The Owner is agency-wide. Caregivers and family members are not staff for this rule (their own rules are unchanged). Every other role is limited to the offices granted to them; no grant means no office.
--   * A caregiver who also holds an office role (0101 caregiver_office_role) keeps that role's permissions and is limited like that role. Their own caregiver work (own shifts, visits, punches, availability, pickup) is not limited.
--   * A record's offices are its office_assignments (0111). A record with NO office is visible only to the Owner and to people granted every active office.
--   * Access is not eligibility: nothing here approves a caregiver for any service, and a caregiver's office assignment opens no records to that caregiver.
--   * Enforcement wraps existing functions: the original is renamed ogevia.unscoped_<name> (not reachable by the application role) and a same-signature wrapper in ogevia_api checks or filters.
--     A LATER migration that replaces one of the wrapped functions must replace the ogevia.unscoped_ one, not the wrapper.
--   * Reads by office-limited staff (and any read narrowed by the header Office box) also run with ROW SCOPE on: row-level security, forced on the tables, hides every
--     row of another office from every function, list, count and report. Writes run unscoped (overlap and limit checks must see everything) and are checked record by record first.
--     A LATER migration that adds a table with client_id, caregiver_record_id, visit_id or shift_id must add the same two policies (the 0171 database test fails if it does not).
--   * While limits apply to them, a Scheduler may READ client and caregiver records of their offices (clients.names.read, caregivers.read). No edit permission is added.
--   * Write routes with no office rule are refused to office-limited staff by the API (apps/sv-api/src/office-access.ts) through ogevia_api.office_route_gate.
-- Rollback: pending/rollback/0171_office_access.down.sql (refused while any agency has enforcement on).

create table ogevia.office_access_settings (
  organization_id uuid primary key references ogevia.organizations(id),
  enforced boolean not null default false,
  updated_by uuid not null references ogevia.app_users(id),
  updated_at timestamptz not null default now()
);
create table ogevia.office_access_grants (
  organization_id uuid not null references ogevia.organizations(id),
  user_id uuid not null references ogevia.app_users(id),
  office_id uuid not null,
  can_edit boolean not null default false,   -- a row is view access; can_edit adds edit access
  granted_by uuid not null references ogevia.app_users(id),
  granted_at timestamptz not null default now(),
  primary key (organization_id, user_id, office_id),
  foreign key (office_id, organization_id) references ogevia.offices (id, organization_id)
);
alter table ogevia.office_access_settings enable row level security;
alter table ogevia.office_access_grants enable row level security;
create policy readonly_select on ogevia.office_access_settings for select to ogevia_readonly using (true);
create policy readonly_select on ogevia.office_access_grants for select to ogevia_readonly using (true);
grant select on ogevia.office_access_settings, ogevia.office_access_grants to ogevia_readonly;

-- ---------------------------------------------------------------------------
-- Helpers (internal: not granted to the application role)
-- ---------------------------------------------------------------------------
-- True when the office rule applies to the signed-in person in this agency.
create function ogevia.office_applies(p_org uuid) returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select exists (select 1 from ogevia.office_access_settings s join ogevia.organization_memberships m on m.organization_id = s.organization_id
                  where s.organization_id = p_org and s.enforced and m.user_id = ogevia.current_user_id() and m.status = 'active'
                    and coalesce(m.caregiver_office_role, m.role) not in ('organization_owner', 'caregiver'));
$$;

-- True when the person has no limit for this kind of access: the rule does not apply, or they are granted EVERY active office (an agency with no active office grants nothing).
create function ogevia.office_all(p_org uuid, p_edit boolean) returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select not ogevia.office_applies(p_org)
      or (exists (select 1 from ogevia.offices o where o.organization_id = p_org and o.is_active)
          and not exists (select 1 from ogevia.offices o where o.organization_id = p_org and o.is_active
                            and not exists (select 1 from ogevia.office_access_grants g where g.organization_id = p_org and g.user_id = ogevia.current_user_id()
                                              and g.office_id = o.id and (g.can_edit or not p_edit))));
$$;

create function ogevia.office_granted(p_org uuid, p_office uuid, p_edit boolean) returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select not ogevia.office_applies(p_org)
      or exists (select 1 from ogevia.office_access_grants g where g.organization_id = p_org and g.user_id = ogevia.current_user_id() and g.office_id = p_office and (g.can_edit or not p_edit));
$$;

-- The offices of one record. A shift belongs to its CLIENT's offices.
create function ogevia.record_office_ids(p_org uuid, p_kind text, p_id uuid) returns uuid[] language sql stable security definer set search_path = ogevia, pg_temp as $$
  select coalesce(array_agg(distinct a.office_id), '{}') from ogevia.office_assignments a
   where a.organization_id = p_org
     and ((p_kind = 'client' and a.client_id = p_id)
       or (p_kind = 'caregiver' and a.caregiver_record_id = p_id)
       or (p_kind = 'shift' and a.client_id = (select s.client_id from ogevia.shifts s where s.id = p_id and s.organization_id = p_org)));
$$;

create function ogevia.record_access(p_org uuid, p_kind text, p_id uuid, p_edit boolean) returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select ogevia.office_all(p_org, p_edit)
      or exists (select 1 from unnest(ogevia.record_office_ids(p_org, p_kind, p_id)) o where ogevia.office_granted(p_org, o, p_edit));
$$;

-- The header selector: narrows LISTS only, and only ever narrows.
create function ogevia.selected_office() returns uuid language sql stable set search_path = ogevia, pg_temp as $$
  select nullif(current_setting('ogevia.selected_office', true), '')::uuid;
$$;
create function ogevia.record_listed(p_org uuid, p_kind text, p_id uuid) returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select ogevia.record_access(p_org, p_kind, p_id, false)
     and (ogevia.selected_office() is null or ogevia.selected_office() = any (ogevia.record_office_ids(p_org, p_kind, p_id)));
$$;

-- Refuses a single record or office. An unseen record answers exactly like a missing one.
create function ogevia.require_record(p_org uuid, p_kind text, p_id uuid, p_edit boolean) returns void language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  if p_id is null or not ogevia.office_applies(p_org) then return; end if;
  if not (case when p_kind = 'office' then ogevia.office_granted(p_org, p_id, false) else ogevia.record_access(p_org, p_kind, p_id, false) end) then
    raise exception 'Record not found' using errcode = 'OGN04';
  end if;
  if p_edit and not (case when p_kind = 'office' then ogevia.office_granted(p_org, p_id, true) else ogevia.record_access(p_org, p_kind, p_id, true) end) then
    raise exception 'You can view this office but not change it' using errcode = 'OGA03';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Gates the API calls
-- ---------------------------------------------------------------------------
-- A route with no office rule of its own: refused unless the person has every office (view for reads, edit for changes) in every agency where the rule applies to them.
create function ogevia_api.office_route_gate(p_write boolean) returns void language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  if exists (select 1 from ogevia.organization_memberships m where m.user_id = ogevia.current_user_id() and m.status = 'active'
               and not (ogevia.office_all(m.organization_id, false) and (not p_write or ogevia.office_all(m.organization_id, true)))) then
    raise exception 'This is not yet available to accounts limited to certain offices' using errcode = 'OGA03';
  end if;
end;
$$;

-- One record named by a route or a request body. The record's client decides its office; a record with no client is decided by its caregiver.
create function ogevia_api.office_record_gate(p_kind text, p_id uuid, p_write boolean) returns void language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_org uuid; v_client uuid; v_caregiver uuid; v_found boolean := false; v_c uuid;
begin
  case p_kind
    when 'client' then select organization_id, id into v_org, v_client from ogevia.clients where id = p_id;
    when 'caregiver' then select organization_id, id into v_org, v_caregiver from ogevia.caregiver_records where id = p_id;
    when 'shift' then select organization_id, client_id into v_org, v_client from ogevia.shifts where id = p_id;
    when 'visit' then select organization_id, client_id into v_org, v_client from ogevia.service_visits where id = p_id;
    when 'authorization' then select organization_id, client_id into v_org, v_client from ogevia.client_authorizations where id = p_id;
    when 'care_request' then select organization_id, client_id into v_org, v_client from ogevia.care_requests where id = p_id;
    when 'series' then select organization_id, client_id into v_org, v_client from ogevia.shift_series where id = p_id;
    when 'pickup' then select r.organization_id, s.client_id into v_org, v_client from ogevia.shift_pickup_requests r join ogevia.shifts s on s.id = r.shift_id where r.id = p_id;
    when 'exception' then select e.organization_id, coalesce(e.client_id, v.client_id, s.client_id) into v_org, v_client from ogevia.visit_exceptions e
        left join ogevia.service_visits v on v.id = e.visit_id left join ogevia.shifts s on s.id = e.shift_id where e.id = p_id;
    when 'punch_correction' then select r.organization_id, v.client_id into v_org, v_client from ogevia.punch_correction_requests r join ogevia.service_visits v on v.id = r.visit_id where r.id = p_id;
    when 'availability_request' then select organization_id, caregiver_record_id into v_org, v_caregiver from ogevia.availability_requests where id = p_id;
    when 'representative' then
      select organization_id into v_org from ogevia.family_entitlements where representative_id = p_id limit 1;
      for v_c in select client_id from ogevia.family_entitlements where representative_id = p_id loop
        if ogevia.is_active_member(v_org) then perform ogevia.require_record(v_org, 'client', v_c, p_write); end if;
      end loop;
      if v_org is null then perform ogevia_api.office_route_gate(p_write); end if;
      return;
    else raise exception 'Unknown record type' using errcode = 'OGV22';
  end case;
  -- unknown id: a write falls back to the closed rule; a read finds nothing anyway under the row scope
  if v_org is null then if p_write then perform ogevia_api.office_route_gate(true); end if; return; end if;
  if not ogevia.is_active_member(v_org) then return; end if;   -- family members and other agencies are refused by the function itself
  if v_client is not null then perform ogevia.require_record(v_org, 'client', v_client, p_write);
  elsif v_caregiver is not null then perform ogevia.require_record(v_org, 'caregiver', v_caregiver, p_write);
  elsif not (ogevia.office_all(v_org, p_write)) then raise exception 'Record not found' using errcode = 'OGN04';
  end if;
end;
$$;

-- A caregiver who also holds an office role: is this their OWN caregiver work? The API asks before limiting a caregiver self-service route (the route's function still applies its own checks).
create function ogevia_api.office_own_work(p_kind text, p_id uuid) returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select exists (select 1 from ogevia.organization_memberships m where m.user_id = ogevia.current_user_id() and m.status = 'active' and m.caregiver_office_role is not null
     and case p_kind
           when 'self' then true
           when 'shift' then exists (select 1 from ogevia.shifts s where s.id = p_id and s.organization_id = m.organization_id
                                       and (s.caregiver_user_id = m.user_id or s.caregiver_record_id in (select r.id from ogevia.caregiver_records r where r.organization_id = m.organization_id and r.linked_user_id = m.user_id)))
           when 'visit' then exists (select 1 from ogevia.service_visits v where v.id = p_id and v.organization_id = m.organization_id and v.caregiver_user_id = m.user_id)
           else false end);
$$;

create function ogevia_api.office_select(p_office_id uuid) returns void language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_org uuid := (select organization_id from ogevia.offices where id = p_office_id);
begin
  if v_org is null or not ogevia.is_active_member(v_org) then raise exception 'Office not found' using errcode = 'OGN04'; end if;
  if not ogevia.office_granted(v_org, p_office_id, false) then raise exception 'Office not found' using errcode = 'OGN04'; end if;
  perform set_config('ogevia.selected_office', p_office_id::text, true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Managing access: Owner and Administrator. Audited (audit_events is append-only).
-- ---------------------------------------------------------------------------
create function ogevia.office_access_role(p_org uuid) returns text language sql stable security definer set search_path = ogevia, pg_temp as $$
  select coalesce(m.caregiver_office_role, m.role)::text from ogevia.organization_memberships m join ogevia.organizations o on o.id = m.organization_id
   where m.organization_id = p_org and m.user_id = ogevia.current_user_id() and m.status = 'active' and o.status = 'active';
$$;

create function ogevia_api.set_office_access(p_organization_id uuid, p_user_id uuid, p_office_id uuid, p_level text) returns text
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_role text := ogevia.office_access_role(p_organization_id);
  v_target text; v_old text; v_mine text; v_name text;
begin
  if v_role is null then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if v_role not in ('organization_owner', 'organization_admin') then raise exception 'Only the Owner or an Administrator can change office access' using errcode = 'OGA03'; end if;
  if p_level is null or p_level not in ('none', 'view', 'edit') then raise exception 'Choose none, view or edit' using errcode = 'OGV22'; end if;
  if p_user_id = v_actor then raise exception 'You cannot change your own office access' using errcode = 'OGA03'; end if;
  select coalesce(m.caregiver_office_role, m.role)::text into v_target from ogevia.organization_memberships m where m.organization_id = p_organization_id and m.user_id = p_user_id and m.status in ('active', 'invited');
  if v_target is null then raise exception 'Person not found' using errcode = 'OGN04'; end if;
  if v_target in ('organization_owner', 'caregiver') then raise exception 'Office access applies to staff. The Owner always has every office; a caregiver is assigned to offices on their profile' using errcode = 'OGV22'; end if;
  select o.name into v_name from ogevia.offices o where o.id = p_office_id and o.organization_id = p_organization_id;
  if v_name is null then raise exception 'Office not found' using errcode = 'OGN04'; end if;
  perform pg_advisory_xact_lock(hashtextextended('office_access:' || p_organization_id::text, 0));
  select case when g.can_edit then 'edit' else 'view' end into v_old from ogevia.office_access_grants g where g.organization_id = p_organization_id and g.user_id = p_user_id and g.office_id = p_office_id;
  v_old := coalesce(v_old, 'none');
  if v_role = 'organization_admin' then
    select case when g.can_edit then 'edit' else 'view' end into v_mine from ogevia.office_access_grants g where g.organization_id = p_organization_id and g.user_id = v_actor and g.office_id = p_office_id;
    if v_mine is null or (v_mine = 'view' and 'edit' in (v_old, p_level)) then raise exception 'You can only give or remove access that you have yourself' using errcode = 'OGA03'; end if;
  end if;
  if v_old = p_level then return 'unchanged'; end if;
  if p_level = 'none' then
    delete from ogevia.office_access_grants where organization_id = p_organization_id and user_id = p_user_id and office_id = p_office_id;
  else
    insert into ogevia.office_access_grants (organization_id, user_id, office_id, can_edit, granted_by) values (p_organization_id, p_user_id, p_office_id, p_level = 'edit', v_actor)
    on conflict (organization_id, user_id, office_id) do update set can_edit = excluded.can_edit, granted_by = excluded.granted_by, granted_at = now();
  end if;
  perform ogevia.write_audit(p_organization_id, 'office_access.changed', 'office_access', p_user_id,
    jsonb_build_object('office_id', p_office_id, 'level', v_old), jsonb_build_object('office_id', p_office_id, 'level', p_level), null);
  return 'set';
end;
$$;

create function ogevia_api.set_office_access_enforcement(p_organization_id uuid, p_enforced boolean) returns text
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); v_role text := ogevia.office_access_role(p_organization_id); v_old boolean;
begin
  if v_role is null then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if v_role <> 'organization_owner' then raise exception 'Only the Owner can turn office access limits on or off' using errcode = 'OGA03'; end if;
  if p_enforced is null then raise exception 'Choose on or off' using errcode = 'OGV22'; end if;
  if p_enforced and not exists (select 1 from ogevia.offices where organization_id = p_organization_id and is_active) then raise exception 'Add an office first' using errcode = 'OGV22'; end if;
  perform pg_advisory_xact_lock(hashtextextended('office_access:' || p_organization_id::text, 0));
  select enforced into v_old from ogevia.office_access_settings where organization_id = p_organization_id;
  if coalesce(v_old, false) = p_enforced then return 'unchanged'; end if;
  insert into ogevia.office_access_settings (organization_id, enforced, updated_by) values (p_organization_id, p_enforced, v_actor)
  on conflict (organization_id) do update set enforced = excluded.enforced, updated_by = excluded.updated_by, updated_at = now();
  perform ogevia.write_audit(p_organization_id, 'office_access.enforcement', 'organizations', p_organization_id,
    jsonb_build_object('enforced', coalesce(v_old, false)), jsonb_build_object('enforced', p_enforced), null);
  return 'set';
end;
$$;

-- What the header selector and the access screen read. "offices" is only what the signed-in person may view; "people" only for Owner and Administrator, limited to offices the caller holds.
create function ogevia_api.get_office_access(p_organization_id uuid) returns jsonb language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); v_role text := ogevia.office_access_role(p_organization_id); v_enforced boolean; v_manage boolean;
begin
  if v_role is null or v_role = 'caregiver' then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  v_enforced := coalesce((select enforced from ogevia.office_access_settings where organization_id = p_organization_id), false);
  v_manage := v_role in ('organization_owner', 'organization_admin');
  return jsonb_build_object(
    'enforced', v_enforced,
    'canManage', v_manage,
    'canSwitch', v_role = 'organization_owner',
    'limited', not (ogevia.office_all(p_organization_id, false) and ogevia.office_all(p_organization_id, true)),
    'offices', case when v_role = 'caregiver' then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('officeId', o.id, 'name', o.name, 'canEdit', ogevia.office_granted(p_organization_id, o.id, true)) order by lower(o.name))
                 from ogevia.offices o where o.organization_id = p_organization_id and o.is_active and ogevia.office_granted(p_organization_id, o.id, false)), '[]'::jsonb) end,
    'grantable', case when not v_manage then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('officeId', o.id, 'name', o.name,
                   'canEdit', v_role = 'organization_owner' or coalesce((select g.can_edit from ogevia.office_access_grants g where g.organization_id = p_organization_id and g.user_id = v_actor and g.office_id = o.id), false)) order by lower(o.name))
                 from ogevia.offices o where o.organization_id = p_organization_id and o.is_active
                  and (v_role = 'organization_owner' or exists (select 1 from ogevia.office_access_grants g where g.organization_id = p_organization_id and g.user_id = v_actor and g.office_id = o.id))), '[]'::jsonb) end,
    'people', case when not v_manage then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('userId', u.id, 'name', u.display_name, 'role', coalesce(m.caregiver_office_role, m.role)::text, 'isSelf', u.id = v_actor,
                   'grants', coalesce((select jsonb_agg(jsonb_build_object('officeId', g.office_id, 'level', case when g.can_edit then 'edit' else 'view' end))
                                         from ogevia.office_access_grants g where g.organization_id = p_organization_id and g.user_id = u.id
                                          and (v_role = 'organization_owner' or exists (select 1 from ogevia.office_access_grants mine where mine.organization_id = p_organization_id and mine.user_id = v_actor and mine.office_id = g.office_id))), '[]'::jsonb)) order by lower(u.display_name), u.id)
                 from ogevia.organization_memberships m join ogevia.app_users u on u.id = m.user_id
                where m.organization_id = p_organization_id and m.status in ('active', 'invited') and coalesce(m.caregiver_office_role, m.role) not in ('organization_owner', 'caregiver')), '[]'::jsonb) end);
end;
$$;

create function ogevia_api.list_office_access_history(p_organization_id uuid, p_user_id uuid default null)
returns table (occurred_at timestamptz, actor_name text, subject_name text, office_name text, old_level text, new_level text)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); v_role text := ogevia.office_access_role(p_organization_id);
begin
  if v_role is null then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if v_role not in ('organization_owner', 'organization_admin') then raise exception 'Only the Owner or an Administrator can see this history' using errcode = 'OGA03'; end if;
  return query
    select e.occurred_at, a.display_name, s.display_name, o.name, e.before_state ->> 'level', e.after_state ->> 'level'
      from ogevia.audit_events e
      left join ogevia.app_users a on a.id = e.actor_user_id
      left join ogevia.app_users s on s.id = e.entity_id
      left join ogevia.offices o on o.id = (e.after_state ->> 'office_id')::uuid
     where e.organization_id = p_organization_id and e.action = 'office_access.changed' and (p_user_id is null or e.entity_id = p_user_id)
       and (v_role = 'organization_owner' or exists (select 1 from ogevia.office_access_grants g where g.organization_id = p_organization_id and g.user_id = v_actor and g.office_id = o.id))
     order by e.occurred_at desc limit 200;
end;
$$;

-- ---------------------------------------------------------------------------
-- New records made by a limited person start in one of their offices (otherwise the record would be one nobody but the Owner can see).
-- ---------------------------------------------------------------------------
create function ogevia.office_for_new_record(p_org uuid) returns uuid language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_ids uuid[];
begin
  if ogevia.office_all(p_org, true) then return ogevia.selected_office(); end if;
  select array_agg(g.office_id) into v_ids from ogevia.office_access_grants g join ogevia.offices o on o.id = g.office_id and o.is_active
   where g.organization_id = p_org and g.user_id = ogevia.current_user_id() and g.can_edit;
  if ogevia.selected_office() = any (v_ids) then return ogevia.selected_office(); end if;
  if cardinality(v_ids) = 1 then return v_ids[1]; end if;
  raise exception 'Choose an office you can change (the Office box at the top) before adding a new record' using errcode = 'OGV22';
end;
$$;

-- ---------------------------------------------------------------------------
-- Row scope for reads
-- ---------------------------------------------------------------------------
create function ogevia.scope_on() returns boolean language sql stable set search_path = ogevia, pg_temp as $$
  select coalesce(current_setting('ogevia.office_scope', true), '') = 'on';
$$;
-- Agencies whose rows are not narrowed: the person may view every office and has not chosen one of them.
create function ogevia.scope_open_orgs() returns uuid[] language sql stable security definer set search_path = ogevia, pg_temp as $$
  select coalesce(array_agg(m.organization_id), '{}') from ogevia.organization_memberships m
   where m.user_id = ogevia.current_user_id() and m.status = 'active' and ogevia.office_all(m.organization_id, false)
     and not exists (select 1 from ogevia.offices o where o.organization_id = m.organization_id and o.id = ogevia.selected_office());
$$;
create function ogevia.scope_offices() returns uuid[] language sql stable security definer set search_path = ogevia, pg_temp as $$
  select coalesce(array_agg(o.id), '{}') from ogevia.organization_memberships m join ogevia.offices o on o.organization_id = m.organization_id
   where m.user_id = ogevia.current_user_id() and m.status = 'active' and ogevia.office_granted(o.organization_id, o.id, false)
     and (ogevia.selected_office() is null or o.id = ogevia.selected_office()
          or not exists (select 1 from ogevia.offices x where x.organization_id = m.organization_id and x.id = ogevia.selected_office()));
$$;
create function ogevia.scope_clients() returns uuid[] language sql stable security definer set search_path = ogevia, pg_temp as $$
  select coalesce(array_agg(distinct x.id), '{}') from (
    select a.client_id as id from ogevia.office_assignments a where a.client_id is not null and a.office_id = any (ogevia.scope_offices())
    -- a dual-role caregiver still reads their own work: collected by office_begin_read BEFORE the scope is on (reading shifts here would recurse)
    union all select unnest(nullif(current_setting('ogevia.own_clients', true), '')::uuid[])) x;
$$;
-- A caregiver row is readable when the caregiver belongs to one of the offices, or works a shift or visit of a readable client (so that shift can name them).
create function ogevia.scope_caregivers() returns uuid[] language sql stable security definer set search_path = ogevia, pg_temp as $$
  select coalesce(array_agg(distinct x.id), '{}') from (
    select a.caregiver_record_id as id from ogevia.office_assignments a where a.caregiver_record_id is not null and a.office_id = any (ogevia.scope_offices())
    union all select s.caregiver_record_id from ogevia.shifts s where s.client_id = any (ogevia.scope_clients())
    union all select v.caregiver_record_id from ogevia.service_visits v where v.client_id = any (ogevia.scope_clients())
    union all select unnest(nullif(current_setting('ogevia.own_caregivers', true), '')::uuid[])) x
   where x.id is not null;
$$;

create function ogevia_api.office_begin_read(p_office_id uuid default null) returns void language plpgsql security definer set search_path = ogevia, pg_temp as $$
begin
  if p_office_id is not null then perform ogevia_api.office_select(p_office_id); end if;
  if p_office_id is not null or exists (select 1 from ogevia.organization_memberships m where m.user_id = ogevia.current_user_id() and m.status = 'active' and not ogevia.office_all(m.organization_id, false)) then
    perform set_config('ogevia.own_clients', coalesce((select array_agg(distinct w.client_id)::text from ogevia.organization_memberships m
      cross join lateral (select s.client_id from ogevia.shifts s where s.organization_id = m.organization_id and s.caregiver_user_id = m.user_id
                          union all select s.client_id from ogevia.shifts s join ogevia.caregiver_records r on r.id = s.caregiver_record_id and r.organization_id = s.organization_id
                                     where s.organization_id = m.organization_id and r.linked_user_id = m.user_id
                          union all select v.client_id from ogevia.service_visits v where v.organization_id = m.organization_id and v.caregiver_user_id = m.user_id
                          union all select c.client_id from ogevia.caregiver_assignments c where c.organization_id = m.organization_id and c.caregiver_user_id = m.user_id and c.is_active) w
     where m.user_id = ogevia.current_user_id() and m.status = 'active' and m.caregiver_office_role is not null), ''), true);
    perform set_config('ogevia.own_caregivers', coalesce((select array_agg(r.id)::text from ogevia.caregiver_records r join ogevia.organization_memberships m on m.organization_id = r.organization_id and m.user_id = r.linked_user_id
     where m.user_id = ogevia.current_user_id() and m.status = 'active' and m.caregiver_office_role is not null), ''), true);
    perform set_config('ogevia.office_scope', 'on', true);
  end if;
end;
$$;

do $scope$
declare t record; v_parts text[]; v_cond text; v_strong boolean; c record;
  v_entities constant text := '(entity_id = any ((select ogevia.scope_clients())::uuid[]) or entity_id = any ((select ogevia.scope_caregivers())::uuid[]) or entity_id in (select id from ogevia.shifts) or entity_id in (select id from ogevia.service_visits))';
begin
  for t in select cl.oid, cl.relname from pg_class cl join pg_namespace n on n.oid = cl.relnamespace
            where n.nspname = 'ogevia' and cl.relkind in ('r', 'p')
              and cl.relname not in ('office_assignments', 'office_access_grants', 'office_access_settings', 'offices', 'organization_memberships', 'office_branding', 'cover_notification_office_audience', 'sms_oncall', 'idempotency_records')
            order by cl.relname loop
    v_parts := '{}'; v_strong := false;
    if t.relname = 'clients' then v_parts := array['id = any ((select ogevia.scope_clients())::uuid[])'];
    elsif t.relname = 'caregiver_records' then v_parts := array['id = any ((select ogevia.scope_caregivers())::uuid[])'];
    elsif t.relname = 'audit_events' then v_parts := array['(actor_user_id = ogevia.current_user_id() or ' || v_entities || ')'];
    elsif t.relname = 'operational_override_decisions' then v_parts := array[replace(v_entities, 'entity_id', 'subject_id')];
    elsif t.relname = 'action_issue_state' then v_parts := array['(client_id = any ((select ogevia.scope_clients())::uuid[]) or (client_id is null and ' || v_entities || '))'];
    elsif t.relname = 'issue_notifications' then v_parts := array['(client_code is null or client_code in (select client_code from ogevia.clients))'];
    else
      for c in select a.attname, a.attnotnull from pg_attribute a where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
                 and a.attname in ('client_id', 'visit_id', 'original_visit_id', 'shift_id', 'care_request_id', 'series_id', 'exception_id', 'document_id', 'caregiver_record_id')
                 order by array_position(array['client_id', 'visit_id', 'original_visit_id', 'shift_id', 'care_request_id', 'series_id', 'exception_id', 'document_id', 'caregiver_record_id'], a.attname::text) loop
        if c.attname = 'caregiver_record_id' and v_strong then continue; end if;   -- a required client, shift or visit already places the row
        if c.attname = 'document_id' and t.relname not in ('client_document_versions', 'document_versions') then continue; end if;
        v_cond := case c.attname
          when 'client_id' then 'client_id = any ((select ogevia.scope_clients())::uuid[])'
          when 'visit_id' then 'visit_id in (select id from ogevia.service_visits)'
          when 'original_visit_id' then 'original_visit_id in (select id from ogevia.service_visits)'
          when 'shift_id' then 'shift_id in (select id from ogevia.shifts)'
          when 'care_request_id' then 'care_request_id in (select id from ogevia.care_requests)'
          when 'series_id' then 'series_id in (select id from ogevia.shift_series)'
          when 'exception_id' then 'exception_id in (select id from ogevia.visit_exceptions)'
          when 'document_id' then case t.relname when 'client_document_versions' then 'document_id in (select id from ogevia.client_documents)' else 'document_id in (select id from ogevia.staff_documents)' end
          else 'caregiver_record_id = any ((select ogevia.scope_caregivers())::uuid[])' end;
        if t.relname in ('shifts', 'service_visits') and c.attname <> 'client_id' then continue; end if;
        v_parts := v_parts || (case when c.attnotnull then v_cond else format('(%I is null or %s)', c.attname, v_cond) end);
        v_strong := v_strong or c.attnotnull;
      end loop;
    end if;
    if cardinality(v_parts) = 0 then continue; end if;
    if not exists (select 1 from pg_attribute a where a.attrelid = t.oid and a.attname = 'organization_id' and not a.attisdropped) then
      raise notice '0171: % has no organization_id and gets no row scope (read through its parent)', t.relname; continue; end if;
    execute format('alter table ogevia.%I enable row level security', t.relname);
    execute format('alter table ogevia.%I force row level security', t.relname);
    execute format('create policy office_owner_all on ogevia.%I for all to ogevia_owner using (true) with check (true)', t.relname);
    execute format('create policy office_scope on ogevia.%I as restrictive for select to ogevia_owner using (not ogevia.scope_on() or organization_id = any ((select ogevia.scope_open_orgs())::uuid[]) or (%s))',
      t.relname, array_to_string(v_parts, ' and '));
  end loop;
end;
$scope$;

-- ---------------------------------------------------------------------------
-- Scheduler: read-only client and caregiver records inside their offices, only while limits apply to them
-- ---------------------------------------------------------------------------
create function ogevia.office_reader(p_org uuid) returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select ogevia.office_applies(p_org) and exists (select 1 from ogevia.organization_memberships m join ogevia.organizations o on o.id = m.organization_id
    where m.organization_id = p_org and m.user_id = ogevia.current_user_id() and m.status = 'active' and o.status = 'active' and coalesce(m.caregiver_office_role, m.role) = 'scheduler');
$$;

create or replace function ogevia.has_permission(p_organization_id uuid, p_permission text) returns boolean language sql stable set search_path = ogevia, pg_temp as $$
  select exists (
    select 1
    from ogevia.organization_memberships m
    join ogevia.role_permissions rp on rp.role in (m.role, m.caregiver_office_role)
    join ogevia.organizations o on o.id = m.organization_id
    where m.organization_id = p_organization_id
      and m.user_id = ogevia.current_user_id()
      and m.status = 'active'
      and o.status = 'active'
      and rp.permission_key = p_permission
  ) or (p_permission = 'clients.names.read' and ogevia.office_reader(p_organization_id));
$$;

do $ctx$
begin
  alter function ogevia_api.get_my_context() rename to unscoped_get_my_context;
  alter function ogevia_api.unscoped_get_my_context() set schema ogevia;
  revoke all on function ogevia.unscoped_get_my_context() from public, ogevia_app;
end;
$ctx$;
create function ogevia_api.get_my_context()
returns table (organization_id uuid, organization_slug text, organization_name text, organization_timezone text, role ogevia.system_role, permissions text[])
language sql stable security definer set search_path = ogevia, pg_temp as $$
  select c.organization_id, c.organization_slug, c.organization_name, c.organization_timezone, c.role,
         case when ogevia.office_reader(c.organization_id)
              then (select array_agg(distinct p order by p) from unnest(c.permissions || array['clients.names.read', 'caregivers.read']) p)
              else c.permissions end
    from ogevia.unscoped_get_my_context() c;
$$;
revoke all on function ogevia_api.get_my_context() from public;
grant execute on function ogevia_api.get_my_context() to ogevia_app;

-- ---------------------------------------------------------------------------
-- Wrap the existing functions
-- ---------------------------------------------------------------------------
-- The originals are renamed to ogevia.unscoped_<name>. EXECUTE is taken from the application role, so it cannot call them.

do $wrap$
declare v_stash text;
  -- Every overload of each name is wrapped. Checks come from argument names (p_client_id, p_shift_id, p_caregiver_record_id, p_office_id); list filters from the table below.
  v_names text[] := array[
    -- lists
    'list_clients','list_client_directory','list_client_offices','list_caregivers','list_caregivers_on_hold','list_caregiver_employment','list_onboarding_overview',
    'list_caregiver_service_approvals','list_shifts','list_offices','list_office_branding','list_cover_office_audiences','list_staff','list_people_facets',
    -- clients by id
    'list_client_authorizations','create_client','update_client','set_client_status','set_client_legal_name','create_client_authorization','set_client_office','set_person_offices',
    'set_client_service_county','get_client_service_location','set_client_service_location','set_client_service_zip','get_matching_zip',
    'list_client_service_addresses','list_service_location_history','list_service_locations','save_service_location','list_client_documents','get_client_readiness','set_client_preparation',
    'open_client_service_hold','list_client_audit','get_client_issue_history','list_family_access','client_closure_impact','close_client_service',
    'get_client_experience_requirements','set_client_experience_requirements','list_assignment_history','ensure_client_document',
    -- caregivers by id
    'create_caregiver','update_caregiver','set_caregiver_status','set_caregiver_employment_status','get_caregiver_employment','set_caregiver_contact','clear_caregiver_contact_email',
    'set_caregiver_service_counties','set_caregiver_color','set_caregiver_zip','get_caregiver_compliance','get_caregiver_readiness','approve_caregiver_for_work','get_onboarding','start_onboarding',
    'record_onboarding_item','get_caregiver_experience','review_caregiver_experience','get_caregiver_signin_summary','get_caregiver_email_status','list_cpr_tb_extensions',
    'set_caregiver_hire_date','set_caregiver_employment',
    -- shifts
    'create_shift','create_shift_series','reschedule_shift','assign_shift_caregiver','cancel_shift','record_shift_callout','schedule_makeup_shift','list_shift_coverage',
    'get_expected_locations','set_shift_location_override','notify_cover_shift',
    -- stored snapshots
    'list_coverage_reports'
  ];
  f record;
  v_args text[]; v_in int; v_call text; v_org text; v_checks text; v_body text; v_filter text; v_write boolean; v_i int; v_kind text; v_app boolean; v_name text; v_ident text; v_result text; v_full text;
begin
  foreach v_name in array v_names loop
    if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ogevia_api' and p.proname = v_name) then
      raise exception '0171: ogevia_api.% does not exist', v_name;
    end if;
  end loop;
  for f in select p.oid, p.proname, p.proargnames, p.pronargs, p.provolatile
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ogevia_api' and p.proname = any (v_names) order by p.proname, p.oid loop
    v_app := has_function_privilege('ogevia_app', f.oid, 'execute');
    v_ident := pg_get_function_identity_arguments(f.oid);
    -- list_coverage_reports keeps a shorter stash name, so 0128's own rollback (which counts objects by name) still comes out clean
    v_stash := case f.proname when 'list_coverage_reports' then 'unscoped_list_cov_snapshots' else 'unscoped_' || f.proname end;
    execute format('alter function ogevia_api.%I(%s) rename to %I', f.proname, v_ident, v_stash);
    execute format('alter function ogevia_api.%I(%s) set schema ogevia', v_stash, v_ident);
    execute format('revoke all on function ogevia.%I(%s) from public, ogevia_app', v_stash, v_ident);
    v_full := pg_get_function_arguments(f.oid);
    v_result := pg_get_function_result(f.oid);
    v_args := coalesce(f.proargnames[1:f.pronargs], '{}');
    v_in := f.pronargs;
    select coalesce(string_agg('$' || i, ', ' order by i), '') into v_call from generate_series(1, v_in) i;
    v_i := array_position(v_args, 'p_organization_id');
    if v_i is null then raise exception '0171: % has no p_organization_id', f.proname; end if;
    v_org := '$' || v_i;
    v_write := f.provolatile = 'v' and f.proname !~ '^(get_|list_)' and f.proname <> 'client_closure_impact';
    v_checks := '';
    for v_i in 1 .. v_in loop
      v_kind := case
        when v_args[v_i] = 'p_client_id' then 'client'
        when v_args[v_i] in ('p_shift_id', 'p_original_shift_id') then 'shift'
        when v_args[v_i] = 'p_caregiver_record_id' then 'caregiver'
        when v_args[v_i] = 'p_record_id' and f.proname = 'set_client_service_zip' then 'client'
        when v_args[v_i] = 'p_record_id' and f.proname = 'set_caregiver_zip' then 'caregiver'
        when v_args[v_i] = 'p_office_id' then 'office' end;
      if v_kind is null then continue; end if;
      -- choosing a caregiver FOR a client or shift needs sight of the caregiver, not the right to change their profile
      v_checks := v_checks || format(E'  perform ogevia.require_record(%s, %L, $%s, %L);\n', v_org, v_kind, v_i,
        v_write and not (v_kind = 'caregiver' and (v_args && array['p_client_id', 'p_shift_id', 'p_original_shift_id'])) and v_kind <> 'office');
    end loop;

    if f.proname = 'get_matching_zip' then   -- ($1 agency, $2 record, $3 'client' or 'caregiver')
      v_checks := E'  perform ogevia.require_record($1, $3, $2, false);\n';
    end if;

    v_filter := case f.proname
      when 'list_clients' then 'ogevia.record_listed($1, ''client'', x.client_id)'
      when 'list_client_directory' then 'ogevia.record_listed($1, ''client'', x.client_id)'
      when 'list_client_offices' then 'ogevia.record_listed($1, ''client'', x.client_id) and ogevia.office_granted($1, x.office_id, false)'
      when 'list_caregivers' then 'ogevia.record_listed($1, ''caregiver'', x.caregiver_record_id)'
      when 'list_caregiver_employment' then 'ogevia.record_listed($1, ''caregiver'', x.caregiver_record_id)'
      when 'list_onboarding_overview' then 'ogevia.record_listed($1, ''caregiver'', x.caregiver_record_id)'
      when 'list_caregiver_service_approvals' then 'ogevia.record_access($1, ''caregiver'', x.caregiver_record_id, false)'
      when 'list_shifts' then 'ogevia.record_listed($1, ''client'', x.client_id)'
      when 'list_offices' then 'ogevia.office_granted($1, x.office_id, false)'
      when 'list_office_branding' then 'ogevia.office_granted($1, x.office_id, false)'
      when 'list_cover_office_audiences' then 'ogevia.office_granted($1, x.office_id, false)'
      when 'list_staff' then '(x.caregiver_record_id is null or ogevia.record_listed($1, ''caregiver'', x.caregiver_record_id))'
    end;

    if f.proname = 'list_coverage_reports' then   -- a stored agency-wide snapshot: keep only the lines of readable shifts and recount
      v_body := $b$  if not ogevia.scope_on() then return query select * from ogevia.unscoped_list_cov_snapshots($1, $2); return; end if;
  return query select x.report_id, x.report_date, x.created_at, (count(e) filter (where e ->> 'severity' = 'blocking'))::integer, (count(e) filter (where e ->> 'severity' = 'warning'))::integer,
         (count(distinct e ->> 'shiftId'))::integer, coalesce(jsonb_agg(e) filter (where e is not null), '[]'::jsonb)
    from ogevia.unscoped_list_cov_snapshots($1, $2) x
    left join lateral jsonb_array_elements(x.rows) e on (e ->> 'shiftId')::uuid in (select s.id from ogevia.shifts s)
   group by x.report_id, x.report_date, x.created_at order by x.report_date desc;$b$;
    elsif f.proname = 'list_caregivers_on_hold' then
      v_body := format('  return (select array_agg(u) from unnest(ogevia.unscoped_%s(%s)) u where ogevia.record_listed($1, ''caregiver'', u));', f.proname, v_call);
      v_body := replace(v_body, 'return (select array_agg(u)', 'return (select case when ogevia.unscoped_list_caregivers_on_hold($1) is null then null else coalesce(array_agg(u), ''{}'') end');
    elsif f.proname = 'list_people_facets' then
      -- never narrowed by the selector: the person screens read a whole office set from this and write it back
      v_body := $b$  v := ogevia.unscoped_list_people_facets($1);
  if not ogevia.office_applies($1) then return v; end if;
  return jsonb_build_object(
    'clientOffices', coalesce((select jsonb_agg(e) from jsonb_array_elements(v -> 'clientOffices') e where ogevia.record_access($1, 'client', (e ->> 'clientId')::uuid, false) and ogevia.office_granted($1, (e ->> 'officeId')::uuid, false)), '[]'::jsonb),
    'caregiverOffices', coalesce((select jsonb_agg(e) from jsonb_array_elements(v -> 'caregiverOffices') e where ogevia.record_access($1, 'caregiver', (e ->> 'caregiverRecordId')::uuid, false) and ogevia.office_granted($1, (e ->> 'officeId')::uuid, false)), '[]'::jsonb),
    'clientCounties', coalesce((select jsonb_agg(e) from jsonb_array_elements(v -> 'clientCounties') e where ogevia.record_access($1, 'client', (e ->> 'clientId')::uuid, false)), '[]'::jsonb),
    'caregiverCounties', coalesce((select jsonb_agg(e) from jsonb_array_elements(v -> 'caregiverCounties') e where ogevia.record_access($1, 'caregiver', (e ->> 'caregiverRecordId')::uuid, false)), '[]'::jsonb),
    'caregiverColors', coalesce((select jsonb_agg(e) from jsonb_array_elements(v -> 'caregiverColors') e where ogevia.record_access($1, 'caregiver', (e ->> 'caregiverRecordId')::uuid, false)), '[]'::jsonb));$b$;
    elsif f.proname = 'set_person_offices' then
      -- $2 type, $3 record, $4 primary, $5 other offices. A limited person changes only offices they can edit; offices they cannot are kept as they are.
      v_body := $b$  if not ogevia.office_applies($1) then return ogevia.unscoped_set_person_offices($1, $2, $3, $4, $5); end if;
  perform ogevia.require_record($1, $2, $3, true);
  select array_agg(a.office_id) filter (where not ogevia.office_granted($1, a.office_id, true)), (array_agg(a.office_id) filter (where a.is_primary))[1], array_agg(a.office_id)
    into v_kept, v_primary, v_now
    from ogevia.office_assignments a where a.organization_id = $1 and (case when $2 = 'client' then a.client_id else a.caregiver_record_id end) = $3;
  if exists (select 1 from unnest(coalesce($5, '{}') || array[$4]) x where x is not null and not (x = any (coalesce(v_now, '{}'))) and not ogevia.office_granted($1, x, true)) then
    raise exception 'Office not found' using errcode = 'OGN04';
  end if;
  if v_primary = any (v_kept) and $4 is distinct from v_primary and $4 is not null then raise exception 'The primary office belongs to an office you cannot change' using errcode = 'OGA03'; end if;
  return ogevia.unscoped_set_person_offices($1, $2, $3, case when v_primary = any (v_kept) then v_primary else $4 end,
           array(select distinct x from unnest(coalesce($5, '{}') || coalesce(v_kept, '{}')) x where x is not null));$b$;
    elsif f.proname = 'list_assignment_history' then
      v_body := '  perform ogevia.require_record($1, $2, $3, false);
  if not (ogevia.office_all($1, false)) then raise exception ''This history is available only to people with every office'' using errcode = ''OGA03''; end if;
' || format('  return query select * from ogevia.unscoped_%s(%s);', f.proname, v_call);
    elsif f.proname in ('create_client', 'create_caregiver') then
      v_kind := case f.proname when 'create_client' then 'client' else 'caregiver' end;
      v_body := format($b$  if not ogevia.office_applies($1) then return query select * from ogevia.unscoped_%1$s(%2$s); return; end if;
  v_office := ogevia.office_for_new_record($1);
  for r in select * from ogevia.unscoped_%1$s(%2$s) loop
    if v_office is not null and not exists (select 1 from ogevia.office_assignments a where a.%4$I = r.%3$I) then
      insert into ogevia.office_assignments (organization_id, %4$I, office_id, is_primary, assigned_by) values ($1, r.%3$I, v_office, true, ogevia.current_user_id());
      %5$s
    end if;
    perform ogevia.require_record($1, %6$L, r.%3$I, true);   -- a replayed key never hands back a record from another office
    %7$I := r.%3$I; %8$I := r.%9$I; return next;
  end loop;$b$, f.proname, v_call,
        v_kind || case v_kind when 'client' then '_id' else '_record_id' end,
        case v_kind when 'client' then 'client_id' else 'caregiver_record_id' end,
        case v_kind when 'client' then 'update ogevia.clients set responsible_office_id = v_office where id = r.client_id;' else '' end,
        v_kind, case v_kind when 'client' then 'client_id' else 'caregiver_record_id' end, v_kind || '_code', v_kind || '_code');
    elsif v_filter is not null then
      v_body := format('  return query select x.* from ogevia.unscoped_%s(%s) x where %s;', f.proname, v_call, v_filter);
    elsif v_result like 'TABLE(%' or v_result like 'SETOF %' then
      v_body := format('  return query select * from ogevia.unscoped_%s(%s);', f.proname, v_call);
    elsif v_result = 'void' then
      v_body := format('  perform ogevia.unscoped_%s(%s);', f.proname, v_call);
    else
      v_body := format('  return ogevia.unscoped_%s(%s);', f.proname, v_call);
    end if;

    execute format(E'create function ogevia_api.%I(%s) returns %s language plpgsql %s security definer set search_path = ogevia, pg_temp as %L',
      f.proname, v_full, v_result, case f.provolatile when 'i' then 'immutable' when 's' then 'stable' else 'volatile' end,
      E'#variable_conflict use_column\n'
      || case f.proname when 'list_people_facets' then E'declare v jsonb;\n'
                        when 'set_person_offices' then E'declare v_kept uuid[]; v_primary uuid; v_now uuid[];\n'
                        when 'create_client' then E'declare r record; v_office uuid;\n'
                        when 'create_caregiver' then E'declare r record; v_office uuid;\n' else '' end
      || E'begin\n' || case when f.proname in ('set_person_offices', 'list_assignment_history') then '' else v_checks end || v_body || E'\nend;');
    execute format('revoke all on function ogevia_api.%I(%s) from public', f.proname, v_ident);
    if v_app then execute format('grant execute on function ogevia_api.%I(%s) to ogevia_app', f.proname, v_ident); end if;
  end loop;
end;
$wrap$;

revoke all on function ogevia.office_applies(uuid) from public;
revoke all on function ogevia.office_all(uuid, boolean) from public;
revoke all on function ogevia.office_granted(uuid, uuid, boolean) from public;
revoke all on function ogevia.record_office_ids(uuid, text, uuid) from public;
revoke all on function ogevia.record_access(uuid, text, uuid, boolean) from public;
revoke all on function ogevia.selected_office() from public;
revoke all on function ogevia.record_listed(uuid, text, uuid) from public;
revoke all on function ogevia.require_record(uuid, text, uuid, boolean) from public;
revoke all on function ogevia.office_access_role(uuid) from public;
revoke all on function ogevia.office_for_new_record(uuid) from public;
revoke all on function ogevia_api.office_route_gate(boolean) from public;
revoke all on function ogevia_api.office_record_gate(text, uuid, boolean) from public;
revoke all on function ogevia_api.office_select(uuid) from public;
revoke all on function ogevia_api.office_own_work(text, uuid) from public;
revoke all on function ogevia_api.set_office_access(uuid, uuid, uuid, text) from public;
revoke all on function ogevia_api.set_office_access_enforcement(uuid, boolean) from public;
revoke all on function ogevia_api.get_office_access(uuid) from public;
revoke all on function ogevia_api.list_office_access_history(uuid, uuid) from public;
grant execute on function ogevia_api.office_route_gate(boolean) to ogevia_app;
grant execute on function ogevia_api.office_record_gate(text, uuid, boolean) to ogevia_app;
grant execute on function ogevia_api.office_select(uuid) to ogevia_app;
grant execute on function ogevia_api.office_own_work(text, uuid) to ogevia_app;
grant execute on function ogevia_api.set_office_access(uuid, uuid, uuid, text) to ogevia_app;
grant execute on function ogevia_api.set_office_access_enforcement(uuid, boolean) to ogevia_app;
grant execute on function ogevia_api.get_office_access(uuid) to ogevia_app;
grant execute on function ogevia_api.list_office_access_history(uuid, uuid) to ogevia_app;
revoke all on function ogevia.scope_on() from public;
revoke all on function ogevia.scope_open_orgs() from public;
revoke all on function ogevia.scope_offices() from public;
revoke all on function ogevia.scope_clients() from public;
revoke all on function ogevia.scope_caregivers() from public;
revoke all on function ogevia.office_reader(uuid) from public;
revoke all on function ogevia_api.office_begin_read(uuid) from public;
grant execute on function ogevia_api.office_begin_read(uuid) to ogevia_app;
