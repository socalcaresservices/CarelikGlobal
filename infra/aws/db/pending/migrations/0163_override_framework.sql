-- 0163: operational override framework, delegation, agency work-hour policy, and configurable worker requirements (Owner directive 2026-12-24; OPERATIONAL_OVERRIDE_REVIEW.md section 4).
-- ONE decision record for operational overrides, reusing the existing permission, approval and audit model. NOTHING here establishes payer authorization, a reservation, billing eligibility or a billing
-- class, and nothing changes an original EVV/visit row. Legally required worker clearance (and anything the agency marks "required by law") is never overridable by this framework.
-- Needs 0162 (care continuity). Rollback: pending/rollback/0163_override_framework.down.sql.

insert into ogevia.permissions (key, description) values ('overrides.manage', 'Configure operational override delegation, the agency work-hour policy and worker requirement rules');
insert into ogevia.role_permissions (role, permission_key) values ('organization_owner', 'overrides.manage');

-- Who may decide which override family. The Owner always may; the Owner can delegate a family to a role for this agency only.
create table ogevia.override_delegations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  family text not null check (family in ('schedule', 'hours', 'authorization_shortfall', 'client_requirement', 'concurrent_care', 'worker_documentation')),
  role ogevia.system_role not null check (role in ('organization_admin', 'manager', 'scheduler', 'coordinator')),
  granted_by uuid not null references ogevia.app_users(id),
  granted_at timestamptz not null default now(),
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  revoked_at timestamptz, revoked_by uuid references ogevia.app_users(id));
create unique index override_delegations_active_ix on ogevia.override_delegations (organization_id, family, role) where revoked_at is null;
alter table ogevia.override_delegations enable row level security;
revoke all on ogevia.override_delegations from public;
create function ogevia.override_delegations_guard() returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'Delegations are never deleted' using errcode = 'OGC09'; end if;
  if (new.id, new.organization_id, new.family, new.role, new.granted_by, new.granted_at, new.reason) is distinct from (old.id, old.organization_id, old.family, old.role, old.granted_by, old.granted_at, old.reason) or old.revoked_at is not null then
    raise exception 'Only a revocation can change a delegation' using errcode = 'OGC09';
  end if;
  return new;
end $$;
create trigger override_delegations_guard before update or delete on ogevia.override_delegations for each row execute function ogevia.override_delegations_guard();

create function ogevia.can_override(p_organization_id uuid, p_family text) returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select ogevia.has_permission(p_organization_id, 'overrides.manage')
      or exists (select 1 from ogevia.organization_memberships m join ogevia.override_delegations d
                   on d.organization_id = m.organization_id and d.family = p_family and d.revoked_at is null and d.role in (m.role, m.caregiver_office_role)
                  where m.organization_id = p_organization_id and m.user_id = ogevia.current_user_id() and m.status = 'active');
$$;
revoke all on function ogevia.can_override(uuid, text) from public;

-- The decision record: append-only. A decision names the issue it lifts, for one subject, and keeps the warning as it was shown.
create table ogevia.operational_override_decisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  family text not null check (family in ('schedule', 'hours', 'authorization_shortfall', 'client_requirement', 'concurrent_care', 'worker_documentation')),
  issue_key text not null check (issue_key ~ '^[a-z0-9_:.-]{2,80}$'),
  subject_type text not null check (subject_type in ('shift', 'client_service', 'caregiver', 'visit', 'care_request', 'series')),
  subject_id uuid not null,
  original_warning jsonb not null,
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  decided_by uuid not null references ogevia.app_users(id),
  decided_at timestamptz not null default now(),
  effective_until timestamptz,
  idempotency_key uuid not null,
  revoked_at timestamptz, revoked_by uuid references ogevia.app_users(id), revoke_reason text,
  unique (organization_id, idempotency_key));
create index operational_override_decisions_subject_ix on ogevia.operational_override_decisions (organization_id, subject_type, subject_id) where revoked_at is null;
alter table ogevia.operational_override_decisions enable row level security;
revoke all on ogevia.operational_override_decisions from public;
create function ogevia.operational_override_decisions_guard() returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'Override decisions are never deleted' using errcode = 'OGC09'; end if;
  if (new.id, new.organization_id, new.family, new.issue_key, new.subject_type, new.subject_id, new.original_warning, new.reason, new.decided_by, new.decided_at, new.effective_until, new.idempotency_key)
     is distinct from (old.id, old.organization_id, old.family, old.issue_key, old.subject_type, old.subject_id, old.original_warning, old.reason, old.decided_by, old.decided_at, old.effective_until, old.idempotency_key)
     or old.revoked_at is not null then
    raise exception 'Only a revocation can change an override decision' using errcode = 'OGC09';
  end if;
  return new;
end $$;
create trigger operational_override_decisions_guard before update or delete on ogevia.operational_override_decisions for each row execute function ogevia.operational_override_decisions_guard();

-- Read by triggers and functions (0164). True only for an unrevoked, unexpired decision for exactly this issue and subject.
create function ogevia.override_active(p_organization_id uuid, p_family text, p_issue_key text, p_subject_type text, p_subject_id uuid) returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select exists (select 1 from ogevia.operational_override_decisions d where d.organization_id = p_organization_id and d.family = p_family and d.issue_key = p_issue_key
                  and d.subject_type = p_subject_type and d.subject_id = p_subject_id and d.revoked_at is null and (d.effective_until is null or d.effective_until > now()));
