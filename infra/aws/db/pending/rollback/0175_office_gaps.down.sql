-- Rollback of 0175 (PENDING). Run before rolling back 0172 or 0171. It removes the office eligibility refusal and the notification filtering and closes the
-- actions 0175 opened; no data is deleted (audit events and notifications already written stay).
drop trigger care_notifications_office_fallback on ogevia.care_notifications;
drop trigger care_notifications_office_row on ogevia.care_notifications;
drop trigger care_notifications_office_begin on ogevia.care_notifications;
drop trigger pickup_office_eligibility on ogevia.shift_pickup_requests;
drop trigger assignments_office_eligibility on ogevia.caregiver_assignments;
drop trigger shifts_office_eligibility on ogevia.shifts;

-- the three functions as they were (0117, 0130, 0161)
create or replace function ogevia.cover_tell_office(p_organization_id uuid, p_shift ogevia.shifts, p_kind text)
returns void language plpgsql volatile set search_path = ogevia, pg_temp as $$
declare
  v_round integer := ogevia.cover_round(p_shift.id); v_office uuid := ogevia.cover_office_for(p_organization_id, p_shift); v_office_name text; v_city text; v_line text; v_u uuid; v_oc record;
  v_title text; v_tag text := case when p_kind = 'callout' then 'callout' else 'esc' end;
begin
  select o.name into v_office_name from ogevia.offices o where o.id = v_office;
  select a.city into v_city from ogevia.cover_service_address(p_organization_id, p_shift.client_id) a;
  v_line := ogevia.cover_line(p_organization_id, p_shift);
  v_title := case when p_kind = 'callout' then 'Call-out | ' else 'Still unfilled | ' end || v_line;
  for v_u in
    select distinct m.user_id from ogevia.organization_memberships m join ogevia.role_permissions rp on rp.role = m.role and rp.permission_key = 'shifts.manage'
      join ogevia.app_users u on u.id = m.user_id and u.status = 'active' where m.organization_id = p_organization_id and m.status = 'active'
  loop
    perform ogevia.cover_notify_user(p_organization_id, v_u, 'cover_office', v_title,
      case when p_kind = 'callout' then 'A caregiver called out. The shift is open again and its authorization reservation is kept.' else 'No one has been confirmed yet.' end
      || E'\nService city: ' || coalesce(v_city, 'address incomplete') || E'\nCoordinating office: ' || coalesce(v_office_name, 'not set'),
      p_shift.id, v_tag || ':' || p_shift.id::text || ':r' || v_round::text);
  end loop;
  for v_oc in select c.id, c.phone_e164 from ogevia.sms_oncall c where c.organization_id = p_organization_id and c.active
                and (c.office_id = v_office or (c.office_id is null and not exists (select 1 from ogevia.sms_oncall x where x.organization_id = p_organization_id and x.active and x.office_id = v_office)))
  loop
    perform ogevia.sms_enqueue(p_organization_id, case when p_kind = 'callout' then 'office_alert' else 'escalation' end, 'oncall', null, v_oc.phone_e164, p_shift.id, v_round,
      ogevia.sms_text(p_organization_id, case when p_kind = 'callout' then 'callout_alert' else 'escalation' end, p_shift, v_city), 'sms:' || v_tag || ':' || p_shift.id::text || ':r' || v_round::text || ':' || v_oc.id::text);
  end loop;
end;
$$;

create or replace function ogevia.availability_request_notify()
returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_code text; v_reviewer uuid;
begin
  select c.caregiver_code into v_code from ogevia.caregiver_records c where c.id = new.caregiver_record_id and c.organization_id = new.organization_id;
  for v_reviewer in select * from ogevia.availability_reviewers(new.organization_id) loop
    continue when v_reviewer = new.requested_by;
    insert into ogevia.user_notifications (organization_id, recipient_user_id, category, title, body, link, dedupe_key, in_app)
    values (new.organization_id, v_reviewer, 'availability_request', 'Availability request to review',
            left('Caregiver ' || coalesce(v_code, '') || ' asked to change their ' || case when new.kind = 'weekly' then 'weekly hours' else 'availability for one date' end || ' from ' || to_char(new.effective_from, 'Mon FMDD, YYYY') || '.', 500),
            '/care-team/availability-requests?request=' || new.id::text, 'availability:' || new.id::text, true)
    on conflict (organization_id, recipient_user_id, dedupe_key) do nothing;
  end loop;
  return new;
end;
$$;

create or replace function ogevia.cc_notify(p_organization_id uuid, p_dedupe text, p_title text, p_body text, p_owners_only boolean default false) returns integer language plpgsql set search_path = ogevia, pg_temp as $$
declare v_n integer;
begin
  insert into ogevia.user_notifications (organization_id, recipient_user_id, category, title, body, link, dedupe_key, in_app)
  select p_organization_id, m.user_id, 'concurrent_care', p_title, p_body, '/settings/services', p_dedupe, true
    from ogevia.organization_memberships m
   where m.organization_id = p_organization_id and m.status = 'active' and (not p_owners_only or m.role = 'organization_owner')
     and exists (select 1 from ogevia.role_permissions rp where rp.role = m.role and rp.permission_key = 'concurrent_care.approve')
  on conflict (organization_id, recipient_user_id, dedupe_key) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

do $down$
begin
  if to_regprocedure('ogevia.unscoped_system_coverage_digest_claim(integer)') is not null then
    drop function ogevia_api.system_coverage_digest_claim(integer);
    alter function ogevia.unscoped_system_coverage_digest_claim(integer) set schema ogevia_api;
    alter function ogevia_api.unscoped_system_coverage_digest_claim(integer) rename to system_coverage_digest_claim;
    grant execute on function ogevia_api.system_coverage_digest_claim(integer) to ogevia_app;
  end if;
end;
$down$;

drop function ogevia_api.office_target_gate(text, uuid);
drop function ogevia.care_notifications_office_fallback();
drop function ogevia.care_notifications_office_row();
drop function ogevia.care_notifications_office_begin();
drop function ogevia.pickup_office_eligibility();
drop function ogevia.assignments_office_eligibility();
drop function ogevia.shifts_office_eligibility();
drop function ogevia.office_notice_recipients(uuid, text, uuid, uuid[]);
drop function ogevia.office_owner_recipients(uuid, text, uuid);
drop function ogevia.office_user_sees(uuid, uuid, text, uuid);
drop function ogevia.office_row_caregiver(uuid, uuid, uuid);
drop function ogevia.assert_office_eligible(uuid, uuid, uuid, uuid);
drop function ogevia.office_eligibility_issue(uuid, uuid, uuid, uuid);
drop function ogevia.office_limits_on(uuid);
