-- 0161: Concurrent Care approvals (owner requirements 2026-12-24, part of the consolidated Service Delivery build).
-- The agency-wide service setting from 0154 stays the master gate (agency configuration, services.manage). On top of it, an overlap for one client and one service needs an operational
-- approval by authorized management (concurrent_care.approve). Kept SEPARATE and never derived from each other:
--   operational approval (this migration)  |  authorization consumption (unchanged: each shift reserves its own minutes)  |  billing eligibility (billing class, below; payer evidence only when
--   payer-authorized concurrent billing is chosen, billing.approve)  |  payroll (actual compensable time is never read from, or blocked by, anything here).
-- Reasons: the seven approved reasons per agency, configurable (add, edit as a new version, deactivate; history kept). No reason is ever preselected: the caller must name one.
-- Urgent safety overlaps are documented and approved after the fact; a review threshold (default 24 hours, per agency) flags them as overdue. NOTHING here cancels a shift or blocks a caregiver
-- from recording actual time. Existing services that 0154 turned On get a visible transition window (Approval Needed); existing overlapping shifts are never cancelled or re-judged.
-- Rollback: pending/rollback/0161_concurrent_care_approvals.down.sql (drops the new objects and restores the 0154 trigger function).

insert into ogevia.permissions (key, description) values
  ('concurrent_care.approve', 'Approve overlapping care for a client and service (standing, single and after-the-fact urgent approvals) and set its billing classification other than payer-authorized'),
  ('concurrent_care.reasons', 'Add, edit and deactivate the agency''s Concurrent Care reasons');
insert into ogevia.role_permissions (role, permission_key) values
  ('organization_owner', 'concurrent_care.approve'), ('organization_admin', 'concurrent_care.approve'), ('manager', 'concurrent_care.approve'),
  ('organization_owner', 'concurrent_care.reasons'), ('organization_admin', 'concurrent_care.reasons');

create table ogevia.concurrent_care_settings (
  organization_id uuid primary key references ogevia.organizations(id),
  review_hours integer not null default 24 check (review_hours between 1 and 168),
  updated_by uuid references ogevia.app_users(id), updated_at timestamptz not null default now());
alter table ogevia.concurrent_care_settings enable row level security;
revoke all on ogevia.concurrent_care_settings from public;

create table ogevia.concurrent_care_reasons (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  label text not null check (length(btrim(label)) between 3 and 80),
  requires_detail boolean not null default false,
  sort_order integer not null default 100,
  is_standard boolean not null default false,
  active boolean not null default true,
  supersedes_id uuid references ogevia.concurrent_care_reasons(id),
  created_by uuid references ogevia.app_users(id), created_at timestamptz not null default now(),
  deactivated_by uuid references ogevia.app_users(id), deactivated_at timestamptz);
create unique index concurrent_care_reasons_label_uq on ogevia.concurrent_care_reasons (organization_id, lower(btrim(label))) where active;
alter table ogevia.concurrent_care_reasons enable row level security;
revoke all on ogevia.concurrent_care_reasons from public;

create table ogevia.concurrent_care_approvals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  client_id uuid not null references ogevia.clients(id),
  service_id uuid not null references ogevia.services(id),
  kind text not null check (kind in ('standing', 'single', 'urgent')),
  status text not null check (status in ('active', 'deactivated', 'pending_retro', 'retro_approved', 'retro_rejected')),
  reason_id uuid not null references ogevia.concurrent_care_reasons(id),
  reason_label text not null,                         -- snapshot: later edits never rewrite history
  reason_detail text,
  effective_from date not null,
  review_by date not null,
  max_overlap_minutes integer not null check (max_overlap_minutes between 1 and 1440),
  billing_class text not null default 'pending_review' check (billing_class in ('pending_review', 'nonbillable', 'payer_authorized')),
  payer_evidence text,
  payer_evidence_type text check (payer_evidence_type is null or payer_evidence_type in ('authorization_number', 'payer_letter', 'portal_confirmation', 'other_documented')),
  payer_reference text,
  payer_verified_by uuid references ogevia.app_users(id), payer_verified_at timestamptz,
  urgent_what text, urgent_why_no_advance text,
  requested_by uuid not null references ogevia.app_users(id), requested_at timestamptz not null default now(),
  review_due_at timestamptz,
  decided_by uuid references ogevia.app_users(id), decided_at timestamptz, decision_note text,
  supersedes_id uuid references ogevia.concurrent_care_approvals(id),
  check (review_by >= effective_from),
  check (billing_class <> 'payer_authorized' or (payer_evidence_type is not null and length(btrim(coalesce(payer_reference, ''))) >= 5 and length(btrim(coalesce(payer_evidence, ''))) >= 20 and payer_verified_by is not null)),
  check (kind <> 'urgent' or (length(btrim(coalesce(urgent_what, ''))) >= 3 and length(btrim(coalesce(urgent_why_no_advance, ''))) >= 3 and review_due_at is not null)));
create index concurrent_care_approvals_lookup on ogevia.concurrent_care_approvals (organization_id, client_id, service_id, status);
alter table ogevia.concurrent_care_approvals enable row level security;
revoke all on ogevia.concurrent_care_approvals from public;

alter table ogevia.services add column concurrent_legacy_until date;
alter table ogevia.shifts add column concurrent_approval_id uuid references ogevia.concurrent_care_approvals(id);
alter table ogevia.shifts add column concurrent_approval_needed boolean not null default false;

-- the seven approved reasons, per agency, offered but never preselected
create function ogevia.ensure_concurrent_care_reasons(p_organization_id uuid) returns void language plpgsql set search_path = ogevia, pg_temp as $$
begin
  if exists (select 1 from ogevia.concurrent_care_reasons where organization_id = p_organization_id and is_standard) then return; end if;
  insert into ogevia.concurrent_care_reasons (organization_id, label, requires_detail, sort_order, is_standard) values
    (p_organization_id, 'Two-person physical assistance or transfer', false, 10, true),
    (p_organization_id, 'Caregiver shift handover', false, 20, true),
    (p_organization_id, 'Prevent a gap in care', false, 30, true),
    (p_organization_id, 'Client safety or behavioral support', false, 40, true),
    (p_organization_id, 'Additional assistance with activities of daily living', false, 50, true),
    (p_organization_id, 'Emergency or unexpected circumstances', true, 60, true),
    (p_organization_id, 'Other — specify reason', true, 70, true);
end;
$$;
revoke all on function ogevia.ensure_concurrent_care_reasons(uuid) from public;
do $$ declare o record; begin for o in select id from ogevia.organizations loop perform ogevia.ensure_concurrent_care_reasons(o.id); end loop; end; $$;

-- transition: services that 0154 turned On keep scheduling new overlaps for 14 days, each marked Approval Needed; nothing existing is cancelled or re-judged
update ogevia.services set concurrent_legacy_until = current_date + 14 where allows_concurrent_care;

create function ogevia.cc_local_date(p_organization_id uuid, p_ts timestamptz) returns date language sql stable set search_path = ogevia, pg_temp as $$
  select (p_ts at time zone coalesce((select timezone from ogevia.organizations where id = p_organization_id), 'America/Los_Angeles'))::date;
$$;

create or replace function ogevia.shifts_no_exact_duplicate()
returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
declare v_max integer; v_allowed boolean; v_legacy date; v_appr uuid;
begin
  if new.status <> 'scheduled' then return new; end if;
  if exists (
      select 1 from ogevia.shifts s
      where s.organization_id = new.organization_id and s.client_id = new.client_id and s.service_id is not distinct from new.service_id
        and s.caregiver_record_id is not distinct from new.caregiver_record_id and s.starts_at = new.starts_at and s.ends_at = new.ends_at
        and s.status = 'scheduled' and s.id is distinct from new.id) then
    raise exception 'This client already has this same shift (service, time and caregiver)' using errcode = 'OGC09';
  end if;
  -- the overlap rule is for NEW shifts and for moves in time, client, service or status; changing only the caregiver of a shift (call-out replacement, pickup) is not re-judged
  if new.service_id is not null
     and (tg_op = 'INSERT' or new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at or new.client_id is distinct from old.client_id
          or new.service_id is distinct from old.service_id or new.status is distinct from old.status) then
    select max(extract(epoch from (least(new.ends_at, s.ends_at) - greatest(new.starts_at, s.starts_at))) / 60)::integer into v_max
      from ogevia.shifts s
     where s.organization_id = new.organization_id and s.client_id = new.client_id and s.service_id = new.service_id and s.status = 'scheduled'
       and s.id is distinct from new.id and s.starts_at < new.ends_at and s.ends_at > new.starts_at;
    new.concurrent_approval_id := null; new.concurrent_approval_needed := false;
    if v_max is not null then
      select sv.allows_concurrent_care, sv.concurrent_legacy_until into v_allowed, v_legacy from ogevia.services sv where sv.id = new.service_id and sv.organization_id = new.organization_id;
      if not coalesce(v_allowed, false) then
        raise exception 'This client already has a shift for this service at an overlapping time. Two caregivers at once needs the service to allow concurrent care.' using errcode = 'OGC09';
      end if;
      select a.id into v_appr from ogevia.concurrent_care_approvals a
       where a.organization_id = new.organization_id and a.client_id = new.client_id and a.service_id = new.service_id
         and a.status in ('active', 'pending_retro', 'retro_approved') and a.max_overlap_minutes >= v_max
         and ogevia.cc_local_date(new.organization_id, new.starts_at) between a.effective_from and a.review_by
       order by a.requested_at desc limit 1;
      if v_appr is not null then new.concurrent_approval_id := v_appr;
      elsif v_legacy is not null and v_legacy >= current_date then new.concurrent_approval_needed := true;   -- transition window: allowed, shown as Approval Needed
      else raise exception 'Two caregivers at once needs a management approval for this client and service (and the overlap must be within its maximum length and dates).' using errcode = 'OGC09';
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------- agency setting: the review threshold (agency configuration: services.manage)
create function ogevia_api.get_concurrent_care_settings(p_organization_id uuid) returns table (review_hours integer)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not (ogevia.has_permission(p_organization_id, 'services.manage') or ogevia.has_permission(p_organization_id, 'concurrent_care.approve')) then raise exception 'You do not have permission to see this setting' using errcode = 'OGA03'; end if;
  return query select coalesce((select c.review_hours from ogevia.concurrent_care_settings c where c.organization_id = p_organization_id), 24);
