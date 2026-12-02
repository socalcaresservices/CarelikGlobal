-- 0133 (PENDING): server-side shift-length limit. A shift (or a repeating shift's definition) longer than 12 hours is refused unless the request carries an explicit confirmation,
-- exactly what the Add shift, Change time and repeating-shift screens already ask for. Before this the limit existed only on the screen, so a request sent straight to the API could
-- reserve 22 hours of authorization.
--
-- How: a trigger on ogevia.shifts and on ogevia.shift_series, so EVERY path that creates or changes shift times is covered (create, change time, make-up, repeating shifts,
-- care requests), not just the routes that were remembered. The API sets the transaction-local setting `ogevia.allow_long_shift` = 'on' only when the request body says
-- confirmLongShift: true. A confirmed long shift writes one audit row (who, when, how long).
--   * Length is wall-clock time in the agency's timezone (the same arithmetic as the screen), so a 12-hour shift on a daylight-saving night is not refused.
--   * An end at or before the start means the next day (same rule as the screen and the shift functions).
--   * Existing long shifts are untouched: the trigger fires only when a shift's start or end time is written to a different value.
--   * The occurrences of a repeating shift are generated from a definition that was checked when it was created or changed, so inserting them needs no further confirmation;
--     changing the time of one occurrence IS checked.
-- Nothing is stored or changed in existing data: two functions and two triggers. Rollback: rollback/0133_shift_length_limit.down.sql.
create function ogevia.enforce_shift_length()
returns trigger
language plpgsql
security definer
set search_path = ogevia, pg_temp
as $$
declare v_tz text; v_min integer;
begin
  if tg_op = 'INSERT' and new.series_id is not null then return new; end if;
  if tg_op = 'UPDATE' and new.starts_at = old.starts_at and new.ends_at = old.ends_at then return new; end if;
  v_tz := coalesce((select timezone from ogevia.organizations where id = new.organization_id), 'America/Los_Angeles');
  v_min := round(extract(epoch from ((new.ends_at at time zone v_tz) - (new.starts_at at time zone v_tz))) / 60);
  if v_min <= 720 then return new; end if;
  if coalesce(current_setting('ogevia.allow_long_shift', true), '') <> 'on' then
    raise exception 'This shift is longer than 12 hours. Check the times (for example AM and PM), then confirm the length to save it.' using errcode = 'OGS12';
  end if;
  insert into ogevia.audit_events (organization_id, actor_user_id, action, entity_type, entity_id, reason, after_state)
  values (new.organization_id, ogevia.current_user_id(), 'shift.long_confirmed', 'shift', new.id, 'Shift longer than 12 hours confirmed', jsonb_build_object('minutes', v_min));
  return new;
end;
$$;
revoke all on function ogevia.enforce_shift_length() from public;
create trigger shifts_length_guard before insert or update of starts_at, ends_at on ogevia.shifts for each row execute function ogevia.enforce_shift_length();

create function ogevia.enforce_series_length()
returns trigger
language plpgsql
security definer
set search_path = ogevia, pg_temp
as $$
declare v_min integer;
begin
  if tg_op = 'UPDATE' and new.start_time = old.start_time and new.end_time = old.end_time then return new; end if;
  v_min := round(extract(epoch from (new.end_time - new.start_time)) / 60);
  if v_min <= 0 then v_min := v_min + 1440; end if;
  if v_min <= 720 then return new; end if;
  if coalesce(current_setting('ogevia.allow_long_shift', true), '') <> 'on' then
    raise exception 'A repeating shift longer than 12 hours needs a confirmation. Check the times (for example AM and PM), then confirm the length to save it.' using errcode = 'OGS12';
  end if;
  insert into ogevia.audit_events (organization_id, actor_user_id, action, entity_type, entity_id, reason, after_state)
  values (new.organization_id, ogevia.current_user_id(), 'shift_series.long_confirmed', 'shift_series', new.id, 'Repeating shift longer than 12 hours confirmed', jsonb_build_object('minutes', v_min));
  return new;
end;
$$;
revoke all on function ogevia.enforce_series_length() from public;
create trigger shift_series_length_guard before insert or update of start_time, end_time on ogevia.shift_series for each row execute function ogevia.enforce_series_length();
