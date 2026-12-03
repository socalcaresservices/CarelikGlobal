-- 0135 Scheduling: monthly patterns (owner request 2026-12-03, "Consolidated Application Correction", section THIRD: "monthly patterns").
--
-- Extends the 0053 pattern (shift_series.pattern) with two optional keys, combined with the existing ones by AND:
--   day_of_month   [1..31]   the series occurs only on these calendar days ("the 1st and 15th"). A month without that day has no
--                            occurrence (the 31st skips April), and the preview shows every date that will exist.
--   last_weekday   true      only the LAST occurrence of the selected weekday in the month ("the last Friday").
-- "Every Saturday except the first Saturday" (0053) and "first and third Monday" (nth) are unchanged. For "the 15th regardless of
-- weekday" the caller selects all seven weekdays. Two functions are replaced; no table, no stored row, no completed service changes.
-- Every date still passes the same authorization, availability, conflict, readiness and hour-limit checks as any other series date.

create or replace function ogevia.valid_series_pattern(p jsonb)
returns boolean
language plpgsql
immutable
set search_path = ogevia, pg_temp
as $$
declare k text; v jsonb; e jsonb;
begin
  if p is null then return true; end if;
  if jsonb_typeof(p) <> 'object' then return false; end if;
  for k, v in select * from jsonb_each(p) loop
    if k not in ('every_weeks', 'anchor', 'nth', 'except_nth', 'exclude_dates', 'day_of_month', 'last_weekday') then return false; end if;
  end loop;
  if p ? 'every_weeks' then
    if jsonb_typeof(p -> 'every_weeks') <> 'number' or (p ->> 'every_weeks') !~ '^[1-4]$' then return false; end if;
    if (p ->> 'every_weeks') <> '1' and not (p ? 'anchor') then return false; end if;
  end if;
  if p ? 'anchor' then
    if jsonb_typeof(p -> 'anchor') <> 'string' or (p ->> 'anchor') !~ '^\d{4}-\d{2}-\d{2}$' then return false; end if;
    begin perform (p ->> 'anchor')::date; exception when others then return false; end;
  end if;
  for k in select unnest(array['nth', 'except_nth']) loop
    if p ? k then
      if jsonb_typeof(p -> k) <> 'array' or jsonb_array_length(p -> k) not between 1 and 5 then return false; end if;
      for e in select * from jsonb_array_elements(p -> k) loop
        if jsonb_typeof(e) <> 'number' or (e #>> '{}') !~ '^[1-5]$' then return false; end if;
      end loop;
    end if;
  end loop;
  if p ? 'day_of_month' then
    if jsonb_typeof(p -> 'day_of_month') <> 'array' or jsonb_array_length(p -> 'day_of_month') not between 1 and 31 then return false; end if;
    for e in select * from jsonb_array_elements(p -> 'day_of_month') loop
      if jsonb_typeof(e) <> 'number' or (e #>> '{}') !~ '^([1-9]|[12][0-9]|3[01])$' then return false; end if;
    end loop;
  end if;
  if p ? 'last_weekday' then
    if p -> 'last_weekday' <> 'true'::jsonb then return false; end if;
  end if;
  if p ? 'exclude_dates' then
    if jsonb_typeof(p -> 'exclude_dates') <> 'array' or jsonb_array_length(p -> 'exclude_dates') > 60 then return false; end if;
    for e in select * from jsonb_array_elements(p -> 'exclude_dates') loop
      if jsonb_typeof(e) <> 'string' or (e #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' then return false; end if;
      begin perform (e #>> '{}')::date; exception when others then return false; end;
    end loop;
  end if;
  return true;
end;
$$;

create or replace function ogevia.pattern_matches(p_pattern jsonb, p_date date)
returns boolean
language sql
immutable
set search_path = ogevia, pg_temp
as $$
  select p_pattern is null
    or (
      (not (p_pattern ? 'every_weeks')
        or ((((date_trunc('week', p_date::timestamp)::date - date_trunc('week', (p_pattern ->> 'anchor')::timestamp)::date) / 7)
              % (p_pattern ->> 'every_weeks')::integer) + (p_pattern ->> 'every_weeks')::integer) % (p_pattern ->> 'every_weeks')::integer = 0)
      and (not (p_pattern ? 'nth')
        or ceil(extract(day from p_date) / 7.0)::integer in (select (x #>> '{}')::integer from jsonb_array_elements(p_pattern -> 'nth') x))
      and (not (p_pattern ? 'except_nth')
        or ceil(extract(day from p_date) / 7.0)::integer not in (select (x #>> '{}')::integer from jsonb_array_elements(p_pattern -> 'except_nth') x))
      and (not (p_pattern ? 'day_of_month')
        or extract(day from p_date)::integer in (select (x #>> '{}')::integer from jsonb_array_elements(p_pattern -> 'day_of_month') x))
      and (not (p_pattern ? 'last_weekday')
        or date_trunc('month', (p_date + 7)::timestamp) <> date_trunc('month', p_date::timestamp))
      and (not (p_pattern ? 'exclude_dates')
        or to_char(p_date, 'YYYY-MM-DD') not in (select x #>> '{}' from jsonb_array_elements(p_pattern -> 'exclude_dates') x))
    );
$$;