end;
$$;
create function ogevia_api.set_concurrent_care_review_hours(p_organization_id uuid, p_hours integer, p_reason text) returns void
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_old integer; v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'services.manage') then raise exception 'You do not have permission to change this setting' using errcode = 'OGA03'; end if;
  if p_hours is null or p_hours < 1 or p_hours > 168 then raise exception 'The review threshold must be between 1 and 168 hours' using errcode = 'OGV22'; end if;
  if length(v_reason) < 3 then raise exception 'Enter a reason for the change' using errcode = 'OGV22'; end if;
  select coalesce((select c.review_hours from ogevia.concurrent_care_settings c where c.organization_id = p_organization_id), 24) into v_old;
  insert into ogevia.concurrent_care_settings (organization_id, review_hours, updated_by) values (p_organization_id, p_hours, ogevia.current_user_id())
    on conflict (organization_id) do update set review_hours = excluded.review_hours, updated_by = excluded.updated_by, updated_at = now();
  perform ogevia.write_audit(p_organization_id, 'concurrent_care.review_hours_changed', 'concurrent_care_settings', p_organization_id,
    jsonb_build_object('review_hours', v_old), jsonb_build_object('review_hours', p_hours), v_reason);
end;
$$;

-- ---------------------------------------------------------------- reasons (concurrent_care.reasons)
create function ogevia_api.list_concurrent_care_reasons(p_organization_id uuid, p_include_inactive boolean default false)
returns table (id uuid, label text, requires_detail boolean, is_standard boolean, active boolean, sort_order integer, supersedes_id uuid)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not (ogevia.has_permission(p_organization_id, 'concurrent_care.approve') or ogevia.has_permission(p_organization_id, 'concurrent_care.reasons')) then raise exception 'You do not have permission to see these reasons' using errcode = 'OGA03'; end if;
  perform ogevia.ensure_concurrent_care_reasons(p_organization_id);
  return query select r.id, r.label, r.requires_detail, r.is_standard, r.active, r.sort_order, r.supersedes_id from ogevia.concurrent_care_reasons r
   where r.organization_id = p_organization_id and (r.active or coalesce(p_include_inactive, false)) order by r.active desc, r.sort_order, r.label;
end;
$$;
-- p_reason_id null: add a new agency reason. p_reason_id set: edit = a NEW version that supersedes the old row (the old row is kept, deactivated, with its original text).
create function ogevia_api.save_concurrent_care_reason(p_organization_id uuid, p_reason_id uuid, p_label text, p_requires_detail boolean, p_note text) returns uuid
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_label text := btrim(coalesce(p_label, '')); v_note text := btrim(coalesce(p_note, '')); v_old ogevia.concurrent_care_reasons; v_id uuid;
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'concurrent_care.reasons') then raise exception 'You do not have permission to change these reasons' using errcode = 'OGA03'; end if;
  if length(v_label) < 3 or length(v_label) > 80 then raise exception 'A reason needs 3 to 80 characters' using errcode = 'OGV22'; end if;
  if length(v_note) < 3 then raise exception 'Enter a reason for the change' using errcode = 'OGV22'; end if;
  perform ogevia.ensure_concurrent_care_reasons(p_organization_id);
  if exists (select 1 from ogevia.concurrent_care_reasons r where r.organization_id = p_organization_id and r.active and lower(btrim(r.label)) = lower(v_label) and r.id is distinct from p_reason_id) then
    raise exception 'A reason with this name already exists' using errcode = 'OGV22'; end if;
  if p_reason_id is null then
    insert into ogevia.concurrent_care_reasons (organization_id, label, requires_detail, sort_order, created_by) values (p_organization_id, v_label, coalesce(p_requires_detail, false), 200, ogevia.current_user_id()) returning id into v_id;
    perform ogevia.write_audit(p_organization_id, 'concurrent_care.reason_created', 'concurrent_care_reasons', v_id, null, jsonb_build_object('label', v_label, 'requires_detail', coalesce(p_requires_detail, false)), v_note);
  else
    select * into v_old from ogevia.concurrent_care_reasons r where r.id = p_reason_id and r.organization_id = p_organization_id and r.active for update;
    if not found then raise exception 'Reason not found' using errcode = 'OGN04'; end if;
    update ogevia.concurrent_care_reasons set active = false, deactivated_by = ogevia.current_user_id(), deactivated_at = now() where id = v_old.id;
    insert into ogevia.concurrent_care_reasons (organization_id, label, requires_detail, sort_order, is_standard, supersedes_id, created_by)
      values (p_organization_id, v_label, coalesce(p_requires_detail, v_old.requires_detail), v_old.sort_order, v_old.is_standard, v_old.id, ogevia.current_user_id()) returning id into v_id;
    perform ogevia.write_audit(p_organization_id, 'concurrent_care.reason_edited', 'concurrent_care_reasons', v_id,
      jsonb_build_object('label', v_old.label, 'requires_detail', v_old.requires_detail), jsonb_build_object('label', v_label, 'requires_detail', coalesce(p_requires_detail, v_old.requires_detail)), v_note);
  end if;
  return v_id;
end;
$$;
create function ogevia_api.deactivate_concurrent_care_reason(p_organization_id uuid, p_reason_id uuid, p_note text) returns void
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_old ogevia.concurrent_care_reasons; v_note text := btrim(coalesce(p_note, ''));
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'concurrent_care.reasons') then raise exception 'You do not have permission to change these reasons' using errcode = 'OGA03'; end if;
  if length(v_note) < 3 then raise exception 'Enter a reason for the change' using errcode = 'OGV22'; end if;
  select * into v_old from ogevia.concurrent_care_reasons r where r.id = p_reason_id and r.organization_id = p_organization_id and r.active for update;
  if not found then raise exception 'Reason not found' using errcode = 'OGN04'; end if;
  update ogevia.concurrent_care_reasons set active = false, deactivated_by = ogevia.current_user_id(), deactivated_at = now() where id = v_old.id;
  perform ogevia.write_audit(p_organization_id, 'concurrent_care.reason_deactivated', 'concurrent_care_reasons', v_old.id, jsonb_build_object('label', v_old.label, 'active', true), jsonb_build_object('active', false), v_note);
end;
$$;

-- ---------------------------------------------------------------- approvals (concurrent_care.approve; payer-authorized billing also needs billing.approve)
create function ogevia.cc_check_reason(p_organization_id uuid, p_reason_id uuid, p_detail text, out o_label text) language plpgsql set search_path = ogevia, pg_temp as $$
declare r ogevia.concurrent_care_reasons;
begin
  if p_reason_id is null then raise exception 'Choose a reason' using errcode = 'OGV22'; end if;
  select * into r from ogevia.concurrent_care_reasons x where x.id = p_reason_id and x.organization_id = p_organization_id and x.active;
  if not found then raise exception 'Choose an active reason' using errcode = 'OGV22'; end if;
  if r.requires_detail and length(btrim(coalesce(p_detail, ''))) < 3 then raise exception 'Describe the reason' using errcode = 'OGV22'; end if;
  o_label := r.label;
end;
$$;
create function ogevia.cc_check_billing(p_organization_id uuid, p_class text, p_type text, p_reference text, p_evidence text) returns void language plpgsql set search_path = ogevia, pg_temp as $$
declare v_ref text := btrim(coalesce(p_reference, ''));
begin
  if p_class is null or p_class not in ('pending_review', 'nonbillable', 'payer_authorized') then raise exception 'Choose a billing classification' using errcode = 'OGV22'; end if;
  if p_class = 'payer_authorized' then
    if not ogevia.has_permission(p_organization_id, 'billing.approve') then raise exception 'You do not have permission to approve concurrent billing' using errcode = 'OGA03'; end if;
    -- a checkbox or a few characters never establishes eligibility: a type of evidence, a real reference and a description of what was verified
    if p_type is null or p_type not in ('authorization_number', 'payer_letter', 'portal_confirmation', 'other_documented') then raise exception 'Choose the kind of payer evidence' using errcode = 'OGV22'; end if;
    if length(v_ref) < 5 or length(regexp_replace(v_ref, '[^A-Za-z0-9]', '', 'g')) < 4 or lower(v_ref) in ('n/a', 'na', 'none', 'tbd', 'pending', 'unknown', 'yes', 'on file', 'see file', 'test', 'verified', 'approved') then
      raise exception 'Enter the payer authorization number or the reference of the supporting document' using errcode = 'OGV22'; end if;
    if p_type = 'authorization_number' and v_ref !~ '[0-9]' then raise exception 'A payer authorization number contains digits' using errcode = 'OGV22'; end if;
    if length(btrim(coalesce(p_evidence, ''))) < 20 then raise exception 'Describe what the payer authorized and where the documentation is kept (at least 20 characters)' using errcode = 'OGV22'; end if;
  end if;
end;
$$;

