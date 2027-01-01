-- 0181 (PENDING: infra/aws/db/pending) | CLASS: TABLE (new, append-only) + COLUMN (nullable) + FUNCTION + TRIGGER. Writes no row when applied.
-- Needs 0166 (employment status). No existing caregiver, document or approval row is changed.
-- Owner, 2026-12-31: a caregiver who RESIGNED or was TERMINATED comes back under one of two rules, counted from the last official day (last day worked):
--   * within 30 days: the signed return-to-work form is uploaded first. The hire date stays.
--   * after 30 days: the caregiver reapplies. The new signed application is uploaded, every requirement and document on file is checked off again,
--     and the caregiver is activated with a NEW hire date, which starts the CPR/TB period again.
-- A caregiver who is only Inactive or On leave comes back exactly as before (0166, 0088).
-- Reuse, no second workflow: the form is an ordinary staff document (0021 upload, review and storage) of a type marked for the purpose; reactivation is still
-- set_caregiver_employment_status('active') and Approve for work. This migration adds the record of the reinstatement and a guard on the ONE switch
-- (caregiver_records.status leaving 'inactive'), so every path out of inactive (Reactivate / rehire, Approve for work, the older status call) obeys the same rule.
-- No function of 0088, 0166 or 0171 is replaced.
-- Rollback: pending/rollback/0181_caregiver_reinstatement.down.sql

alter table ogevia.document_types add column reinstatement_form text check (reinstatement_form in ('return_to_work', 'application'));
create unique index document_types_reinstatement_form_idx on ogevia.document_types (organization_id, reinstatement_form) where reinstatement_form is not null and is_active;

create table ogevia.caregiver_reinstatements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  caregiver_record_id uuid not null,
  kind text not null check (kind in ('return_to_work', 'reapplication')),
  separation_status text not null check (separation_status in ('resigned', 'terminated')),
  last_official_day date not null,
  -- the separation this answers (caregiver_records.employment_changed_at at the time): one reinstatement per separation
  separation_changed_at timestamptz not null,
  document_version_id uuid not null references ogevia.document_versions(id),
  previous_hire_date date,
  new_hire_date date,
  -- [{key, label}] of every requirement and document checked off again (reapplication only)
  rechecked jsonb not null default '[]'::jsonb check (jsonb_typeof(rechecked) = 'array'),
  reason text not null check (length(btrim(reason)) between 3 and 500),
  recorded_by uuid not null references ogevia.app_users(id),
  recorded_at timestamptz not null default clock_timestamp(),
  foreign key (caregiver_record_id, organization_id) references ogevia.caregiver_records (id, organization_id),
  constraint caregiver_reinstatements_new_date check ((kind = 'reapplication') = (new_hire_date is not null)),
  unique (caregiver_record_id, separation_changed_at)
);
alter table ogevia.caregiver_reinstatements enable row level security;
create trigger caregiver_reinstatements_append_only before update or delete on ogevia.caregiver_reinstatements
for each row execute function ogevia.append_only_guard();
revoke all on ogevia.caregiver_reinstatements from public;
grant select on table ogevia.caregiver_reinstatements to ogevia_readonly;
create policy readonly_select on ogevia.caregiver_reinstatements for select to ogevia_readonly using (true);

-- 0171 scopes the tables that exist when it runs; this later table carries a caregiver, so it takes the same two policies here.
do $scope$
begin
  if to_regprocedure('ogevia.scope_on()') is null then return; end if;
  alter table ogevia.caregiver_reinstatements force row level security;
  create policy office_owner_all on ogevia.caregiver_reinstatements for all to ogevia_owner using (true) with check (true);
  create policy office_scope on ogevia.caregiver_reinstatements as restrictive for select to ogevia_owner
    using (not ogevia.scope_on() or organization_id = any ((select ogevia.scope_open_orgs())::uuid[]) or (caregiver_record_id = any ((select ogevia.scope_caregivers())::uuid[])));
end;
$scope$;

-- The two document types, by purpose. A type the agency already named the same way is marked instead of duplicated. Idempotent; called whenever a reinstatement is looked at,
-- so every agency has them the first time they are needed.
create function ogevia.ensure_reinstatement_document_types(p_organization_id uuid)
returns integer language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare
  v_by uuid; v_made integer := 0; v_id uuid; f record;
