-- 0143 (R65, switch familySigning): missing-signature notifications and reminders for authorised family signers. Approved scope ONLY: the in-app alert, the reminder ledger,
-- an email to a verified signer that carries no client detail, and the agency's "Checked out without signature" list. It changes no hours, payroll, billing approval or Sandata record.
--   * What a signer sees (Home alert, Notifications item) is DERIVED from the visit's current state (family_signature_state), so it stops by itself when the visit is signed, reported,
--     cancelled/voided or the person's authority is revoked. Nothing is stored that could go stale or repeat.
--   * Reminder ledger: one row per visit, per signer, per stage (initial, first, second). The unique key is the duplicate guard. Only the CURRENT stage is written, so a sweep that was
--     down never sends a burst. The second reminder is also the flag for office follow-up.
--   * Email: one message per person per sweep ("N visits are waiting"), through its own outbox with the same retry rules and bounce suppression as the caregiver outbox (0113, 0134).
--     At send time the message is skipped if nothing is waiting any more, the person is revoked, or the agency turned email off.
-- Needs 0124 (signing follow-ups), 0140 (family access), 0141 (signing authority), 0142 (portal signing).

create table ogevia.family_signing_settings (
  organization_id uuid primary key references ogevia.organizations(id),
  first_reminder_hours integer not null default 24 check (first_reminder_hours between 1 and 720),
  second_reminder_hours integer not null default 48 check (second_reminder_hours between 1 and 720),
  email_enabled boolean not null default true,
  updated_by uuid references ogevia.app_users(id),
  updated_at timestamptz not null default now(),
  constraint family_signing_settings_order check (second_reminder_hours > first_reminder_hours)
);
alter table ogevia.family_signing_settings enable row level security;
revoke all on ogevia.family_signing_settings from public;

create table ogevia.family_signing_reminders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  visit_id uuid not null references ogevia.service_visits(id),
  entitlement_id uuid not null references ogevia.family_entitlements(id),
  stage text not null check (stage in ('initial', 'first', 'second')),
  created_at timestamptz not null default now(),
  unique (visit_id, entitlement_id, stage)
);
create index family_signing_reminders_visit_idx on ogevia.family_signing_reminders (visit_id, created_at desc);
alter table ogevia.family_signing_reminders enable row level security;
revoke all on ogevia.family_signing_reminders from public;
create trigger family_signing_reminders_append_only before update or delete on ogevia.family_signing_reminders for each row execute function ogevia.vv_forbid_change();