$$;
revoke all on function ogevia.override_active(uuid, text, text, text, uuid) from public;

create function ogevia_api.record_operational_override(p_organization_id uuid, p_family text, p_issue_key text, p_subject_type text, p_subject_id uuid, p_original_warning jsonb, p_reason text, p_effective_until timestamptz, p_idempotency_key uuid)
returns uuid language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); v_prior jsonb; v_id uuid; v_fp text;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if p_family is null or p_family not in ('schedule', 'hours', 'authorization_shortfall', 'client_requirement', 'concurrent_care', 'worker_documentation') then raise exception 'Choose a decision area' using errcode = 'OGV22'; end if;
  if p_family is null or not ogevia.can_override(p_organization_id, p_family) then raise exception 'You do not have permission to make this decision' using errcode = 'OGA03'; end if;
  if p_idempotency_key is null then raise exception 'A retry key is required' using errcode = 'OGV22'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 or length(btrim(p_reason)) > 1000 then raise exception 'Enter the reason for this decision' using errcode = 'OGV22'; end if;
  if p_original_warning is null or jsonb_typeof(p_original_warning) <> 'object' or p_original_warning = '{}'::jsonb then raise exception 'The warning being decided must be recorded' using errcode = 'OGV22'; end if;
  if p_effective_until is not null and p_effective_until <= now() then raise exception 'The decision must end in the future' using errcode = 'OGV22'; end if;
  if p_family = 'worker_documentation' and p_issue_key like 'legal:%' then raise exception 'Legally required clearance cannot be overridden' using errcode = 'OGR30'; end if;
  v_fp := concat_ws('|', p_organization_id, p_family, p_issue_key, p_subject_type, p_subject_id);
  v_prior := ogevia.idempotency_begin('record_operational_override', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then return (v_prior ->> 'id')::uuid; end if;
  insert into ogevia.operational_override_decisions (organization_id, family, issue_key, subject_type, subject_id, original_warning, reason, decided_by, effective_until, idempotency_key)
    values (p_organization_id, p_family, p_issue_key, p_subject_type, p_subject_id, p_original_warning, btrim(p_reason), v_actor, p_effective_until, p_idempotency_key) returning id into v_id;
  perform ogevia.write_audit(p_organization_id, 'override.decided', 'operational_override_decisions', v_id, null, jsonb_build_object('family', p_family, 'issue', p_issue_key, 'subject_type', p_subject_type, 'subject_id', p_subject_id), btrim(p_reason));
  perform ogevia.idempotency_finish('record_operational_override', p_idempotency_key, p_organization_id, v_fp, jsonb_build_object('id', v_id));
  return v_id;
end $$;

create function ogevia_api.revoke_operational_override(p_decision_id uuid, p_reason text) returns void language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare d ogevia.operational_override_decisions%rowtype;
begin
  perform ogevia.require_actor();
  select * into d from ogevia.operational_override_decisions x where x.id = p_decision_id for update;
  if d.id is null or not ogevia.is_active_member(d.organization_id) then raise exception 'Decision not found' using errcode = 'OGN04'; end if;
  if not ogevia.can_override(d.organization_id, d.family) then raise exception 'You do not have permission to change this decision' using errcode = 'OGA03'; end if;
  if d.revoked_at is not null then return; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 or length(btrim(p_reason)) > 1000 then raise exception 'Enter the reason' using errcode = 'OGV22'; end if;
  update ogevia.operational_override_decisions set revoked_at = now(), revoked_by = ogevia.current_user_id(), revoke_reason = btrim(p_reason) where id = d.id;
  perform ogevia.write_audit(d.organization_id, 'override.revoked', 'operational_override_decisions', d.id, null, jsonb_build_object('family', d.family, 'issue', d.issue_key), btrim(p_reason));
end $$;

create function ogevia_api.list_operational_overrides(p_organization_id uuid, p_subject_type text, p_subject_id uuid)
returns table (id uuid, family text, issue_key text, original_warning jsonb, reason text, decided_by uuid, decided_at timestamptz, effective_until timestamptz, revoked_at timestamptz)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not (ogevia.has_permission(p_organization_id, 'visits.manage') or ogevia.has_permission(p_organization_id, 'shifts.update') or ogevia.has_permission(p_organization_id, 'overrides.manage')
          or exists (select 1 from ogevia.override_delegations x where x.organization_id = p_organization_id and x.revoked_at is null and ogevia.can_override(p_organization_id, x.family))) then
    raise exception 'You do not have permission to see these decisions' using errcode = 'OGA03';
  end if;
  return query select d.id, d.family, d.issue_key, d.original_warning, d.reason, d.decided_by, d.decided_at, d.effective_until, d.revoked_at
                 from ogevia.operational_override_decisions d where d.organization_id = p_organization_id and d.subject_type = p_subject_type and d.subject_id = p_subject_id order by d.decided_at desc limit 100;
end $$;

create function ogevia_api.my_override_families(p_organization_id uuid) returns text[] language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  return coalesce((select array_agg(f order by f) from unnest(array['schedule','hours','authorization_shortfall','client_requirement','concurrent_care','worker_documentation']) f where ogevia.can_override(p_organization_id, f)), '{}');
end $$;

create function ogevia_api.set_override_delegation(p_organization_id uuid, p_family text, p_role text, p_enabled boolean, p_reason text) returns void language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor();
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'overrides.manage') then raise exception 'Only the Owner can delegate override decisions' using errcode = 'OGA03'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 or length(btrim(p_reason)) > 1000 then raise exception 'Enter the reason' using errcode = 'OGV22'; end if;
  if p_family is null or p_family not in ('schedule', 'hours', 'authorization_shortfall', 'client_requirement', 'concurrent_care', 'worker_documentation') then raise exception 'Choose a decision area' using errcode = 'OGV22'; end if;
  if p_role is null or p_role not in ('organization_admin', 'manager', 'scheduler', 'coordinator') then raise exception 'Choose a role' using errcode = 'OGV22'; end if;
  if p_enabled then
    insert into ogevia.override_delegations (organization_id, family, role, granted_by, reason) values (p_organization_id, p_family, p_role::ogevia.system_role, v_actor, btrim(p_reason)) on conflict do nothing;
  else
    update ogevia.override_delegations set revoked_at = now(), revoked_by = v_actor where organization_id = p_organization_id and family = p_family and role = p_role::ogevia.system_role and revoked_at is null;
  end if;
  perform ogevia.write_audit(p_organization_id, case when p_enabled then 'override.delegated' else 'override.delegation_removed' end, 'override_delegations', p_organization_id, null, jsonb_build_object('family', p_family, 'role', p_role), btrim(p_reason));
