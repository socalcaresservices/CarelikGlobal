-- 0175 (PENDING: infra/aws/db/pending) | CLASS: ADDITIVE (functions, triggers) + FUNCTION WRAPPING. No table, column, row or role permission is added or changed.
-- Needs 0171 and 0172. Office gaps left by 0171. Everything here does nothing while an agency's office limits are off.
--   1. (0172 routes need no database change: both agency-wide writes are Owner-only permissions; see apps/sv-api/src/office-access.ts.)
--   2. Caregiver work eligibility: a new assignment on any path is refused when the caregiver is not in the client's office, or the service is not offered there.
--      Travel radius, counties and coverage are preferences and are read by nothing here. Existing assignments are never touched. A client or caregiver with NO office is not blocked.
--   3. ogevia_api.office_target_gate: lets the API open assignment, document, billing and service-approval actions to limited staff, one record at a time.
--   4. Staff notifications go to people who may view the record's office; when none of the intended people may, to the Owner and Administrators who may.
-- Rollback: pending/rollback/0175_office_gaps.down.sql (run it before rolling back 0172 or 0171).

-- ---------------------------------------------------------------------------
-- Helpers (internal: not granted to the application role)
-- ---------------------------------------------------------------------------
create function ogevia.office_limits_on(p_org uuid) returns boolean language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  if to_regclass('ogevia.office_access_settings') is null then return false; end if;
  return exists (select 1 from ogevia.office_access_settings s where s.organization_id = p_org and s.enforced);
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Office eligibility
-- ---------------------------------------------------------------------------
-- Null = eligible. Only ACTIVE offices count. A service with no offering rows is offered at every office.
create function ogevia.office_eligibility_issue(p_org uuid, p_caregiver_record_id uuid, p_client_id uuid, p_service_id uuid) returns text
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_client uuid[]; v_caregiver uuid[]; v_offered uuid[];
begin
  v_client := array(select o.id from ogevia.office_assignments a join ogevia.offices o on o.id = a.office_id and o.is_active where a.organization_id = p_org and a.client_id = p_client_id);
  if cardinality(v_client) = 0 then return null; end if;
  v_caregiver := array(select o.id from ogevia.office_assignments a join ogevia.offices o on o.id = a.office_id and o.is_active where a.organization_id = p_org and a.caregiver_record_id = p_caregiver_record_id);
  if cardinality(v_caregiver) > 0 and not (v_caregiver && v_client) then return 'office_caregiver_not_assigned'; end if;
  v_offered := array(select x from unnest(v_client) x
     where not exists (select 1 from ogevia.service_office_offerings f where f.organization_id = p_org and f.service_id = p_service_id)
        or exists (select 1 from ogevia.service_office_offerings f where f.organization_id = p_org and f.service_id = p_service_id and f.office_id = x));
  if cardinality(v_offered) = 0 or (cardinality(v_caregiver) > 0 and not (v_caregiver && v_offered)) then return 'office_service_not_offered'; end if;
  return null;
end;
$$;

create function ogevia.assert_office_eligible(p_org uuid, p_caregiver_record_id uuid, p_client_id uuid, p_service_id uuid) returns void
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_issue text;
begin
  if p_caregiver_record_id is null or not ogevia.office_limits_on(p_org) then return; end if;
  v_issue := ogevia.office_eligibility_issue(p_org, p_caregiver_record_id, p_client_id, p_service_id);
  if v_issue is null then return; end if;
  raise exception '%', case v_issue when 'office_caregiver_not_assigned' then 'This caregiver is not assigned to the client''s office.'
                                    else 'This service is not offered at an office the client and caregiver share.' end
    using errcode = 'OGR30', detail = v_issue;
end;
$$;

-- The caregiver record behind a row that names a record, or only a sign-in (older rows).
create function ogevia.office_row_caregiver(p_org uuid, p_record uuid, p_user uuid) returns uuid language sql stable security definer set search_path = ogevia, pg_temp as $$
  select coalesce(p_record, (select r.id from ogevia.caregiver_records r where r.organization_id = p_org and r.linked_user_id = p_user and r.deleted_at is null order by r.id limit 1));
$$;

