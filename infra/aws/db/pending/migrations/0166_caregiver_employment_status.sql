-- 0166: caregiver employment status (Owner directive 2026-12-25, "Caregiver Employment Management"; priority note "Caregiver Deactivation Missing in Production").
-- Needs 0088 (Approve for work / reactivation) and 0026 (call-out). Rollback: pending/rollback/0166_caregiver_employment_status.down.sql.
--
-- Design (reuse, no second workflow):
--  * caregiver_records.status = 'inactive' is ALREADY the one switch that removes a caregiver from scheduling, Care Match, open-shift offers, compliance holds, CPR/TB reminders and invitation
--    acceptance, and that suspends sign-in. It stays that switch. The new employment_status only says WHY the person is inactive: inactive | on_leave | resigned | terminated
--    (active = working). A separated caregiver therefore needs no change to any scheduling or compliance function.
--  * Reactivation / rehire reuses ogevia_api.approve_caregiver_for_work (0088), so the same readiness requirements apply as for any approval.
--  * Future shifts are handed to the existing call-out flow (ogevia.callout_shift), so management sees them as "needs coverage" and replaces them with the normal assignment screen.
--  * last_day_worked and separation_effective_date are separate. Sign-in and eligibility change at the START of the effective date (agency-local). A future date is stored as a pending
--    change and applied by ogevia_api.system_apply_due_employment() (called by the existing 15-minute scheduled run).
--  * Nothing is deleted: visits, payroll, EVV, documents, assignments history and audit are untouched. Every change is a row in caregiver_employment_history (append-only) and an audit event.

alter table ogevia.caregiver_records
  add column if not exists employment_status text not null default 'active' check (employment_status in ('active', 'inactive', 'on_leave', 'resigned', 'terminated')),
  add column if not exists last_day_worked date check (last_day_worked is null or last_day_worked between date '2000-01-01' and date '2100-12-31'),
  add column if not exists separation_effective_date date check (separation_effective_date is null or separation_effective_date between date '2000-01-01' and date '2100-12-31'),
  add column if not exists employment_reason text,
  add column if not exists employment_changed_at timestamptz,
  add column if not exists employment_changed_by uuid references ogevia.app_users(id),
  add column if not exists pre_separation_status text,
  add column if not exists pending_employment jsonb;

-- Records already inactive keep working exactly as before; they are simply "Inactive".
update ogevia.caregiver_records set employment_status = 'inactive' where status = 'inactive' and employment_status = 'active';

-- Any other path that sets or lifts "inactive" (the older Deactivate call, Approve for work) keeps employment_status truthful.
create function ogevia.caregiver_employment_sync() returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
begin
  if new.status = 'inactive' and old.status <> 'inactive' and new.employment_status = 'active' then
    new.employment_status := 'inactive'; new.employment_changed_at := now();
  elsif new.status <> 'inactive' and old.status = 'inactive' and new.employment_status <> 'active' then
    new.employment_status := 'active'; new.last_day_worked := null; new.separation_effective_date := null; new.employment_reason := null; new.pending_employment := null;
  end if;
  return new;
end;
$$;
create trigger caregiver_employment_sync before update of status on ogevia.caregiver_records for each row execute function ogevia.caregiver_employment_sync();

create table ogevia.caregiver_employment_history (
  id bigint generated always as identity primary key,
  organization_id uuid not null references ogevia.organizations(id),
  caregiver_record_id uuid not null references ogevia.caregiver_records(id),
  employment_status text not null check (employment_status in ('active', 'inactive', 'on_leave', 'resigned', 'terminated')),
  kind text not null check (kind in ('recorded', 'scheduled', 'applied', 'cancelled', 'reactivated')),
  last_day_worked date,
  separation_effective_date date,
  reason text not null,
  ended_assignments integer not null default 0,
  coverage_needed integer not null default 0,
  changed_by uuid references ogevia.app_users(id),
  changed_at timestamptz not null default now()
);
create index caregiver_employment_history_idx on ogevia.caregiver_employment_history (caregiver_record_id, changed_at);
create trigger caregiver_employment_history_append_only before update or delete on ogevia.caregiver_employment_history for each row execute function ogevia.vv_forbid_change();
alter table ogevia.caregiver_employment_history enable row level security;
revoke all on ogevia.caregiver_employment_history from public;

