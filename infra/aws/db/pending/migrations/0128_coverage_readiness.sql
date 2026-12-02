-- 0128 (PENDING): Coverage Readiness. An open shift must never silently fail to alert.
-- Found on TEST 2026-11-29: an open shift inside the alert window was skipped by auto-notify and nobody was told. cover_notify returned a state (address_incomplete, office_required,
-- office_audience_off) that the scheduled run only COUNTED, and "no eligible caregiver" left no trace at all. This migration checks every open shift in the window BEFORE the run,
-- with the same rules cover_notify uses, records every problem it finds (all of them, not just the first), shows them to schedulers and managers, resolves them when they are fixed,
-- and writes a daily exception report (in the app; by email to the office only if the Administrator turns that on). It never sends, changes or suppresses an alert.
-- Depends on 0113, 0117 and 0119 (cover_notify, cover_office_for, cover_key). Additive: four tables, functions. Rollback: rollback/0128_coverage_readiness.down.sql.
-- Privacy: issue details are counts and field names. No client name, address, ZIP, caregiver name or contact is stored; shifts are identified by id and client code.

create table ogevia.coverage_readiness_settings (
  organization_id uuid primary key references ogevia.organizations(id),
  digest_enabled boolean not null default false,
  digest_hour smallint not null default 7 check (digest_hour between 0 and 23),
  updated_by uuid references ogevia.app_users(id),
  updated_at timestamptz not null default now()
);

create table ogevia.coverage_readiness_issues (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  shift_id uuid references ogevia.shifts(id),
  scope_key uuid not null,
  code text not null check (code in ('alerts_off', 'email_off', 'address_incomplete', 'office_required', 'audience_off', 'no_assigned_caregivers', 'no_eligible_caregivers', 'recipients_opted_out', 'recipients_without_email')),
  severity text not null check (severity in ('blocking', 'warning')),
  detail jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  seen_count integer not null default 1,
  resolved_at timestamptz,
  resolved_reason text
);
create unique index coverage_readiness_open_idx on ogevia.coverage_readiness_issues (organization_id, scope_key, code) where resolved_at is null;
create index coverage_readiness_org_idx on ogevia.coverage_readiness_issues (organization_id, resolved_at, first_seen_at desc);

create table ogevia.coverage_exception_reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  report_date date not null,
  created_at timestamptz not null default now(),
  blocking_count integer not null,
  warning_count integer not null,
  shifts_affected integer not null,
  rows jsonb not null,
  unique (organization_id, report_date)
);

