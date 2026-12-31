-- 0187 (PENDING): a preview warns about a shared caregiver's shifts and hours in an office the person cannot see.
--
-- With office limits on, a read is narrowed to the person's offices (0171). The schedule previews count a caregiver's other shifts with ordinary reads, so a
-- caregiver shared with another office looked free, or under their hour limit, until the save refused them (saving always checked everything).
-- From here the previews ask three small functions that read ALL of the caregiver's shifts in the agency and answer only yes/no or a number of minutes:
-- never the other office's client, service, shift or time. Nothing is written; no table, column or row changes; saving is unchanged.
create or replace function ogevia.caregiver_busy(p_organization_id uuid, p_caregiver_record_id uuid, p_linked_user_id uuid, p_starts timestamptz, p_ends timestamptz,
  p_exclude_shift uuid default null, p_exclude_series uuid default null, p_exclude_from date default null)
returns boolean language plpgsql stable set search_path = ogevia, pg_temp as $$
declare v_was text := coalesce(current_setting('ogevia.office_scope', true), ''); v_busy boolean;
begin
  perform set_config('ogevia.office_scope', 'off', true);
  select exists (
    select 1 from ogevia.shifts s
    where s.organization_id = p_organization_id and s.id is distinct from p_exclude_shift
      and (s.caregiver_record_id = p_caregiver_record_id or (p_linked_user_id is not null and s.caregiver_user_id = p_linked_user_id))
      and s.status in ('scheduled', 'completed') and not ogevia.shift_is_called_out(s.id)
      and s.starts_at < p_ends and s.ends_at > p_starts
      and not (p_exclude_series is not null and s.series_id = p_exclude_series and s.status = 'scheduled'
               and (s.starts_at at time zone (select o.timezone from ogevia.organizations o where o.id = p_organization_id))::date >= p_exclude_from)) into v_busy;
  perform set_config('ogevia.office_scope', v_was, true);
  return v_busy;
end;
$$;
revoke all on function ogevia.caregiver_busy(uuid, uuid, uuid, timestamptz, timestamptz, uuid, uuid, date) from public;

create or replace function ogevia.caregiver_minutes_between(p_organization_id uuid, p_caregiver_record_id uuid, p_from timestamptz, p_to timestamptz)
returns numeric language plpgsql stable set search_path = ogevia, pg_temp as $$
declare v_was text := coalesce(current_setting('ogevia.office_scope', true), ''); v_minutes numeric;
begin
  perform set_config('ogevia.office_scope', 'off', true);
  select coalesce(sum(extract(epoch from (least(s.ends_at, p_to) - greatest(s.starts_at, p_from))) / 60), 0) into v_minutes
    from ogevia.shifts s
   where s.organization_id = p_organization_id and s.caregiver_record_id = p_caregiver_record_id and s.status in ('scheduled', 'completed')
     and s.starts_at < p_to and s.ends_at > p_from;
  perform set_config('ogevia.office_scope', v_was, true);
  return v_minutes;
end;
$$;
revoke all on function ogevia.caregiver_minutes_between(uuid, uuid, timestamptz, timestamptz) from public;

-- The two hour-limit counters answer with minutes only. Each keeps its body under a new name and is called with the narrowing off.
do $r$ begin if to_regprocedure('ogevia.hour_limit_detail_in_scope(uuid,uuid,timestamptz,timestamptz,uuid,tstzrange[],uuid,date)') is null then
  alter function ogevia.hour_limit_detail(uuid, uuid, timestamptz, timestamptz, uuid, tstzrange[], uuid, date) rename to hour_limit_detail_in_scope; end if; end $r$;
create or replace function ogevia.hour_limit_detail(p_organization_id uuid, p_caregiver_record_id uuid, p_starts timestamptz, p_ends timestamptz, p_exclude_shift uuid default null,
  p_extra tstzrange[] default '{}', p_exclude_series uuid default null, p_exclude_from date default null)
returns table (issue text, actual_minutes bigint, allowed_minutes integer) language plpgsql stable set search_path = ogevia, pg_temp as $$
declare v_was text := coalesce(current_setting('ogevia.office_scope', true), '');
begin
  perform set_config('ogevia.office_scope', 'off', true);
  return query select * from ogevia.hour_limit_detail_in_scope(p_organization_id, p_caregiver_record_id, p_starts, p_ends, p_exclude_shift, p_extra, p_exclude_series, p_exclude_from);
  perform set_config('ogevia.office_scope', v_was, true);