create function ogevia_api.create_concurrent_care_approval(
  p_organization_id uuid, p_client_id uuid, p_service_id uuid, p_kind text, p_reason_id uuid, p_reason_detail text, p_effective_from date, p_review_by date, p_max_overlap_minutes integer,
  p_billing_class text default 'pending_review', p_payer_evidence text default null, p_note text default null, p_payer_evidence_type text default null, p_payer_reference text default null) returns uuid
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_label text; v_id uuid; v_class text := coalesce(p_billing_class, 'pending_review');
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'concurrent_care.approve') then raise exception 'You do not have permission to approve overlapping care' using errcode = 'OGA03'; end if;
  if p_kind is null or p_kind not in ('standing', 'single') then raise exception 'Choose standing or single approval' using errcode = 'OGV22'; end if;
  v_label := (select o_label from ogevia.cc_check_reason(p_organization_id, p_reason_id, p_reason_detail));
  if p_effective_from is null then raise exception 'Enter the date the approval starts' using errcode = 'OGV22'; end if;
  if p_review_by is null then raise exception 'Enter the date the approval expires or must be reviewed' using errcode = 'OGV22'; end if;
  if p_review_by < p_effective_from then raise exception 'The review date cannot be before the start date' using errcode = 'OGV22'; end if;
  if p_review_by > p_effective_from + 366 then raise exception 'A standing approval can last at most 12 months before it must be reviewed' using errcode = 'OGV22'; end if;
  if p_kind = 'single' and p_review_by <> p_effective_from then raise exception 'A single approval covers one date' using errcode = 'OGV22'; end if;
  if p_max_overlap_minutes is null or p_max_overlap_minutes < 1 or p_max_overlap_minutes > 1440 then raise exception 'Enter the maximum overlap in minutes (1 to 1440)' using errcode = 'OGV22'; end if;
  perform ogevia.cc_check_billing(p_organization_id, v_class, p_payer_evidence_type, p_payer_reference, p_payer_evidence);
  if not exists (select 1 from ogevia.clients c where c.id = p_client_id and c.organization_id = p_organization_id) then raise exception 'Client not found' using errcode = 'OGN04'; end if;
  if not exists (select 1 from ogevia.services s where s.id = p_service_id and s.organization_id = p_organization_id and s.deleted_at is null) then raise exception 'Service not found' using errcode = 'OGN04'; end if;
  if not exists (select 1 from ogevia.services s where s.id = p_service_id and s.allows_concurrent_care) then raise exception 'Two caregivers at once is not turned on for this service. The agency setting is changed by the Owner under Services.' using errcode = 'OGV22'; end if;
  insert into ogevia.concurrent_care_approvals (organization_id, client_id, service_id, kind, status, reason_id, reason_label, reason_detail, effective_from, review_by, max_overlap_minutes, billing_class, payer_evidence, payer_evidence_type, payer_reference, payer_verified_by, payer_verified_at, requested_by, decided_by, decided_at, decision_note)
    values (p_organization_id, p_client_id, p_service_id, p_kind, 'active', p_reason_id, v_label, nullif(btrim(coalesce(p_reason_detail, '')), ''), p_effective_from, p_review_by, p_max_overlap_minutes, v_class, case when v_class = 'payer_authorized' then btrim(p_payer_evidence) end,
            case when v_class = 'payer_authorized' then p_payer_evidence_type end, case when v_class = 'payer_authorized' then btrim(p_payer_reference) end, case when v_class = 'payer_authorized' then ogevia.current_user_id() end, case when v_class = 'payer_authorized' then now() end,
            ogevia.current_user_id(), ogevia.current_user_id(), now(), nullif(btrim(coalesce(p_note, '')), '')) returning id into v_id;
  perform ogevia.write_audit(p_organization_id, 'concurrent_care.approval_created', 'concurrent_care_approvals', v_id, null,
    jsonb_build_object('kind', p_kind, 'reason', v_label, 'effective_from', p_effective_from, 'review_by', p_review_by, 'max_overlap_minutes', p_max_overlap_minutes, 'billing_class', v_class), nullif(btrim(coalesce(p_note, '')), ''));
  return v_id;
end;
$$;

create function ogevia_api.deactivate_concurrent_care_approval(p_organization_id uuid, p_approval_id uuid, p_note text) returns void
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare a ogevia.concurrent_care_approvals; v_note text := btrim(coalesce(p_note, ''));
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'concurrent_care.approve') then raise exception 'You do not have permission to change approvals' using errcode = 'OGA03'; end if;
  if length(v_note) < 3 then raise exception 'Enter a reason for the change' using errcode = 'OGV22'; end if;
  select * into a from ogevia.concurrent_care_approvals x where x.id = p_approval_id and x.organization_id = p_organization_id for update;
  if not found then raise exception 'Approval not found' using errcode = 'OGN04'; end if;
  if a.status <> 'active' then raise exception 'Only an active approval can be deactivated' using errcode = 'OGV22'; end if;
  update ogevia.concurrent_care_approvals set status = 'deactivated', decided_by = ogevia.current_user_id(), decided_at = now(), decision_note = v_note where id = a.id;
  perform ogevia.write_audit(p_organization_id, 'concurrent_care.approval_deactivated', 'concurrent_care_approvals', a.id, jsonb_build_object('status', 'active'), jsonb_build_object('status', 'deactivated'), v_note);
end;
$$;

-- an urgent overlap is documented now and approved afterwards; it takes effect for that client and service TODAY so the care is never held up
create function ogevia_api.request_urgent_concurrent_care(p_organization_id uuid, p_client_id uuid, p_service_id uuid, p_reason_id uuid, p_reason_detail text, p_what text, p_why_no_advance text) returns uuid
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_label text; v_id uuid; v_hours integer; v_today date;
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not (ogevia.has_permission(p_organization_id, 'concurrent_care.approve') or ogevia.has_permission(p_organization_id, 'shifts.manage')) then raise exception 'You do not have permission to record an urgent overlap' using errcode = 'OGA03'; end if;
  v_label := (select o_label from ogevia.cc_check_reason(p_organization_id, p_reason_id, p_reason_detail));
  if length(btrim(coalesce(p_what, ''))) < 3 then raise exception 'Describe what happened' using errcode = 'OGV22'; end if;
  if length(btrim(coalesce(p_why_no_advance, ''))) < 3 then raise exception 'Say why advance approval was not practical' using errcode = 'OGV22'; end if;
  if not exists (select 1 from ogevia.clients c where c.id = p_client_id and c.organization_id = p_organization_id) then raise exception 'Client not found' using errcode = 'OGN04'; end if;
  if not exists (select 1 from ogevia.services s where s.id = p_service_id and s.organization_id = p_organization_id and s.deleted_at is null and s.allows_concurrent_care) then raise exception 'Two caregivers at once is not turned on for this service' using errcode = 'OGV22'; end if;
  v_hours := coalesce((select c.review_hours from ogevia.concurrent_care_settings c where c.organization_id = p_organization_id), 24);
  v_today := ogevia.cc_local_date(p_organization_id, now());
  insert into ogevia.concurrent_care_approvals (organization_id, client_id, service_id, kind, status, reason_id, reason_label, reason_detail, effective_from, review_by, max_overlap_minutes, urgent_what, urgent_why_no_advance, requested_by, review_due_at)
    values (p_organization_id, p_client_id, p_service_id, 'urgent', 'pending_retro', p_reason_id, v_label, nullif(btrim(coalesce(p_reason_detail, '')), ''), v_today, v_today, 1440, btrim(p_what), btrim(p_why_no_advance), ogevia.current_user_id(), now() + make_interval(hours => v_hours))
    returning id into v_id;
  perform ogevia.cc_notify(p_organization_id, 'cc-urgent-' || v_id, 'Urgent overlapping care recorded', 'An urgent overlap was recorded and needs review within ' || v_hours || ' hours. Open Services to decide it.');
  perform ogevia.write_audit(p_organization_id, 'concurrent_care.urgent_recorded', 'concurrent_care_approvals', v_id, null,
    jsonb_build_object('reason', v_label, 'review_due_hours', v_hours, 'billing_class', 'pending_review'), btrim(p_what));
  return v_id;
end;
$$;

create function ogevia_api.decide_urgent_concurrent_care(p_organization_id uuid, p_approval_id uuid, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare a ogevia.concurrent_care_approvals; v_note text := btrim(coalesce(p_note, '')); v_others integer;
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'concurrent_care.approve') then raise exception 'You do not have permission to decide urgent overlaps' using errcode = 'OGA03'; end if;
  if p_approve is null then raise exception 'Choose approve or reject' using errcode = 'OGV22'; end if;
  if length(v_note) < 3 then raise exception 'Enter a note for the decision' using errcode = 'OGV22'; end if;
  select * into a from ogevia.concurrent_care_approvals x where x.id = p_approval_id and x.organization_id = p_organization_id for update;
  if not found then raise exception 'Approval not found' using errcode = 'OGN04'; end if;
  if a.status <> 'pending_retro' then raise exception 'This urgent overlap has already been decided' using errcode = 'OGV22'; end if;
  select count(*) into v_others from ogevia.organization_memberships m
   where m.organization_id = p_organization_id and m.status = 'active' and m.user_id <> a.requested_by
     and exists (select 1 from ogevia.role_permissions rp where rp.role = m.role and rp.permission_key = 'concurrent_care.approve');
  if a.requested_by = ogevia.current_user_id() and v_others > 0 then raise exception 'Another authorized manager must decide an overlap you recorded' using errcode = 'OGA03'; end if;
  update ogevia.concurrent_care_approvals set status = case when p_approve then 'retro_approved' else 'retro_rejected' end, decided_by = ogevia.current_user_id(), decided_at = now(), decision_note = v_note where id = a.id;
  perform ogevia.write_audit(p_organization_id, case when p_approve then 'concurrent_care.urgent_approved' else 'concurrent_care.urgent_rejected' end, 'concurrent_care_approvals', a.id,
    jsonb_build_object('status', 'pending_retro'), jsonb_build_object('status', case when p_approve then 'retro_approved' else 'retro_rejected' end), v_note);
end;
$$;

-- billing classification: pending review is the default; nonbillable needs concurrent_care.approve; payer-authorized needs billing.approve AND documented evidence. Never changes a shift, a punch or payroll.
create function ogevia_api.set_concurrent_care_billing_class(p_organization_id uuid, p_approval_id uuid, p_class text, p_payer_evidence text, p_note text, p_payer_evidence_type text default null, p_payer_reference text default null) returns void
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare a ogevia.concurrent_care_approvals; v_note text := btrim(coalesce(p_note, '')); v_released integer := 0;
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not (ogevia.has_permission(p_organization_id, 'concurrent_care.approve') or ogevia.has_permission(p_organization_id, 'billing.approve')) then raise exception 'You do not have permission to change the billing classification' using errcode = 'OGA03'; end if;
  if length(v_note) < 3 then raise exception 'Enter a reason for the change' using errcode = 'OGV22'; end if;
  perform ogevia.cc_check_billing(p_organization_id, p_class, p_payer_evidence_type, p_payer_reference, p_payer_evidence);
  select * into a from ogevia.concurrent_care_approvals x where x.id = p_approval_id and x.organization_id = p_organization_id for update;
  if not found then raise exception 'Approval not found' using errcode = 'OGN04'; end if;
  -- a decision is final: Pending Billing Review becomes nonbillable or payer-authorized once. To change a decided class, record a new approval (the history stays).
  if a.billing_class <> 'pending_review' then raise exception 'This billing decision is final. Record a new approval to change it.' using errcode = 'OGV22'; end if;
  if p_class = 'pending_review' then raise exception 'Choose nonbillable or payer-authorized' using errcode = 'OGV22'; end if;
  update ogevia.concurrent_care_approvals set billing_class = p_class,
      payer_evidence = case when p_class = 'payer_authorized' then btrim(p_payer_evidence) end, payer_evidence_type = case when p_class = 'payer_authorized' then p_payer_evidence_type end,
      payer_reference = case when p_class = 'payer_authorized' then btrim(p_payer_reference) end,
      payer_verified_by = case when p_class = 'payer_authorized' then ogevia.current_user_id() end, payer_verified_at = case when p_class = 'payer_authorized' then now() end
   where id = a.id;
  if p_class = 'nonbillable' then   -- the additional caregiver's scheduling reservations are released; workers' time and punches are untouched
    update ogevia.authorization_reservations r set released_at = now(), release_reason = 'concurrent_nonbillable'
     where r.released_at is null and r.organization_id = p_organization_id and r.shift_id in (select s.id from ogevia.shifts s where s.concurrent_approval_id = a.id);
    get diagnostics v_released = row_count;
  end if;
  perform ogevia.write_audit(p_organization_id, 'concurrent_care.billing_class_changed', 'concurrent_care_approvals', a.id,
    jsonb_build_object('billing_class', a.billing_class), jsonb_build_object('billing_class', p_class, 'reservations_released', v_released,
      'payer_evidence_type', case when p_class = 'payer_authorized' then p_payer_evidence_type end, 'payer_reference', case when p_class = 'payer_authorized' then btrim(p_payer_reference) end), v_note);