-- Hand every future shift after the last day worked to the call-out flow. A shift that has a visit, came from a Care Request, was already called out or is over is skipped and counted.
create function ogevia.employment_release_future_shifts(p_org uuid, p_rec ogevia.caregiver_records, p_after date, p_actor uuid, p_reason text)
returns table (called_out integer, skipped integer)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare s ogevia.shifts%rowtype; v_ok integer := 0; v_skip integer := 0;
begin
  for s in select x.* from ogevia.shifts x
            where x.organization_id = p_org and x.status = 'scheduled' and x.ends_at > now()
              and (x.caregiver_record_id = p_rec.id or (x.caregiver_record_id is null and p_rec.linked_user_id is not null and x.caregiver_user_id = p_rec.linked_user_id))
              and ogevia.organization_local_date(p_org, x.starts_at) > p_after
              and not ogevia.shift_is_called_out(x.id)
            order by x.starts_at, x.id for update
  loop
    begin
      perform ogevia.callout_shift(p_org, s, p_actor, 'Caregiver separated: ' || p_reason, 'staff');
      v_ok := v_ok + 1;
    exception when others then
      v_skip := v_skip + 1;
    end;
  end loop;
  return query select v_ok, v_skip;
end;
$$;
revoke all on function ogevia.employment_release_future_shifts(uuid, ogevia.caregiver_records, date, uuid, text) from public;

-- The separation itself: assignments end, sign-in is suspended, the record becomes inactive with the reason of departure. Used immediately and by the scheduled run.
create function ogevia.employment_separate(p_org uuid, p_rec_id uuid, p_status text, p_last_day date, p_effective date, p_reason text, p_actor uuid)
returns table (ended_assignments integer, sign_in_status text, called_out integer, skipped integer)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
#variable_conflict use_column
declare
  v_rec ogevia.caregiver_records%rowtype;
  v_today date := ogevia.organization_local_date(p_org, now());
  v_ended integer := 0; v_sign_in text; v_co integer; v_skip integer;
begin
  select * into v_rec from ogevia.caregiver_records r where r.id = p_rec_id and r.organization_id = p_org and r.deleted_at is null for update;
  if v_rec.id is null then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  if exists (select 1 from ogevia.service_visits v where v.organization_id = p_org and v.status = 'draft'
             and (v.caregiver_record_id = v_rec.id or (v_rec.linked_user_id is not null and v.caregiver_user_id = v_rec.linked_user_id))) then
    raise exception 'This caregiver has a visit in progress; end or close it first' using errcode = 'OGC09';
  end if;
  update ogevia.caregiver_assignments a
     set is_active = false, effective_end = greatest(a.effective_start, least(coalesce(a.effective_end, v_today), v_today)), updated_at = now()
   where a.organization_id = p_org and a.is_active
     and (a.caregiver_record_id = v_rec.id or (v_rec.linked_user_id is not null and a.caregiver_user_id = v_rec.linked_user_id));
  get diagnostics v_ended = row_count;
  if v_rec.linked_user_id is not null then
    update ogevia.organization_memberships m set status = 'suspended', updated_at = now()
     where m.organization_id = p_org and m.user_id = v_rec.linked_user_id and m.role = 'caregiver' and m.status = 'active';
  end if;
  update ogevia.caregiver_records set status = 'inactive', employment_status = p_status, last_day_worked = p_last_day, separation_effective_date = p_effective,
         employment_reason = p_reason, employment_changed_at = now(), employment_changed_by = p_actor, pending_employment = null,
         pre_separation_status = case when v_rec.status <> 'inactive' then v_rec.status else v_rec.pre_separation_status end, updated_at = now()
   where id = v_rec.id;
  select m.status::text into v_sign_in from ogevia.organization_memberships m
   where m.organization_id = p_org and m.user_id = v_rec.linked_user_id and m.role = 'caregiver';
  select f.called_out, f.skipped into v_co, v_skip from ogevia.employment_release_future_shifts(p_org, v_rec, coalesce(p_last_day, p_effective - 1), p_actor, p_reason) f;
  insert into ogevia.caregiver_employment_history (organization_id, caregiver_record_id, employment_status, kind, last_day_worked, separation_effective_date, reason, ended_assignments, coverage_needed, changed_by)
  values (p_org, v_rec.id, p_status, 'applied', p_last_day, p_effective, p_reason, v_ended, v_co, p_actor);
  perform ogevia.write_audit(p_org, 'caregiver.employment_changed', 'caregiver_records', v_rec.id,
    jsonb_build_object('status', v_rec.status, 'employment_status', v_rec.employment_status),
    jsonb_build_object('status', 'inactive', 'employment_status', p_status, 'last_day_worked', p_last_day, 'separation_effective_date', p_effective, 'ended_assignments', v_ended, 'coverage_needed', v_co, 'sign_in_status', v_sign_in), p_reason);
  return query select v_ended, v_sign_in, v_co, v_skip;