begin
  select u.id into v_by from ogevia.organization_memberships m join ogevia.app_users u on u.id = m.user_id
   where m.organization_id = p_organization_id and m.role = 'organization_owner' and m.status = 'active' order by m.created_at limit 1;
  if v_by is null then return 0; end if;
  for f in select * from (values ('return_to_work', 'Return to work form'), ('application', 'Employment application')) as x(form, name) loop
    if exists (select 1 from ogevia.document_types t where t.organization_id = p_organization_id and t.reinstatement_form = f.form and t.is_active) then continue; end if;
    select t.id into v_id from ogevia.document_types t
     where t.organization_id = p_organization_id and lower(btrim(t.name)) = lower(f.name) and t.is_active and t.reinstatement_form is null;
    if v_id is not null then
      update ogevia.document_types set reinstatement_form = f.form where id = v_id;
    else
      if exists (select 1 from ogevia.document_types t where t.organization_id = p_organization_id and lower(btrim(t.name)) = lower(f.name)) then continue; end if;   -- a retired type holds the name
      insert into ogevia.document_types (organization_id, name, requires_expiry, created_by, reinstatement_form) values (p_organization_id, f.name, false, v_by, f.form) returning id into v_id;
      perform ogevia.write_audit(p_organization_id, 'document_type.created', 'document_types', v_id, null,
        jsonb_build_object('name', f.name, 'requires_expiry', false, 'source', 'reinstatement_0181'), null);
    end if;
    v_made := v_made + 1;
  end loop;
  return v_made;
end;
$$;
revoke all on function ogevia.ensure_reinstatement_document_types(uuid) from public;

-- Not run for every agency here: applying a migration writes no row and no audit event (January rule I1/I2/I8). The types are made the first time a
-- reinstatement is looked at, by the person looking, with the audit event.