-- AFTER triggers, so every existing rule answers first. Only a NEW pairing of caregiver, client and service is judged: an existing assignment keeps its time changes and history.
create function ogevia.shifts_office_eligibility() returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_new uuid;
begin
  if new.status <> 'scheduled' or new.ends_at <= now() then return null; end if;
  v_new := ogevia.office_row_caregiver(new.organization_id, new.caregiver_record_id, new.caregiver_user_id);
  if tg_op = 'UPDATE' then
    if old.status = 'scheduled' and (new.client_id, new.service_id) is not distinct from (old.client_id, old.service_id)
       and v_new is not distinct from ogevia.office_row_caregiver(old.organization_id, old.caregiver_record_id, old.caregiver_user_id) then return null; end if;
  end if;
  perform ogevia.assert_office_eligible(new.organization_id, v_new, new.client_id, new.service_id);
  return null;
end;
$$;
create trigger shifts_office_eligibility after insert or update of caregiver_record_id, caregiver_user_id, client_id, service_id, status on ogevia.shifts
  for each row execute function ogevia.shifts_office_eligibility();

create function ogevia.assignments_office_eligibility() returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_new uuid;
begin
  if not new.is_active or new.effective_end < ogevia.organization_local_date(new.organization_id, now()) then return null; end if;
  v_new := ogevia.office_row_caregiver(new.organization_id, new.caregiver_record_id, new.caregiver_user_id);
  if tg_op = 'UPDATE' then
    if old.is_active and (new.client_id, new.service_id) is not distinct from (old.client_id, old.service_id)
       and v_new is not distinct from ogevia.office_row_caregiver(old.organization_id, old.caregiver_record_id, old.caregiver_user_id) then return null; end if;
  end if;
  perform ogevia.assert_office_eligible(new.organization_id, v_new, new.client_id, new.service_id);
  return null;
end;
$$;
create trigger assignments_office_eligibility after insert or update of caregiver_record_id, caregiver_user_id, client_id, service_id, is_active on ogevia.caregiver_assignments
  for each row execute function ogevia.assignments_office_eligibility();

-- Asking to pick up a shift is refused too, so nobody waits on a request that could not be confirmed.
create function ogevia.pickup_office_eligibility() returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare s ogevia.shifts%rowtype;
begin
  if new.status = 'pending' then
    select * into s from ogevia.shifts x where x.id = new.shift_id;
    perform ogevia.assert_office_eligible(new.organization_id, new.caregiver_record_id, s.client_id, s.service_id);
  end if;
  return null;
end;
$$;
create trigger pickup_office_eligibility after insert on ogevia.shift_pickup_requests for each row execute function ogevia.pickup_office_eligibility();

-- ---------------------------------------------------------------------------
-- 3. One gate for actions that name a record other than a client, caregiver or visit. The action's own permission check is unchanged and still runs.
-- ---------------------------------------------------------------------------
create function ogevia_api.office_target_gate(p_kind text, p_id uuid) returns void language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_org uuid; v_client uuid; v_caregiver uuid;
begin
  case p_kind
    when 'assignment' then select organization_id, client_id into v_org, v_client from ogevia.caregiver_assignments where id = p_id;
    when 'service_approval' then select organization_id, caregiver_record_id into v_org, v_caregiver from ogevia.caregiver_service_approvals where id = p_id;
    when 'staff_document' then select organization_id, caregiver_record_id into v_org, v_caregiver from ogevia.staff_documents where id = p_id;
    when 'staff_document_version' then select d.organization_id, d.caregiver_record_id into v_org, v_caregiver from ogevia.document_versions v join ogevia.staff_documents d on d.id = v.document_id where v.id = p_id;
    when 'client_document_version' then select d.organization_id, d.client_id into v_org, v_client from ogevia.client_document_versions v join ogevia.client_documents d on d.id = v.document_id where v.id = p_id;
    when 'service_hold' then select organization_id, client_id into v_org, v_client from ogevia.client_service_holds where id = p_id;
    when 'authorization_lineage' then select organization_id, client_id into v_org, v_client from ogevia.client_authorizations where lineage_id = p_id limit 1;
    when 'billing_adjustment' then select organization_id, client_id into v_org, v_client from ogevia.billing_rounding_adjustments where id = p_id;
    when 'billing_approval' then select x.organization_id, v.client_id into v_org, v_client from ogevia.billing_approvals x join ogevia.service_visits v on v.id = x.visit_id where x.id = p_id;
    when 'review_decision' then select x.organization_id, v.client_id into v_org, v_client from ogevia.visit_review_decisions x join ogevia.service_visits v on v.id = x.visit_id where x.id = p_id;
    when 'confirmation_request' then select x.organization_id, v.client_id into v_org, v_client from ogevia.visit_confirmation_requests x join ogevia.service_visits v on v.id = x.visit_id where x.id = p_id;
    when 'late_confirmation' then select x.organization_id, v.client_id into v_org, v_client from ogevia.visit_late_confirmations x join ogevia.service_visits v on v.id = x.visit_id where x.id = p_id;
    else raise exception 'Unknown record type' using errcode = 'OGV22';
  end case;
  if v_org is null then perform ogevia_api.office_route_gate(true); return; end if;   -- unknown id: the closed rule
  if not ogevia.is_active_member(v_org) then return; end if;                           -- the action itself refuses other agencies
  if v_client is not null then perform ogevia.require_record(v_org, 'client', v_client, true);
  elsif v_caregiver is not null then perform ogevia.require_record(v_org, 'caregiver', v_caregiver, true);
  elsif not ogevia.office_all(v_org, true) then raise exception 'Record not found' using errcode = 'OGN04';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Staff notification recipients
