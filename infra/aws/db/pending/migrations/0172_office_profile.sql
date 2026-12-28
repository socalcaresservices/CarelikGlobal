-- 0172 (PENDING: infra/aws/db/pending) | CLASS: ADDITIVE (three tables, functions). Not applied to any shared database. Depends on 0110/0111 (offices) and 0170 (document receipts).
-- January cleanup screens C1, C3, S4, S5 (owner requirements 2026-12-28):
--   * Travel: an agency starting radius (40 miles until the agency changes it) and, per caregiver, an optional radius and travel coverage. PREFERENCES ONLY: no matching, scheduling or
--     eligibility rule reads them.
--   * Main office: which office the agency marks as its main one. A marker only.
--   * Services per office: the offices where a service is offered (no rows = all offices). Information only: it approves nobody and blocks nothing.
--   * Two reads: stable service color positions, and who recorded a CPR/TB "received" (0170) and when.
-- No existing table, function or permission is changed. Rollback: pending/rollback/0172_office_profile.down.sql

create table ogevia.agency_office_settings (
  organization_id uuid primary key references ogevia.organizations(id),
  default_travel_radius_miles integer not null default 40 check (default_travel_radius_miles between 0 and 200),
  main_office_id uuid,
  updated_by uuid not null references ogevia.app_users(id),
  updated_at timestamptz not null default now(),
  foreign key (main_office_id, organization_id) references ogevia.offices (id, organization_id)
);
create table ogevia.caregiver_travel_preferences (
  caregiver_record_id uuid primary key,
  organization_id uuid not null references ogevia.organizations(id),
  radius_miles integer check (radius_miles between 0 and 200),
  coverage text check (coverage in ('approved_areas', 'preferred_counties')),
  updated_by uuid not null references ogevia.app_users(id),
  updated_at timestamptz not null default now(),
  foreign key (caregiver_record_id, organization_id) references ogevia.caregiver_records (id, organization_id)
);
create table ogevia.service_office_offerings (
  organization_id uuid not null references ogevia.organizations(id),
  service_id uuid not null references ogevia.services(id),
  office_id uuid not null,
  set_by uuid not null references ogevia.app_users(id),
  set_at timestamptz not null default now(),
  primary key (service_id, office_id),
  foreign key (office_id, organization_id) references ogevia.offices (id, organization_id)
);
alter table ogevia.agency_office_settings enable row level security;
alter table ogevia.caregiver_travel_preferences enable row level security;
alter table ogevia.service_office_offerings enable row level security;
revoke all on ogevia.agency_office_settings, ogevia.caregiver_travel_preferences, ogevia.service_office_offerings from public;
create policy readonly_select on ogevia.agency_office_settings for select to ogevia_readonly using (true);
create policy readonly_select on ogevia.caregiver_travel_preferences for select to ogevia_readonly using (true);
create policy readonly_select on ogevia.service_office_offerings for select to ogevia_readonly using (true);
grant select on ogevia.agency_office_settings, ogevia.caregiver_travel_preferences, ogevia.service_office_offerings to ogevia_readonly;

-- 0171 scopes the tables that exist when it runs; this later table carries a caregiver, so it takes the same two policies here.
do $scope$
begin
  if to_regprocedure('ogevia.scope_on()') is null then return; end if;
  alter table ogevia.caregiver_travel_preferences force row level security;
  create policy office_owner_all on ogevia.caregiver_travel_preferences for all to ogevia_owner using (true) with check (true);
  create policy office_scope on ogevia.caregiver_travel_preferences as restrictive for select to ogevia_owner
    using (not ogevia.scope_on() or organization_id = any ((select ogevia.scope_open_orgs())::uuid[]) or (caregiver_record_id = any ((select ogevia.scope_caregivers())::uuid[])));
end;
$scope$;