end;
$$;

create function ogevia_api.list_concurrent_care_approvals(p_organization_id uuid, p_client_id uuid default null, p_service_id uuid default null)
returns table (id uuid, client_id uuid, service_id uuid, kind text, status text, reason_label text, reason_detail text, effective_from date, review_by date, max_overlap_minutes integer, billing_class text,
               payer_evidence text, payer_evidence_type text, payer_reference text, payer_verified_by uuid, payer_verified_at timestamptz, urgent_what text, urgent_why_no_advance text, requested_by uuid, requested_at timestamptz, review_due_at timestamptz, overdue boolean, decided_by uuid, decided_at timestamptz,
               decision_note text, expired boolean)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not (ogevia.has_permission(p_organization_id, 'concurrent_care.approve') or ogevia.has_permission(p_organization_id, 'billing.approve')) then raise exception 'You do not have permission to see these approvals' using errcode = 'OGA03'; end if;
  return query select a.id, a.client_id, a.service_id, a.kind, a.status, a.reason_label, a.reason_detail, a.effective_from, a.review_by, a.max_overlap_minutes, a.billing_class,
         a.payer_evidence, a.payer_evidence_type, a.payer_reference, a.payer_verified_by, a.payer_verified_at, a.urgent_what, a.urgent_why_no_advance, a.requested_by, a.requested_at, a.review_due_at,
         (a.status = 'pending_retro' and a.review_due_at < now()), a.decided_by, a.decided_at, a.decision_note,
         (a.status = 'active' and a.review_by < ogevia.cc_local_date(p_organization_id, now()))
    from ogevia.concurrent_care_approvals a
   where a.organization_id = p_organization_id and (p_client_id is null or a.client_id = p_client_id) and (p_service_id is null or a.service_id = p_service_id)
   order by a.requested_at desc;
end;
$$;

-- the queue for Action needed: urgent overlaps waiting for a decision (overdue flagged), approvals that end within 14 days or have ended, and Approval Needed overlaps in the transition window
create function ogevia_api.list_concurrent_care_attention(p_organization_id uuid)
returns table (item text, approval_id uuid, shift_id uuid, client_id uuid, service_id uuid, due_at timestamptz, overdue boolean, detail text)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'concurrent_care.approve') then raise exception 'You do not have permission to see this queue' using errcode = 'OGA03'; end if;
  perform ogevia.cc_remind(p_organization_id);
  return query
    select 'urgent_waiting'::text, a.id, null::uuid, a.client_id, a.service_id, a.review_due_at, a.review_due_at < now(), a.reason_label from ogevia.concurrent_care_approvals a
     where a.organization_id = p_organization_id and a.status = 'pending_retro'
    union all
    select case when a.review_by < ogevia.cc_local_date(p_organization_id, now()) then 'approval_expired' else 'approval_ending' end, a.id, null::uuid, a.client_id, a.service_id, (a.review_by + 1)::timestamptz, a.review_by < ogevia.cc_local_date(p_organization_id, now()), a.reason_label
      from ogevia.concurrent_care_approvals a
     where a.organization_id = p_organization_id and a.status = 'active' and a.kind = 'standing' and a.review_by <= ogevia.cc_local_date(p_organization_id, now()) + 14
    union all
    select 'approval_needed', null::uuid, s.id, s.client_id, s.service_id, (sv.concurrent_legacy_until + 1)::timestamptz, false, 'Overlapping care scheduled without an approval (transition window)'
      from ogevia.shifts s join ogevia.services sv on sv.id = s.service_id
     where s.organization_id = p_organization_id and s.concurrent_approval_needed and s.status = 'scheduled' and s.ends_at > now()
    union all
    select 'approval_needed', null::uuid, s.id, s.client_id, s.service_id, (sv.concurrent_legacy_until + 1)::timestamptz, false, 'Existing overlapping care without an approval'
      from ogevia.shifts s join ogevia.services sv on sv.id = s.service_id
     where s.organization_id = p_organization_id and s.status = 'scheduled' and s.ends_at > now() and s.concurrent_approval_id is null and not s.concurrent_approval_needed and sv.allows_concurrent_care
       and exists (select 1 from ogevia.shifts o where o.organization_id = s.organization_id and o.client_id = s.client_id and o.service_id = s.service_id and o.status = 'scheduled' and o.id <> s.id and o.starts_at < s.ends_at and o.ends_at > s.starts_at)
    order by 6;
end;
$$;

do $$ declare f text; begin
  for f in select unnest(array[
    'get_concurrent_care_settings(uuid)', 'set_concurrent_care_review_hours(uuid, integer, text)', 'list_concurrent_care_reasons(uuid, boolean)', 'save_concurrent_care_reason(uuid, uuid, text, boolean, text)',
    'deactivate_concurrent_care_reason(uuid, uuid, text)', 'create_concurrent_care_approval(uuid, uuid, uuid, text, uuid, text, date, date, integer, text, text, text, text, text)',
    'deactivate_concurrent_care_approval(uuid, uuid, text)', 'request_urgent_concurrent_care(uuid, uuid, uuid, uuid, text, text, text)', 'decide_urgent_concurrent_care(uuid, uuid, boolean, text)',
    'set_concurrent_care_billing_class(uuid, uuid, text, text, text, text, text)', 'list_concurrent_care_approvals(uuid, uuid, uuid)', 'list_concurrent_care_attention(uuid)'])
  loop
    execute format('revoke all on function ogevia_api.%s from public', f);
    execute format('grant execute on function ogevia_api.%s to ogevia_app', f);
  end loop;
end; $$;

-- ================================================================ authorization consumption, billing safeguards, notifications, hours report (owner requirements 2026-12-24, item 1)
-- Four things are kept apart:
--   temporary scheduling reservation  an additional caregiver's shift reserves minutes like any shift while its class is Pending Billing Review;
--   pending billing review            such a shift's visit is NOT billable and does not consume the payer authorization; it cannot be Billing Ready or approved;
--   final authorization consumption   only when management classifies the approval Payer-authorized concurrent billing (evidence required);
--   nonbillable employee time         classification Nonbillable releases the reservations; the visit stays Worked, never billable, never consuming authorization.
-- The additional shift is the one that carries concurrent_approval_id (the shift that created the overlap). The first caregiver's shift is untouched. Worked minutes, punches, time in and out,
-- payroll and EVV records are NEVER modified: every function below changes only what counts against the payer authorization or what may be approved for billing.
create function ogevia.visit_concurrent_class(p_visit_id uuid) returns text language sql stable set search_path = ogevia, pg_temp as $$
  select a.billing_class from ogevia.service_visits v join ogevia.shifts s on s.id = v.scheduled_shift_id join ogevia.concurrent_care_approvals a on a.id = s.concurrent_approval_id where v.id = p_visit_id;
$$;
create function ogevia.visit_billable_held(p_visit_id uuid) returns boolean language sql stable set search_path = ogevia, pg_temp as $$
  select coalesce(ogevia.visit_concurrent_class(p_visit_id) <> 'payer_authorized', false);
$$;
revoke all on function ogevia.visit_concurrent_class(uuid) from public;
revoke all on function ogevia.visit_billable_held(uuid) from public;