end $$;

create function ogevia_api.list_override_delegations(p_organization_id uuid) returns table (family text, role text, granted_at timestamptz, reason text) language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'overrides.manage') then raise exception 'You do not have permission to see delegations' using errcode = 'OGA03'; end if;
  return query select d.family, d.role::text, d.granted_at, d.reason from ogevia.override_delegations d where d.organization_id = p_organization_id and d.revoked_at is null order by d.family, d.role;
end $$;

-- Agency work-hour policy: configurable per agency (mode off/warn/block, daily and weekly limits). Replaces the slug-keyed SoCal table; SoCal's 8 h / 40 h are carried over as DATA, unchanged. Versions are append-only.
create table ogevia.organization_work_hour_policies (
  organization_id uuid not null references ogevia.organizations(id),
  version integer not null check (version >= 1),
  mode text not null check (mode in ('off', 'warn', 'block')),
  max_daily_minutes integer not null check (max_daily_minutes between 60 and 1440),
  max_weekly_minutes integer not null check (max_weekly_minutes between 60 and 10080),
  effective_from timestamptz not null default now(),
  basis text not null check (length(btrim(basis)) between 10 and 1000),
  set_by uuid references ogevia.app_users(id),
  recorded_at timestamptz not null default now(),
  primary key (organization_id, version),
  check (max_weekly_minutes >= max_daily_minutes));
create trigger organization_work_hour_policies_no_update before update on ogevia.organization_work_hour_policies for each row execute function ogevia.forbid_update();
create trigger organization_work_hour_policies_no_delete before delete on ogevia.organization_work_hour_policies for each row execute function ogevia.forbid_delete();
alter table ogevia.organization_work_hour_policies enable row level security;
revoke all on ogevia.organization_work_hour_policies from public;
insert into ogevia.organization_work_hour_policies (organization_id, version, mode, max_daily_minutes, max_weekly_minutes, effective_from, basis)
  select o.id, p.version, 'block', p.max_daily_minutes, p.max_weekly_minutes, p.effective_from, p.basis from ogevia.agency_work_hour_policies p join ogevia.organizations o on o.slug = p.organization_slug;

create function ogevia.work_hour_policy_mode(p_organization_id uuid) returns text language sql stable set search_path = ogevia, pg_temp as $$
  select coalesce((select p.mode from ogevia.organization_work_hour_policies p where p.organization_id = p_organization_id and p.effective_from <= now() order by p.version desc limit 1), 'block');
$$;
revoke all on function ogevia.work_hour_policy_mode(uuid) from public;

create function ogevia_api.set_work_hour_policy(p_organization_id uuid, p_mode text, p_daily integer, p_weekly integer, p_basis text) returns integer language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); v_ver integer;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'overrides.manage') then raise exception 'Only the Owner can change the work-hour policy' using errcode = 'OGA03'; end if;
  if p_mode is null or p_mode not in ('off', 'warn', 'block') then raise exception 'Choose Off, Warn or Block' using errcode = 'OGV22'; end if;
  if p_daily is null or p_weekly is null or p_daily not between 60 and 1440 or p_weekly not between 60 and 10080 or p_weekly < p_daily then raise exception 'Enter valid daily and weekly limits in minutes' using errcode = 'OGV22'; end if;
  if p_basis is null or length(btrim(p_basis)) < 10 or length(btrim(p_basis)) > 1000 then raise exception 'Enter the reason for this policy (at least 10 characters)' using errcode = 'OGV22'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ogevia.hourpolicy:' || p_organization_id::text, 0));
  select coalesce(max(version), 0) + 1 into v_ver from ogevia.organization_work_hour_policies where organization_id = p_organization_id;
  insert into ogevia.organization_work_hour_policies (organization_id, version, mode, max_daily_minutes, max_weekly_minutes, basis, set_by) values (p_organization_id, v_ver, p_mode, p_daily, p_weekly, btrim(p_basis), v_actor);
  perform ogevia.write_audit(p_organization_id, 'work_hour_policy.set', 'organization_work_hour_policies', p_organization_id, null, jsonb_build_object('version', v_ver, 'mode', p_mode, 'daily', p_daily, 'weekly', p_weekly), btrim(p_basis));
  return v_ver;
end $$;

