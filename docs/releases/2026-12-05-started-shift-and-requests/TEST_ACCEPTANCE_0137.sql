-- 0137 acceptance on TEST. EVERYTHING runs inside one transaction that is ROLLED BACK at the end: nothing is saved, no audit row, no shift or reservation change remains.
-- It acts as an existing agency Owner (sets the session's actor like the API does) and calls ogevia_api.reschedule_shift directly. Run:
--   bash $TC/TEST_DB_SESSION.sh psql -X -A -F ' | ' -f docs/releases/2026-12-05-started-shift-and-requests/TEST_ACCEPTANCE_0137.sql
begin;
create temp table acc (n int, check_name text, expected text, actual text, outcome text) on commit drop;
do $$
declare
  v_org uuid; v_actor uuid; v_shift uuid; v_vshift uuid; v_tz text; v_msg text; v_audit jsonb;
  v_now timestamptz := now();
  v_day date; v_s time; v_e time;
begin
  -- 1. an agency Owner with an active membership, and a shift of that agency with no visit, a current authorization covering TODAY, and a service
  select m.organization_id, m.user_id into v_org, v_actor
    from ogevia.organization_memberships m join ogevia.app_users u on u.id = m.user_id
   where m.role = 'organization_owner' and m.status = 'active' and u.status = 'active'
     and exists (select 1 from ogevia.shifts s join ogevia.client_authorizations a on a.organization_id = s.organization_id and a.client_id = s.client_id and a.service_id = s.service_id
                  where s.organization_id = m.organization_id and s.status = 'scheduled' and s.starts_at > now() + interval '1 day' and a.is_current and a.deleted_at is null
                    and (now() at time zone (select timezone from ogevia.organizations where id = m.organization_id))::date between a.period_start and a.period_end
                    and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id))
   limit 1;
  if v_actor is null then insert into acc values (0, 'a TEST agency with an Owner and a usable future shift', 'found', 'NONE FOUND', 'BLOCKED'); return; end if;
  perform set_config('ogevia.actor_user_id', v_actor::text, true);
  select timezone into v_tz from ogevia.organizations where id = v_org;
  select s.id into v_shift from ogevia.shifts s join ogevia.client_authorizations a on a.organization_id = s.organization_id and a.client_id = s.client_id and a.service_id = s.service_id
   where s.organization_id = v_org and s.status = 'scheduled' and s.starts_at > now() + interval '1 day' and a.is_current and a.deleted_at is null
     and (now() at time zone v_tz)::date between a.period_start and a.period_end and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id)
   order by s.starts_at limit 1;

  -- make that shift "in progress": started 30 minutes ago, ends in 2 hours (inside this rolled-back transaction only)
  update ogevia.shifts set starts_at = v_now - interval '30 minutes', ends_at = v_now + interval '2 hours' where id = v_shift;
  v_day := ((v_now - interval '30 minutes') at time zone v_tz)::date;

  -- A. started shift, no visit, new end in the future: expect SUCCESS and audit shift_already_started = true
  begin
    perform * from ogevia_api.reschedule_shift(v_org, v_shift, v_day, ((v_now - interval '30 minutes') at time zone v_tz)::time, ((v_now + interval '90 minutes') at time zone v_tz)::time, 'TEST acceptance 0137', null);
    select after_state into v_audit from ogevia.audit_events where entity_id = v_shift and action = 'shift.rescheduled' order by id desc limit 1;
    insert into acc values (1, 'started shift, no visit: end time changed', 'saved', 'saved', 'PASS');
    insert into acc values (2, 'audit event records shift_already_started', 'true', coalesce(v_audit ->> 'shift_already_started', 'missing'), case when v_audit ->> 'shift_already_started' = 'true' then 'PASS' else 'FAIL' end);
  exception when others then
    get stacked diagnostics v_msg = message_text;
    insert into acc values (1, 'started shift, no visit: end time changed', 'saved', v_msg, 'FAIL (or INCONCLUSIVE if the message is about authorization or balance)');
  end;

  -- B. new END already in the past: expect refusal "The new end time is in the past"
  begin
    perform * from ogevia_api.reschedule_shift(v_org, v_shift, v_day, ((v_now - interval '30 minutes') at time zone v_tz)::time, ((v_now - interval '10 minutes') at time zone v_tz)::time, 'TEST acceptance 0137', null);
    insert into acc values (3, 'new end time in the past', 'refused', 'SAVED', 'FAIL');
  exception when others then
    get stacked diagnostics v_msg = message_text;
    insert into acc values (3, 'new end time in the past', 'The new end time is in the past', v_msg, case when v_msg like '%new end time is in the past%' then 'PASS' else 'FAIL' end);
  end;

  -- C. a shift that has already ENDED: expect refusal "This shift has ended"
  update ogevia.shifts set starts_at = v_now - interval '3 hours', ends_at = v_now - interval '1 hour' where id = v_shift;
  begin
    perform * from ogevia_api.reschedule_shift(v_org, v_shift, v_day, ((v_now - interval '30 minutes') at time zone v_tz)::time, ((v_now + interval '90 minutes') at time zone v_tz)::time, 'TEST acceptance 0137', null);
    insert into acc values (4, 'shift that has ended', 'refused', 'SAVED', 'FAIL');
  exception when others then
    get stacked diagnostics v_msg = message_text;
    insert into acc values (4, 'shift that has ended', 'This shift has ended', v_msg, case when v_msg like '%has ended%' then 'PASS' else 'FAIL' end);
  end;

  -- D. a shift that has a linked visit (any existing one in this agency): expect refusal "A visit is linked to this shift"
  select s.id into v_vshift from ogevia.shifts s where s.organization_id = v_org and exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected')) limit 1;
  if v_vshift is null then
    insert into acc values (5, 'shift with a linked visit', 'refused', 'no shift with a visit exists in this agency', 'SKIPPED (do this one by clocking a visit in on a TEST shift)');
  else
    update ogevia.shifts set starts_at = v_now - interval '1 hour', ends_at = v_now + interval '1 hour' where id = v_vshift;
    begin
      perform * from ogevia_api.reschedule_shift(v_org, v_vshift, v_day, ((v_now - interval '1 hour') at time zone v_tz)::time, ((v_now + interval '2 hours') at time zone v_tz)::time, 'TEST acceptance 0137', null);
      insert into acc values (5, 'shift with a linked visit', 'refused', 'SAVED', 'FAIL');
    exception when others then
      get stacked diagnostics v_msg = message_text;
      insert into acc values (5, 'shift with a linked visit', 'A visit is linked to this shift', v_msg, case when v_msg like '%visit is linked%' then 'PASS' else 'FAIL' end);
    end;
  end if;

  -- E. balance: ask for an 11.5-hour shift. PASS if refused with the shortfall; INCONCLUSIVE if the authorization is large enough to hold it (not an error).
  update ogevia.shifts set starts_at = v_now - interval '30 minutes', ends_at = v_now + interval '2 hours' where id = v_shift;
  begin
    perform * from ogevia_api.reschedule_shift(v_org, v_shift, v_day, ((v_now - interval '30 minutes') at time zone v_tz)::time, ((v_now + interval '11 hours') at time zone v_tz)::time, 'TEST acceptance 0137', null);
    insert into acc values (6, 'balance check on a long started shift', 'shortfall message or accepted', 'accepted: the authorization can hold 11.5 hours', 'INCONCLUSIVE (balance is large; the local test covers the refusal)');
  exception when others then
    get stacked diagnostics v_msg = message_text;
    insert into acc values (6, 'balance check on a long started shift', 'shortfall message or accepted', v_msg, case when v_msg ~* 'authorized|balance|remaining|short' then 'PASS' else 'REVIEW' end);
  end;
end $$;
select n, check_name, expected, actual, outcome from acc order by n;
rollback;
select 'rolled back: nothing was saved' as note;