CREATE OR REPLACE FUNCTION ogevia.authorization_month_usage(p_lineage_id uuid, p_service_date date, p_exclude_visit_id uuid DEFAULT NULL::uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
  select (
    select coalesce(sum(case when ogevia.visit_billable_held(v.id) then 0 else v.billable_minutes end), 0)
    from ogevia.service_visits v
    join ogevia.client_authorizations a on a.id = v.service_authorization_id
    where a.lineage_id = p_lineage_id
      and v.service_date >= date_trunc('month', p_service_date::timestamp)::date
      and v.service_date < (date_trunc('month', p_service_date::timestamp) + interval '1 month')::date
      and v.status in ('signed', 'administrator_review')
      and v.id is distinct from p_exclude_visit_id
  ) + (
    select coalesce(sum(r.adjustment_minutes), 0)
    from ogevia.billing_rounding_adjustments r
    where r.authorization_lineage_id = p_lineage_id and r.voided_at is null
      and r.service_date >= date_trunc('month', p_service_date::timestamp)::date
      and r.service_date < (date_trunc('month', p_service_date::timestamp) + interval '1 month')::date
  ) + (
    -- 0036: minutes accepted from a late confirmation (the visit row keeps 0 billable).
    select coalesce(sum(d.accepted_minutes), 0)
    from ogevia.visit_review_decisions d
    join ogevia.service_visits v on v.id = d.visit_id
    join ogevia.client_authorizations a on a.id = v.service_authorization_id
    where a.lineage_id = p_lineage_id and d.revoked_at is null and d.decision = 'accept_late_confirmation'
      and v.service_date >= date_trunc('month', p_service_date::timestamp)::date
      and v.service_date < (date_trunc('month', p_service_date::timestamp) + interval '1 month')::date
      and v.status = 'administrator_review'
      and v.id is distinct from p_exclude_visit_id
  )::bigint;
$function$;

CREATE OR REPLACE FUNCTION ogevia.hours_breakdown(p_organization_id uuid, p_month_start date)
 RETURNS TABLE(lineage_id uuid, signed_minutes integer, late_accepted_minutes integer, in_review_minutes integer, rounding_minutes integer, pending_held_minutes integer, pending_unreserved_minutes integer, reserved_ahead_minutes integer, reserved_underway_minutes integer, reserved_reconcile_minutes integer, worked_not_billable_minutes integer, closed_not_billable_held_minutes integer, closed_not_billable_worked_minutes integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
  with bounds as (
    select date_trunc('month', p_month_start::timestamp)::date as m0,
           (date_trunc('month', p_month_start::timestamp) + interval '1 month')::date as m1
  ),
  vis as (
    select va.lineage_id, v.id as visit_id, v.status, coalesce(v.worked_minutes, 0) as worked, (case when ogevia.visit_billable_held(v.id) then 0 else coalesce(v.billable_minutes, 0) end) as billable,
           coalesce((select sum(d.accepted_minutes) from ogevia.visit_review_decisions d
                     where d.visit_id = v.id and d.revoked_at is null and d.decision = 'accept_late_confirmation'), 0)::integer as late_min,
           exists (select 1 from ogevia.visit_review_decisions d
                   where d.visit_id = v.id and d.revoked_at is null and d.decision = 'close_not_billable') as closed_not_billable,
           ogevia.visit_unreserved_pending_minutes(v.id) as unreserved_pending,
           exists (select 1 from ogevia.authorization_reservations r
                   where r.shift_id = v.scheduled_shift_id and r.released_at is null and r.service_date >= b.m0 and r.service_date < b.m1
                     and ogevia.reservation_bucket(r.id) = 'held_review' and not ogevia.reservation_closed_not_billable(r.id)) as held_by_reservation
    from ogevia.service_visits v
    join ogevia.client_authorizations va on va.id = v.service_authorization_id
    cross join bounds b
    where v.organization_id = p_organization_id
      and v.service_date >= b.m0 and v.service_date < b.m1
      and v.status in ('signed', 'administrator_review', 'awaiting_signature')
  ),
  vagg as (
    select x.lineage_id,
           coalesce(sum(x.billable) filter (where x.status = 'signed'), 0)::integer as signed_minutes,
           coalesce(sum(x.late_min) filter (where x.status = 'administrator_review'), 0)::integer as late_accepted_minutes,
           coalesce(sum(x.billable) filter (where x.status = 'administrator_review' and not x.closed_not_billable), 0)::integer as in_review_minutes,
           coalesce(sum(x.billable) filter (where x.status = 'administrator_review' and x.closed_not_billable), 0)::integer as closed_carried_minutes,
           coalesce(sum(x.unreserved_pending), 0)::integer as pending_unreserved_minutes,
           coalesce(sum(x.worked) filter (where x.status = 'administrator_review' and x.closed_not_billable), 0)::integer as closed_worked_minutes,
           coalesce(sum(greatest(x.worked - (x.billable + case when x.status = 'administrator_review' then x.late_min else 0 end), 0)) filter (
             where x.status in ('signed', 'administrator_review') and not x.held_by_reservation and x.unreserved_pending = 0), 0)::integer as worked_not_billable_minutes
    from vis x group by x.lineage_id
  ),
  radj as (
    select r.authorization_lineage_id as lineage_id, coalesce(sum(r.adjustment_minutes), 0)::integer as rounding_minutes
    from ogevia.billing_rounding_adjustments r cross join bounds b
    where r.organization_id = p_organization_id and r.voided_at is null and r.service_date >= b.m0 and r.service_date < b.m1
    group by r.authorization_lineage_id
  ),
  res as (
    select r.authorization_lineage_id as lineage_id,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket = 'held_review' and not rb.closed), 0)::integer as pending_held_minutes,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket = 'held_review' and rb.closed), 0)::integer as closed_held_minutes,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket = 'ahead'), 0)::integer as ahead_minutes,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket = 'underway'), 0)::integer as underway_minutes,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket in ('unreconciled', 'awaiting_record')), 0)::integer as reconcile_minutes
    from ogevia.authorization_reservations r cross join bounds b
    cross join lateral (select ogevia.reservation_bucket(r.id) as bucket, ogevia.reservation_closed_not_billable(r.id) as closed) rb
    where r.organization_id = p_organization_id and r.released_at is null and r.service_date >= b.m0 and r.service_date < b.m1 and rb.bucket is not null
    group by r.authorization_lineage_id
  ),
  ids as (select vagg.lineage_id from vagg union select radj.lineage_id from radj union select res.lineage_id from res)
  select i.lineage_id,
         coalesce(g.signed_minutes, 0), coalesce(g.late_accepted_minutes, 0), coalesce(g.in_review_minutes, 0), coalesce(a.rounding_minutes, 0),
         coalesce(s.pending_held_minutes, 0), coalesce(g.pending_unreserved_minutes, 0),
         coalesce(s.ahead_minutes, 0), coalesce(s.underway_minutes, 0), coalesce(s.reconcile_minutes, 0),
         coalesce(g.worked_not_billable_minutes, 0),
         (coalesce(g.closed_carried_minutes, 0) + coalesce(s.closed_held_minutes, 0))::integer,
         coalesce(g.closed_worked_minutes, 0)
  from ids i
  left join vagg g on g.lineage_id = i.lineage_id
  left join radj a on a.lineage_id = i.lineage_id
  left join res s on s.lineage_id = i.lineage_id;
$function$;

