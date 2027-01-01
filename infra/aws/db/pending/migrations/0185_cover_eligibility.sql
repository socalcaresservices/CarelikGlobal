-- 0185 (PENDING: NOT applied to any database) | CLASS: REPLACES FUNCTION TEXT, WRITES NO ROW, IDEMPOTENT, FAILS CLOSED
-- G5 and the Owner's rule of 12/31/2026: "SHIFTS SUGGESTION; GO only to those who are avalible for thar shift based oon avalibility of if we manually send a request".
--  1. An automatic open-shift alert (no sender) goes only to a caregiver whose approved availability covers the shift, whatever the agency's availability
--     enforcement setting. A caregiver with no availability on file gets no automatic alert.
--  2. An alert the office sends by hand (a sender) skips rule 1. Every other check stays: active, overlaps, readiness, work-hour limits, office.
--  3. With office limits on, nobody is alerted about, or shown on the Open shifts board, a shift they would be refused for (0175's own rule:
--     the caregiver is not assigned to the client's office, or the service is not offered there). With limits off nothing changes.
-- The coverage check (0128) asks the same questions as the sender, so its "reachable" count stays true.
-- Rollback: pending/rollback/0185_cover_eligibility.down.sql.
create or replace function ogevia.cover_alert_gate(p_organization_id uuid, p_caregiver_record_id uuid, p_shift ogevia.shifts, p_automatic boolean)
returns void language plpgsql stable set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.assert_office_eligible(p_organization_id, p_caregiver_record_id, p_shift.client_id, p_shift.service_id);   -- does nothing while office limits are off
  if p_automatic and ogevia.availability_status(p_organization_id, p_caregiver_record_id, p_shift.starts_at, p_shift.ends_at) <> 'covered' then
    raise exception 'Outside approved availability' using errcode = 'OGR30';
  end if;
end
$$;
revoke all on function ogevia.cover_alert_gate(uuid, uuid, ogevia.shifts, boolean) from public;

-- The Open shifts board: a shift the caregiver would be refused for by the office rule is not listed. Availability is NOT asked here, so a caregiver can still see and ask for a shift outside their usual hours.
create or replace function ogevia.cover_in_audience(p_organization_id uuid, p_shift ogevia.shifts, p_caregiver_record_id uuid)
returns boolean language sql stable set search_path = ogevia, pg_temp as $$
  with s as (select * from ogevia.cover_notification_settings where organization_id = p_organization_id and enabled), o as (select ogevia.cover_office_for(p_organization_id, p_shift) as id)
  select case when ogevia.office_limits_on(p_organization_id) and ogevia.office_eligibility_issue(p_organization_id, p_caregiver_record_id, p_shift.client_id, p_shift.service_id) is not null then false
              when not exists (select 1 from s) then true
              when (select id from o) is null then true
              when coalesce((select a.audience from ogevia.cover_notification_office_audience a where a.office_id = (select id from o)), (select audience from s)) = 'agency' then true
              when coalesce((select a.audience from ogevia.cover_notification_office_audience a where a.office_id = (select id from o)), (select audience from s)) = 'none' then false
              else exists (select 1 from ogevia.office_assignments oa where oa.organization_id = p_organization_id and oa.caregiver_record_id = p_caregiver_record_id and oa.office_id = (select id from o)) end;
$$;

do $do$
declare r record; v_def text;
begin
  for r in select * from (values
    ('ogevia.cover_notify(uuid,uuid,uuid,uuid,boolean)',
     'perform ogevia.check_shift_caregiver(p_organization_id, v_rec.record_id, v_s.starts_at, v_s.ends_at, v_s.id, v_s.service_id);
    exception',
     'perform ogevia.check_shift_caregiver(p_organization_id, v_rec.record_id, v_s.starts_at, v_s.ends_at, v_s.id, v_s.service_id);
      perform ogevia.cover_alert_gate(p_organization_id, v_rec.record_id, v_s, p_sender is null);   -- 0185
    exception'),
    ('ogevia.coverage_check(uuid,uuid)',
     'perform ogevia.check_shift_caregiver(p_organization_id, v_rec.record_id, v_s.starts_at, v_s.ends_at, v_s.id, v_s.service_id);',
     'perform ogevia.check_shift_caregiver(p_organization_id, v_rec.record_id, v_s.starts_at, v_s.ends_at, v_s.id, v_s.service_id);
      perform ogevia.cover_alert_gate(p_organization_id, v_rec.record_id, v_s, true);   -- 0185: the automatic sender''s question')
  ) as t(fn, old_text, new_text) loop
    v_def := pg_get_functiondef(r.fn::regprocedure);
    if position('ogevia.cover_alert_gate(' in v_def) > 0 then continue; end if;   -- already applied
    if position(r.old_text in v_def) = 0 then raise exception '0185: expected line not found in %', r.fn; end if;
    execute replace(v_def, r.old_text, r.new_text);
  end loop;
end
$do$;
