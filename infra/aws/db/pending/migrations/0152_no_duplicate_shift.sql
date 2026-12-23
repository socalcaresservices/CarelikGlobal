-- 0152: the same client, service, exact start and end time AND the same caregiver (or both unassigned) cannot be on the schedule twice.
-- AUDIT FINDING (2026-12-22, scheduling-audit-probes.db.test.ts): an identical shift (same client, service, start and end) could be created twice, with or without a caregiver, each reserving
-- authorised time, so a double click or a repeated import silently doubled the reservation. This trigger refuses a second SCHEDULED shift that is identical to a live one, on every path that writes
-- a shift (office scheduling, repeating series, make-ups, care requests, imports). It deliberately does NOT refuse a second CAREGIVER for the same client at the same time: 0053 (owner-approved) lets one client have several caregivers
-- at once, and an unassigned shift next to an assigned one may be a two-person service. Forbidding that is an owner policy decision (listed in the audit). Cancelled shifts do not count, so a cancelled shift can be re-created.
-- The existing caregiver-overlap rule is unchanged. Existing duplicate rows are NOT touched (this checks new and changed rows only). Rollback drops the trigger and function.
create function ogevia.shifts_no_exact_duplicate()
returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
begin
  if new.status = 'scheduled' and exists (
      select 1 from ogevia.shifts s
      where s.organization_id = new.organization_id and s.client_id = new.client_id and s.service_id is not distinct from new.service_id
        and s.caregiver_record_id is not distinct from new.caregiver_record_id and s.starts_at = new.starts_at and s.ends_at = new.ends_at and s.status = 'scheduled' and s.id is distinct from new.id) then
    raise exception 'This client already has this same shift (service, time and caregiver)' using errcode = 'OGC09';
  end if;
  return new;
end;
$$;
create trigger shifts_no_exact_duplicate before insert or update of client_id, service_id, starts_at, ends_at, status on ogevia.shifts
  for each row execute function ogevia.shifts_no_exact_duplicate();