CREATE OR REPLACE FUNCTION ogevia_api.list_monthly_service_summary(p_organization_id uuid, p_month_start date, p_client_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(client_id uuid, client_code text, service_id uuid, service_code text, service_name text, authorization_lineage_id uuid, authorization_period_start date, authorization_period_end date, authorized_minutes integer, worked_minutes integer, verified_minutes integer, billable_minutes integer, remaining_minutes integer, review_minutes integer, visit_count integer, reserved_minutes integer, adjustment_minutes integer, committed_minutes integer, over_limit_minutes integer, utilization_percent double precision, authorization_tier text, days_until_expiry integer, expiring_soon boolean, reserved_ahead_minutes integer, reserved_underway_minutes integer, reserved_review_minutes integer, reserved_reconcile_minutes integer, hours_billable_minutes integer, hours_rounding_minutes integer, hours_pending_minutes integer, hours_pending_review_minutes integer, hours_pending_held_minutes integer, hours_pending_unreserved_minutes integer, hours_reserved_minutes integer, hours_left_minutes integer, hours_over_limit_minutes integer, hours_worked_not_billable_minutes integer, hours_closed_not_billable_held_minutes integer, hours_closed_not_billable_worked_minutes integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
  with bounds as (
    select
      date_trunc('month', p_month_start::timestamp)::date as month_start,
      (date_trunc('month', p_month_start::timestamp) + interval '1 month')::date as month_end
  ),
  ranked_authorizations as (
    select
      a.*,
      row_number() over (
        partition by a.lineage_id
        order by a.version_number desc
      ) as version_rank
    from ogevia.client_authorizations a
    cross join bounds b
    where a.organization_id = p_organization_id
      and (p_client_id is null or a.client_id = p_client_id)
      and a.deleted_at is null
      and a.period_start < b.month_end
      and a.period_end >= b.month_start
  ),
  authorizations as (
    select *
    from ranked_authorizations
    where version_rank = 1
  ),
  usage as (
    select
      va.lineage_id,
      coalesce(sum(v.worked_minutes), 0)::integer as worked_minutes,
      coalesce(sum(v.verified_minutes), 0)::integer as verified_minutes,
      coalesce(sum((case when ogevia.visit_billable_held(v.id) then 0 else v.billable_minutes end) + (select coalesce(sum(d.accepted_minutes), 0) from ogevia.visit_review_decisions d where d.visit_id = v.id and d.revoked_at is null and d.decision = 'accept_late_confirmation')), 0)::integer as billable_minutes,
      coalesce(sum(v.worked_minutes) filter (where v.status = 'administrator_review'), 0)::integer as review_minutes,
      count(*)::integer as visit_count
    from ogevia.service_visits v
    join ogevia.client_authorizations va on va.id = v.service_authorization_id
    cross join bounds b
    where v.organization_id = p_organization_id
      and (p_client_id is null or v.client_id = p_client_id)
      and v.service_date >= b.month_start
      and v.service_date < b.month_end
      and v.status in ('signed', 'administrator_review')
    group by va.lineage_id
  ),
  -- Time held by assigned Care Request shifts that no signed visit has
  -- consumed yet (released when the linked visit is signed, 0013). The
  -- assignment cap counts it, so "remaining" must too.
  -- Approved billing rounding adjustments (0029) consume (or return) authorized time.
  adjusted as (
    select r.authorization_lineage_id as lineage_id, coalesce(sum(r.adjustment_minutes), 0)::integer as adjustment_minutes
    from ogevia.billing_rounding_adjustments r
    cross join bounds b
    where r.organization_id = p_organization_id and r.voided_at is null
      and r.service_date >= b.month_start and r.service_date < b.month_end
    group by r.authorization_lineage_id
  ),
  reserved as (
    -- 0067: the same reserved total as before, split by lifecycle bucket (ogevia.reservation_bucket) so every reserved minute is shown somewhere:
    -- ahead (shift not started), underway (started, or a visit still open), review (held while a linked visit is in review) and reconcile (the shift
    -- ended with no visit record: nothing is released until a person decides). ahead + underway + review + reconcile = reserved.
    select r.authorization_lineage_id as lineage_id, coalesce(sum(r.reserved_minutes), 0)::integer as reserved_minutes,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket = 'ahead'), 0)::integer as ahead_minutes,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket = 'underway'), 0)::integer as underway_minutes,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket = 'held_review'), 0)::integer as review_minutes,
           coalesce(sum(r.reserved_minutes) filter (where rb.bucket in ('unreconciled', 'awaiting_record')), 0)::integer as reconcile_minutes
    from ogevia.authorization_reservations r
    cross join bounds b
    cross join lateral (select ogevia.reservation_bucket(r.id) as bucket) rb
    where r.organization_id = p_organization_id
      and r.released_at is null
      and r.service_date >= b.month_start
      and r.service_date < b.month_end
      and rb.bucket is not null
    group by r.authorization_lineage_id
  )
  select
    c.id,
    coalesce(nullif(btrim(c.caregiver_display_code), ''), c.client_code),
    sv.id,
    sv.code,
    sv.name,
    a.lineage_id,
    a.period_start,
    a.period_end,
    a.monthly_authorized_minutes,
    coalesce(u.worked_minutes, 0),
    coalesce(u.verified_minutes, 0),
    coalesce(u.billable_minutes, 0),
    a.monthly_authorized_minutes - (coalesce(u.billable_minutes, 0) + coalesce(ad.adjustment_minutes, 0) + coalesce(rs.reserved_minutes, 0)),
    coalesce(u.review_minutes, 0),
    coalesce(u.visit_count, 0),
    coalesce(rs.reserved_minutes, 0),
    coalesce(ad.adjustment_minutes, 0),
    (coalesce(u.billable_minutes, 0) + coalesce(ad.adjustment_minutes, 0) + coalesce(rs.reserved_minutes, 0)),
    greatest((coalesce(u.billable_minutes, 0) + coalesce(ad.adjustment_minutes, 0) + coalesce(rs.reserved_minutes, 0)) - a.monthly_authorized_minutes, 0),
    case when a.monthly_authorized_minutes > 0 then round((100.0 * (coalesce(hb.signed_minutes,0)+coalesce(hb.late_accepted_minutes,0)+coalesce(hb.in_review_minutes,0)+coalesce(hb.rounding_minutes,0)+coalesce(hb.pending_held_minutes,0)+coalesce(hb.pending_unreserved_minutes,0)+coalesce(hb.reserved_ahead_minutes,0)+coalesce(hb.reserved_underway_minutes,0)+coalesce(hb.reserved_reconcile_minutes,0)+coalesce(hb.closed_not_billable_held_minutes,0)) / a.monthly_authorized_minutes)::numeric, 1)::double precision end,
    ogevia.authorization_tier((coalesce(hb.signed_minutes,0)+coalesce(hb.late_accepted_minutes,0)+coalesce(hb.in_review_minutes,0)+coalesce(hb.rounding_minutes,0)+coalesce(hb.pending_held_minutes,0)+coalesce(hb.pending_unreserved_minutes,0)+coalesce(hb.reserved_ahead_minutes,0)+coalesce(hb.reserved_underway_minutes,0)+coalesce(hb.reserved_reconcile_minutes,0)+coalesce(hb.closed_not_billable_held_minutes,0)), a.monthly_authorized_minutes),
    (a.period_end - ogevia.organization_local_date(p_organization_id, now())),
    (a.period_end - ogevia.organization_local_date(p_organization_id, now())) between 0 and 30,
    coalesce(rs.ahead_minutes, 0), coalesce(rs.underway_minutes, 0), coalesce(rs.review_minutes, 0), coalesce(rs.reconcile_minutes, 0),
    (coalesce(hb.signed_minutes, 0) + coalesce(hb.late_accepted_minutes, 0))::integer,
    coalesce(hb.rounding_minutes, 0),
    (coalesce(hb.in_review_minutes, 0) + coalesce(hb.pending_held_minutes, 0) + coalesce(hb.pending_unreserved_minutes, 0))::integer,
    coalesce(hb.in_review_minutes, 0),
    coalesce(hb.pending_held_minutes, 0),
    coalesce(hb.pending_unreserved_minutes, 0),
    (coalesce(hb.reserved_ahead_minutes, 0) + coalesce(hb.reserved_underway_minutes, 0) + coalesce(hb.reserved_reconcile_minutes, 0)+coalesce(hb.closed_not_billable_held_minutes,0))::integer,
    (a.monthly_authorized_minutes - (coalesce(hb.signed_minutes,0)+coalesce(hb.late_accepted_minutes,0)+coalesce(hb.in_review_minutes,0)+coalesce(hb.rounding_minutes,0)+coalesce(hb.pending_held_minutes,0)+coalesce(hb.pending_unreserved_minutes,0)+coalesce(hb.reserved_ahead_minutes,0)+coalesce(hb.reserved_underway_minutes,0)+coalesce(hb.reserved_reconcile_minutes,0)+coalesce(hb.closed_not_billable_held_minutes,0)))::integer,
    greatest((coalesce(hb.signed_minutes,0)+coalesce(hb.late_accepted_minutes,0)+coalesce(hb.in_review_minutes,0)+coalesce(hb.rounding_minutes,0)+coalesce(hb.pending_held_minutes,0)+coalesce(hb.pending_unreserved_minutes,0)+coalesce(hb.reserved_ahead_minutes,0)+coalesce(hb.reserved_underway_minutes,0)+coalesce(hb.reserved_reconcile_minutes,0)+coalesce(hb.closed_not_billable_held_minutes,0)) - a.monthly_authorized_minutes, 0)::integer,
    coalesce(hb.worked_not_billable_minutes, 0),
    coalesce(hb.closed_not_billable_held_minutes, 0),
    coalesce(hb.closed_not_billable_worked_minutes, 0)
  from authorizations a
  join ogevia.clients c
    on c.id = a.client_id
   and c.organization_id = a.organization_id
  join ogevia.services sv
    on sv.id = a.service_id
   and sv.organization_id = a.organization_id
  left join usage u on u.lineage_id = a.lineage_id
  left join reserved rs on rs.lineage_id = a.lineage_id
  left join adjusted ad on ad.lineage_id = a.lineage_id
  left join ogevia.hours_breakdown(p_organization_id, p_month_start) hb on hb.lineage_id = a.lineage_id
  where ogevia.require_actor() is not null
    and ogevia.is_active_member(p_organization_id)
    and ogevia.has_permission(p_organization_id, 'visits.read')
  order by sv.name, sv.code, a.period_start;
$function$;

