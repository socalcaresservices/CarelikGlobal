-- Rollback of 0161: drops the approval tables, functions, columns and permissions, and restores the 0154 trigger function. LOGIC AND NEW TABLES ONLY: approvals, reasons and their history are deleted by this
-- rollback (the audit rows written through write_audit stay). Shifts and visits are never touched.
create or replace function ogevia.shifts_no_exact_duplicate()
returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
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
          or new.service_id is distinct from old.service_id or new.status is distinct from old.status)
     and not coalesce((select sv.allows_concurrent_care from ogevia.services sv where sv.id = new.service_id and sv.organization_id = new.organization_id), false)
     and exists (
      select 1 from ogevia.shifts s
      where s.organization_id = new.organization_id and s.client_id = new.client_id and s.service_id = new.service_id and s.status = 'scheduled'
        and s.id is distinct from new.id and s.starts_at < new.ends_at and s.ends_at > new.starts_at) then
    raise exception 'This client already has a shift for this service at an overlapping time. Two caregivers at once needs the service to allow concurrent care.' using errcode = 'OGC09';
  end if;
  return new;
end;
$$;

drop function ogevia_api.list_concurrent_care_attention(uuid);
drop function ogevia_api.list_concurrent_care_approvals(uuid, uuid, uuid);
drop function ogevia_api.set_concurrent_care_billing_class(uuid, uuid, text, text, text);
drop function ogevia_api.decide_urgent_concurrent_care(uuid, uuid, boolean, text);
drop function ogevia_api.request_urgent_concurrent_care(uuid, uuid, uuid, uuid, text, text, text);
drop function ogevia_api.deactivate_concurrent_care_approval(uuid, uuid, text);
drop function ogevia_api.create_concurrent_care_approval(uuid, uuid, uuid, text, uuid, text, date, date, integer, text, text, text);
drop function ogevia.cc_check_billing(uuid, text, text);
drop function ogevia.cc_check_reason(uuid, uuid, text);
drop function ogevia_api.deactivate_concurrent_care_reason(uuid, uuid, text);
drop function ogevia_api.save_concurrent_care_reason(uuid, uuid, text, boolean, text);
drop function ogevia_api.list_concurrent_care_reasons(uuid, boolean);
drop function ogevia_api.set_concurrent_care_review_hours(uuid, integer, text);
drop function ogevia_api.get_concurrent_care_settings(uuid);
alter table ogevia.shifts drop column concurrent_approval_needed;
alter table ogevia.shifts drop column concurrent_approval_id;
alter table ogevia.services drop column concurrent_legacy_until;
drop function ogevia.cc_local_date(uuid, timestamptz);
drop function ogevia.ensure_concurrent_care_reasons(uuid);
drop table ogevia.concurrent_care_approvals;
drop table ogevia.concurrent_care_reasons;
drop table ogevia.concurrent_care_settings;
delete from ogevia.role_permissions where permission_key in ('concurrent_care.approve', 'concurrent_care.reasons');
delete from ogevia.permissions where key in ('concurrent_care.approve', 'concurrent_care.reasons');