-- ---------------------------------------------------------------------------
-- The 0171 view rule for a named person (the 0171 helpers only answer for the signed-in one).
create function ogevia.office_user_sees(p_org uuid, p_user uuid, p_kind text, p_id uuid) returns boolean
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  if not ogevia.office_limits_on(p_org) then return true; end if;
  if exists (select 1 from ogevia.organization_memberships m where m.organization_id = p_org and m.user_id = p_user and coalesce(m.caregiver_office_role, m.role) in ('organization_owner', 'caregiver')) then return true; end if;
  if exists (select 1 from ogevia.offices o where o.organization_id = p_org and o.is_active)
     and not exists (select 1 from ogevia.offices o where o.organization_id = p_org and o.is_active
                       and not exists (select 1 from ogevia.office_access_grants g where g.organization_id = p_org and g.user_id = p_user and g.office_id = o.id)) then return true; end if;
  return exists (select 1 from unnest(ogevia.record_office_ids(p_org, p_kind, p_id)) x
                  join ogevia.office_access_grants g on g.organization_id = p_org and g.user_id = p_user and g.office_id = x);
end;
$$;

create function ogevia.office_owner_recipients(p_org uuid, p_kind text, p_id uuid) returns setof uuid language sql stable security definer set search_path = ogevia, pg_temp as $$
  select m.user_id from ogevia.organization_memberships m join ogevia.app_users u on u.id = m.user_id and u.status = 'active'
   where m.organization_id = p_org and m.status = 'active' and coalesce(m.caregiver_office_role, m.role) in ('organization_owner', 'organization_admin')
     and ogevia.office_user_sees(p_org, m.user_id, p_kind, p_id);
$$;

-- The intended people who may view the record. If there were intended people and none may, the Owner and Administrators; if even they are missing, the intended people.
create function ogevia.office_notice_recipients(p_org uuid, p_kind text, p_id uuid, p_candidates uuid[]) returns setof uuid
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_seen uuid[];
begin
  if not ogevia.office_limits_on(p_org) then return query select unnest(p_candidates); return; end if;
  v_seen := array(select x from unnest(p_candidates) x where ogevia.office_user_sees(p_org, x, p_kind, p_id));
  if cardinality(v_seen) = 0 and cardinality(p_candidates) > 0 then
    v_seen := array(select ogevia.office_owner_recipients(p_org, p_kind, p_id));
    if cardinality(v_seen) = 0 then v_seen := p_candidates; end if;
  end if;
  return query select unnest(v_seen);
end;
$$;

-- Call-out and unfilled-shift alerts to the office (0117 text plus the recipient rule; the on-call numbers are already per office).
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
  for v_u in   -- 0175: only staff who may view the client's office; if none of them may, the Owner and Administrators who may
    select ogevia.office_notice_recipients(p_organization_id, 'client', p_shift.client_id, array(
      select distinct m.user_id from ogevia.organization_memberships m join ogevia.role_permissions rp on rp.role = m.role and rp.permission_key = 'shifts.manage'
        join ogevia.app_users u on u.id = m.user_id and u.status = 'active' where m.organization_id = p_organization_id and m.status = 'active'))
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