end;
$$;
revoke all on function ogevia.hour_limit_detail(uuid, uuid, timestamptz, timestamptz, uuid, tstzrange[], uuid, date) from public;
do $r$ begin if to_regprocedure('ogevia.caregiver_hour_load_in_scope(uuid,uuid,date,uuid)') is null then
  alter function ogevia.caregiver_hour_load(uuid, uuid, date, uuid) rename to caregiver_hour_load_in_scope; end if; end $r$;
create or replace function ogevia.caregiver_hour_load(p_organization_id uuid, p_caregiver_record_id uuid, p_local_date date, p_exclude_shift uuid default null)
returns table (day_minutes bigint, week_minutes bigint) language plpgsql stable set search_path = ogevia, pg_temp as $$
declare v_was text := coalesce(current_setting('ogevia.office_scope', true), '');
begin
  perform set_config('ogevia.office_scope', 'off', true);
  return query select * from ogevia.caregiver_hour_load_in_scope(p_organization_id, p_caregiver_record_id, p_local_date, p_exclude_shift);
  perform set_config('ogevia.office_scope', v_was, true);
end;
$$;
revoke all on function ogevia.caregiver_hour_load(uuid, uuid, date, uuid) from public;

do $do$
declare r record; v_def text;
begin
  for r in select * from (values
    ('ogevia.series_evaluate(uuid,uuid,uuid,uuid,smallint[],time without time zone,time without time zone,date,date,uuid,date,jsonb)', $q0187$exists (
        select 1 from ogevia.shifts s
        where s.organization_id = p_organization_id
          and (s.caregiver_record_id = v_rec.id or (v_rec.linked_user_id is not null and s.caregiver_user_id = v_rec.linked_user_id))
          and s.status in ('scheduled', 'completed') and not ogevia.shift_is_called_out(s.id)
          and s.starts_at < o.ends_at and s.ends_at > o.starts_at
          and not (p_exclude_series is not null and s.series_id = p_exclude_series and s.status = 'scheduled'
                   and (s.starts_at at time zone v_tz)::date >= p_exclude_from))$q0187$, $q0187$ogevia.caregiver_busy(p_organization_id, v_rec.id, v_rec.linked_user_id, o.starts_at, o.ends_at, null, p_exclude_series, p_exclude_from)$q0187$),
    ('ogevia.readiness_checks_before_0173(uuid,uuid,uuid,timestamp with time zone,timestamp with time zone,text,uuid,uuid,boolean)', $q0187$exists (
      select 1 from ogevia.shifts s
      where s.organization_id = p_organization_id and s.id is distinct from p_exclude_shift
        and (s.caregiver_record_id = p_caregiver_record_id or (v_rec.linked_user_id is not null and s.caregiver_user_id = v_rec.linked_user_id))
        and s.status in ('scheduled', 'completed') and not ogevia.shift_is_called_out(s.id)
        and s.starts_at < p_ends and s.ends_at > p_starts)$q0187$, $q0187$ogevia.caregiver_busy(p_organization_id, p_caregiver_record_id, v_rec.linked_user_id, p_starts, p_ends, p_exclude_shift)$q0187$),
    ('ogevia_api.match_caregivers(uuid,uuid,uuid,jsonb,uuid,text)', $q0187$select coalesce(sum(sh.minutes), 0) into v_mins from (
      select extract(epoch from (least(s.ends_at, date_trunc('week', v_first at time zone v_tz) at time zone v_tz + interval '7 days')
                                  - greatest(s.starts_at, date_trunc('week', v_first at time zone v_tz) at time zone v_tz))) / 60 as minutes
      from ogevia.shifts s
      where s.organization_id = p_organization_id and s.caregiver_record_id = c.id and s.status in ('scheduled', 'completed')
        and s.starts_at < date_trunc('week', v_first at time zone v_tz) at time zone v_tz + interval '7 days'
        and s.ends_at > date_trunc('week', v_first at time zone v_tz) at time zone v_tz) sh;$q0187$, $q0187$v_mins := ogevia.caregiver_minutes_between(p_organization_id, c.id, date_trunc('week', v_first at time zone v_tz) at time zone v_tz, date_trunc('week', v_first at time zone v_tz) at time zone v_tz + interval '7 days');$q0187$)
  ) as t(fn, old_text, new_text) loop
    v_def := pg_get_functiondef(r.fn::regprocedure);
    if position(r.new_text in v_def) > 0 then continue; end if;   -- already applied
    if position(r.old_text in v_def) = 0 then raise exception '0187: expected lines not found in %', r.fn; end if;
    execute replace(v_def, r.old_text, r.new_text);
  end loop;
end
$do$;