-- Worker requirements, configurable per agency, jurisdiction and service. 'required_by_law' is never overridable and is enforced from the moment it is set;
-- 'agency_policy' follows the agency's existing enforcement start; 'not_required' records that this requirement does not apply (with its basis).
create table ogevia.worker_requirement_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  requirement text not null check (requirement in ('background', 'cpr', 'tb', 'qualification')),
  qualification_label text check (qualification_label is null or length(btrim(qualification_label)) between 2 and 120),
  jurisdiction text check (jurisdiction is null or length(btrim(jurisdiction)) between 2 and 120),
  service_id uuid references ogevia.services(id),
  enforcement text not null check (enforcement in ('required_by_law', 'agency_policy', 'not_required')),
  regulatory_basis text not null check (length(btrim(regulatory_basis)) between 5 and 1000),
  set_by uuid not null references ogevia.app_users(id),
  created_at timestamptz not null default now(),
  superseded_at timestamptz,
  check ((requirement = 'qualification') = (qualification_label is not null)));
create unique index worker_requirement_rules_active_ix on ogevia.worker_requirement_rules (organization_id, requirement, coalesce(qualification_label, ''), coalesce(service_id, '00000000-0000-0000-0000-000000000000'::uuid)) where superseded_at is null;
alter table ogevia.worker_requirement_rules enable row level security;
revoke all on ogevia.worker_requirement_rules from public;
create function ogevia.worker_requirement_rules_guard() returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'Requirement rules are never deleted' using errcode = 'OGC09'; end if;
  if (new.id, new.organization_id, new.requirement, new.qualification_label, new.jurisdiction, new.service_id, new.enforcement, new.regulatory_basis, new.set_by, new.created_at)
     is distinct from (old.id, old.organization_id, old.requirement, old.qualification_label, old.jurisdiction, old.service_id, old.enforcement, old.regulatory_basis, old.set_by, old.created_at) or old.superseded_at is not null then
    raise exception 'Only superseding a rule can change it' using errcode = 'OGC09';
  end if;
  return new;
end $$;
create trigger worker_requirement_rules_guard before update or delete on ogevia.worker_requirement_rules for each row execute function ogevia.worker_requirement_rules_guard();

create function ogevia_api.set_worker_requirement_rule(p_organization_id uuid, p_requirement text, p_qualification_label text, p_jurisdiction text, p_service_id uuid, p_enforcement text, p_basis text) returns uuid language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); v_id uuid;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'overrides.manage') then raise exception 'Only the Owner can set worker requirements' using errcode = 'OGA03'; end if;
  if p_requirement is null or p_requirement not in ('background', 'cpr', 'tb', 'qualification') then raise exception 'Choose a requirement' using errcode = 'OGV22'; end if;
  if p_enforcement is null or p_enforcement not in ('required_by_law', 'agency_policy', 'not_required') then raise exception 'Choose how this requirement applies' using errcode = 'OGV22'; end if;
  if p_basis is null or length(btrim(p_basis)) < 5 or length(btrim(p_basis)) > 1000 then raise exception 'Enter the regulatory or policy basis' using errcode = 'OGV22'; end if;
  if (p_requirement = 'qualification') <> (nullif(btrim(coalesce(p_qualification_label, '')), '') is not null) then raise exception 'Name the qualification (and only for a qualification)' using errcode = 'OGV22'; end if;
  if p_service_id is not null and not exists (select 1 from ogevia.services s where s.id = p_service_id and s.organization_id = p_organization_id) then raise exception 'Service not found' using errcode = 'OGN04'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ogevia.reqrule:' || p_organization_id::text, 0));
  update ogevia.worker_requirement_rules set superseded_at = now() where organization_id = p_organization_id and requirement = p_requirement and coalesce(qualification_label, '') = coalesce(nullif(btrim(coalesce(p_qualification_label, '')), ''), '')
     and service_id is not distinct from p_service_id and superseded_at is null;
  insert into ogevia.worker_requirement_rules (organization_id, requirement, qualification_label, jurisdiction, service_id, enforcement, regulatory_basis, set_by)
    values (p_organization_id, p_requirement, nullif(btrim(coalesce(p_qualification_label, '')), ''), nullif(btrim(coalesce(p_jurisdiction, '')), ''), p_service_id, p_enforcement, btrim(p_basis), v_actor) returning id into v_id;
  perform ogevia.write_audit(p_organization_id, 'worker_requirement.set', 'worker_requirement_rules', v_id, null, jsonb_build_object('requirement', p_requirement, 'enforcement', p_enforcement, 'service_id', p_service_id), btrim(p_basis));
  return v_id;
end $$;

create function ogevia_api.list_worker_requirement_rules(p_organization_id uuid) returns table (id uuid, requirement text, qualification_label text, jurisdiction text, service_id uuid, enforcement text, regulatory_basis text, created_at timestamptz) language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not (ogevia.has_permission(p_organization_id, 'overrides.manage') or ogevia.has_permission(p_organization_id, 'caregivers.compliance.manage')) then raise exception 'You do not have permission to see these rules' using errcode = 'OGA03'; end if;
  return query select r.id, r.requirement, r.qualification_label, r.jurisdiction, r.service_id, r.enforcement, r.regulatory_basis, r.created_at from ogevia.worker_requirement_rules r where r.organization_id = p_organization_id and r.superseded_at is null order by r.requirement, r.created_at;
end $$;

