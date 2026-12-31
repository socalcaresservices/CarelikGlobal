-- Rollback of 0180 (PENDING). Puts the four places back. The stop records are dropped, so a stopped extension counts again in the due date (it no longer lifts any block).
do $do$
declare r record; v_def text;
begin
  for r in select * from (values
    -- scheduling and standing assignments: an extension covering the work's date shows as pending, not blocked
    ('readiness_checks_before_0173',
     'if v_assigning and d.status in (''missing'', ''awaiting_review'', ''rejected'', ''expired'', ''expiry_missing'', ''expires_during'') then',
     'if v_assigning and d.status in (''missing'', ''awaiting_review'', ''rejected'', ''expired'', ''expiry_missing'', ''expires_during'')
       and (p_starts at time zone (select o.timezone from ogevia.organizations o where o.id = p_organization_id))::date <= ogevia.cpr_tb_extended_to(p_organization_id, p_caregiver_record_id, d.requirement) then
      return query select d.requirement, ''pending''::text, d.status, (upper(d.requirement) || '': date extended to '' || to_char(ogevia.cpr_tb_extended_to(p_organization_id, p_caregiver_record_id, d.requirement), ''MM/DD/YYYY''))::text, false;
      continue;
    end if;
    if v_assigning and d.status in (''missing'', ''awaiting_review'', ''rejected'', ''expired'', ''expiry_missing'', ''expires_during'') then'),
    -- the hold list answers the same question
    ('compliance_blockers',
     'if c.status = ''ok'' then continue; end if;',
     'if c.status = ''ok'' then continue; end if;
    if c.status in (''missing'', ''awaiting_review'', ''rejected'', ''expired'', ''expiry_missing'', ''expires_during'')
       and (p_as_of at time zone (select o.timezone from ogevia.organizations o where o.id = p_organization_id))::date <= ogevia.cpr_tb_extended_to(p_organization_id, p_caregiver_record_id, r) then
      return query select r, c.status || ''_extended'', (upper(r) || '': date extended to '' || to_char(ogevia.cpr_tb_extended_to(p_organization_id, p_caregiver_record_id, r), ''MM/DD/YYYY''))::text, false,
                          ogevia.cpr_tb_extended_to(p_organization_id, p_caregiver_record_id, r);
      continue;
    end if;'),
    -- a stopped extension no longer moves the due date
    ('compliance_grace_for',
     'where x.caregiver_record_id = p_caregiver_record_id and x.requirement = p_requirement;',
     'where x.caregiver_record_id = p_caregiver_record_id and x.requirement = p_requirement
        and x.extended_at > coalesce((select max(s.stopped_at) from ogevia.caregiver_cpr_tb_extension_stops s where s.caregiver_record_id = p_caregiver_record_id and s.requirement = p_requirement), ''-infinity'');'),
    -- the checklist says until when, so the screen can offer Stop extension
    ('caregiver_readiness',
     '''canExtend'', ogevia.can_extend_cpr_tb(p_organization_id));',
     '''canExtend'', ogevia.can_extend_cpr_tb(p_organization_id), ''extendedTo'', ogevia.cpr_tb_extended_to(p_organization_id, v_rec.id, r));')
  ) as t(fn, now_is, was)
  loop
    select pg_get_functiondef(p.oid) into v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'ogevia' and p.proname = r.fn and position(r.was in p.prosrc) > 0;
    if v_def is null then raise exception '0180 rollback: % no longer contains the expected line', r.fn; end if;
    execute replace(v_def, r.was, r.now_is);
  end loop;
end;
$do$;

drop function ogevia_api.stop_cpr_tb_extension(uuid, uuid, text, text, uuid);
drop function ogevia.cpr_tb_extended_to(uuid, uuid, text);
drop table ogevia.caregiver_cpr_tb_extension_stops;
