-- Rollback of 0187 (PENDING). The previews go back to counting only the shifts the person's offices can see.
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
    if position(r.new_text in v_def) = 0 then continue; end if;
    execute replace(v_def, r.new_text, r.old_text);
  end loop;
end
$do$;
do $r$ begin
  if to_regprocedure('ogevia.hour_limit_detail_in_scope(uuid,uuid,timestamptz,timestamptz,uuid,tstzrange[],uuid,date)') is not null then
    drop function ogevia.hour_limit_detail(uuid, uuid, timestamptz, timestamptz, uuid, tstzrange[], uuid, date);
    alter function ogevia.hour_limit_detail_in_scope(uuid, uuid, timestamptz, timestamptz, uuid, tstzrange[], uuid, date) rename to hour_limit_detail;
  end if;
  if to_regprocedure('ogevia.caregiver_hour_load_in_scope(uuid,uuid,date,uuid)') is not null then
    drop function ogevia.caregiver_hour_load(uuid, uuid, date, uuid);
    alter function ogevia.caregiver_hour_load_in_scope(uuid, uuid, date, uuid) rename to caregiver_hour_load;
  end if;
end $r$;
drop function if exists ogevia.caregiver_busy(uuid, uuid, uuid, timestamptz, timestamptz, uuid, uuid, date);
drop function if exists ogevia.caregiver_minutes_between(uuid, uuid, timestamptz, timestamptz);