-- Availability requests to review (0130 text plus the recipient rule).
create or replace function ogevia.availability_request_notify()
returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_code text; v_reviewer uuid;
begin
  select c.caregiver_code into v_code from ogevia.caregiver_records c where c.id = new.caregiver_record_id and c.organization_id = new.organization_id;
  -- 0175: reviewers who may view the caregiver's office; if none of them may, the Owner and Administrators who may
  for v_reviewer in select ogevia.office_notice_recipients(new.organization_id, 'caregiver', new.caregiver_record_id,
      array(select x from ogevia.availability_reviewers(new.organization_id) x where x is distinct from new.requested_by)) loop
    insert into ogevia.user_notifications (organization_id, recipient_user_id, category, title, body, link, dedupe_key, in_app)
    values (new.organization_id, v_reviewer, 'availability_request', 'Availability request to review',
            left('Caregiver ' || coalesce(v_code, '') || ' asked to change their ' || case when new.kind = 'weekly' then 'weekly hours' else 'availability for one date' end || ' from ' || to_char(new.effective_from, 'Mon FMDD, YYYY') || '.', 500),
            '/care-team/availability-requests?request=' || new.id::text, 'availability:' || new.id::text, true)
    on conflict (organization_id, recipient_user_id, dedupe_key) do nothing;
  end loop;
  return new;
end;
$$;

-- Overlapping-care alerts (0161 text plus the recipient rule).
create or replace function ogevia.cc_notify(p_organization_id uuid, p_dedupe text, p_title text, p_body text, p_owners_only boolean default false) returns integer language plpgsql set search_path = ogevia, pg_temp as $$
declare v_n integer; v_client uuid; v_to uuid[];
begin
  -- 0175: an alert about one approval names its client; the rest are about a service, not an office
  select a.client_id into v_client from ogevia.concurrent_care_approvals a
   where a.organization_id = p_organization_id and a.id::text = substring(p_dedupe from '^cc-(?:urgent|overdue|escalated|ending)-([0-9a-f-]{36})');
  v_to := array(select m.user_id from ogevia.organization_memberships m
     where m.organization_id = p_organization_id and m.status = 'active' and (not p_owners_only or m.role = 'organization_owner')
       and exists (select 1 from ogevia.role_permissions rp where rp.role = m.role and rp.permission_key = 'concurrent_care.approve'));
  if v_client is not null then v_to := array(select ogevia.office_notice_recipients(p_organization_id, 'client', v_client, v_to)); end if;
  insert into ogevia.user_notifications (organization_id, recipient_user_id, category, title, body, link, dedupe_key, in_app)
  select p_organization_id, x, 'concurrent_care', p_title, p_body, '/settings/services', p_dedupe, true from unnest(v_to) x
  on conflict (organization_id, recipient_user_id, dedupe_key) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Care-request alerts to staff are written by many functions, each as one statement for one event, so the rule sits on the table.
create function ogevia.care_notifications_office_begin() returns trigger language plpgsql set search_path = ogevia, pg_temp as $$
begin
  perform set_config('ogevia.filtered_care_notice', '', true);
  return null;
end;
$$;
create function ogevia.care_notifications_office_row() returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_client uuid;
begin
  if new.recipient_type <> 'staff' or new.recipient_user_id is null or not ogevia.office_limits_on(new.organization_id) then return new; end if;
  select r.client_id into v_client from ogevia.care_requests r where r.id = new.care_request_id;
  if ogevia.office_user_sees(new.organization_id, new.recipient_user_id, 'client', v_client) then return new; end if;
  perform set_config('ogevia.filtered_care_notice', concat_ws('|', new.organization_id, new.care_request_id, new.event_key), true);
  return null;
end;
$$;
create function ogevia.care_notifications_office_fallback() returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v text := coalesce(current_setting('ogevia.filtered_care_notice', true), ''); v_org uuid; v_request uuid;
begin
  if v = '' then return null; end if;
  perform set_config('ogevia.filtered_care_notice', '', true);
  if exists (select 1 from added a where a.recipient_type = 'staff') then return null; end if;
  v_org := split_part(v, '|', 1)::uuid; v_request := split_part(v, '|', 2)::uuid;
  insert into ogevia.care_notifications (organization_id, care_request_id, recipient_type, recipient_user_id, event_key)
  select v_org, v_request, 'staff', x, substr(v, 75)
    from ogevia.office_owner_recipients(v_org, 'client', (select r.client_id from ogevia.care_requests r where r.id = v_request)) x;
  return null;
end;
$$;
create trigger care_notifications_office_begin before insert on ogevia.care_notifications for each statement execute function ogevia.care_notifications_office_begin();
create trigger care_notifications_office_row before insert on ogevia.care_notifications for each row execute function ogevia.care_notifications_office_row();
create trigger care_notifications_office_fallback after insert on ogevia.care_notifications referencing new table as added for each statement
  execute function ogevia.care_notifications_office_fallback();