-- What a returning caregiver needs, or null when the rule does not apply (not inactive, or not resigned/terminated). Used by the screen and by the record below.
create function ogevia.caregiver_reinstatement_state(p_organization_id uuid, p_caregiver_record_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare
  v_rec ogevia.caregiver_records%rowtype;
  v_today date := ogevia.organization_local_date(p_organization_id, now());
  v_last date; v_kind text; v_form text; v_type ogevia.document_types%rowtype;
  v_doc uuid; v_ver ogevia.document_versions%rowtype; v_state text := 'missing'; v_recheck jsonb := '[]'::jsonb;
begin
  select * into v_rec from ogevia.caregiver_records c where c.id = p_caregiver_record_id and c.organization_id = p_organization_id and c.deleted_at is null;
  if v_rec.id is null or v_rec.status <> 'inactive' or v_rec.employment_status not in ('resigned', 'terminated') then return null; end if;
  v_last := coalesce(v_rec.last_day_worked, v_rec.separation_effective_date, (v_rec.employment_changed_at at time zone (select o.timezone from ogevia.organizations o where o.id = p_organization_id))::date, v_today);
  v_kind := case when v_today - v_last <= 30 then 'return_to_work' else 'reapplication' end;
  v_form := case when v_kind = 'return_to_work' then 'return_to_work' else 'application' end;
  perform ogevia.ensure_reinstatement_document_types(p_organization_id);
  select * into v_type from ogevia.document_types t where t.organization_id = p_organization_id and t.reinstatement_form = v_form and t.is_active;
  if v_type.id is not null then
    select d.id into v_doc from ogevia.staff_documents d
     where d.organization_id = p_organization_id and d.caregiver_record_id = v_rec.id and d.document_type_id = v_type.id and d.closed_at is null;
    if v_doc is not null then
      -- Only a copy uploaded AFTER this separation counts: the form from an earlier return is not this one.
      select * into v_ver from ogevia.document_versions v where v.document_id = v_doc order by v.version_number desc limit 1;
      if v_ver.id is not null and v_ver.uploaded_at >= coalesce(v_rec.employment_changed_at, '-infinity') then
        v_state := case when v_ver.review_status = 'rejected' then 'rejected' else 'uploaded' end;
      end if;
    end if;
  end if;
  if v_kind = 'reapplication' then
    select coalesce(jsonb_agg(jsonb_build_object('key', x.key, 'label', x.label) order by x.ord, x.label), '[]'::jsonb) into v_recheck from (
      select r.requirement as key, r.label, r.sort_order as ord from ogevia.caregiver_readiness(p_organization_id, v_rec.id) r where r.requirement <> 'signin'
      union all
      select 'document:' || d.id::text, t.name, 1000 from ogevia.staff_documents d join ogevia.document_types t on t.id = d.document_type_id
       where d.organization_id = p_organization_id and d.caregiver_record_id = v_rec.id and d.closed_at is null
         and t.reinstatement_form is null and t.work_requirement is null
         and exists (select 1 from ogevia.document_versions v where v.document_id = d.id and v.review_status <> 'rejected')
    ) x;
  end if;
  return jsonb_build_object(
    'kind', v_kind, 'separationStatus', v_rec.employment_status, 'lastOfficialDay', v_last, 'daysSince', v_today - v_last, 'withinDays', 30, 'returnBy', v_last + 30,
    'formName', v_type.name, 'documentTypeId', v_type.id, 'documentId', v_doc, 'formState', v_state,
    'documentVersionId', case when v_state = 'uploaded' then v_ver.id end, 'formUploadedAt', case when v_state <> 'missing' then v_ver.uploaded_at end,
    'hireDate', v_rec.hire_date, 'recheck', v_recheck, 'separationChangedAt', v_rec.employment_changed_at);
end;
$$;
revoke all on function ogevia.caregiver_reinstatement_state(uuid, uuid) from public;

create function ogevia_api.get_caregiver_reinstatement(p_organization_id uuid, p_caregiver_record_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.caregiver_admin_guard(p_organization_id);
  if to_regprocedure('ogevia.require_record(uuid,text,uuid,boolean)') is not null then perform ogevia.require_record(p_organization_id, 'caregiver', p_caregiver_record_id, false); end if;
  return ogevia.caregiver_reinstatement_state(p_organization_id, p_caregiver_record_id) - 'separationChangedAt' - 'documentVersionId';
end;
$$;
revoke all on function ogevia_api.get_caregiver_reinstatement(uuid, uuid) from public;
grant execute on function ogevia_api.get_caregiver_reinstatement(uuid, uuid) to ogevia_app;

-- Records the reinstatement, in the SAME transaction as the reactivation that follows it. Returns null when the rule does not apply.
create function ogevia_api.record_caregiver_reinstatement(p_organization_id uuid, p_caregiver_record_id uuid, p_new_hire_date date, p_rechecked text[], p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.caregiver_admin_guard(p_organization_id);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_today date := ogevia.organization_local_date(p_organization_id, now());
  v_rec ogevia.caregiver_records%rowtype; s jsonb; v_missing text; v_id uuid; v_last date;
begin
  if to_regprocedure('ogevia.require_record(uuid,text,uuid,boolean)') is not null then perform ogevia.require_record(p_organization_id, 'caregiver', p_caregiver_record_id, true); end if;
  perform ogevia.lock_caregiver(p_caregiver_record_id);
  select * into v_rec from ogevia.caregiver_records c where c.id = p_caregiver_record_id and c.organization_id = p_organization_id and c.deleted_at is null for update;
  if v_rec.id is null then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  s := ogevia.caregiver_reinstatement_state(p_organization_id, v_rec.id);
  if s is null then return null; end if;
  if exists (select 1 from ogevia.caregiver_reinstatements r where r.caregiver_record_id = v_rec.id and r.separation_changed_at = v_rec.employment_changed_at) then
    return jsonb_build_object('kind', s ->> 'kind', 'alreadyRecorded', true);
  end if;
  if length(v_reason) not between 3 and 500 then raise exception 'Give a reason for the change' using errcode = 'OGV22'; end if;
  v_last := (s ->> 'lastOfficialDay')::date;
  if s ->> 'formState' <> 'uploaded' then
    if s ->> 'kind' = 'return_to_work' then
      raise exception 'Upload the signed return-to-work form before reactivating this caregiver' using errcode = 'OGC09';
    end if;
    raise exception 'More than 30 days have passed since the last official day. Upload the new signed application before reactivating this caregiver' using errcode = 'OGC09';
  end if;
  if s ->> 'kind' = 'reapplication' then
    if not ogevia.has_permission(p_organization_id, 'caregivers.compliance.manage') then
      raise exception 'Only an administrator can reactivate a caregiver with a new hire date' using errcode = 'OGA03';
    end if;
    if p_new_hire_date is null then raise exception 'Enter the new hire date' using errcode = 'OGV22'; end if;
    if p_new_hire_date <= v_last or p_new_hire_date > v_today + 60 then raise exception 'The new hire date must be after the last official day and no more than 60 days ahead' using errcode = 'OGV22'; end if;
    select string_agg(x ->> 'label', ', ' order by x ->> 'label') into v_missing from jsonb_array_elements(s -> 'recheck') x where not (x ->> 'key' = any (coalesce(p_rechecked, '{}'::text[])));
    if v_missing is not null then raise exception 'Check off again: %', v_missing using errcode = 'OGV22'; end if;
    update ogevia.caregiver_records r set hire_date = p_new_hire_date, updated_at = now() where r.id = v_rec.id;
    perform ogevia.write_audit(p_organization_id, 'caregiver.hire_date_set', 'caregiver_records', v_rec.id,
      jsonb_build_object('hire_date', v_rec.hire_date), jsonb_build_object('hire_date', p_new_hire_date, 'source', 'reapplication'), v_reason);
    -- The new date starts the CPR/TB period again: a hold left open from the earlier employment would otherwise keep the old period closed.
    update ogevia.caregiver_compliance_holds h set released_at = now(), released_by = v_actor, release_note = 'Reapplied with a new hire date', updated_at = now()
     where h.caregiver_record_id = v_rec.id and h.released_at is null;
  end if;
  insert into ogevia.caregiver_reinstatements (organization_id, caregiver_record_id, kind, separation_status, last_official_day, separation_changed_at, document_version_id,
    previous_hire_date, new_hire_date, rechecked, reason, recorded_by)
  values (p_organization_id, v_rec.id, s ->> 'kind', s ->> 'separationStatus', v_last, v_rec.employment_changed_at, (s ->> 'documentVersionId')::uuid,
    v_rec.hire_date, case when s ->> 'kind' = 'reapplication' then p_new_hire_date end, case when s ->> 'kind' = 'reapplication' then s -> 'recheck' else '[]'::jsonb end, v_reason, v_actor)
  returning id into v_id;
  perform ogevia.write_audit(p_organization_id, 'caregiver.reinstatement_recorded', 'caregiver_reinstatements', v_id, null,
    jsonb_build_object('kind', s ->> 'kind', 'separation_status', s ->> 'separationStatus', 'last_official_day', v_last, 'days_since', (s ->> 'daysSince')::integer,
      'previous_hire_date', v_rec.hire_date, 'new_hire_date', case when s ->> 'kind' = 'reapplication' then p_new_hire_date end, 'rechecked', s -> 'recheck'), v_reason);
  return jsonb_build_object('kind', s ->> 'kind', 'alreadyRecorded', false);
end;
$$;
revoke all on function ogevia_api.record_caregiver_reinstatement(uuid, uuid, date, text[], text) from public;
grant execute on function ogevia_api.record_caregiver_reinstatement(uuid, uuid, date, text[], text) to ogevia_app;

-- The guard on the one switch. It reads the row through jsonb so it keeps working (and simply does nothing) if 0166 is rolled back underneath it.
create function ogevia.caregiver_reinstatement_guard() returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare o jsonb := to_jsonb(old);
begin
  if coalesce(o ->> 'employment_status', '') not in ('resigned', 'terminated') or o ->> 'employment_changed_at' is null then return new; end if;
  if not exists (select 1 from ogevia.caregiver_reinstatements r where r.caregiver_record_id = old.id and r.separation_changed_at = (o ->> 'employment_changed_at')::timestamptz) then
    raise exception 'This caregiver resigned or was terminated. Use Reactivate / rehire under Employment status: the signed return-to-work form, or a new application after 30 days, is needed first'
      using errcode = 'OGC09';
  end if;
  return new;
end;
$$;
revoke all on function ogevia.caregiver_reinstatement_guard() from public;
create trigger caregiver_reinstatement_guard before update on ogevia.caregiver_records
for each row when (old.status = 'inactive' and new.status is distinct from 'inactive') execute function ogevia.caregiver_reinstatement_guard();
