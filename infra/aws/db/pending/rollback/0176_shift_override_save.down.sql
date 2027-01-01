-- Rollback of 0176: the Owner override inside the shift save. No row is changed or deleted: approvals already recorded stay on file.
-- The 0173 readiness wrapper and the 0173 and 0117 triggers go back as they were. Run before rolling back 0175, 0174 or 0173.
drop function ogevia_api.save_shift_with_override(uuid, text, uuid, uuid, uuid, date, time, time, uuid, text, text, text[], uuid);
drop function ogevia_api.preview_shift_override(uuid, text, uuid, uuid, uuid, date, time, time, uuid);
drop function ogevia_api.shift_override_available(uuid);
drop function ogevia.shift_override_blocks(uuid, uuid, uuid, uuid, timestamptz, timestamptz, uuid);
drop function ogevia.shift_override_owner_guard(uuid);

create or replace function ogevia.readiness_checks(p_organization_id uuid, p_caregiver_record_id uuid, p_service_id uuid, p_starts timestamp with time zone, p_ends timestamp with time zone, p_context text default 'shift'::text, p_exclude_shift uuid default null::uuid, p_client_id uuid default null::uuid, p_with_conflict boolean default false)
returns table(check_name text, status text, code text, message text, enforced boolean)
language plpgsql stable set search_path = ogevia, pg_temp as $$
#variable_conflict use_column
declare r record; v_hit boolean;
begin
  for r in select * from ogevia.readiness_checks_before_0173(p_organization_id, p_caregiver_record_id, p_service_id, p_starts, p_ends, p_context, p_exclude_shift, p_client_id, p_with_conflict) loop
    -- only an existing shift can be named; a new shift, a standing assignment and a visit start never use an exception
    v_hit := r.status = 'blocked' and p_exclude_shift is not null and p_context in ('shift', 'reschedule')
             and ogevia.one_shift_exception_covers(p_organization_id, p_caregiver_record_id, p_exclude_shift, p_service_id, p_starts, p_ends, r.check_name, r.code);
    return query select r.check_name::text, case when v_hit then 'overridden' else r.status::text end, r.code::text,
                        case when v_hit then r.message || ' Owner exception for this shift only.' else r.message::text end, case when v_hit then false else r.enforced end;
  end loop;
end $$;

drop function ogevia.shift_override_active_for(uuid, text, text, uuid, timestamptz, timestamptz, uuid);
drop trigger shifts_0_end_approvals on ogevia.shifts;
drop function ogevia.shifts_end_shift_approvals();
create or replace function ogevia.shifts_end_one_shift_exception() returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare d record; v_why text;
begin
  for d in select x.id, x.organization_id, (x.original_warning ->> 'caregiverRecordId')::uuid as caregiver
             from ogevia.operational_override_decisions x
            where x.organization_id = new.organization_id and x.issue_key = 'one_shift_exception' and x.subject_type = 'shift' and x.subject_id = new.id and x.revoked_at is null for update loop
    v_why := case
      when (new.client_id, new.service_id, new.starts_at, new.ends_at) is distinct from (old.client_id, old.service_id, old.starts_at, old.ends_at) then 'The shift was changed'
      when new.status = 'cancelled' and old.status <> 'cancelled' then 'The shift was cancelled'
      when new.caregiver_record_id is distinct from old.caregiver_record_id
           and ((old.caregiver_record_id = d.caregiver) or (new.caregiver_record_id is not null and new.caregiver_record_id <> d.caregiver)) then 'The caregiver on the shift was changed'
    end;
    if v_why is null then continue; end if;
    update ogevia.operational_override_decisions set revoked_at = now(), revoked_by = ogevia.current_user_id(), revoke_reason = v_why where id = d.id;
    perform ogevia.write_audit(d.organization_id, 'override.revoked', 'operational_override_decisions', d.id, null, jsonb_build_object('family', 'worker_documentation', 'issue', 'one_shift_exception', 'automatic', true), v_why);
  end loop;
  return null;
end $$;
drop trigger shifts_cover_filled on ogevia.shifts;
create trigger shifts_cover_filled after update of caregiver_record_id, caregiver_user_id on ogevia.shifts
for each row when (new.caregiver_record_id is not null and new.caregiver_record_id is distinct from old.caregiver_record_id) execute function ogevia.shifts_cover_filled();
