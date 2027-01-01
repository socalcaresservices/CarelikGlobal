-- Rollback of 0173: the scheduling rules and the backstop go back to their 0170/0172 form. Recorded exceptions STAY on file in operational_override_decisions (history is never deleted) and release nothing afterwards.
-- Shifts already assigned under an exception stay as they are. Run before rolling back any earlier pending migration.
drop trigger shifts_end_one_shift_exception on ogevia.shifts;
drop trigger operational_override_one_shift_insert on ogevia.operational_override_decisions;
drop index ogevia.operational_override_one_shift_ix;
create or replace function ogevia.compliance_commit_guard()
returns trigger
language plpgsql
set search_path = ogevia, pg_temp
as $$
declare v_rec uuid; v_status text;
begin
  if tg_table_name = 'shifts' then
    if new.status <> 'scheduled' or new.ends_at <= now() then return new; end if;
    if tg_op = 'UPDATE' then
      if (new.caregiver_record_id, new.caregiver_user_id, new.starts_at, new.ends_at, new.status)
        is not distinct from (old.caregiver_record_id, old.caregiver_user_id, old.starts_at, old.ends_at, old.status) then return new; end if;
    end if;
  else
    if not new.is_active or new.effective_end < ogevia.organization_local_date(new.organization_id, now()) then return new; end if;
    if tg_op = 'UPDATE' then
      if (new.caregiver_record_id, new.caregiver_user_id, new.effective_start, new.effective_end, new.is_active)
        is not distinct from (old.caregiver_record_id, old.caregiver_user_id, old.effective_start, old.effective_end, old.is_active) then return new; end if;
    end if;
  end if;
  select r.id, r.status into v_rec, v_status from ogevia.caregiver_records r
    where r.organization_id = new.organization_id and r.deleted_at is null
      and (r.id = new.caregiver_record_id or (new.caregiver_record_id is null and r.linked_user_id = new.caregiver_user_id))
    order by r.id limit 1;
  -- Planned relationships do not grant access. Dated work is still gated.
  if v_rec is not null and (tg_table_name = 'shifts' or v_status in ('ready', 'active')) then
    if tg_table_name = 'shifts' then
      -- 0170: a shift with a visit already recorded against it is history or in progress (D7); it is not re-judged.
      if not exists (select 1 from ogevia.service_visits sv where sv.organization_id = new.organization_id and sv.scheduled_shift_id = new.id) then
        perform ogevia.assert_shift_hard_rules(new.organization_id, v_rec, new.service_id, new.starts_at, new.ends_at);
      end if;
    else
      perform ogevia.assert_compliance_for_commit(new.organization_id, v_rec);
    end if;
  end if;
  return new;
end;
$$;

drop function ogevia_api.list_shift_exceptions(uuid, uuid);
drop function ogevia_api.record_shift_exception(uuid, uuid, uuid, text, text[], uuid);
drop function ogevia_api.revoke_shift_exception(uuid, uuid, text);
drop function ogevia.shift_exception_owner_guard(uuid, uuid);
drop function ogevia.one_shift_exception_assessment(uuid, uuid, uuid);
drop function ogevia.shifts_end_one_shift_exception();
drop function ogevia.one_shift_exception_insert_guard();
drop function ogevia.assert_shift_hard_rules_for_shift(uuid, uuid, uuid, timestamptz, timestamptz, uuid);
drop function ogevia.readiness_checks(uuid, uuid, uuid, timestamptz, timestamptz, text, uuid, uuid, boolean);
drop function ogevia.one_shift_exception_covers(uuid, uuid, uuid, uuid, timestamptz, timestamptz, text, text);
drop function ogevia.one_shift_overridable(uuid, text, text, uuid);
alter function ogevia.readiness_checks_before_0173(uuid, uuid, uuid, timestamptz, timestamptz, text, uuid, uuid, boolean) rename to readiness_checks;
