-- 0179 (PENDING: infra/aws/db/pending) | CLASS: FUNCTION. No table, column or existing row is added, changed or removed. Needs 0170 and 0178.
-- Owner, 2026-12-31: EOR caregivers on Flexible scheduling visit with no scheduled shift, with no typed reason and no routine office review.
-- "Eligible" = hire_type 'eor' and scheduling_mode 'flexible'. Everyone else is unchanged, Direct Hire included.
-- A visit that runs past 8 hours, 40 hours or the authorization (0178 'over_limit') still goes to the office. Signature, location and the other checks are unchanged.
-- Rollback: pending/rollback/0179_eor_schedule_free.down.sql

create function ogevia.is_schedule_free(p_organization_id uuid, p_caregiver_record_id uuid) returns boolean
language sql stable set search_path = ogevia, pg_temp as $$
  select exists (select 1 from ogevia.caregiver_records c where c.id = p_caregiver_record_id and c.organization_id = p_organization_id
                  and c.deleted_at is null and c.hire_type = 'eor' and c.scheduling_mode = 'flexible');
$$;
revoke all on function ogevia.is_schedule_free(uuid, uuid) from public;

create function ogevia.visit_skips_review(p_visit_id uuid) returns boolean
language sql stable set search_path = ogevia, pg_temp as $$
  select coalesce((select ogevia.is_schedule_free(v.organization_id, v.caregiver_record_id)
                     and not exists (select 1 from ogevia.visit_exceptions e where e.visit_id = v.id and e.kind = 'over_limit')
                     from ogevia.service_visits v where v.id = p_visit_id), false);
$$;
revoke all on function ogevia.visit_skips_review(uuid) from public;

-- The signed-in caregiver's own answer, so the screen knows not to ask for a reason.
create function ogevia_api.is_schedule_free(p_organization_id uuid) returns boolean
language sql stable security definer set search_path = ogevia, pg_temp as $$
  select exists (select 1 from ogevia.caregiver_records c where c.organization_id = p_organization_id and c.linked_user_id = ogevia.require_actor()
                  and c.deleted_at is null and ogevia.is_schedule_free(p_organization_id, c.id));
$$;
revoke all on function ogevia_api.is_schedule_free(uuid) from public;
grant execute on function ogevia_api.is_schedule_free(uuid) to ogevia_app;

-- Three existing rules, each changed in one line. The migration stops if a line is no longer there.
do $do$
declare r record; v_def text;
begin
  for r in select * from (values
    ('start_service_visit', 'if v_shift_id is null and (v_reason is null or length(v_reason) < 3) then',
                            'if v_shift_id is null and (v_reason is null or length(v_reason) < 3) and not ogevia.is_schedule_free(p_organization_id, v_record.id) then'),
    ('confirm_service_visit', 'v_unsched := v_visit.scheduled_shift_id is null;',
                              'v_unsched := v_visit.scheduled_shift_id is null and not ogevia.visit_skips_review(v_visit.id);'),
    ('visit_review_reasons', 'when v.scheduled_shift_id is null then ''unscheduled''',
                             'when v.scheduled_shift_id is null and not ogevia.visit_skips_review(v.id) then ''unscheduled''')
  ) as t(fn, was, now_is)
  loop
    select pg_get_functiondef(p.oid) into v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('ogevia', 'ogevia_api') and p.proname = r.fn and position(r.was in p.prosrc) > 0;
    if v_def is null then raise exception '0179: % no longer contains the expected line', r.fn; end if;
    execute replace(v_def, r.was, r.now_is);
  end loop;
end;
$do$;
