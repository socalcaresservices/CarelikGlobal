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
  urgent_what text, urgent_why_no_advance text,
  requested_by uuid not null references ogevia.app_users(id), requested_at timestamptz not null default now(),
  review_due_at timestamptz,
  decided_by uuid references ogevia.app_users(id), decided_at timestamptz, decision_note text,
  supersedes_id uuid references ogevia.concurrent_care_approvals(id),
  check (review_by >= effective_from),
  check (billing_class <> 'payer_authorized' or length(btrim(coalesce(payer_evidence, ''))) >= 10),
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
    (p_organization_id, 'Emergency or unexpected circumstances', false, 60, true),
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
create function ogevia.cc_check_billing(p_organization_id uuid, p_class text, p_evidence text) returns void language plpgsql set search_path = ogevia, pg_temp as $$
begin
  if p_class is null or p_class not in ('pending_review', 'nonbillable', 'payer_authorized') then raise exception 'Choose a billing classification' using errcode = 'OGV22'; end if;
  if p_class = 'payer_authorized' then
    if not ogevia.has_permission(p_organization_id, 'billing.approve') then raise exception 'You do not have permission to approve concurrent billing' using errcode = 'OGA03'; end if;
    if length(btrim(coalesce(p_evidence, ''))) < 10 then raise exception 'Payer-authorized concurrent billing needs documented payer authorization or verified payer eligibility evidence' using errcode = 'OGV22'; end if;
  end if;
end;
$$;

create function ogevia_api.create_concurrent_care_approval(
  p_organization_id uuid, p_client_id uuid, p_service_id uuid, p_kind text, p_reason_id uuid, p_reason_detail text, p_effective_from date, p_review_by date, p_max_overlap_minutes integer,
  p_billing_class text default 'pending_review', p_payer_evidence text default null, p_note text default null) returns uuid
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
  perform ogevia.cc_check_billing(p_organization_id, v_class, p_payer_evidence);
  if not exists (select 1 from ogevia.clients c where c.id = p_client_id and c.organization_id = p_organization_id) then raise exception 'Client not found' using errcode = 'OGN04'; end if;
  if not exists (select 1 from ogevia.services s where s.id = p_service_id and s.organization_id = p_organization_id and s.deleted_at is null) then raise exception 'Service not found' using errcode = 'OGN04'; end if;
  if not exists (select 1 from ogevia.services s where s.id = p_service_id and s.allows_concurrent_care) then raise exception 'Two caregivers at once is not turned on for this service. The agency setting is changed by the Owner under Services.' using errcode = 'OGV22'; end if;
  insert into ogevia.concurrent_care_approvals (organization_id, client_id, service_id, kind, status, reason_id, reason_label, reason_detail, effective_from, review_by, max_overlap_minutes, billing_class, payer_evidence, requested_by, decided_by, decided_at, decision_note)
    values (p_organization_id, p_client_id, p_service_id, p_kind, 'active', p_reason_id, v_label, nullif(btrim(coalesce(p_reason_detail, '')), ''), p_effective_from, p_review_by, p_max_overlap_minutes, v_class, nullif(btrim(coalesce(p_payer_evidence, '')), ''),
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
create function ogevia_api.set_concurrent_care_billing_class(p_organization_id uuid, p_approval_id uuid, p_class text, p_payer_evidence text, p_note text) returns void
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare a ogevia.concurrent_care_approvals; v_note text := btrim(coalesce(p_note, ''));
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not (ogevia.has_permission(p_organization_id, 'concurrent_care.approve') or ogevia.has_permission(p_organization_id, 'billing.approve')) then raise exception 'You do not have permission to change the billing classification' using errcode = 'OGA03'; end if;
  if length(v_note) < 3 then raise exception 'Enter a reason for the change' using errcode = 'OGV22'; end if;
  perform ogevia.cc_check_billing(p_organization_id, p_class, p_payer_evidence);
  select * into a from ogevia.concurrent_care_approvals x where x.id = p_approval_id and x.organization_id = p_organization_id for update;
  if not found then raise exception 'Approval not found' using errcode = 'OGN04'; end if;
  update ogevia.concurrent_care_approvals set billing_class = p_class, payer_evidence = case when p_class = 'payer_authorized' then btrim(p_payer_evidence) else null end where id = a.id;
  perform ogevia.write_audit(p_organization_id, 'concurrent_care.billing_class_changed', 'concurrent_care_approvals', a.id,
    jsonb_build_object('billing_class', a.billing_class), jsonb_build_object('billing_class', p_class), v_note);
end;
$$;

create function ogevia_api.list_concurrent_care_approvals(p_organization_id uuid, p_client_id uuid default null, p_service_id uuid default null)
returns table (id uuid, client_id uuid, service_id uuid, kind text, status text, reason_label text, reason_detail text, effective_from date, review_by date, max_overlap_minutes integer, billing_class text,
               payer_evidence text, urgent_what text, urgent_why_no_advance text, requested_by uuid, requested_at timestamptz, review_due_at timestamptz, overdue boolean, decided_by uuid, decided_at timestamptz,
               decision_note text, expired boolean)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not (ogevia.has_permission(p_organization_id, 'concurrent_care.approve') or ogevia.has_permission(p_organization_id, 'billing.approve')) then raise exception 'You do not have permission to see these approvals' using errcode = 'OGA03'; end if;
  return query select a.id, a.client_id, a.service_id, a.kind, a.status, a.reason_label, a.reason_detail, a.effective_from, a.review_by, a.max_overlap_minutes, a.billing_class,
         a.payer_evidence, a.urgent_what, a.urgent_why_no_advance, a.requested_by, a.requested_at, a.review_due_at,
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
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'concurrent_care.approve') then raise exception 'You do not have permission to see this queue' using errcode = 'OGA03'; end if;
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
    'deactivate_concurrent_care_reason(uuid, uuid, text)', 'create_concurrent_care_approval(uuid, uuid, uuid, text, uuid, text, date, date, integer, text, text, text)',
    'deactivate_concurrent_care_approval(uuid, uuid, text)', 'request_urgent_concurrent_care(uuid, uuid, uuid, uuid, text, text, text)', 'decide_urgent_concurrent_care(uuid, uuid, boolean, text)',
    'set_concurrent_care_billing_class(uuid, uuid, text, text, text)', 'list_concurrent_care_approvals(uuid, uuid, uuid)', 'list_concurrent_care_attention(uuid)'])
  loop
    execute format('revoke all on function ogevia_api.%s from public', f);
    execute format('grant execute on function ogevia_api.%s to ogevia_app', f);
  end loop;
end; $$;