create table ogevia.family_signing_emails (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  representative_id uuid not null references ogevia.family_representatives(id),
  status text not null default 'queued' check (status in ('queued', 'sending', 'retry', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0 check (attempts between 0 and 10),
  next_attempt_at timestamptz not null default now(),
  last_error_code text check (last_error_code is null or last_error_code ~ '^[a-z_]{1,40}$'),
  provider_message_id text check (provider_message_id is null or length(provider_message_id) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz
);
create index family_signing_emails_due_idx on ogevia.family_signing_emails (next_attempt_at) where status in ('queued', 'retry', 'sending');
alter table ogevia.family_signing_emails enable row level security;
revoke all on ogevia.family_signing_emails from public;

-- ---------------------------------------------------------------------------
-- Agency settings
-- ---------------------------------------------------------------------------
create function ogevia_api.get_family_signing_settings(p_organization_id uuid)
returns table(first_reminder_hours integer, second_reminder_hours integer, email_enabled boolean)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.has_permission(p_organization_id, 'visits.read') then raise exception 'You do not have permission to see this' using errcode = 'OGA03'; end if;
  return query select coalesce(s.first_reminder_hours, 24), coalesce(s.second_reminder_hours, 48), coalesce(s.email_enabled, true)
    from (select 1) d left join ogevia.family_signing_settings s on s.organization_id = p_organization_id;
end;$$;

create function ogevia_api.set_family_signing_settings(p_organization_id uuid, p_first integer, p_second integer, p_email boolean)
returns void language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_before jsonb;
begin
  perform ogevia.require_actor();
  if not ogevia.has_permission(p_organization_id, 'visits.manage') then raise exception 'You do not have permission to change this' using errcode = 'OGA03'; end if;
  if p_first is null or p_second is null or p_email is null or p_first < 1 or p_second > 720 or p_second <= p_first then
    raise exception 'The second reminder must come after the first, within 30 days' using errcode = 'OGV22';
  end if;
  select to_jsonb(s) - 'updated_by' - 'updated_at' into v_before from ogevia.family_signing_settings s where s.organization_id = p_organization_id;
  insert into ogevia.family_signing_settings (organization_id, first_reminder_hours, second_reminder_hours, email_enabled, updated_by)
  values (p_organization_id, p_first, p_second, p_email, ogevia.current_user_id())
  on conflict (organization_id) do update set first_reminder_hours = excluded.first_reminder_hours, second_reminder_hours = excluded.second_reminder_hours,
         email_enabled = excluded.email_enabled, updated_by = excluded.updated_by, updated_at = now();
  perform ogevia.write_audit(p_organization_id, 'family_signing.settings_changed', 'family_signing_settings', p_organization_id, v_before,
    jsonb_build_object('first_reminder_hours', p_first, 'second_reminder_hours', p_second, 'email_enabled', p_email), null);
end;$$;

-- ---------------------------------------------------------------------------
-- What the signer sees: derived, so it can never be stale or repeated
-- ---------------------------------------------------------------------------
create function ogevia_api.family_signature_summary(p_client_id uuid)
returns table(awaiting integer, oldest_time_out timestamptz, can_sign boolean)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare e ogevia.family_entitlements%rowtype;
begin
  e := ogevia.family_guard(p_client_id);
  if not e.can_sign or e.relationship is null then return query select 0, null::timestamptz, false; return; end if;
  return query
  select count(*)::integer, min(v.time_out), true
    from ogevia.service_visits v
   where v.client_id = e.client_id and v.organization_id = e.organization_id and v.time_out is not null and v.time_out > now() - interval '120 days'
     and ogevia.family_signature_state(v.id) = 'needs_signature';
end;$$;

-- ---------------------------------------------------------------------------
-- The sweep (called by the existing notify-sweep run): writes the ledger and queues at most one email per person
-- ---------------------------------------------------------------------------
create function ogevia_api.system_family_signing_run()
returns jsonb language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare r record; v record; v_first integer; v_second integer; v_email boolean; v_stage text; v_new integer; v_total integer; v_people integer := 0; v_rows integer := 0; v_queued integer := 0;
begin
  for r in
    select fr.id as rep_id, fr.organization_id
      from ogevia.family_representatives fr
      join ogevia.organizations o on o.id = fr.organization_id and o.status = 'active'
     where fr.status = 'active'
       and exists (select 1 from ogevia.family_entitlements en where en.representative_id = fr.id and en.status = 'active' and en.can_sign and en.relationship is not null)
     order by fr.id limit 500
  loop
    v_people := v_people + 1;
    select coalesce(s.first_reminder_hours, 24), coalesce(s.second_reminder_hours, 48), coalesce(s.email_enabled, true) into v_first, v_second, v_email
      from (select 1) d left join ogevia.family_signing_settings s on s.organization_id = r.organization_id;
    v_new := 0;
    for v in
      select en.id as entitlement_id, sv.id as visit_id, sv.time_out
        from ogevia.family_entitlements en
        join ogevia.clients c on c.id = en.client_id and c.organization_id = en.organization_id and c.status = 'active' and c.deleted_at is null
        join ogevia.service_visits sv on sv.client_id = en.client_id and sv.organization_id = en.organization_id and sv.time_out is not null and sv.time_out > now() - interval '120 days'
       where en.representative_id = r.rep_id and en.status = 'active' and en.can_sign and en.relationship is not null
         and ogevia.family_signature_state(sv.id) = 'needs_signature'
    loop
      v_stage := case when now() >= v.time_out + make_interval(hours => v_second) then 'second'
                      when now() >= v.time_out + make_interval(hours => v_first) then 'first' else 'initial' end;
      insert into ogevia.family_signing_reminders (organization_id, visit_id, entitlement_id, stage) values (r.organization_id, v.visit_id, v.entitlement_id, v_stage)
        on conflict do nothing;
      get diagnostics v_rows = row_count;
      v_new := v_new + v_rows;
    end loop;
    if v_new > 0 and v_email then
      -- one message per person per sweep; never a second one while one is still waiting to go
      if not exists (select 1 from ogevia.family_signing_emails m where m.representative_id = r.rep_id and m.status in ('queued', 'sending', 'retry')) then
        insert into ogevia.family_signing_emails (organization_id, representative_id) values (r.organization_id, r.rep_id);
        v_queued := v_queued + 1;
      end if;
    end if;
  end loop;
  return jsonb_build_object('people', v_people, 'queued', v_queued);
end;$$;

create function ogevia_api.system_family_signing_email_claim(p_limit integer default 20)
returns table(delivery_id uuid, to_email text, awaiting integer, attempt integer)
language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare d record; v_email text; v_n integer; v_on boolean;
begin
  p_limit := greatest(1, least(coalesce(p_limit, 20), 50));
  for d in
    select m.id, m.organization_id, m.attempts, m.status, m.representative_id from ogevia.family_signing_emails m
     where (m.status in ('queued', 'retry') and m.next_attempt_at <= now()) or (m.status = 'sending' and m.updated_at < now() - interval '10 minutes')
     order by m.next_attempt_at, m.id limit p_limit for update of m skip locked
  loop
    select fr.login_email into v_email from ogevia.family_representatives fr where fr.id = d.representative_id and fr.status = 'active';
    select coalesce(s.email_enabled, true) into v_on from (select 1) x left join ogevia.family_signing_settings s on s.organization_id = d.organization_id;
    select count(*)::integer into v_n
      from ogevia.family_entitlements en join ogevia.service_visits sv on sv.client_id = en.client_id and sv.organization_id = en.organization_id and sv.time_out is not null
     where en.representative_id = d.representative_id and en.status = 'active' and en.can_sign and en.relationship is not null and ogevia.family_signature_state(sv.id) = 'needs_signature';
    if v_email is null or not v_on or v_n = 0 or ogevia.email_is_suppressed(v_email) then
      update ogevia.family_signing_emails set status = 'skipped', last_error_code = case when v_email is null then 'no_email' when not v_on then 'email_off' when v_n = 0 then 'nothing_waiting' else 'suppressed' end,
             updated_at = now() where id = d.id;
      continue;
    end if;
    update ogevia.family_signing_emails set status = 'sending', attempts = attempts + 1, updated_at = now() where id = d.id;
    delivery_id := d.id; to_email := v_email; awaiting := v_n; attempt := d.attempts + 1;
    return next;
  end loop;
end;$$;

create function ogevia_api.system_family_signing_email_record(p_delivery_id uuid, p_outcome text, p_provider_message_id text default null, p_error_code text default null)
returns text language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare m ogevia.family_signing_emails%rowtype; v_code text;
begin
  if p_outcome not in ('sent', 'transient', 'permanent') then raise exception 'Unknown outcome' using errcode = 'OGV22'; end if;
  select * into m from ogevia.family_signing_emails where id = p_delivery_id for update;
  if m.id is null then raise exception 'Delivery not found' using errcode = 'OGN04'; end if;
  if m.status <> 'sending' then return m.status; end if;
  v_code := case when p_error_code ~ '^[a-z_]{1,40}$' then p_error_code else 'send_failed' end;
  if p_outcome = 'sent' then
    update ogevia.family_signing_emails set status = 'sent', sent_at = now(), provider_message_id = left(p_provider_message_id, 200), last_error_code = null, updated_at = now() where id = m.id;
    return 'sent';
  end if;
  if p_outcome = 'transient' and m.attempts < 5 then
    update ogevia.family_signing_emails set status = 'retry', last_error_code = v_code, updated_at = now(), next_attempt_at = now() + (interval '5 minutes' * power(3, m.attempts - 1)::integer) where id = m.id;
    return 'retry';
  end if;
  update ogevia.family_signing_emails set status = 'failed', last_error_code = v_code, updated_at = now() where id = m.id;
  return 'failed';
end;$$;

-- ---------------------------------------------------------------------------
-- Agency list: Visits & EVV > Checked out without signature
-- ---------------------------------------------------------------------------
create function ogevia_api.list_checked_out_without_signature(p_organization_id uuid, p_days integer default 60)
returns table(visit_id uuid, visit_number text, service_date date, client_code text, caregiver_name text, service_name text, time_in timestamptz, time_out timestamptz, worked_minutes integer,
              status text, signer_name text, signer_relationship text, last_reminder_at timestamptz, last_reminder_stage text, next_reminder_at timestamptz, signed_at timestamptz, needs_office_followup boolean)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_first integer; v_second integer;
begin
  perform ogevia.require_actor();
  if not ogevia.has_permission(p_organization_id, 'visits.read') then raise exception 'You do not have permission to see this report' using errcode = 'OGA03'; end if;
  p_days := greatest(1, least(coalesce(p_days, 60), 365));
  perform ogevia.vv_sync_followups(p_organization_id);
  select coalesce(s.first_reminder_hours, 24), coalesce(s.second_reminder_hours, 48) into v_first, v_second from (select 1) d left join ogevia.family_signing_settings s on s.organization_id = p_organization_id;
  return query
  select t.id, t.visit_number_snapshot, t.service_date, t.client_code, t.caregiver_name_snapshot, t.service_name, t.time_in, t.time_out, t.worked_minutes,
         t.state, t.signer_name, t.signer_rel, t.last_at, t.last_stage,
         case when t.state <> 'needs_signature' then null
              when t.last_stage is null then t.time_out
              when t.last_stage = 'initial' then t.time_out + make_interval(hours => v_first)
              when t.last_stage = 'first' then t.time_out + make_interval(hours => v_second) end,
         t.signed_at, (t.state = 'needs_signature' and t.last_stage = 'second')
    from (
      select v.id, v.visit_number_snapshot, v.service_date, c.client_code, v.caregiver_name_snapshot, sv.name as service_name, v.time_in, v.time_out,
             (extract(epoch from (v.time_out - v.time_in)) / 60)::integer as worked_minutes,
             ogevia.family_signature_state(v.id) as state,
             (select string_agg(coalesce(nullif(btrim(fr.display_name), ''), fr.login_email), ', ' order by fr.display_name) from ogevia.family_entitlements en join ogevia.family_representatives fr on fr.id = en.representative_id
               where en.client_id = v.client_id and en.organization_id = v.organization_id and en.status = 'active' and en.can_sign and en.relationship is not null) as signer_name,
             (select string_agg(en.relationship, ', ' order by fr.display_name) from ogevia.family_entitlements en join ogevia.family_representatives fr on fr.id = en.representative_id
               where en.client_id = v.client_id and en.organization_id = v.organization_id and en.status = 'active' and en.can_sign and en.relationship is not null) as signer_rel,
             (select max(rm.created_at) from ogevia.family_signing_reminders rm where rm.visit_id = v.id) as last_at,
             (select rm.stage from ogevia.family_signing_reminders rm where rm.visit_id = v.id order by case rm.stage when 'second' then 3 when 'first' then 2 else 1 end desc limit 1) as last_stage,
             (select max(lc.received_at) from ogevia.visit_late_confirmations lc where lc.visit_id = v.id and lc.outcome = 'confirmed') as signed_at
        from ogevia.service_visits v join ogevia.clients c on c.id = v.client_id join ogevia.services sv on sv.id = v.service_id
       where v.organization_id = p_organization_id and v.time_out is not null and v.service_date >= current_date - p_days
    ) t
   where t.state in ('needs_signature', 'reported') or (t.state = 'signed' and t.signed_at is not null and t.signed_at > now() - interval '30 days')
   order by (t.state = 'needs_signature') desc, t.time_out asc limit 500;
end;$$;

revoke all on function ogevia_api.get_family_signing_settings(uuid) from public;
revoke all on function ogevia_api.set_family_signing_settings(uuid, integer, integer, boolean) from public;
revoke all on function ogevia_api.family_signature_summary(uuid) from public;
revoke all on function ogevia_api.system_family_signing_run() from public;
revoke all on function ogevia_api.system_family_signing_email_claim(integer) from public;
revoke all on function ogevia_api.system_family_signing_email_record(uuid, text, text, text) from public;
revoke all on function ogevia_api.list_checked_out_without_signature(uuid, integer) from public;
grant execute on function ogevia_api.get_family_signing_settings(uuid) to ogevia_app;
grant execute on function ogevia_api.set_family_signing_settings(uuid, integer, integer, boolean) to ogevia_app;
grant execute on function ogevia_api.family_signature_summary(uuid) to ogevia_app;
grant execute on function ogevia_api.system_family_signing_run() to ogevia_app;
grant execute on function ogevia_api.system_family_signing_email_claim(integer) to ogevia_app;
grant execute on function ogevia_api.system_family_signing_email_record(uuid, text, text, text) to ogevia_app;
grant execute on function ogevia_api.list_checked_out_without_signature(uuid, integer) to ogevia_app;
