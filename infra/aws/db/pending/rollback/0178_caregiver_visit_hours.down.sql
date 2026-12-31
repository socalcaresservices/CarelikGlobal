-- Rollback of 0178 (PENDING). Removes the visit hour guards and the caregiver hours function. No visit or time is changed.
-- Open 'over_limit' exceptions would break the narrower check: the constraint is restored NOT VALID and those rows stay on file.
drop trigger visit_over_limit on ogevia.service_visits;
drop trigger visit_start_hours on ogevia.service_visits;
drop function ogevia.visit_over_limit_flag();
drop function ogevia.visit_start_hours_guard();
drop function ogevia_api.get_visit_hours(uuid, uuid, uuid, uuid);
drop function ogevia.authorization_left_for(uuid, uuid, date, integer, uuid, uuid);
drop function ogevia.authorization_counted_minutes(uuid, uuid, date, uuid);
drop function ogevia.caregiver_worked_load(uuid, uuid, date);
alter table ogevia.visit_exceptions drop constraint visit_exceptions_kind_check;
alter table ogevia.visit_exceptions add constraint visit_exceptions_kind_check
  check (kind in ('missing_punch', 'failed_punch', 'overdue_clock_out', 'location_issue', 'overlap', 'disputed_signature', 'correction_request')) not valid;
