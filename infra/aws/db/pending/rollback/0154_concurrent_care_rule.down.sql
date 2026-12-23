-- restores the 0152 trigger and function; drops the column and the two functions (the per-service setting is lost)
drop function if exists ogevia_api.list_service_concurrent_care(uuid);
drop function if exists ogevia_api.set_service_concurrent_care(uuid, uuid, boolean, text);
drop trigger if exists shifts_no_exact_duplicate on ogevia.shifts;
create or replace function ogevia.shifts_no_exact_duplicate()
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
alter table ogevia.services drop column if exists allows_concurrent_care;
