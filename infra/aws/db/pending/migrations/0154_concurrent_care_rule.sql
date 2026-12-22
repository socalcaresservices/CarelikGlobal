-- 0154: overlapping care for ONE client is allowed only where the service permits it.
-- Owner decision 2026-12-22: allow intentional, separately assigned overlapping care only when the authorisation and service rules permit; prevent unintended duplicate appointments,
-- overlapping assignments for the same caregiver (already enforced, unchanged) and unauthorised double billing.
--   * services.allows_concurrent_care (default FALSE): an administrator (services.manage) turns it on per service, with a reason, audited. Each overlapping shift still reserves its own
--     authorised minutes, so the authorisation limit is the second rule: two caregivers at once consume twice the minutes and cannot exceed the authorisation.
--   * The trigger from 0152 is replaced. A scheduled shift is refused when (a) it is identical to another scheduled shift (client, service, times, same caregiver or both unassigned),
--     always; or (b) it overlaps another scheduled shift for the SAME client and SAME service and that service does not allow concurrent care. A different service at the same time is not
--     affected (it has its own authorisation).
--   * It also fires when a caregiver is assigned to an open shift, so assigning cannot create an identical pair.
-- Existing shifts are not touched, and services that already have overlapping shifts start with the setting On (see below). Rollback restores the 0152 trigger and drops the column and function.

alter table ogevia.services add column allows_concurrent_care boolean not null default false;

-- Existing schedules are not disrupted: a service that ALREADY has overlapping scheduled shifts for one client (0053 allowed several caregivers at once) keeps working as it did, so it starts
-- with the setting On, with one audit row per service saying so. The administrator can turn it Off. Services with no existing overlap start Off.
-- Only overlaps that have NOT ended yet count: an old overlapping shift (past, often stale or test data) has nothing to keep working, and the setting is per SERVICE for the whole agency, so it must not be turned On by history.
do $$
declare r record;
begin
  for r in
    update ogevia.services sv set allows_concurrent_care = true
     where exists (select 1 from ogevia.shifts s1 join ogevia.shifts s2
                     on s1.organization_id = s2.organization_id and s1.client_id = s2.client_id and s1.service_id = s2.service_id and s1.id < s2.id
                    where s1.service_id = sv.id and s1.status = 'scheduled' and s2.status = 'scheduled' and s1.starts_at < s2.ends_at and s1.ends_at > s2.starts_at
                      and s1.ends_at > now() and s2.ends_at > now())
    returning sv.id, sv.organization_id
  loop
    perform ogevia.write_audit(r.organization_id, 'service.concurrent_care_changed', 'services', r.id, jsonb_build_object('allows_concurrent_care', false),
      jsonb_build_object('allows_concurrent_care', true), 'Migration 0154: this service already had overlapping scheduled shifts for one client, so it keeps allowing them');
  end loop;
end;
$$;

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
drop trigger shifts_no_exact_duplicate on ogevia.shifts;
create trigger shifts_no_exact_duplicate before insert or update of client_id, service_id, caregiver_record_id, starts_at, ends_at, status on ogevia.shifts
  for each row execute function ogevia.shifts_no_exact_duplicate();

create function ogevia_api.set_service_concurrent_care(p_organization_id uuid, p_service_id uuid, p_allowed boolean, p_reason text)
returns void language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_old boolean; v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'services.manage') then raise exception 'You do not have permission to change service settings' using errcode = 'OGA03'; end if;
  if p_allowed is null then raise exception 'Choose On or Off' using errcode = 'OGV22'; end if;
  if length(v_reason) < 3 then raise exception 'Enter a reason for the change' using errcode = 'OGV22'; end if;
  select s.allows_concurrent_care into v_old from ogevia.services s where s.id = p_service_id and s.organization_id = p_organization_id for update;
  if not found then raise exception 'Service not found' using errcode = 'OGN04'; end if;
  if v_old = p_allowed then return; end if;
  update ogevia.services set allows_concurrent_care = p_allowed, updated_at = now() where id = p_service_id;
  perform ogevia.write_audit(p_organization_id, 'service.concurrent_care_changed', 'services', p_service_id,
    jsonb_build_object('allows_concurrent_care', v_old), jsonb_build_object('allows_concurrent_care', p_allowed), v_reason);
end;
$$;
revoke all on function ogevia_api.set_service_concurrent_care(uuid, uuid, boolean, text) from public;
grant execute on function ogevia_api.set_service_concurrent_care(uuid, uuid, boolean, text) to ogevia_app;

create function ogevia_api.list_service_concurrent_care(p_organization_id uuid)
returns table (service_id uuid, allows_concurrent_care boolean)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'services.manage') and not ogevia.has_permission(p_organization_id, 'shifts.manage') then
    raise exception 'You do not have permission to see service settings' using errcode = 'OGA03';
  end if;
  return query select s.id, s.allows_concurrent_care from ogevia.services s where s.organization_id = p_organization_id and s.deleted_at is null order by s.code;
end;
$$;
revoke all on function ogevia_api.list_service_concurrent_care(uuid) from public;
grant execute on function ogevia_api.list_service_concurrent_care(uuid) to ogevia_app;
