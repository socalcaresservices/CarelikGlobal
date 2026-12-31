-- Rollback of 0185 (PENDING). Alerts and the Open shifts board go back to the 0120 / 0117 / 0128 rules.
do $do$
declare r record; v_def text;
begin
  for r in select * from (values ('ogevia.cover_notify(uuid,uuid,uuid,uuid,boolean)'), ('ogevia.coverage_check(uuid,uuid)')) as t(fn) loop
    v_def := pg_get_functiondef(r.fn::regprocedure);
    v_def := regexp_replace(v_def, E'\\n\\s*perform ogevia\\.cover_alert_gate\\([^\\n]*', '', 'g');
    if position('ogevia.cover_alert_gate(' in v_def) > 0 then raise exception '0185 rollback: could not remove the gate from %', r.fn; end if;
    execute v_def;
  end loop;
end
$do$;
create or replace function ogevia.cover_in_audience(p_organization_id uuid, p_shift ogevia.shifts, p_caregiver_record_id uuid)
returns boolean language sql stable set search_path = ogevia, pg_temp as $$
  with s as (select * from ogevia.cover_notification_settings where organization_id = p_organization_id and enabled), o as (select ogevia.cover_office_for(p_organization_id, p_shift) as id)
  select case when not exists (select 1 from s) then true
              when (select id from o) is null then true
              when coalesce((select a.audience from ogevia.cover_notification_office_audience a where a.office_id = (select id from o)), (select audience from s)) = 'agency' then true
              when coalesce((select a.audience from ogevia.cover_notification_office_audience a where a.office_id = (select id from o)), (select audience from s)) = 'none' then false
              else exists (select 1 from ogevia.office_assignments oa where oa.organization_id = p_organization_id and oa.caregiver_record_id = p_caregiver_record_id and oa.office_id = (select id from o)) end;
$$;
drop function if exists ogevia.cover_alert_gate(uuid, uuid, ogevia.shifts, boolean);