CREATE OR REPLACE FUNCTION ogevia_api.get_utilisation_overview(p_organization_id uuid, p_month_start date, p_office_id uuid, p_no_office boolean)
 RETURNS TABLE(service_id uuid, service_code text, service_name text, client_count integer, authorized_minutes integer, scheduled_minutes integer, worked_minutes integer, billable_minutes integer, review_minutes integer, approved_minutes integer, remaining_minutes integer, lineages_without_rate integer, billable_value_cents bigint, approved_value_cents bigint, unused_value_cents bigint, committed_minutes integer, over_limit_minutes integer, near_limit_authorizations integer, critical_authorizations integer, expiring_authorizations integer, reserved_minutes integer, held_review_minutes integer, needs_reconciliation_minutes integer, hours_billable_minutes integer, hours_rounding_minutes integer, hours_pending_minutes integer, hours_reserved_minutes integer, hours_left_minutes integer, hours_over_limit_minutes integer, hours_worked_not_billable_minutes integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
  with ctx as (
    select ogevia.require_actor() as actor,
           ogevia.is_active_member(p_organization_id)
             and ogevia.has_permission(p_organization_id, 'visits.read') as can_read,
           ogevia.has_permission(p_organization_id, 'billing.read') as can_see_money,
           date_trunc('month', p_month_start::timestamp)::date as m0,
           (date_trunc('month', p_month_start::timestamp) + interval '1 month')::date as m1
  ),
  -- One row per client/service/lineage; the latest version only (0010).
  -- 0132: an optional location. The rule is the one every Office filter uses (people-facets): ANY of the client's offices (primary or secondary) is the chosen one;
  -- p_no_office keeps only clients with no office; choosing both returns nothing. Neither = the whole agency, exactly as before.
  summary as (
    select s.* from ctx, ogevia_api.list_monthly_service_summary(p_organization_id, ctx.m0, null) s
    where ctx.can_read
      and not (p_office_id is not null and p_no_office)
      and (    (p_office_id is null and not p_no_office)
            or (p_office_id is not null and exists (select 1 from ogevia.office_assignments oa where oa.organization_id = p_organization_id and oa.client_id = s.client_id and oa.office_id = p_office_id))
            or (p_no_office and not exists (select 1 from ogevia.office_assignments oa where oa.organization_id = p_organization_id and oa.client_id = s.client_id)) )
  ),
  lineage_rate as (
    select distinct on (a.lineage_id) a.lineage_id, a.hourly_rate_cents
    from ogevia.client_authorizations a
    join summary su on su.authorization_lineage_id = a.lineage_id
    order by a.lineage_id, a.version_number desc
  ),
  visit_values as (
    select va.lineage_id,
           sum((case when ogevia.visit_billable_held(v.id) then 0 else v.billable_minutes end)::numeric / 60 * va.hourly_rate_cents) filter (where va.hourly_rate_cents is not null) as billable_value,
           coalesce(sum(b.approved_minutes), 0)::integer as approved_minutes,
           sum(b.amount_cents) as approved_value
    from ctx
    join ogevia.service_visits v on v.organization_id = p_organization_id
     and v.service_date >= ctx.m0 and v.service_date < ctx.m1
     and v.status in ('signed', 'administrator_review')
    join ogevia.client_authorizations va on va.id = v.service_authorization_id
    left join ogevia.billing_approvals b on b.visit_id = v.id and b.voided_at is null
    where ctx.can_read
    group by va.lineage_id
  ),
  per_service as (
    select su.service_id, su.service_code, su.service_name,
           count(distinct su.client_id)::integer as client_count,
           sum(su.authorized_minutes)::integer as authorized_minutes,
           sum(su.worked_minutes)::integer as worked_minutes,
           sum(su.billable_minutes)::integer as billable_minutes,
           sum(su.review_minutes)::integer as review_minutes,
           coalesce(sum(vv.approved_minutes), 0)::integer as approved_minutes,
           -- 0057: what can still be scheduled is the sum of each authorization's unused time; an authorization over its limit never
           -- reduces another one's. The overage is reported beside it (authorized - committed = remaining - over limit).
           sum(greatest(su.remaining_minutes, 0))::integer as remaining_minutes,
           sum(su.committed_minutes)::integer as committed_minutes,
           sum(su.over_limit_minutes)::integer as over_limit_minutes,
           -- 0067: scheduled = reserved time not yet delivered (ahead + underway), from the reservation ledger in the agency's local month, so a shift that has
           -- already started is shown (F6) and the same reserved minutes feed every screen. Held-for-review and needs-reconciliation are shown apart.
           sum(su.reserved_ahead_minutes + su.reserved_underway_minutes)::integer as scheduled_minutes,
           sum(su.reserved_minutes)::integer as reserved_minutes,
           sum(su.reserved_review_minutes)::integer as held_review_minutes,
           sum(su.reserved_reconcile_minutes)::integer as needs_reconciliation_minutes,
           -- 0079: the same buckets as the per-authorization rows. hours_left sums ONLY the authorizations that still have time left and hours_over_limit sums
           -- the authorizations that are over; they are never netted against each other (an overage on one authorization does not use another one's time).
           sum(su.hours_billable_minutes)::integer as hours_billable_minutes,
           sum(su.hours_rounding_minutes)::integer as hours_rounding_minutes,
           sum(su.hours_pending_minutes)::integer as hours_pending_minutes,
           sum(su.hours_reserved_minutes)::integer as hours_reserved_minutes,
           sum(greatest(su.hours_left_minutes, 0))::integer as hours_left_minutes,
           sum(su.hours_over_limit_minutes)::integer as hours_over_limit_minutes,
           sum(su.hours_worked_not_billable_minutes)::integer as hours_worked_not_billable_minutes,
           (count(*) filter (where su.authorization_tier = 'near_limit'))::integer as near_limit_authorizations,
           (count(*) filter (where su.authorization_tier = 'critical'))::integer as critical_authorizations,
           (count(*) filter (where su.expiring_soon))::integer as expiring_authorizations,
           count(*) filter (where lr.hourly_rate_cents is null)::integer as lineages_without_rate,
           round(sum(vv.billable_value))::bigint as billable_value,
           sum(vv.approved_value)::bigint as approved_value,
           round(sum(greatest(su.remaining_minutes, 0)::numeric / 60 * lr.hourly_rate_cents) filter (where lr.hourly_rate_cents is not null))::bigint as unused_value
    from summary su
    left join lineage_rate lr on lr.lineage_id = su.authorization_lineage_id
    left join visit_values vv on vv.lineage_id = su.authorization_lineage_id
    group by su.service_id, su.service_code, su.service_name
  )
  select ps.service_id, ps.service_code, ps.service_name, ps.client_count, ps.authorized_minutes,
         ps.scheduled_minutes, ps.worked_minutes, ps.billable_minutes, ps.review_minutes,
         ps.approved_minutes, ps.remaining_minutes, ps.lineages_without_rate,
         case when ctx.can_see_money then ps.billable_value end,
         case when ctx.can_see_money then ps.approved_value end,
         case when ctx.can_see_money then ps.unused_value end,
         ps.committed_minutes, ps.over_limit_minutes, ps.near_limit_authorizations, ps.critical_authorizations, ps.expiring_authorizations,
         ps.reserved_minutes, ps.held_review_minutes, ps.needs_reconciliation_minutes,
         ps.hours_billable_minutes, ps.hours_rounding_minutes, ps.hours_pending_minutes, ps.hours_reserved_minutes, ps.hours_left_minutes, ps.hours_over_limit_minutes,
         ps.hours_worked_not_billable_minutes
  from ctx
  join per_service ps on true
  where ctx.actor is not null and ctx.can_read
  order by ps.service_name, ps.service_code;
$function$;

CREATE OR REPLACE FUNCTION ogevia.rounding_units(p_organization_id uuid, p_from date, p_to date)
 RETURNS TABLE(unit_kind text, unit_key text, visit_id uuid, authorization_lineage_id uuid, client_id uuid, service_id uuid, service_date date, payer text, policy_id uuid, covered_visit_ids uuid[], visit_count integer, first_time_in timestamp with time zone, last_time_out timestamp with time zone, worked_minutes integer, billable_minutes integer, approved_minutes integer, all_approved boolean, open_visits integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
  with v as (
    select sv.*, a.lineage_id, a.payer, (ogevia.rounding_policy_for(p_organization_id, a.payer, sv.service_id, sv.service_date)) as pol,
           (select b.approved_minutes from ogevia.billing_approvals b where b.visit_id = sv.id and b.voided_at is null) as appr
    from ogevia.service_visits sv
    join ogevia.client_authorizations a on a.id = sv.service_authorization_id
    where sv.organization_id = p_organization_id and sv.service_date between p_from and p_to
      and not ogevia.visit_billable_held(sv.id)
      and (sv.status = 'signed'
           or (sv.status = 'administrator_review'
               and exists (select 1 from ogevia.billing_approvals b2 where b2.visit_id = sv.id and b2.voided_at is null)))
  ), u as (
    select case when (v.pol).basis = 'daily_total' and (v.pol).method <> 'none' then 'day' else 'visit' end as kind, v.*
    from v
  )
  select u.kind,
         case when u.kind = 'day' then u.lineage_id::text || ':' || u.service_date::text else min(u.id::text) end,
         case when u.kind = 'visit' then (array_agg(u.id))[1] end,
         u.lineage_id, (array_agg(u.client_id))[1], (array_agg(u.service_id))[1], u.service_date, (array_agg(u.payer))[1],
         (array_agg((u.pol).id))[1], array_agg(u.id order by u.time_in), count(*)::integer, min(u.time_in), max(u.time_out),
         sum(u.worked_minutes)::integer, sum(u.billable_minutes)::integer, sum(u.appr)::integer, bool_and(u.appr is not null),
         (select count(*)::integer from ogevia.service_visits o join ogevia.client_authorizations oa on oa.id = o.service_authorization_id
          where u.kind = 'day' and oa.lineage_id = u.lineage_id and o.service_date = u.service_date
            and (o.status in ('draft', 'awaiting_signature')
                 or (o.status = 'administrator_review'
                     and not exists (select 1 from ogevia.billing_approvals b3 where b3.visit_id = o.id and b3.voided_at is null))))
  from u
  group by u.kind, u.lineage_id, u.service_date, case when u.kind = 'day' then null else u.id end;
$function$;

CREATE OR REPLACE FUNCTION ogevia.visit_billing_state(p_visit_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'ogevia', 'pg_temp'
AS $function$
  select case
    when exists (select 1 from ogevia.billing_approvals b where b.visit_id = v.id and b.voided_at is null) then 'approved_for_billing'
    when v.status not in ('signed', 'administrator_review') then null
    when ogevia.visit_concurrent_class(v.id) = 'pending_review' then 'concurrent_billing_review'
    when ogevia.visit_concurrent_class(v.id) = 'nonbillable' then 'reviewed_not_billable'
    when d.decision = 'close_not_billable' then 'reviewed_not_billable'
    -- 0071: the authorization was lowered after this visit was confirmed and no one has confirmed it is still billable: back to review (never changes the visit or its minutes)
    when exists (select 1 from ogevia.visit_authorization_reviews h where h.visit_id = v.id and h.resolved_at is null) then 'needs_correction'
    when v.status = 'signed' or d.decision in ('accept_capped_billable', 'accept_late_confirmation') then
      case when exists (select 1 from ogevia.billing_approvals b where b.visit_id = v.id and b.voided_at is not null) then 'voided' else 'ready_for_review' end
    when ogevia.visit_recovery_state(v.id) = 'awaiting_response' then 'waiting_for_signature'
    when ogevia.visit_recovery_state(v.id) = 'response_to_review' then 'late_response_to_review'
    else 'needs_correction'
  end
  from ogevia.service_visits v
  left join ogevia.visit_review_decisions d on d.visit_id = v.id and d.revoked_at is null
  where v.id = p_visit_id;
$function$;

-- a shift whose approval is already classified Nonbillable never reserves authorization (inserted already released)
create function ogevia.cc_reservation_guard() returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
begin
  if new.released_at is null and exists (select 1 from ogevia.shifts s join ogevia.concurrent_care_approvals a on a.id = s.concurrent_approval_id where s.id = new.shift_id and a.billing_class = 'nonbillable') then
    new.released_at := now(); new.release_reason := 'concurrent_nonbillable';
  end if;
  return new;
end;
$$;
create trigger cc_reservation_guard before insert on ogevia.authorization_reservations for each row execute function ogevia.cc_reservation_guard();

-- billing approval is a human action; for overlap visits it needs a payer-authorized classification first
create function ogevia.cc_billing_approval_guard() returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
declare v_class text;
begin
  v_class := ogevia.visit_concurrent_class(new.visit_id);
  if v_class = 'pending_review' then raise exception 'This visit is additional caregiver time under Concurrent Care. Management must classify it before it can be approved for billing.' using errcode = 'OGC09'; end if;
  if v_class = 'nonbillable' then raise exception 'This visit is additional caregiver time classified as nonbillable. It cannot be approved for billing.' using errcode = 'OGC09'; end if;
  return new;
end;
$$;
create trigger cc_billing_approval_guard before insert on ogevia.billing_approvals for each row execute function ogevia.cc_billing_approval_guard();

-- notifications: a new category, added to the 0158 list without touching existing rows
alter table ogevia.user_notifications drop constraint user_notifications_category_check;
alter table ogevia.user_notifications add constraint user_notifications_category_check check (category in ('cover_shift', 'cover_office', 'availability_request', 'care_offer', 'concurrent_care'));
alter table ogevia.concurrent_care_approvals add column escalated_at timestamptz;

create function ogevia.cc_notify(p_organization_id uuid, p_dedupe text, p_title text, p_body text, p_owners_only boolean default false) returns integer language plpgsql set search_path = ogevia, pg_temp as $$
declare v_n integer;
begin
  insert into ogevia.user_notifications (organization_id, recipient_user_id, category, title, body, link, dedupe_key, in_app)
  select p_organization_id, m.user_id, 'concurrent_care', p_title, p_body, '/settings/services', p_dedupe, true
    from ogevia.organization_memberships m
   where m.organization_id = p_organization_id and m.status = 'active' and (not p_owners_only or m.role = 'organization_owner')
     and exists (select 1 from ogevia.role_permissions rp where rp.role = m.role and rp.permission_key = 'concurrent_care.approve')
  on conflict (organization_id, recipient_user_id, dedupe_key) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function ogevia.cc_notify(uuid, text, text, text, boolean) from public;

-- reminders and escalation, generated when management opens the queue (no new scheduled job): overdue urgent overlaps (daily, then escalated to the Owner once), standing approvals ending within 7 days,
-- and the transition window ending within 3 days while overlaps still need an approval. Never blocks scheduling, punches or payroll.
create function ogevia.cc_remind(p_organization_id uuid) returns void language plpgsql set search_path = ogevia, pg_temp as $$
declare r record; v_today date := ogevia.cc_local_date(p_organization_id, now());
begin
  for r in select a.id from ogevia.concurrent_care_approvals a where a.organization_id = p_organization_id and a.status = 'pending_retro' and a.review_due_at < now() loop
    perform ogevia.cc_notify(p_organization_id, 'cc-overdue-' || r.id || '-' || v_today, 'Urgent overlap review overdue', 'An urgent overlapping-care record is past the agency review time. Open Services to decide it.');
    update ogevia.concurrent_care_approvals set escalated_at = now() where id = r.id and escalated_at is null;
    if found then
      perform ogevia.cc_notify(p_organization_id, 'cc-escalated-' || r.id, 'Escalation: urgent overlap not reviewed', 'An urgent overlapping-care record has not been decided within the review time.', true);
      perform ogevia.write_audit(p_organization_id, 'concurrent_care.urgent_escalated', 'concurrent_care_approvals', r.id, null, jsonb_build_object('escalated', true), null);
    end if;
  end loop;
  for r in select a.id from ogevia.concurrent_care_approvals a where a.organization_id = p_organization_id and a.status = 'active' and a.kind = 'standing' and a.review_by between v_today and v_today + 7 loop
    perform ogevia.cc_notify(p_organization_id, 'cc-ending-' || r.id, 'Concurrent care approval ending soon', 'A standing approval for overlapping care ends within 7 days. Review it under Services.');
  end loop;
  for r in select sv.id, sv.concurrent_legacy_until u from ogevia.services sv where sv.organization_id = p_organization_id and sv.concurrent_legacy_until between v_today and v_today + 3
              and exists (select 1 from ogevia.shifts s where s.service_id = sv.id and s.concurrent_approval_needed and s.status = 'scheduled' and s.ends_at > now()) loop
    perform ogevia.cc_notify(p_organization_id, 'cc-window-' || r.id || '-' || r.u, 'Overlapping care needs approvals before the transition ends', 'Overlapping care is scheduled without an approval. The transition window is ending. Open Services.');
  end loop;
end;
$$;
revoke all on function ogevia.cc_remind(uuid) from public;

-- the hours picture for overlap care, per classification, for one agency-local month
create function ogevia_api.get_concurrent_care_hours(p_organization_id uuid, p_month_start date)
returns table (billing_class text, additional_shifts integer, scheduled_minutes integer, live_reserved_minutes integer, released_reservation_minutes integer, worked_minutes integer, held_from_authorization_minutes integer)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_m0 date := date_trunc('month', p_month_start::timestamp)::date;
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not (ogevia.has_permission(p_organization_id, 'concurrent_care.approve') or ogevia.has_permission(p_organization_id, 'billing.approve')) then raise exception 'You do not have permission to see this report' using errcode = 'OGA03'; end if;
  return query
    select a.billing_class, count(distinct s.id)::integer,
           coalesce(sum(extract(epoch from (s.ends_at - s.starts_at)) / 60) filter (where s.status = 'scheduled'), 0)::integer,
           coalesce((select sum(r.reserved_minutes) from ogevia.authorization_reservations r where r.shift_id = any(array_agg(s.id)) and r.released_at is null), 0)::integer,
           coalesce((select sum(r.reserved_minutes) from ogevia.authorization_reservations r where r.shift_id = any(array_agg(s.id)) and r.release_reason = 'concurrent_nonbillable'), 0)::integer,
           coalesce((select sum(v.worked_minutes) from ogevia.service_visits v where v.scheduled_shift_id = any(array_agg(s.id))), 0)::integer,
           case when a.billing_class = 'payer_authorized' then 0 else coalesce((select sum(v.worked_minutes) from ogevia.service_visits v where v.scheduled_shift_id = any(array_agg(s.id))), 0)::integer end
      from ogevia.shifts s join ogevia.concurrent_care_approvals a on a.id = s.concurrent_approval_id
     where s.organization_id = p_organization_id and ogevia.cc_local_date(p_organization_id, s.starts_at) >= v_m0 and ogevia.cc_local_date(p_organization_id, s.starts_at) < (v_m0 + interval '1 month')::date
     group by a.billing_class order by a.billing_class;
end;
$$;
revoke all on function ogevia_api.get_concurrent_care_hours(uuid, date) from public;
grant execute on function ogevia_api.get_concurrent_care_hours(uuid, date) to ogevia_app;

-- one read for the management screen: what the caller may see, nothing else (a part the caller has no permission for is null, never an error). Clients appear by their random code only.
create function ogevia_api.get_concurrent_care_overview(p_organization_id uuid) returns jsonb
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_appr boolean; v_rsn boolean; v_cfg boolean; v_bill boolean; v_sched boolean; v_out jsonb;
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  v_appr := ogevia.has_permission(p_organization_id, 'concurrent_care.approve'); v_rsn := ogevia.has_permission(p_organization_id, 'concurrent_care.reasons');
  v_cfg := ogevia.has_permission(p_organization_id, 'services.manage'); v_bill := ogevia.has_permission(p_organization_id, 'billing.approve'); v_sched := ogevia.has_permission(p_organization_id, 'shifts.manage');
  if not (v_appr or v_rsn or v_cfg or v_bill or v_sched) then raise exception 'You do not have permission to see Concurrent Care' using errcode = 'OGA03'; end if;
  if v_appr or v_rsn then perform ogevia.ensure_concurrent_care_reasons(p_organization_id); end if;
  v_out := jsonb_build_object(
    'permissions', jsonb_build_object('approve', v_appr, 'reasons', v_rsn, 'configure', v_cfg, 'billing', v_bill, 'record_urgent', v_appr or v_sched),
    'review_hours', case when v_cfg or v_appr then coalesce((select c.review_hours from ogevia.concurrent_care_settings c where c.organization_id = p_organization_id), 24) end,
    'reasons', case when v_appr or v_rsn then (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'label', r.label, 'requires_detail', r.requires_detail, 'is_standard', r.is_standard, 'active', r.active, 'supersedes_id', r.supersedes_id) order by r.active desc, r.sort_order, r.label), '[]'::jsonb)
                                                from ogevia.concurrent_care_reasons r where r.organization_id = p_organization_id) end,
    'services', case when v_cfg or v_sched or v_appr then (select coalesce(jsonb_agg(jsonb_build_object('id', sv.id, 'name', sv.name, 'allows_concurrent_care', sv.allows_concurrent_care, 'legacy_until', sv.concurrent_legacy_until) order by sv.name), '[]'::jsonb)
                                                from ogevia.services sv where sv.organization_id = p_organization_id and sv.deleted_at is null) end,
    'approvals', case when v_appr or v_bill then (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'client_id', a.client_id, 'client_code', c.client_code, 'service_id', a.service_id, 'service_name', sv.name, 'kind', a.kind, 'status', a.status,
                                                  'reason_label', a.reason_label, 'reason_detail', a.reason_detail, 'effective_from', a.effective_from, 'review_by', a.review_by, 'max_overlap_minutes', a.max_overlap_minutes, 'billing_class', a.billing_class,
                                                  'payer_evidence_type', a.payer_evidence_type, 'payer_reference', a.payer_reference, 'payer_verified_at', a.payer_verified_at, 'urgent_what', a.urgent_what, 'urgent_why_no_advance', a.urgent_why_no_advance,
                                                  'requested_at', a.requested_at, 'review_due_at', a.review_due_at, 'decided_at', a.decided_at, 'decision_note', a.decision_note,
                                                  'overdue', (a.status = 'pending_retro' and a.review_due_at < now()), 'expired', (a.status = 'active' and a.review_by < ogevia.cc_local_date(p_organization_id, now()))) order by a.requested_at desc), '[]'::jsonb)
                                                from ogevia.concurrent_care_approvals a join ogevia.clients c on c.id = a.client_id join ogevia.services sv on sv.id = a.service_id where a.organization_id = p_organization_id) end,
    'clients', case when v_appr or v_sched then (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'code', coalesce(nullif(btrim(c.caregiver_display_code), ''), c.client_code)) order by c.client_code), '[]'::jsonb)
                                                from ogevia.clients c where c.organization_id = p_organization_id and c.deleted_at is null and c.status = 'active') end);
  if v_appr then
    v_out := v_out || jsonb_build_object('attention', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from ogevia_api.list_concurrent_care_attention(p_organization_id) x));
  end if;
  return v_out;