create table ogevia.coverage_report_deliveries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  report_id uuid not null references ogevia.coverage_exception_reports(id),
  recipient_user_id uuid not null references ogevia.app_users(id),
  status text not null default 'queued' check (status in ('queued', 'sending', 'retry', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0,
  last_error_code text,
  provider_message_id text,
  next_attempt_at timestamptz not null default now(),
  sent_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (report_id, recipient_user_id)
);

do $$ declare t text; begin
  foreach t in array array['coverage_readiness_settings', 'coverage_readiness_issues', 'coverage_exception_reports', 'coverage_report_deliveries'] loop
    execute format('alter table ogevia.%I enable row level security', t);
    execute format('revoke all on ogevia.%I from public', t);
    execute format('grant select on table ogevia.%I to ogevia_readonly', t);
    execute format('create policy readonly_select on ogevia.%I for select to ogevia_readonly using (true)', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- The words the office sees: what is wrong, what to do, and where to do it.
-- ---------------------------------------------------------------------------
create function ogevia.coverage_issue_text(p_code text)
returns table (title text, fix text, target text)
language sql immutable set search_path = ogevia, pg_temp as $$
  select v.title, v.fix, v.target from (values
    ('alerts_off',              'Open-shift alerts are switched off for the agency',               'An Administrator turns them on in Settings, Open-shift alerts.',                                             'settings'),
    ('email_off',               'Alert emails are switched off; alerts appear in the app only',    'An Administrator turns email on in Settings, Open-shift alerts, if caregivers should also get an email.',   'settings'),
    ('address_incomplete',      'The client''s service address is missing a city or ZIP',          'Open the client and complete the service address (city and ZIP). The office''s address is never used instead.', 'client'),
    ('office_required',         'No coordinating office is set for this shift',                    'Open the shift (or the client) and choose its coordinating office.',                                        'shift'),
    ('audience_off',            'Alerts are switched off for this shift''s office',                'An Administrator sets the office''s alert audience in Settings, Open-shift alerts.',                         'settings'),
    ('no_assigned_caregivers',  'No caregiver is assigned to this client and service',             'Assign at least one caregiver to the client for this service (Care Team, Assignments).',                    'client'),
    ('no_eligible_caregivers',  'Caregivers are assigned, but none can take this shift',           'See the counts: a caregiver needs an app sign-in, an Active or Ready status, the office, and no conflict or limit for this shift.', 'caregivers'),
    ('recipients_opted_out',    'Every eligible caregiver has turned this alert off',              'Ask a caregiver to turn the shift alerts on in Notifications, or contact them directly.',                   'caregivers'),
    ('recipients_without_email','Some eligible caregivers have no email address on file',          'Add a contact email to the caregiver (Care Team, Contact email). They still get the in-app alert.',         'caregivers')
  ) v (code, title, fix, target) where v.code = p_code;
$$;

-- ---------------------------------------------------------------------------
-- The check. Same rules, same order of facts as cover_notify; it NEVER writes. Every problem is returned, not just the first, so the office fixes everything in one pass.
-- ---------------------------------------------------------------------------
create function ogevia.coverage_check(p_organization_id uuid, p_shift_id uuid)
returns table (code text, severity text, detail jsonb)
language plpgsql set search_path = ogevia, pg_temp as $$
declare
  v_set ogevia.cover_notification_settings%rowtype;
  v_s ogevia.shifts%rowtype;
  v_city text; v_zip text; v_office uuid; v_offices uuid[]; v_aud text; v_called uuid[];
  v_assigned integer := 0; v_signin integer := 0; v_status_ok integer := 0; v_in_aud integer := 0; v_pass integer := 0; v_optout integer := 0; v_noemail integer := 0;
  v_rec record; v_pref ogevia.notification_preferences%rowtype; v_in_app boolean; v_email boolean; v_has_email boolean;
begin
  select * into v_set from ogevia.cover_notification_settings where organization_id = p_organization_id;
  select * into v_s from ogevia.shifts where id = p_shift_id and organization_id = p_organization_id;
  if v_set.organization_id is null or v_s.id is null then return; end if;

  select a.city, a.zip into v_city, v_zip from ogevia.cover_service_address(p_organization_id, v_s.client_id) a;
  if v_city is null or v_zip is null then
    return query select 'address_incomplete', 'blocking', jsonb_build_object('missing', (select coalesce(jsonb_agg(m), '[]'::jsonb) from unnest(array[case when v_city is null then 'city' end, case when v_zip is null then 'zip' end]) m where m is not null));
  end if;

  select coalesce(array_agg(o.id), '{}') into v_offices from ogevia.offices o where o.organization_id = p_organization_id and o.is_active;
  v_office := ogevia.cover_office_for(p_organization_id, v_s);
  if v_office is null then
    return query select 'office_required', 'blocking', jsonb_build_object('activeOffices', cardinality(v_offices));
  end if;
  v_aud := coalesce((select a.audience from ogevia.cover_notification_office_audience a where a.office_id = v_office), v_set.audience);
  if v_office is not null and v_aud = 'none' then
    return query select 'audience_off', 'blocking', '{}'::jsonb;
  end if;

  select coalesce(array_agg(e.original_caregiver_record_id), '{}') into v_called
    from ogevia.shift_coverage_events e where e.shift_id = v_s.id and e.event_type = 'called_out' and e.original_caregiver_record_id is not null;

  -- who is assigned to this client and service at all (by record or by sign-in), then how many stay eligible at each step
  select count(*) into v_assigned from ogevia.caregiver_records cr
   where cr.organization_id = p_organization_id and cr.deleted_at is null and not (cr.id = any (v_called))
     and exists (select 1 from ogevia.caregiver_assignments ca
                  where ca.organization_id = p_organization_id and ca.client_id = v_s.client_id and ca.is_active
                    and (ca.caregiver_record_id = cr.id or (cr.linked_user_id is not null and ca.caregiver_user_id = cr.linked_user_id))
                    and (v_s.service_id is null or ca.service_id = v_s.service_id)
                    and ogevia.organization_local_date(p_organization_id, now()) >= ca.effective_start
                    and (ca.effective_end is null or ogevia.organization_local_date(p_organization_id, now()) <= ca.effective_end));

  for v_rec in
    select cr.id as record_id, cr.linked_user_id as user_id, cr.status as status,
           exists (select 1 from ogevia.app_users u join ogevia.organization_memberships m on m.user_id = u.id and m.organization_id = cr.organization_id
                    where u.id = cr.linked_user_id and u.status = 'active' and m.status = 'active' and m.role = 'caregiver') as signed_in_ok,
           (v_aud = 'agency' or v_office is null or exists (select 1 from ogevia.office_assignments oa where oa.organization_id = p_organization_id and oa.caregiver_record_id = cr.id and oa.office_id = v_office)) as in_audience
      from ogevia.caregiver_records cr
     where cr.organization_id = p_organization_id and cr.deleted_at is null and cr.linked_user_id is not null and not (cr.id = any (v_called))
       and exists (select 1 from ogevia.caregiver_assignments ca
                    where ca.organization_id = p_organization_id and ca.caregiver_user_id = cr.linked_user_id and ca.client_id = v_s.client_id and ca.is_active
                      and (v_s.service_id is null or ca.service_id = v_s.service_id)
                      and ogevia.organization_local_date(p_organization_id, now()) >= ca.effective_start
                      and (ca.effective_end is null or ogevia.organization_local_date(p_organization_id, now()) <= ca.effective_end))
     order by cr.id limit 200
  loop
    if v_rec.signed_in_ok then v_signin := v_signin + 1; else continue; end if;
    if v_rec.status in ('ready', 'active') then v_status_ok := v_status_ok + 1; else continue; end if;
    if v_rec.in_audience then v_in_aud := v_in_aud + 1; else continue; end if;
    begin
      perform ogevia.check_shift_caregiver(p_organization_id, v_rec.record_id, v_s.starts_at, v_s.ends_at, v_s.id, v_s.service_id);   -- the gate the office itself uses
    exception when others then
      continue;
    end;
    v_pass := v_pass + 1;
    select * into v_pref from ogevia.notification_preferences p where p.organization_id = p_organization_id and p.user_id = v_rec.user_id and p.category = 'cover_shift';
    v_in_app := coalesce(v_pref.in_app, true); v_email := coalesce(v_pref.email, true) and v_set.email_enabled;
    if not v_in_app and not v_email then v_optout := v_optout + 1; end if;
    select (nullif(btrim(c.contact_email), '') is not null or exists (select 1 from ogevia.caregiver_invitations ci where ci.caregiver_record_id = v_rec.record_id and nullif(btrim(ci.email), '') is not null))
      into v_has_email from ogevia.caregiver_records cr2 left join ogevia.caregiver_contacts c on c.caregiver_record_id = cr2.id where cr2.id = v_rec.record_id;
    if not coalesce(v_has_email, false) then v_noemail := v_noemail + 1; end if;
  end loop;

  if v_assigned = 0 then
    return query select 'no_assigned_caregivers', 'blocking', '{}'::jsonb;
  elsif v_pass = 0 then
    return query select 'no_eligible_caregivers', 'blocking', jsonb_build_object('assigned', v_assigned, 'withAppSignIn', v_signin, 'workReady', v_status_ok, 'inOfficeAudience', v_in_aud, 'passedShiftChecks', v_pass);
  elsif v_optout = v_pass then
    return query select 'recipients_opted_out', 'blocking', jsonb_build_object('eligible', v_pass);
  end if;
  if v_pass > 0 and v_noemail > 0 and v_set.email_enabled then
    return query select 'recipients_without_email', 'warning', jsonb_build_object('eligible', v_pass, 'withoutEmail', v_noemail);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- The scan: every open shift inside the alert window that has not alerted yet. Records what it finds, resolves what is fixed. Writes only the issue table.
-- ---------------------------------------------------------------------------
create function ogevia.coverage_scan(p_organization_id uuid)
returns jsonb language plpgsql set search_path = ogevia, pg_temp as $$
declare
  v_set ogevia.cover_notification_settings%rowtype;
  v_s record; v_i record;
  v_nil constant uuid := '00000000-0000-0000-0000-000000000000';
  v_keys text[] := '{}'; v_blocking integer := 0; v_warning integer := 0; v_shifts integer := 0; v_open integer;
begin
  select * into v_set from ogevia.cover_notification_settings where organization_id = p_organization_id;
  if v_set.organization_id is null then return jsonb_build_object('blocking', 0, 'warning', 0, 'shifts', 0); end if;

  select count(*) into v_open from ogevia.shifts s
   where s.organization_id = p_organization_id and s.status = 'scheduled' and s.starts_at > now() and s.starts_at <= now() + make_interval(hours => v_set.window_hours)
     and ogevia.shift_coverage_state(s) = 'needs_coverage' and not ogevia.shift_is_care_request(s.id);

  if not v_set.enabled then
    if v_open > 0 then
      insert into ogevia.coverage_readiness_issues (organization_id, shift_id, scope_key, code, severity, detail)
      values (p_organization_id, null, v_nil, 'alerts_off', 'blocking', jsonb_build_object('openShifts', v_open))
      on conflict (organization_id, scope_key, code) where resolved_at is null do update set last_seen_at = now(), seen_count = ogevia.coverage_readiness_issues.seen_count + 1, detail = excluded.detail;
      v_keys := v_keys || (v_nil::text || '|alerts_off'); v_blocking := 1;
    end if;
  else
    if not v_set.email_enabled and v_open > 0 then
      insert into ogevia.coverage_readiness_issues (organization_id, shift_id, scope_key, code, severity, detail)
      values (p_organization_id, null, v_nil, 'email_off', 'warning', jsonb_build_object('openShifts', v_open))
      on conflict (organization_id, scope_key, code) where resolved_at is null do update set last_seen_at = now(), seen_count = ogevia.coverage_readiness_issues.seen_count + 1, detail = excluded.detail;
      v_keys := v_keys || (v_nil::text || '|email_off'); v_warning := 1;
    end if;
    for v_s in
      select s.id from ogevia.shifts s
       where s.organization_id = p_organization_id and s.status = 'scheduled' and s.starts_at > now() and s.starts_at <= now() + make_interval(hours => v_set.window_hours)
         and ogevia.shift_coverage_state(s) = 'needs_coverage' and not ogevia.shift_is_care_request(s.id)
         and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected'))
         and not exists (select 1 from ogevia.user_notifications n where n.organization_id = p_organization_id and n.shift_id = s.id and n.dedupe_key = ogevia.cover_key(s))   -- already alerted: not an issue
       order by s.starts_at limit 300
    loop
      v_shifts := v_shifts + 1;
      for v_i in select * from ogevia.coverage_check(p_organization_id, v_s.id) loop
        insert into ogevia.coverage_readiness_issues (organization_id, shift_id, scope_key, code, severity, detail)
        values (p_organization_id, v_s.id, v_s.id, v_i.code, v_i.severity, v_i.detail)
        on conflict (organization_id, scope_key, code) where resolved_at is null do update set last_seen_at = now(), seen_count = ogevia.coverage_readiness_issues.seen_count + 1, detail = excluded.detail, severity = excluded.severity;
        v_keys := v_keys || (v_s.id::text || '|' || v_i.code);
        if v_i.severity = 'blocking' then v_blocking := v_blocking + 1; else v_warning := v_warning + 1; end if;
      end loop;
    end loop;
  end if;

  update ogevia.coverage_readiness_issues i set resolved_at = now(), resolved_reason = 'fixed, alerted or no longer needed'
   where i.organization_id = p_organization_id and i.resolved_at is null and not ((i.scope_key::text || '|' || i.code) = any (v_keys));
  return jsonb_build_object('blocking', v_blocking, 'warning', v_warning, 'shifts', v_shifts);
end;
$$;

-- ---------------------------------------------------------------------------
-- Scheduled run: scan, then the daily report (once per local day, from the agency's chosen hour), then queue the email digest ONLY if the Administrator turned it on.
-- ---------------------------------------------------------------------------
create function ogevia_api.system_coverage_scan_orgs()
returns setof uuid language sql stable security definer set search_path = ogevia, pg_temp as $$
  select s.organization_id from ogevia.cover_notification_settings s join ogevia.organizations o on o.id = s.organization_id and o.status = 'active' order by s.organization_id;
$$;

create function ogevia_api.system_coverage_scan_org(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare
  v_r jsonb; v_org ogevia.organizations%rowtype; v_cfg ogevia.coverage_readiness_settings%rowtype;
  v_today date; v_hour integer; v_report uuid; v_rows jsonb; v_b integer; v_w integer; v_sh integer; v_queued integer := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('coverage_scan:' || p_organization_id::text, 0));
  v_r := ogevia.coverage_scan(p_organization_id);
  select * into v_org from ogevia.organizations where id = p_organization_id;
  select * into v_cfg from ogevia.coverage_readiness_settings where organization_id = p_organization_id;
  v_today := (now() at time zone v_org.timezone)::date; v_hour := extract(hour from (now() at time zone v_org.timezone))::integer;
  if v_hour >= coalesce(v_cfg.digest_hour, 7) and not exists (select 1 from ogevia.coverage_exception_reports r where r.organization_id = p_organization_id and r.report_date = v_today) then
    select coalesce(jsonb_agg(jsonb_build_object('shiftId', i.shift_id, 'startsAt', to_char(s.starts_at at time zone v_org.timezone, 'YYYY-MM-DD"T"HH24:MI'), 'clientCode', c.client_code,
             'code', i.code, 'severity', i.severity, 'title', t.title, 'fix', t.fix, 'detail', i.detail, 'firstSeenAt', i.first_seen_at) order by s.starts_at nulls first, i.code), '[]'::jsonb),
           count(*) filter (where i.severity = 'blocking'), count(*) filter (where i.severity = 'warning'), count(distinct i.shift_id)
      into v_rows, v_b, v_w, v_sh
      from ogevia.coverage_readiness_issues i
      left join ogevia.shifts s on s.id = i.shift_id left join ogevia.clients c on c.id = s.client_id
      cross join lateral ogevia.coverage_issue_text(i.code) t
     where i.organization_id = p_organization_id and i.resolved_at is null;
    insert into ogevia.coverage_exception_reports (organization_id, report_date, blocking_count, warning_count, shifts_affected, rows)
    values (p_organization_id, v_today, coalesce(v_b, 0), coalesce(v_w, 0), coalesce(v_sh, 0), v_rows) returning id into v_report;
    if coalesce(v_cfg.digest_enabled, false) and coalesce(v_b, 0) + coalesce(v_w, 0) > 0 then
      insert into ogevia.coverage_report_deliveries (organization_id, report_id, recipient_user_id)
      select p_organization_id, v_report, sp.user_id from ogevia.staff_profiles sp
        join ogevia.organization_memberships m on m.organization_id = sp.organization_id and m.user_id = sp.user_id and m.status = 'active' and m.role in ('organization_owner', 'manager', 'scheduler')
       where sp.organization_id = p_organization_id and sp.status = 'active' and sp.user_id is not null
         and coalesce(nullif(btrim(sp.contact_email), ''), nullif(btrim(sp.login_email), '')) is not null
      on conflict do nothing;
      get diagnostics v_queued = row_count;
    end if;
  end if;
  return v_r || jsonb_build_object('digestQueued', v_queued);
end;
$$;

create function ogevia_api.system_coverage_digest_claim(p_limit integer default 10)
returns table (delivery_id uuid, organization_id uuid, to_email text, report_date date, blocking_count integer, warning_count integer, shifts_affected integer, rows jsonb, agency_name text)
language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare v_d record; v_email text;
begin
  p_limit := greatest(1, least(coalesce(p_limit, 10), 25));
  for v_d in
    select d.id, d.organization_id, d.attempts, d.status, d.recipient_user_id, r.report_date, r.blocking_count, r.warning_count, r.shifts_affected, r.rows
      from ogevia.coverage_report_deliveries d join ogevia.coverage_exception_reports r on r.id = d.report_id
     where (d.status in ('queued', 'retry') and d.next_attempt_at <= now()) or (d.status = 'sending' and d.updated_at < now() - interval '10 minutes')
     order by d.next_attempt_at, d.id limit p_limit for update of d skip locked
  loop
    select coalesce(nullif(btrim(sp.contact_email), ''), nullif(btrim(sp.login_email), '')) into v_email
      from ogevia.staff_profiles sp where sp.organization_id = v_d.organization_id and sp.user_id = v_d.recipient_user_id and sp.status = 'active' limit 1;
    if v_email is null then
      update ogevia.coverage_report_deliveries set status = 'skipped', last_error_code = 'no_email', updated_at = now() where id = v_d.id;
      continue;
    end if;
    update ogevia.coverage_report_deliveries set status = 'sending', attempts = attempts + 1, updated_at = now() where id = v_d.id;
    delivery_id := v_d.id; organization_id := v_d.organization_id; to_email := v_email; report_date := v_d.report_date;
    blocking_count := v_d.blocking_count; warning_count := v_d.warning_count; shifts_affected := v_d.shifts_affected; rows := v_d.rows;
    agency_name := (select o.display_name::text from ogevia.organizations o where o.id = v_d.organization_id);
    return next;
  end loop;
end;
$$;

create function ogevia_api.system_coverage_digest_record(p_delivery_id uuid, p_outcome text, p_provider_message_id text default null, p_error_code text default null)
returns text language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare v_d ogevia.coverage_report_deliveries%rowtype; v_code text;
begin
  if p_outcome not in ('sent', 'transient', 'permanent') then raise exception 'Unknown outcome' using errcode = 'OGV22'; end if;
  select * into v_d from ogevia.coverage_report_deliveries where id = p_delivery_id for update;
  if v_d.id is null then raise exception 'Delivery not found' using errcode = 'OGN04'; end if;
  if v_d.status <> 'sending' then return v_d.status; end if;
  v_code := case when p_error_code ~ '^[a-z_]{1,40}$' then p_error_code else 'send_failed' end;
  if p_outcome = 'sent' then
    update ogevia.coverage_report_deliveries set status = 'sent', sent_at = now(), provider_message_id = left(p_provider_message_id, 200), last_error_code = null, updated_at = now() where id = v_d.id;
    return 'sent';
  end if;
  if p_outcome = 'transient' and v_d.attempts < 5 then
    update ogevia.coverage_report_deliveries set status = 'retry', last_error_code = v_code, updated_at = now(), next_attempt_at = now() + (interval '5 minutes' * power(3, v_d.attempts - 1)::integer) where id = v_d.id;
    return 'retry';
  end if;
  update ogevia.coverage_report_deliveries set status = 'failed', last_error_code = v_code, updated_at = now() where id = v_d.id;
  return 'failed';
end;
$$;

-- ---------------------------------------------------------------------------
-- The office's side (schedulers and managers: shifts.manage). Settings are the Administrator's (organization.update), like the alert settings themselves.
-- ---------------------------------------------------------------------------
create function ogevia.coverage_guard(p_organization_id uuid)
returns uuid language plpgsql stable set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor();
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'shifts.manage') then raise exception 'Only a scheduler or manager can see coverage readiness' using errcode = 'OGA03'; end if;
  return v_actor;
end;
$$;

create function ogevia_api.list_coverage_readiness(p_organization_id uuid)
returns table (issue_id uuid, shift_id uuid, starts_at timestamptz, ends_at timestamptz, client_id uuid, client_code text, code text, severity text, detail jsonb, title text, fix text, target text, first_seen_at timestamptz, last_seen_at timestamptz)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.coverage_guard(p_organization_id);
begin
  return query
  select i.id, i.shift_id, s.starts_at, s.ends_at, s.client_id, c.client_code::text, i.code, i.severity, i.detail, t.title, t.fix, t.target, i.first_seen_at, i.last_seen_at
    from ogevia.coverage_readiness_issues i
    left join ogevia.shifts s on s.id = i.shift_id left join ogevia.clients c on c.id = s.client_id
    cross join lateral ogevia.coverage_issue_text(i.code) t
   where i.organization_id = p_organization_id and i.resolved_at is null
   order by (i.severity = 'blocking') desc, s.starts_at nulls first, i.code;
end;
$$;

create function ogevia_api.scan_coverage_readiness(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.coverage_guard(p_organization_id);
begin
  perform pg_advisory_xact_lock(hashtextextended('coverage_scan:' || p_organization_id::text, 0));
  return ogevia.coverage_scan(p_organization_id);
end;
$$;

create function ogevia_api.get_coverage_readiness_settings(p_organization_id uuid)
returns table (digest_enabled boolean, digest_hour smallint, alerts_enabled boolean, email_enabled boolean, window_hours integer)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.coverage_guard(p_organization_id);
begin
  return query select coalesce(c.digest_enabled, false), coalesce(c.digest_hour, 7::smallint), coalesce(s.enabled, false), coalesce(s.email_enabled, false), coalesce(s.window_hours, 48)
    from (select 1) x left join ogevia.coverage_readiness_settings c on c.organization_id = p_organization_id left join ogevia.cover_notification_settings s on s.organization_id = p_organization_id;
end;
$$;

create function ogevia_api.set_coverage_readiness_settings(p_organization_id uuid, p_digest_enabled boolean, p_digest_hour integer)
returns jsonb language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor();
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'organization.update') then raise exception 'Only the agency owner can change the coverage report settings' using errcode = 'OGA03'; end if;
  if p_digest_hour is null or p_digest_hour < 0 or p_digest_hour > 23 then raise exception 'Choose an hour from 0 to 23' using errcode = 'OGV22'; end if;
  insert into ogevia.coverage_readiness_settings (organization_id, digest_enabled, digest_hour, updated_by) values (p_organization_id, coalesce(p_digest_enabled, false), p_digest_hour, v_actor)
  on conflict (organization_id) do update set digest_enabled = excluded.digest_enabled, digest_hour = excluded.digest_hour, updated_by = excluded.updated_by, updated_at = now();
  perform ogevia.write_audit(p_organization_id, 'coverage_readiness.settings_changed', 'organizations', p_organization_id, null, jsonb_build_object('digest_enabled', coalesce(p_digest_enabled, false), 'digest_hour', p_digest_hour), null);
  return jsonb_build_object('digestEnabled', coalesce(p_digest_enabled, false), 'digestHour', p_digest_hour);
end;
$$;

create function ogevia_api.list_coverage_reports(p_organization_id uuid, p_limit integer default 30)
returns table (report_id uuid, report_date date, created_at timestamptz, blocking_count integer, warning_count integer, shifts_affected integer, rows jsonb)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.coverage_guard(p_organization_id);
begin
  return query select r.id, r.report_date, r.created_at, r.blocking_count, r.warning_count, r.shifts_affected, r.rows
    from ogevia.coverage_exception_reports r where r.organization_id = p_organization_id order by r.report_date desc limit greatest(1, least(coalesce(p_limit, 30), 90));
end;
$$;

revoke all on function ogevia.coverage_issue_text(text) from public;
revoke all on function ogevia.coverage_check(uuid, uuid) from public;
revoke all on function ogevia.coverage_scan(uuid) from public;
revoke all on function ogevia.coverage_guard(uuid) from public;
revoke all on function ogevia_api.system_coverage_scan_orgs() from public;
revoke all on function ogevia_api.system_coverage_scan_org(uuid) from public;
revoke all on function ogevia_api.system_coverage_digest_claim(integer) from public;
revoke all on function ogevia_api.system_coverage_digest_record(uuid, text, text, text) from public;
revoke all on function ogevia_api.list_coverage_readiness(uuid) from public;
revoke all on function ogevia_api.scan_coverage_readiness(uuid) from public;
revoke all on function ogevia_api.get_coverage_readiness_settings(uuid) from public;
revoke all on function ogevia_api.set_coverage_readiness_settings(uuid, boolean, integer) from public;
revoke all on function ogevia_api.list_coverage_reports(uuid, integer) from public;
grant execute on function ogevia_api.system_coverage_scan_orgs() to ogevia_app;
grant execute on function ogevia_api.system_coverage_scan_org(uuid) to ogevia_app;
grant execute on function ogevia_api.system_coverage_digest_claim(integer) to ogevia_app;
grant execute on function ogevia_api.system_coverage_digest_record(uuid, text, text, text) to ogevia_app;
grant execute on function ogevia_api.list_coverage_readiness(uuid) to ogevia_app;
grant execute on function ogevia_api.scan_coverage_readiness(uuid) to ogevia_app;
grant execute on function ogevia_api.get_coverage_readiness_settings(uuid) to ogevia_app;
grant execute on function ogevia_api.set_coverage_readiness_settings(uuid, boolean, integer) to ogevia_app;
grant execute on function ogevia_api.list_coverage_reports(uuid, integer) to ogevia_app;
