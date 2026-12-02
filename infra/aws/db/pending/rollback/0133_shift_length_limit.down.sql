-- 0133 rollback (PENDING). Safe: no data was stored by 0133 and no shift was changed. It removes the two triggers and their functions; shifts already saved (including confirmed long ones) are untouched.
-- Audit rows written while 0133 was live stay (audit_events is append-only).
drop trigger if exists shift_series_length_guard on ogevia.shift_series;
drop trigger if exists shifts_length_guard on ogevia.shifts;
drop function if exists ogevia.enforce_series_length();
drop function if exists ogevia.enforce_shift_length();