end;
$$;
revoke all on function ogevia_api.get_concurrent_care_overview(uuid) from public;
grant execute on function ogevia_api.get_concurrent_care_overview(uuid) to ogevia_app;

-- same-day time changes: the notes of a visit with WHO recorded each one (the caregiver, or office staff by name). Read-only, visits.read. The 0146 function stays for older callers.
create function ogevia_api.list_visit_time_change_history(p_organization_id uuid, p_visit_id uuid)
returns table (id uuid, recorded_at timestamptz, recorded_by uuid, recorded_by_name text, recorded_by_caregiver boolean, client_requested boolean, verbal boolean, reason text, scheduled_starts_at timestamptz, scheduled_ends_at timestamptz, actual_time_in timestamptz)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'visits.read') then raise exception 'Visit report access required' using errcode = 'OGA03'; end if;
  return query select n.id, n.recorded_at, n.recorded_by, coalesce(nullif(btrim(u.display_name), ''), 'Staff member'), (v.caregiver_user_id = n.recorded_by), n.client_requested, n.verbal, n.reason, n.scheduled_starts_at, n.scheduled_ends_at, n.actual_time_in
    from ogevia.visit_time_change_notes n join ogevia.service_visits v on v.id = n.visit_id left join ogevia.app_users u on u.id = n.recorded_by
   where n.organization_id = p_organization_id and n.visit_id = p_visit_id order by n.recorded_at, n.id;
end;
$$;
revoke all on function ogevia_api.list_visit_time_change_history(uuid, uuid) from public;
grant execute on function ogevia_api.list_visit_time_change_history(uuid, uuid) to ogevia_app;