-- Clearance versus documentation: "clearance not obtained" and "clearance obtained, documentation not on file" are different facts with different work. The second is recorded here with what the office was told;
-- it does NOT make the caregiver ready. Ready follows only from authorized verification with evidence (verify_background_check / the CPR and TB verification), which can be delegated (family worker_documentation).
create table ogevia.worker_clearance_documentation_flags (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  caregiver_record_id uuid not null references ogevia.caregiver_records(id),
  requirement text not null check (requirement in ('background', 'cpr', 'tb', 'qualification')),
  statement text not null check (length(btrim(statement)) between 3 and 500),
  recorded_by uuid not null references ogevia.app_users(id),
  recorded_at timestamptz not null default now(),
  resolved_at timestamptz, resolved_by uuid references ogevia.app_users(id));
create unique index worker_clearance_documentation_flags_open_ix on ogevia.worker_clearance_documentation_flags (caregiver_record_id, requirement) where resolved_at is null;
alter table ogevia.worker_clearance_documentation_flags enable row level security;
revoke all on ogevia.worker_clearance_documentation_flags from public;
create function ogevia.worker_clearance_documentation_flags_guard() returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'Documentation flags are never deleted' using errcode = 'OGC09'; end if;
  if (new.id, new.organization_id, new.caregiver_record_id, new.requirement, new.statement, new.recorded_by, new.recorded_at) is distinct from (old.id, old.organization_id, old.caregiver_record_id, old.requirement, old.statement, old.recorded_by, old.recorded_at) or old.resolved_at is not null then
    raise exception 'Only the resolution of a documentation flag can change' using errcode = 'OGC09';
  end if;
  return new;
end $$;
create trigger worker_clearance_documentation_flags_guard before update or delete on ogevia.worker_clearance_documentation_flags for each row execute function ogevia.worker_clearance_documentation_flags_guard();

create function ogevia_api.flag_clearance_documentation_pending(p_organization_id uuid, p_caregiver_record_id uuid, p_requirement text, p_statement text) returns uuid language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); v_id uuid;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not (ogevia.has_permission(p_organization_id, 'caregivers.manage') or ogevia.has_permission(p_organization_id, 'caregivers.compliance.manage') or ogevia.can_override(p_organization_id, 'worker_documentation')) then raise exception 'You do not have permission to manage the Care Team' using errcode = 'OGA03'; end if;
  if p_requirement is null or p_requirement not in ('background', 'cpr', 'tb', 'qualification') then raise exception 'Choose a requirement' using errcode = 'OGV22'; end if;
  if p_statement is null or length(btrim(p_statement)) < 3 or length(btrim(p_statement)) > 500 then raise exception 'Enter what you were told and by whom (no report details)' using errcode = 'OGV22'; end if;
  if not exists (select 1 from ogevia.caregiver_records r where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null) then raise exception 'Care Team member not found' using errcode = 'OGN04'; end if;
  insert into ogevia.worker_clearance_documentation_flags (organization_id, caregiver_record_id, requirement, statement, recorded_by) values (p_organization_id, p_caregiver_record_id, p_requirement, btrim(p_statement), v_actor)
    on conflict (caregiver_record_id, requirement) where resolved_at is null do update set statement = ogevia.worker_clearance_documentation_flags.statement returning id into v_id;
  perform ogevia.write_audit(p_organization_id, 'worker_documentation.flagged', 'worker_clearance_documentation_flags', v_id, null, jsonb_build_object('requirement', p_requirement), btrim(p_statement));
  return v_id;
end $$;

create function ogevia_api.list_worker_requirement_gaps(p_organization_id uuid) returns table (caregiver_record_id uuid, requirement text, gap text, statement text)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not (ogevia.has_permission(p_organization_id, 'caregivers.manage') or ogevia.has_permission(p_organization_id, 'caregivers.compliance.manage') or ogevia.can_override(p_organization_id, 'worker_documentation')) then raise exception 'You do not have permission to see these gaps' using errcode = 'OGA03'; end if;
  return query
    select r.id, 'background'::text, case when f.id is not null then 'clearance_obtained_documentation_missing' else 'clearance_missing' end, f.statement
      from ogevia.caregiver_records r left join ogevia.worker_clearance_documentation_flags f on f.caregiver_record_id = r.id and f.requirement = 'background' and f.resolved_at is null
     where r.organization_id = p_organization_id and r.deleted_at is null and ogevia.background_clearance_state(p_organization_id, r.id) <> 'approved'
    union all
    select f.caregiver_record_id, f.requirement, 'clearance_obtained_documentation_missing', f.statement from ogevia.worker_clearance_documentation_flags f
     where f.organization_id = p_organization_id and f.resolved_at is null and f.requirement <> 'background';
end $$;

revoke all on function ogevia_api.record_operational_override(uuid, text, text, text, uuid, jsonb, text, timestamptz, uuid), ogevia_api.revoke_operational_override(uuid, text), ogevia_api.list_operational_overrides(uuid, text, uuid),
  ogevia_api.my_override_families(uuid), ogevia_api.set_override_delegation(uuid, text, text, boolean, text), ogevia_api.list_override_delegations(uuid), ogevia_api.set_work_hour_policy(uuid, text, integer, integer, text),
  ogevia_api.set_worker_requirement_rule(uuid, text, text, text, uuid, text, text), ogevia_api.list_worker_requirement_rules(uuid), ogevia_api.flag_clearance_documentation_pending(uuid, uuid, text, text), ogevia_api.list_worker_requirement_gaps(uuid) from public;