end;
$$;
revoke all on function ogevia.employment_separate(uuid, uuid, text, date, date, text, uuid) from public;

create function ogevia_api.set_caregiver_employment_status(p_organization_id uuid, p_caregiver_record_id uuid, p_employment_status text, p_reason text,
  p_last_day_worked date default null, p_effective_date date default null, p_idempotency_key uuid default null)
returns table (applied boolean, employment_status text, ended_assignments integer, sign_in_status text, coverage_needed integer, coverage_skipped integer, effective_date date)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
#variable_conflict use_column
declare
  v_actor uuid := ogevia.caregiver_admin_guard(p_organization_id);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_fp text := concat_ws('|', p_organization_id, p_caregiver_record_id, p_employment_status, p_last_day_worked, p_effective_date);
  v_prior jsonb;
  v_rec ogevia.caregiver_records%rowtype;
  v_today date := ogevia.organization_local_date(p_organization_id, now());
  v_eff date; v_last date;
  r record; v_co integer := 0; v_skip integer := 0; v_sign text;
begin
  v_prior := ogevia.idempotency_begin('set_caregiver_employment_status', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then
    return query select (v_prior ->> 'applied')::boolean, v_prior ->> 'employment_status', (v_prior ->> 'ended_assignments')::integer, v_prior ->> 'sign_in_status',
                        (v_prior ->> 'coverage_needed')::integer, (v_prior ->> 'coverage_skipped')::integer, (v_prior ->> 'effective_date')::date;
    return;
  end if;
  if p_employment_status is null or p_employment_status not in ('active', 'inactive', 'on_leave', 'resigned', 'terminated') then raise exception 'Choose an employment status' using errcode = 'OGV22'; end if;
  if length(v_reason) not between 3 and 500 then raise exception 'Give a reason for the change' using errcode = 'OGV22'; end if;
  perform ogevia.lock_caregiver(p_caregiver_record_id);
  select * into v_rec from ogevia.caregiver_records c where c.id = p_caregiver_record_id and c.organization_id = p_organization_id and c.deleted_at is null for update;
  if v_rec.id is null then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;

  if p_employment_status = 'active' then
    -- Reactivate / rehire / return from leave, or cancel a change that has not taken effect yet.
    if v_rec.pending_employment is not null and v_rec.status <> 'inactive' then
      update ogevia.caregiver_records set pending_employment = null, updated_at = now() where id = v_rec.id;
      insert into ogevia.caregiver_employment_history (organization_id, caregiver_record_id, employment_status, kind, reason, changed_by)
      values (p_organization_id, v_rec.id, 'active', 'cancelled', v_reason, v_actor);
      perform ogevia.write_audit(p_organization_id, 'caregiver.employment_cancelled', 'caregiver_records', v_rec.id, v_rec.pending_employment, null, v_reason);
      v_prior := jsonb_build_object('applied', true, 'employment_status', 'active', 'ended_assignments', 0, 'sign_in_status', null, 'coverage_needed', 0, 'coverage_skipped', 0, 'effective_date', v_today);
      perform ogevia.idempotency_finish('set_caregiver_employment_status', p_idempotency_key, p_organization_id, v_fp, v_prior);
      return query select true, 'active'::text, 0, null::text, 0, 0, v_today;
      return;
    end if;
    if v_rec.status <> 'inactive' then raise exception 'The caregiver is already working' using errcode = 'OGC09'; end if;
    -- The same approval as for any caregiver: the readiness requirements must be met. It reactivates sign-in too.
    perform ogevia_api.approve_caregiver_for_work(p_organization_id, v_rec.id, null);
    update ogevia.caregiver_records set employment_status = 'active', last_day_worked = null, separation_effective_date = null, employment_reason = null, pending_employment = null,
           employment_changed_at = now(), employment_changed_by = v_actor, updated_at = now() where id = v_rec.id;
    insert into ogevia.caregiver_employment_history (organization_id, caregiver_record_id, employment_status, kind, reason, changed_by)
    values (p_organization_id, v_rec.id, 'active', 'reactivated', v_reason, v_actor);
    perform ogevia.write_audit(p_organization_id, 'caregiver.reactivated', 'caregiver_records', v_rec.id,
      jsonb_build_object('employment_status', v_rec.employment_status), jsonb_build_object('employment_status', 'active'), v_reason);
    select m.status::text into v_sign from ogevia.organization_memberships m where m.organization_id = p_organization_id and m.user_id = v_rec.linked_user_id and m.role = 'caregiver';
    v_prior := jsonb_build_object('applied', true, 'employment_status', 'active', 'ended_assignments', 0, 'sign_in_status', v_sign, 'coverage_needed', 0, 'coverage_skipped', 0, 'effective_date', v_today);
    perform ogevia.idempotency_finish('set_caregiver_employment_status', p_idempotency_key, p_organization_id, v_fp, v_prior);
    return query select true, 'active'::text, 0, v_sign, 0, 0, v_today;
    return;
  end if;

  -- A separation, a leave or an inactivation.
  if v_rec.status = 'inactive' and v_rec.employment_status = p_employment_status and v_rec.pending_employment is null then
    raise exception 'The caregiver already has this status' using errcode = 'OGC09';
  end if;
  v_eff := coalesce(p_effective_date, v_today);
  v_last := coalesce(p_last_day_worked, case when p_employment_status in ('resigned', 'terminated') then null else v_eff end);
  if p_employment_status in ('resigned', 'terminated') and v_last is null then raise exception 'Enter the last day worked' using errcode = 'OGV22'; end if;
  if v_last is not null and v_last > v_eff then raise exception 'The last day worked cannot be after the effective date' using errcode = 'OGV22'; end if;
  if v_eff < date '2020-01-01' or v_eff > v_today + 366 then raise exception 'Enter a valid effective date' using errcode = 'OGV22'; end if;

  if v_eff <= v_today then
    select s.ended_assignments, s.sign_in_status, s.called_out, s.skipped into r from ogevia.employment_separate(p_organization_id, v_rec.id, p_employment_status, v_last, v_eff, v_reason, v_actor) s;
    v_prior := jsonb_build_object('applied', true, 'employment_status', p_employment_status, 'ended_assignments', r.ended_assignments, 'sign_in_status', r.sign_in_status,
                                  'coverage_needed', r.called_out, 'coverage_skipped', r.skipped, 'effective_date', v_eff);
    perform ogevia.idempotency_finish('set_caregiver_employment_status', p_idempotency_key, p_organization_id, v_fp, v_prior);
    return query select true, p_employment_status, r.ended_assignments, r.sign_in_status, r.called_out, r.skipped, v_eff;
    return;
  end if;

  -- A future effective date: stored now, applied by the scheduled run on that date. The caregiver keeps working until then; shifts after the last day worked need coverage now.
  update ogevia.caregiver_records set pending_employment = jsonb_build_object('employment_status', p_employment_status, 'last_day_worked', v_last, 'effective_date', v_eff, 'reason', v_reason,
         'requested_by', v_actor, 'requested_at', now()), updated_at = now() where id = v_rec.id;
  select f.called_out, f.skipped into v_co, v_skip from ogevia.employment_release_future_shifts(p_organization_id, v_rec, coalesce(v_last, v_eff - 1), v_actor, v_reason) f;
  insert into ogevia.caregiver_employment_history (organization_id, caregiver_record_id, employment_status, kind, last_day_worked, separation_effective_date, reason, coverage_needed, changed_by)
  values (p_organization_id, v_rec.id, p_employment_status, 'scheduled', v_last, v_eff, v_reason, v_co, v_actor);
  perform ogevia.write_audit(p_organization_id, 'caregiver.employment_scheduled', 'caregiver_records', v_rec.id, null,
    jsonb_build_object('employment_status', p_employment_status, 'last_day_worked', v_last, 'separation_effective_date', v_eff, 'coverage_needed', v_co), v_reason);
  v_prior := jsonb_build_object('applied', false, 'employment_status', p_employment_status, 'ended_assignments', 0, 'sign_in_status', null, 'coverage_needed', v_co, 'coverage_skipped', v_skip, 'effective_date', v_eff);
  perform ogevia.idempotency_finish('set_caregiver_employment_status', p_idempotency_key, p_organization_id, v_fp, v_prior);
  return query select false, p_employment_status, 0, null::text, v_co, v_skip, v_eff;
end;
$$;

-- The scheduled run (no signed-in person): applies every pending change whose effective date has arrived in its agency. One agency's failure never blocks another.
create function ogevia_api.system_apply_due_employment()
returns integer
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare r record; v_n integer := 0;
begin
  for r in select c.id, c.organization_id, c.pending_employment p from ogevia.caregiver_records c
            where c.pending_employment is not null and c.deleted_at is null
              and (c.pending_employment ->> 'effective_date')::date <= ogevia.organization_local_date(c.organization_id, now())
            order by c.organization_id, c.id
  loop
    begin
      perform ogevia.employment_separate(r.organization_id, r.id, r.p ->> 'employment_status', (r.p ->> 'last_day_worked')::date, (r.p ->> 'effective_date')::date,
                                         r.p ->> 'reason', nullif(r.p ->> 'requested_by', '')::uuid);
      v_n := v_n + 1;
    exception when others then
      null;   -- left pending; the next run (or the office, by cancelling) deals with it. A visit in progress is the usual cause.
    end;
  end loop;
  return v_n;
end;
$$;

-- What the profile and the list need. Never returns a name; shifts are shown by client code.
create function ogevia_api.get_caregiver_employment(p_organization_id uuid, p_caregiver_record_id uuid)
returns jsonb
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_rec ogevia.caregiver_records%rowtype; v_after date; v_shifts jsonb; v_up jsonb; v_hist jsonb; v_assign integer;
begin
  perform ogevia.caregiver_admin_guard(p_organization_id);
  select * into v_rec from ogevia.caregiver_records c where c.id = p_caregiver_record_id and c.organization_id = p_organization_id and c.deleted_at is null;
  if v_rec.id is null then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  v_after := case when v_rec.status = 'inactive' then coalesce(v_rec.last_day_worked, v_rec.separation_effective_date - 1)
                  else coalesce((v_rec.pending_employment ->> 'last_day_worked')::date, (v_rec.pending_employment ->> 'effective_date')::date - 1) end;
  -- Every upcoming scheduled shift of this caregiver (the screen filters it by the chosen last day to show the impact); needsCoverage = already handed to the call-out flow.
  select coalesce(jsonb_agg(jsonb_build_object('shiftId', x.id, 'startsAt', x.starts_at, 'endsAt', x.ends_at, 'localDate', ogevia.organization_local_date(p_organization_id, x.starts_at),
           'clientCode', c.client_code, 'serviceName', sv.name, 'needsCoverage', ogevia.shift_is_called_out(x.id)) order by x.starts_at), '[]'::jsonb) into v_up
    from ogevia.shifts x left join ogevia.clients c on c.id = x.client_id left join ogevia.services sv on sv.id = x.service_id
   where x.organization_id = p_organization_id and x.status = 'scheduled' and x.ends_at > now()
     and (x.caregiver_record_id = v_rec.id or (x.caregiver_record_id is null and v_rec.linked_user_id is not null and x.caregiver_user_id = v_rec.linked_user_id));
  select coalesce(jsonb_agg(u order by u ->> 'startsAt'), '[]'::jsonb) into v_shifts from jsonb_array_elements(v_up) u
   where v_after is not null and (u ->> 'localDate')::date > v_after;
  select count(*)::integer into v_assign from ogevia.caregiver_assignments a
   where a.organization_id = p_organization_id and a.is_active and (a.caregiver_record_id = v_rec.id or (v_rec.linked_user_id is not null and a.caregiver_user_id = v_rec.linked_user_id));
  select coalesce(jsonb_agg(jsonb_build_object('at', h.changed_at, 'kind', h.kind, 'employmentStatus', h.employment_status, 'lastDayWorked', h.last_day_worked,
         'effectiveDate', h.separation_effective_date, 'reason', h.reason, 'endedAssignments', h.ended_assignments, 'coverageNeeded', h.coverage_needed, 'by', u.display_name) order by h.changed_at desc, h.id desc), '[]'::jsonb)
    into v_hist from ogevia.caregiver_employment_history h left join ogevia.app_users u on u.id = h.changed_by where h.caregiver_record_id = v_rec.id and h.organization_id = p_organization_id;
  return jsonb_build_object('employmentStatus', v_rec.employment_status, 'lastDayWorked', v_rec.last_day_worked, 'effectiveDate', v_rec.separation_effective_date, 'reason', v_rec.employment_reason,
    'separated', v_rec.status = 'inactive', 'hasSignIn', v_rec.linked_user_id is not null, 'activeAssignments', v_assign,
    'pending', case when v_rec.pending_employment is null then null else jsonb_build_object('employmentStatus', v_rec.pending_employment ->> 'employment_status', 'lastDayWorked', v_rec.pending_employment ->> 'last_day_worked',
      'effectiveDate', v_rec.pending_employment ->> 'effective_date', 'reason', v_rec.pending_employment ->> 'reason') end,
    'shifts', v_shifts, 'upcoming', v_up, 'history', v_hist);
end;
$$;

-- For the Care Team list and its filter: only caregivers who are not simply working.
create function ogevia_api.list_caregiver_employment(p_organization_id uuid)
returns table (caregiver_record_id uuid, employment_status text, last_day_worked date, separation_effective_date date, pending_status text, pending_effective_date date)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.caregiver_admin_guard(p_organization_id);
  perform ogevia_api.system_apply_due_employment();
  return query select c.id, c.employment_status, c.last_day_worked, c.separation_effective_date, c.pending_employment ->> 'employment_status', (c.pending_employment ->> 'effective_date')::date
    from ogevia.caregiver_records c where c.organization_id = p_organization_id and c.deleted_at is null and (c.employment_status <> 'active' or c.pending_employment is not null);
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'set_caregiver_employment_status(uuid,uuid,text,text,date,date,uuid)',
    'system_apply_due_employment()',
    'get_caregiver_employment(uuid,uuid)',
    'list_caregiver_employment(uuid)'
  ] loop
    execute format('revoke all on function ogevia_api.%s from public', f);
    execute format('grant execute on function ogevia_api.%s to ogevia_app', f);
  end loop;
end $$;