create function ogevia_api.get_office_profile(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_s ogevia.agency_office_settings%rowtype;
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not (ogevia.has_permission(p_organization_id, 'authorizations.read') or ogevia.has_permission(p_organization_id, 'caregivers.manage')
          or ogevia.has_permission(p_organization_id, 'visits.manage') or ogevia.has_permission(p_organization_id, 'organization.update')) then
    raise exception 'Not allowed' using errcode = 'OGA03';
  end if;
  select * into v_s from ogevia.agency_office_settings s where s.organization_id = p_organization_id;
  return jsonb_build_object(
    'defaultTravelRadiusMiles', coalesce(v_s.default_travel_radius_miles, 40),
    'mainOfficeId', v_s.main_office_id,
    'services', coalesce((
      select jsonb_agg(jsonb_build_object('serviceId', x.id, 'colorIndex', x.n,
               'officeIds', coalesce((select jsonb_agg(o.office_id order by o.office_id) from ogevia.service_office_offerings o where o.service_id = x.id), '[]'::jsonb)) order by x.n)
        from (select s.id, row_number() over (order by s.created_at, s.id) - 1 as n from ogevia.services s where s.organization_id = p_organization_id) x), '[]'::jsonb));
end;
$$;

-- A null argument leaves that setting as it is; p_clear_main_office removes the marker.
create function ogevia_api.set_office_settings(p_organization_id uuid, p_default_travel_radius_miles integer, p_main_office_id uuid, p_clear_main_office boolean default false)
returns text language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); v_old ogevia.agency_office_settings%rowtype; v_radius integer; v_main uuid;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'organization.update') then raise exception 'Only the agency Administrator can change office settings' using errcode = 'OGA03'; end if;
  select * into v_old from ogevia.agency_office_settings s where s.organization_id = p_organization_id for update;
  v_radius := coalesce(p_default_travel_radius_miles, v_old.default_travel_radius_miles, 40);
  if v_radius not between 0 and 200 then raise exception 'Enter a travel radius from 0 to 200 miles' using errcode = 'OGV22'; end if;
  if p_main_office_id is not null and not exists (select 1 from ogevia.offices o where o.id = p_main_office_id and o.organization_id = p_organization_id and o.is_active) then
    raise exception 'Choose an active office' using errcode = 'OGV22';
  end if;
  v_main := case when p_clear_main_office then null else coalesce(p_main_office_id, v_old.main_office_id) end;
  insert into ogevia.agency_office_settings (organization_id, default_travel_radius_miles, main_office_id, updated_by) values (p_organization_id, v_radius, v_main, v_actor)
  on conflict (organization_id) do update set default_travel_radius_miles = excluded.default_travel_radius_miles, main_office_id = excluded.main_office_id, updated_by = v_actor, updated_at = now();
  perform ogevia.write_audit(p_organization_id, 'agency.office_settings_set', 'organizations', p_organization_id,
    jsonb_build_object('default_travel_radius_miles', v_old.default_travel_radius_miles, 'main_office_id', v_old.main_office_id),
    jsonb_build_object('default_travel_radius_miles', v_radius, 'main_office_id', v_main), null);
  return 'set';
end;
$$;

create function ogevia_api.set_service_offices(p_organization_id uuid, p_service_id uuid, p_office_ids uuid[])
returns text language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); v_old uuid[]; v_new uuid[] := array(select distinct x from unnest(coalesce(p_office_ids, '{}')) x where x is not null order by 1);
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'services.manage') then raise exception 'Only the agency Administrator can change services' using errcode = 'OGA03'; end if;
  perform 1 from ogevia.services s where s.id = p_service_id and s.organization_id = p_organization_id for update;
  if not found then raise exception 'Service not found' using errcode = 'OGN04'; end if;
  if exists (select 1 from unnest(v_new) x where not exists (select 1 from ogevia.offices o where o.id = x and o.organization_id = p_organization_id)) then
    raise exception 'Office not found' using errcode = 'OGN04';
  end if;
  select coalesce(array_agg(office_id order by office_id), '{}') into v_old from ogevia.service_office_offerings where service_id = p_service_id;
  if v_old = v_new then return 'unchanged'; end if;
  delete from ogevia.service_office_offerings where service_id = p_service_id;
  insert into ogevia.service_office_offerings (organization_id, service_id, office_id, set_by) select p_organization_id, p_service_id, x, v_actor from unnest(v_new) x;
  perform ogevia.write_audit(p_organization_id, 'service.offices_set', 'services', p_service_id, jsonb_build_object('offices', to_jsonb(v_old)), jsonb_build_object('offices', to_jsonb(v_new)), null);
  return 'set';
end;
$$;