grant execute on function ogevia_api.record_operational_override(uuid, text, text, text, uuid, jsonb, text, timestamptz, uuid), ogevia_api.revoke_operational_override(uuid, text), ogevia_api.list_operational_overrides(uuid, text, uuid),
  ogevia_api.my_override_families(uuid), ogevia_api.set_override_delegation(uuid, text, text, boolean, text), ogevia_api.list_override_delegations(uuid), ogevia_api.set_work_hour_policy(uuid, text, integer, integer, text),
  ogevia_api.set_worker_requirement_rule(uuid, text, text, text, uuid, text, text), ogevia_api.list_worker_requirement_rules(uuid), ogevia_api.flag_clearance_documentation_pending(uuid, uuid, text, text), ogevia_api.list_worker_requirement_gaps(uuid) to ogevia_app;


-- Requirement enforcement follows the agency's rule for the service (or the agency-wide rule), then the existing enforcement start. required_by_law is enforced from the moment it is set.
create function ogevia.readiness_enforced(p_organization_id uuid, p_check text, p_context text, p_service_id uuid) returns boolean language plpgsql stable set search_path = ogevia, pg_temp as $$
declare v_rule text;
begin
  if p_check in ('background', 'cpr', 'tb') then
    select r.enforcement into v_rule from ogevia.worker_requirement_rules r
     where r.organization_id = p_organization_id and r.requirement = p_check and r.superseded_at is null and (r.service_id = p_service_id or r.service_id is null)
     order by (r.service_id is null) limit 1;
    if v_rule = 'required_by_law' then return true; end if;
    if v_rule = 'not_required' then return false; end if;
  end if;
  return ogevia.readiness_enforced(p_organization_id, p_check, p_context);
end $$;

