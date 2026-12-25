-- Rollback of 0166: removes the employment status layer. Caregivers who are inactive stay inactive (caregiver_records.status is untouched), so nothing becomes schedulable by rolling back.
-- The employment history table is dropped with its rows: take a backup first if the history must be kept (the audit events are separate and are kept).
drop function if exists ogevia_api.list_caregiver_employment(uuid);
drop function if exists ogevia_api.get_caregiver_employment(uuid, uuid);
drop function if exists ogevia_api.system_apply_due_employment();
drop function if exists ogevia_api.set_caregiver_employment_status(uuid, uuid, text, text, date, date, uuid);
drop function if exists ogevia.employment_separate(uuid, uuid, text, date, date, text, uuid);
drop function if exists ogevia.employment_release_future_shifts(uuid, ogevia.caregiver_records, date, uuid, text);
drop trigger if exists caregiver_employment_sync on ogevia.caregiver_records;
drop function if exists ogevia.caregiver_employment_sync();
drop table if exists ogevia.caregiver_employment_history;
alter table ogevia.caregiver_records drop column if exists pending_employment, drop column if exists pre_separation_status, drop column if exists employment_changed_by,
  drop column if exists employment_changed_at, drop column if exists employment_reason, drop column if exists separation_effective_date, drop column if exists last_day_worked, drop column if exists employment_status;