-- The daily coverage email: a limited recipient gets only the lines of shifts they may view (agency-wide lines stay).
alter function ogevia_api.system_coverage_digest_claim(integer) rename to unscoped_system_coverage_digest_claim;
alter function ogevia_api.unscoped_system_coverage_digest_claim(integer) set schema ogevia;
revoke all on function ogevia.unscoped_system_coverage_digest_claim(integer) from public, ogevia_app;

create function ogevia_api.system_coverage_digest_claim(p_limit integer default 10)
returns table (delivery_id uuid, organization_id uuid, to_email text, report_date date, blocking_count integer, warning_count integer, shifts_affected integer, rows jsonb, agency_name text)
language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
#variable_conflict use_column
declare r record; v_user uuid; v_report uuid; v_rows jsonb;
begin
  for r in select * from ogevia.unscoped_system_coverage_digest_claim(p_limit) loop
    delivery_id := r.delivery_id; organization_id := r.organization_id; to_email := r.to_email; report_date := r.report_date; agency_name := r.agency_name;
    blocking_count := r.blocking_count; warning_count := r.warning_count; shifts_affected := r.shifts_affected; rows := r.rows;
    if ogevia.office_limits_on(r.organization_id) then
      select d.recipient_user_id, d.report_id into v_user, v_report from ogevia.coverage_report_deliveries d where d.id = r.delivery_id;
      select coalesce(jsonb_agg(e order by n), '[]'::jsonb) into v_rows from jsonb_array_elements(r.rows) with ordinality as t(e, n)
       where e ->> 'shiftId' is null or ogevia.office_user_sees(r.organization_id, v_user, 'shift', (e ->> 'shiftId')::uuid);
      if jsonb_array_length(v_rows) = 0 then
        update ogevia.coverage_report_deliveries set status = 'skipped', last_error_code = 'no_office_rows', updated_at = now() where id = r.delivery_id;
        -- never dropped entirely: make sure the report still reaches the Owner or an Administrator who sees every office
        insert into ogevia.coverage_report_deliveries (organization_id, report_id, recipient_user_id)
        select r.organization_id, v_report, m.user_id from ogevia.organization_memberships m
          join ogevia.staff_profiles sp on sp.organization_id = m.organization_id and sp.user_id = m.user_id and sp.status = 'active'
         where m.organization_id = r.organization_id and m.status = 'active' and coalesce(m.caregiver_office_role, m.role) in ('organization_owner', 'organization_admin')
           and coalesce(nullif(btrim(sp.contact_email), ''), nullif(btrim(sp.login_email), '')) is not null
           and ogevia.office_user_sees(r.organization_id, m.user_id, 'office', null)
           and not exists (select 1 from ogevia.coverage_report_deliveries d join ogevia.organization_memberships o on o.organization_id = d.organization_id and o.user_id = d.recipient_user_id
                            where d.report_id = v_report and coalesce(o.caregiver_office_role, o.role) in ('organization_owner', 'organization_admin') and ogevia.office_user_sees(r.organization_id, d.recipient_user_id, 'office', null))
        on conflict (report_id, recipient_user_id) do nothing;
        continue;
      end if;
      rows := v_rows;
      blocking_count := (select count(*) from jsonb_array_elements(v_rows) e where e ->> 'severity' = 'blocking');
      warning_count := (select count(*) from jsonb_array_elements(v_rows) e where e ->> 'severity' = 'warning');
      shifts_affected := (select count(distinct e ->> 'shiftId') from jsonb_array_elements(v_rows) e);
    end if;
    return next;
  end loop;
end;
$$;

revoke all on function ogevia.office_limits_on(uuid), ogevia.office_eligibility_issue(uuid, uuid, uuid, uuid), ogevia.assert_office_eligible(uuid, uuid, uuid, uuid),
  ogevia.office_row_caregiver(uuid, uuid, uuid), ogevia.shifts_office_eligibility(), ogevia.assignments_office_eligibility(), ogevia.pickup_office_eligibility(),
  ogevia.office_user_sees(uuid, uuid, text, uuid), ogevia.office_owner_recipients(uuid, text, uuid), ogevia.office_notice_recipients(uuid, text, uuid, uuid[]),
  ogevia.care_notifications_office_begin(), ogevia.care_notifications_office_row(), ogevia.care_notifications_office_fallback() from public;
revoke all on function ogevia_api.office_target_gate(text, uuid), ogevia_api.system_coverage_digest_claim(integer) from public;
grant execute on function ogevia_api.office_target_gate(text, uuid), ogevia_api.system_coverage_digest_claim(integer) to ogevia_app;