CREATE OR REPLACE FUNCTION ogevia.readiness_checks(p_organization_id uuid, p_caregiver_record_id uuid, p_service_id uuid, p_starts timestamp with time zone, p_ends timestamp with time zone, p_context text DEFAULT 'shift'::text, p_exclude_shift uuid DEFAULT NULL::uuid, p_client_id uuid DEFAULT NULL::uuid, p_with_conflict boolean DEFAULT false)
 RETURNS TABLE(check_name text, status text, code text, message text, enforced boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
declare
  v_rec ogevia.caregiver_records%rowtype;
  v_st text;
  d record;
  i record;
  v_ov boolean;
  v_bg text;
  g record;
  v_rov uuid;
begin
  select * into v_rec from ogevia.caregiver_records r
  where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null;
  if p_context = 'assignment' then
    -- A standing assignment may be prepared for a caregiver who is not Ready yet; it grants nothing until they are.
    null;
  elsif v_rec.id is null or v_rec.status not in ('ready', 'active') then
    return query select 'caregiver'::text, 'blocked'::text, 'caregiver_not_active'::text, ogevia.readiness_message('caregiver', null), true;
  else
    return query select 'caregiver'::text, 'ok'::text, null::text, null::text, true;
  end if;

  if p_context <> 'visit_start' and v_rec.id is not null and v_rec.onboarding_required then
    declare v_open text[];
    begin
      v_open := ogevia.onboarding_outstanding(p_organization_id, v_rec.id, false);
      if cardinality(v_open) > 0 then
        return query select 'onboarding'::text, 'blocked'::text, 'onboarding_incomplete'::text,
          ('Onboarding incomplete: ' || array_to_string(v_open, ', ') || '.')::text, true;
      else
        return query select 'onboarding'::text, 'ok'::text, null::text, null::text, true;
      end if;
    end;
  end if;

  -- Background-check clearance (0055): only a VERIFIED APPROVED result qualifies. "Completed" alone never does.
  v_bg := ogevia.background_clearance_state(p_organization_id, p_caregiver_record_id);
  if v_bg = 'approved' then
    return query select 'background'::text, 'ok'::text, null::text, null::text, ogevia.readiness_enforced(p_organization_id, 'background', p_context, p_service_id);
  else
    return query select 'background'::text, 'blocked'::text, 'background_' || v_bg, ogevia.readiness_message('background', 'background_' || v_bg),
                        ogevia.readiness_enforced(p_organization_id, 'background', p_context, p_service_id);
  end if;

  if p_service_id is null then
    return query select 'service'::text, 'not_checked'::text, null::text, null::text, false;
  else
    v_st := ogevia.service_approval_status(p_organization_id, p_caregiver_record_id, p_service_id, p_starts, p_ends);
    return query select 'service'::text, case when v_st = 'approved' then 'ok' else 'blocked' end,
                        case when v_st = 'approved' then null else 'service_' || v_st end,
                        case when v_st = 'approved' then null else ogevia.readiness_message('service', 'service_' || v_st) end,
                        ogevia.readiness_enforced(p_organization_id, 'service', p_context);
  end if;

  -- CPR / TB (0081, owner correction): ONLY a VERIFIED, CURRENT document qualifies. A document that is missing, uploaded but still awaiting review, rejected, expired,
  -- expiring before the work ends, without an expiry date, or whose agency rule/type is not set up all produce the same result: status 'blocked' (Blocked when
  -- enforcement is active, a Warning while the agency is report-only). The 14-day period from the hire date (0055) no longer lets work go ahead; it still governs only
  -- when an automatic compliance HOLD is opened (ogevia.compliance_blockers, unchanged). The period is no longer read here.
  for d in select * from ogevia.document_readiness(p_organization_id, p_caregiver_record_id, p_starts, p_ends) loop
    -- 0088 (owner decision 2026-10-30): a MISSING or only-uploaded CPR/TB is a warning until its due date (hire date + the agency's days, or the
    -- administrator's extension). After that date it is blocked (a Warning while the agency is report-only). Rejected, expired, expiring before the
    -- work ends, or a rule that is not set up still block at once.
    -- 0122 (owner decision 2026-11-27): a document TYPE the agency has not set up is an agency setup gap. For a caregiver with a RECORDED admin work approval it is shown
    -- ("Document type not set up") but it does not block scheduling by itself. Everything else below is unchanged: configured documents, missing or expired credentials,
    -- a rule that is not set up (policy_not_set), and every other check still block as before, and enforcement stays as configured.
    if d.status = 'type_not_set' and ogevia.caregiver_has_work_approval(p_organization_id, p_caregiver_record_id) then
      return query select d.requirement, 'pending'::text, d.status, 'Document type not set up'::text, false;
      continue;
    end if;
    -- 0123: an ADMIN OVERRIDE of this exact issue (this caregiver, this requirement, this document version and expiry) lifts only this block. The document keeps its status
    -- (still Expired, Missing, Rejected or waiting for review); the override is shown, never turned into a verification. A different document or a later expiry has a different issue key.
    if d.status in ('missing', 'awaiting_review', 'rejected', 'expired', 'expiry_missing', 'expires_during') then
      v_rov := ogevia.readiness_override_for(p_organization_id, p_caregiver_record_id, d.requirement, d.status, d.document_id, d.version_id, d.valid_until);
      if v_rov is not null then
        return query select d.requirement, 'overridden'::text, d.status, (ogevia.readiness_issue_label(d.status) || ': approved by an administrator')::text, false;
        continue;
      end if;
    end if;
    if d.status in ('missing', 'awaiting_review') then
      select * into g from ogevia.compliance_grace_for(p_organization_id, p_caregiver_record_id, now(), d.requirement);
      if g.in_grace then
        return query select d.requirement, 'pending'::text, d.status,
                            ogevia.readiness_message(d.requirement, d.status) || ' Due ' || to_char(g.due_date, 'YYYY-MM-DD') || '.',
                            ogevia.readiness_enforced(p_organization_id, d.requirement, p_context, p_service_id);
        continue;
      end if;
    end if;
    return query select d.requirement, case when d.status = 'ok' then 'ok' else 'blocked' end,
                        case when d.status = 'ok' then null else d.status end,
                        case when d.status = 'ok' then null else ogevia.readiness_message(d.requirement, d.status) end,
                        ogevia.readiness_enforced(p_organization_id, d.requirement, p_context, p_service_id);
  end loop;

  if p_context in ('shift', 'care_request', 'reschedule', 'series', 'visit_start') then
    v_st := ogevia.availability_status(p_organization_id, p_caregiver_record_id, p_starts, p_ends);
    if v_st = 'covered' then
      return query select 'availability'::text, 'ok'::text, null::text, null::text, ogevia.readiness_enforced(p_organization_id, 'availability', p_context);
    else
      v_ov := ogevia.availability_override_for(p_organization_id, p_caregiver_record_id, p_starts, p_ends, p_context, p_client_id) is not null;
      if v_ov then
        return query select 'availability'::text, 'overridden'::text, 'availability_override'::text,
                            ogevia.readiness_message('availability', 'availability_override'), ogevia.readiness_enforced(p_organization_id, 'availability', p_context);
      else
        return query select 'availability'::text, 'blocked'::text, 'availability_' || v_st,
                            ogevia.readiness_message('availability', 'availability_' || v_st), ogevia.readiness_enforced(p_organization_id, 'availability', p_context);
      end if;
    end if;
  end if;

  if p_context in ('shift', 'care_request', 'reschedule', 'series') and v_rec.id is not null then
    declare
      v_lim ogevia.caregiver_hour_limits%rowtype;
      v_issue text;
      h record;
      v_tz text;
      v_date date;
      v_min integer;
    begin
      v_lim := ogevia.effective_hour_limit(p_organization_id, p_caregiver_record_id);
      if v_lim.id is not null then
        select o.timezone into v_tz from ogevia.organizations o where o.id = p_organization_id;
        v_date := (p_starts at time zone v_tz)::date;
        v_min := floor(extract(epoch from (p_ends - p_starts)) / 60)::integer;
        select * into h from ogevia.hour_limit_detail(p_organization_id, p_caregiver_record_id, p_starts, p_ends, p_exclude_shift);
        v_issue := h.issue;
        if v_issue is null then
          return query select 'hours'::text, 'ok'::text, null::text, null::text, v_lim.mode = 'block';
        else
          return query select 'hours'::text, 'blocked'::text, v_issue || '_hour_limit', ogevia.hour_limit_message(h.issue, h.actual_minutes, h.allowed_minutes), v_lim.mode = 'block';
        end if;
      end if;
    end;
  end if;

  if p_with_conflict then
    if exists (
      select 1 from ogevia.shifts s
      where s.organization_id = p_organization_id and s.id is distinct from p_exclude_shift
        and (s.caregiver_record_id = p_caregiver_record_id or (v_rec.linked_user_id is not null and s.caregiver_user_id = v_rec.linked_user_id))
        and s.status in ('scheduled', 'completed') and not ogevia.shift_is_called_out(s.id)
        and s.starts_at < p_ends and s.ends_at > p_starts) then
      return query select 'conflict'::text, 'blocked'::text, 'already_booked'::text, ogevia.readiness_message('conflict', null), true;
    else
      return query select 'conflict'::text, 'ok'::text, null::text, null::text, true;
    end if;
  end if;

  if p_client_id is not null then
    for i in select * from ogevia.client_requirement_issues(p_organization_id, p_client_id, p_caregiver_record_id) loop
      return query select 'client'::text, 'blocked'::text, i.code, coalesce(i.message, ogevia.readiness_message('client', null)),
                          ogevia.readiness_enforced(p_organization_id, 'client', p_context);
    end loop;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION ogevia.effective_hour_limit(p_organization_id uuid, p_caregiver_record_id uuid)
 RETURNS ogevia.caregiver_hour_limits
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
declare
  r ogevia.caregiver_hour_limits%rowtype;
  pol record;
begin
  select l.* into r from ogevia.caregiver_hour_limits l
  where l.organization_id = p_organization_id and (l.caregiver_record_id = p_caregiver_record_id or l.caregiver_record_id is null)
  order by (l.caregiver_record_id is null)
  limit 1;
  select * into pol from ogevia.work_hour_policy(p_organization_id);
  if pol.version is null then return r; end if;
  -- the agency's fixed policy: the stricter of it and any manager-set limit, mode set by the agency policy
  r.id := coalesce(r.id, '00000000-0000-4000-8000-000000000060'::uuid);
  r.organization_id := p_organization_id;
  r.max_daily_minutes := least(coalesce(r.max_daily_minutes, pol.max_daily_minutes), pol.max_daily_minutes);
  r.max_weekly_minutes := least(coalesce(r.max_weekly_minutes, pol.max_weekly_minutes), pol.max_weekly_minutes);
  r.mode := ogevia.work_hour_policy_mode(p_organization_id);
  return r;
end;
$function$;


create or replace function ogevia.work_hour_policy(p_organization_id uuid)
returns table (max_daily_minutes integer, max_weekly_minutes integer, version integer, basis text) language sql stable set search_path = ogevia, pg_temp as $$
  select l.max_daily_minutes, l.max_weekly_minutes, l.version, l.basis
    from (select p.* from ogevia.organization_work_hour_policies p where p.organization_id = p_organization_id and p.effective_from <= now() order by p.version desc limit 1) l where l.mode <> 'off';
$$;

CREATE OR REPLACE FUNCTION ogevia_api.verify_background_check(p_organization_id uuid, p_caregiver_record_id uuid, p_result text, p_evidence_note text, p_idempotency_key uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
declare
  v_actor uuid := ogevia.require_actor();
  v_note text := btrim(coalesce(p_evidence_note, ''));
  v_fp text := concat_ws('|', p_organization_id, p_caregiver_record_id, p_result, v_note);
  v_prior jsonb;
  v_rec ogevia.caregiver_records%rowtype;
  v_old ogevia.caregiver_background_checks%rowtype;
  v_out jsonb;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not (ogevia.has_permission(p_organization_id, 'caregivers.compliance.manage') or ogevia.can_override(p_organization_id, 'worker_documentation')) then
    raise exception 'Only an administrator can verify background-check clearance' using errcode = 'OGA03';
  end if;
  v_prior := ogevia.idempotency_begin('verify_background_check', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then return v_prior; end if;
  if p_result is null or p_result not in ('approved', 'not_approved') then
    raise exception 'Choose Approved or Not approved' using errcode = 'OGV22';
  end if;
  if length(v_note) < 3 or length(v_note) > 500 then
    raise exception 'Enter where the clearance was confirmed (3 to 500 characters, no details of the report)' using errcode = 'OGV22';
  end if;
  perform ogevia.lock_caregiver(p_caregiver_record_id);
  select * into v_rec from ogevia.caregiver_records r
  where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null for update;
  if v_rec.id is null then raise exception 'Care Team member not found' using errcode = 'OGN04'; end if;
  if v_rec.linked_user_id is not null and v_rec.linked_user_id = v_actor then
    raise exception 'You cannot verify your own background check' using errcode = 'OGA03';
  end if;
  select * into v_old from ogevia.caregiver_background_checks b where b.caregiver_record_id = v_rec.id for update;
  insert into ogevia.caregiver_background_checks (caregiver_record_id, organization_id, status, result, evidence_note, verified_by, verified_at, updated_by)
  values (v_rec.id, p_organization_id, 'completed', p_result, v_note, v_actor, now(), v_actor)
  on conflict (caregiver_record_id) do update
    set status = 'completed', result = excluded.result, evidence_note = excluded.evidence_note,
        verified_by = excluded.verified_by, verified_at = excluded.verified_at, updated_by = excluded.updated_by, updated_at = now();
  perform ogevia.write_audit(p_organization_id, 'caregiver.background_verified', 'caregiver_background_checks', v_rec.id,
    jsonb_build_object('status', v_old.status, 'result', v_old.result, 'verified_at', v_old.verified_at, 'verified_by', v_old.verified_by),
    jsonb_build_object('status', 'completed', 'result', p_result), v_note);
  perform ogevia.compliance_evaluate(p_organization_id, v_rec.id, v_actor);
  v_out := ogevia.compliance_snapshot(p_organization_id, v_rec.id);
  perform ogevia.idempotency_finish('verify_background_check', p_idempotency_key, p_organization_id, v_fp, v_out);
  return v_out;
end;
$function$;