create function ogevia_api.get_caregiver_travel_preference(p_organization_id uuid, p_caregiver_record_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not (ogevia.has_permission(p_organization_id, 'caregivers.manage') or ogevia.has_permission(p_organization_id, 'visits.manage')) then raise exception 'Not allowed' using errcode = 'OGA03'; end if;
  perform 1 from ogevia.caregiver_records r where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null;
  if not found then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  return jsonb_build_object(
    'radiusMiles', (select t.radius_miles from ogevia.caregiver_travel_preferences t where t.caregiver_record_id = p_caregiver_record_id),
    'coverage', (select t.coverage from ogevia.caregiver_travel_preferences t where t.caregiver_record_id = p_caregiver_record_id),
    'agencyDefaultRadiusMiles', coalesce((select s.default_travel_radius_miles from ogevia.agency_office_settings s where s.organization_id = p_organization_id), 40));
end;
$$;

-- A null value means "not set for this caregiver": the agency's starting radius, and travel within approved areas, apply.
create function ogevia_api.set_caregiver_travel_preference(p_organization_id uuid, p_caregiver_record_id uuid, p_radius_miles integer, p_coverage text)
returns text language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); v_old ogevia.caregiver_travel_preferences%rowtype;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'caregivers.manage') then raise exception 'You do not have permission to manage caregivers' using errcode = 'OGA03'; end if;
  perform 1 from ogevia.caregiver_records r where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null for update;
  if not found then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  if p_radius_miles is not null and p_radius_miles not between 0 and 200 then raise exception 'Enter a travel radius from 0 to 200 miles' using errcode = 'OGV22'; end if;
  if p_coverage is not null and p_coverage not in ('approved_areas', 'preferred_counties') then raise exception 'Choose a travel coverage' using errcode = 'OGV22'; end if;
  select * into v_old from ogevia.caregiver_travel_preferences t where t.caregiver_record_id = p_caregiver_record_id;
  if v_old.radius_miles is not distinct from p_radius_miles and v_old.coverage is not distinct from p_coverage then return 'unchanged'; end if;
  insert into ogevia.caregiver_travel_preferences (caregiver_record_id, organization_id, radius_miles, coverage, updated_by) values (p_caregiver_record_id, p_organization_id, p_radius_miles, p_coverage, v_actor)
  on conflict (caregiver_record_id) do update set radius_miles = excluded.radius_miles, coverage = excluded.coverage, updated_by = v_actor, updated_at = now();
  perform ogevia.write_audit(p_organization_id, 'caregiver.travel_preference_set', 'caregiver_records', p_caregiver_record_id,
    jsonb_build_object('radius_miles', v_old.radius_miles, 'coverage', v_old.coverage), jsonb_build_object('radius_miles', p_radius_miles, 'coverage', p_coverage), null);
  return 'set';
end;
$$;

-- The newest "received" record per requirement (0170), so Readiness can say who recorded it and when.
create function ogevia_api.list_cpr_tb_receipts(p_organization_id uuid, p_caregiver_record_id uuid)
returns table (requirement text, received_at timestamptz, received_by_name text)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.compliance_read_guard(p_organization_id);
  return query select distinct on (r.requirement) r.requirement::text, r.received_at, u.display_name::text
    from ogevia.caregiver_document_receipts r join ogevia.app_users u on u.id = r.received_by
   where r.organization_id = p_organization_id and r.caregiver_record_id = p_caregiver_record_id
   order by r.requirement, r.received_at desc;
end;
$$;

revoke all on function ogevia_api.get_office_profile(uuid) from public;
revoke all on function ogevia_api.set_office_settings(uuid, integer, uuid, boolean) from public;
revoke all on function ogevia_api.set_service_offices(uuid, uuid, uuid[]) from public;
revoke all on function ogevia_api.get_caregiver_travel_preference(uuid, uuid) from public;
revoke all on function ogevia_api.set_caregiver_travel_preference(uuid, uuid, integer, text) from public;
revoke all on function ogevia_api.list_cpr_tb_receipts(uuid, uuid) from public;
grant execute on function ogevia_api.get_office_profile(uuid) to ogevia_app;
grant execute on function ogevia_api.set_office_settings(uuid, integer, uuid, boolean) to ogevia_app;
grant execute on function ogevia_api.set_service_offices(uuid, uuid, uuid[]) to ogevia_app;
grant execute on function ogevia_api.get_caregiver_travel_preference(uuid, uuid) to ogevia_app;
grant execute on function ogevia_api.set_caregiver_travel_preference(uuid, uuid, integer, text) to ogevia_app;
grant execute on function ogevia_api.list_cpr_tb_receipts(uuid, uuid) to ogevia_app;
