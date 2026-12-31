-- Rollback of 0179 (PENDING). Puts the three lines back and drops the helpers. No visit is changed.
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
  ) as t(fn, now_is, was)
  loop
    select pg_get_functiondef(p.oid) into v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('ogevia', 'ogevia_api') and p.proname = r.fn and position(r.was in p.prosrc) > 0;
    if v_def is null then raise exception '0179 rollback: % no longer contains the expected line', r.fn; end if;
    execute replace(v_def, r.was, r.now_is);
  end loop;
end;
$do$;

drop function ogevia_api.is_schedule_free(uuid);
drop function ogevia.visit_skips_review(uuid);
drop function ogevia.is_schedule_free(uuid, uuid);
