-- 0134: email bounce and complaint handling (Launch 2; additive; inert until an email function and an SES configuration set exist).
-- SES publishes BOUNCE, COMPLAINT and REJECT events for the Ogevia configuration set to an SNS topic; the API Lambda is subscribed and calls ogevia_api.system_email_event.
--   * A PERMANENT bounce or a complaint puts the address on ogevia.email_suppressions (stored as a SHA-256 hash of the lower-cased address plus a masked display: first letter and domain). The full address is never stored here or logged.
--   * Transient and undetermined bounces and rejects are recorded (ogevia.email_events, append-only) but do not suppress.
--   * The outbox (system_email_claim, 0113/0117) and the coverage digest (system_coverage_digest_claim, 0128) skip a suppressed address; the direct sends (signing link, sign-in change) check ogevia_api.email_is_suppressed first.
--   * A delivery that was accepted by SES and later bounced or drew a complaint is marked failed (code bounced / complaint) with an audit row (masked address only).
--   * Staff see "bounced" on a caregiver's contact or sign-in email through ogevia_api.get_caregiver_email_status (organization-scoped; no way to probe an arbitrary address).
-- Redelivered notifications are harmless: (feedback_id, address_hash) is unique. Rollback (BACKUP REQUIRED if events exist: the two tables are dropped) restores system_email_claim (0117) and system_coverage_digest_claim (0128).

create function ogevia.email_hash(p_email text)
returns text language sql immutable set search_path = pg_catalog as $$
  select encode(sha256(convert_to(lower(btrim(coalesce(p_email, ''))), 'UTF8')), 'hex')
$$;
create function ogevia.email_masked(p_email text)
returns text language sql immutable set search_path = pg_catalog as $$
  select left(lower(btrim(coalesce(p_email, ''))), 1) || '***@' || split_part(lower(btrim(coalesce(p_email, ''))), '@', 2)
$$;

create table ogevia.email_suppressions (
  address_hash text primary key check (address_hash ~ '^[0-9a-f]{64}$'),
  masked text not null check (length(masked) <= 300),
  reason text not null check (reason in ('hard_bounce', 'complaint')),
  first_event_at timestamptz not null,
  last_event_at timestamptz not null,
  event_count integer not null default 1 check (event_count >= 1),
  last_message_id text check (last_message_id is null or length(last_message_id) <= 200)
);
alter table ogevia.email_suppressions enable row level security;
revoke all on ogevia.email_suppressions from public;

create table ogevia.email_events (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('bounce', 'complaint', 'reject')),
  bounce_type text check (bounce_type is null or bounce_type in ('Permanent', 'Transient', 'Undetermined')),
  feedback_id text not null check (length(feedback_id) between 1 and 200),
  address_hash text not null check (address_hash ~ '^[0-9a-f]{64}$'),
  provider_message_id text check (provider_message_id is null or length(provider_message_id) <= 200),
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  suppressed boolean not null,
  matched_delivery_id uuid,
  unique (feedback_id, address_hash)
);
create index email_events_message_idx on ogevia.email_events (provider_message_id) where provider_message_id is not null;
alter table ogevia.email_events enable row level security;
revoke all on ogevia.email_events from public;
create trigger email_events_no_update before update on ogevia.email_events for each row execute function ogevia.forbid_update();
create trigger email_events_no_delete before delete on ogevia.email_events for each row execute function ogevia.forbid_delete();

create function ogevia.email_is_suppressed(p_email text)
returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select exists (select 1 from ogevia.email_suppressions s where s.address_hash = ogevia.email_hash(p_email))
$$;
create function ogevia_api.email_is_suppressed(p_email text)
returns boolean language sql stable security definer set search_path = ogevia, pg_temp as $$
  select ogevia.email_is_suppressed(p_email)
$$;

-- The system entry point for the SES event notifications (called by the API Lambda for an SNS delivery; no request identity).
create function ogevia_api.system_email_event(p_kind text, p_feedback_id text, p_message_id text, p_bounce_type text, p_addresses text[], p_occurred timestamptz)
returns jsonb language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare
  a text; v_hash text; v_suppress boolean; v_inserted integer; v_when timestamptz := coalesce(p_occurred, now());
  v_events integer := 0; v_suppressed integer := 0; v_marked integer := 0; v_did uuid; v_org uuid; v_att integer; v_status text; v_reason text;
begin
  if p_kind is null or p_kind not in ('bounce', 'complaint', 'reject') then raise exception 'Unknown email event' using errcode = 'OGV22'; end if;
  if p_feedback_id is null or length(p_feedback_id) not between 1 and 200 then raise exception 'Missing feedback id' using errcode = 'OGV22'; end if;
  if p_bounce_type is not null and p_bounce_type not in ('Permanent', 'Transient', 'Undetermined') then raise exception 'Unknown bounce type' using errcode = 'OGV22'; end if;
  if p_addresses is null or coalesce(array_length(p_addresses, 1), 0) not between 1 and 50 then raise exception 'One to 50 addresses are required' using errcode = 'OGV22'; end if;
  v_suppress := p_kind = 'complaint' or (p_kind = 'bounce' and p_bounce_type = 'Permanent');
  v_reason := case when p_kind = 'complaint' then 'complaint' else 'hard_bounce' end;
  foreach a in array p_addresses loop
    a := lower(btrim(coalesce(a, '')));
    continue when length(a) > 254 or a !~ '^[^@[:space:]]{1,64}@[^@[:space:]]{1,255}$';
    v_hash := ogevia.email_hash(a);
    v_did := null; v_org := null;
    if p_message_id is not null then
      select d.id, d.organization_id, d.attempts, d.status into v_did, v_org, v_att, v_status from ogevia.notification_deliveries d where d.channel = 'email' and d.provider_message_id = left(p_message_id, 200) limit 1;
    end if;
    insert into ogevia.email_events (kind, bounce_type, feedback_id, address_hash, provider_message_id, occurred_at, suppressed, matched_delivery_id)
    values (p_kind, p_bounce_type, p_feedback_id, v_hash, left(p_message_id, 200), v_when, v_suppress, v_did) on conflict (feedback_id, address_hash) do nothing;
    get diagnostics v_inserted = row_count;
    continue when v_inserted = 0;                                  -- a redelivered notification changes nothing
    v_events := v_events + 1;
    if v_suppress then
      insert into ogevia.email_suppressions (address_hash, masked, reason, first_event_at, last_event_at, last_message_id)
      values (v_hash, ogevia.email_masked(a), v_reason, v_when, v_when, left(p_message_id, 200))
      on conflict (address_hash) do update set last_event_at = greatest(ogevia.email_suppressions.last_event_at, excluded.last_event_at), event_count = ogevia.email_suppressions.event_count + 1,
        last_message_id = excluded.last_message_id, reason = case when ogevia.email_suppressions.reason = 'complaint' or excluded.reason = 'complaint' then 'complaint' else 'hard_bounce' end;
      v_suppressed := v_suppressed + 1;
      if v_did is not null and v_status in ('sent', 'sending') then
        update ogevia.notification_deliveries set status = 'failed', last_error_code = case when p_kind = 'complaint' then 'complaint' else 'bounced' end, updated_at = now() where id = v_did;
        insert into ogevia.notification_delivery_events (organization_id, delivery_id, event, detail, attempt) values (v_org, v_did, 'failed', v_reason, v_att);
        perform ogevia.write_audit(v_org, 'notification.delivery_bounced', 'notification_deliveries', v_did, null, jsonb_build_object('channel', 'email', 'kind', p_kind, 'address', ogevia.email_masked(a)), null);
        v_marked := v_marked + 1;
      end if;
      if p_message_id is not null then       -- a coverage digest that bounced
        update ogevia.coverage_report_deliveries set status = 'failed', last_error_code = case when p_kind = 'complaint' then 'complaint' else 'bounced' end, updated_at = now()
         where provider_message_id = left(p_message_id, 200) and status = 'sent';
      end if;
    end if;
  end loop;
  return jsonb_build_object('events', v_events, 'suppressed', v_suppressed, 'deliveriesMarked', v_marked);
end;
$$;

-- What staff see on a caregiver's record: has the contact or sign-in address bounced or drawn a complaint. Organization-scoped (administrators of that agency only), and only for addresses stored on THIS caregiver's record.
create function ogevia_api.get_caregiver_email_status(p_organization_id uuid, p_caregiver_record_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.caregiver_admin_guard(p_organization_id);
  v_contact text; v_signin text; v_c ogevia.email_suppressions%rowtype; v_s ogevia.email_suppressions%rowtype;
begin
  if not exists (select 1 from ogevia.caregiver_records r where r.id = p_caregiver_record_id and r.organization_id = p_organization_id and r.deleted_at is null) then
    raise exception 'Caregiver not found' using errcode = 'OGN04';
  end if;
  select c.contact_email into v_contact from ogevia.caregiver_contacts c where c.caregiver_record_id = p_caregiver_record_id;
  select i.email into v_signin from ogevia.caregiver_invitations i where i.organization_id = p_organization_id and i.caregiver_record_id = p_caregiver_record_id;
  select * into v_c from ogevia.email_suppressions s where v_contact is not null and s.address_hash = ogevia.email_hash(v_contact);
  select * into v_s from ogevia.email_suppressions s where v_signin is not null and s.address_hash = ogevia.email_hash(v_signin);
  return jsonb_build_object(
    'contactEmail', jsonb_build_object('suppressed', v_c.address_hash is not null, 'reason', v_c.reason, 'since', v_c.first_event_at),
    'signinEmail', jsonb_build_object('suppressed', v_s.address_hash is not null, 'reason', v_s.reason, 'since', v_s.first_event_at));
end;
$$;

-- The two claim functions, with the suppression skip added (everything else is unchanged from 0117 and 0128).
create or replace function ogevia_api.system_email_claim(p_limit integer default 20)
returns table (delivery_id uuid, organization_id uuid, to_email text, subject text, body text, link text, attempt integer)
language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare v_d record; v_email text;
begin
  p_limit := greatest(1, least(coalesce(p_limit, 20), 50));
  for v_d in
    select d.id, d.organization_id, d.attempts, d.status, n.title, n.body, n.link, n.recipient_user_id
    from ogevia.notification_deliveries d join ogevia.user_notifications n on n.id = d.notification_id
    where d.channel = 'email' and ((d.status in ('queued', 'retry') and d.next_attempt_at <= now()) or (d.status = 'sending' and d.updated_at < now() - interval '10 minutes'))
    order by d.next_attempt_at, d.id limit p_limit for update of d skip locked
  loop
    select coalesce(c.contact_email, i.email) into v_email
      from ogevia.caregiver_records cr
      left join ogevia.caregiver_contacts c on c.caregiver_record_id = cr.id
      left join lateral (select ci.email from ogevia.caregiver_invitations ci where ci.caregiver_record_id = cr.id order by ci.invited_at desc limit 1) i on true
     where cr.organization_id = v_d.organization_id and cr.linked_user_id = v_d.recipient_user_id and cr.deleted_at is null limit 1;
    if v_email is null then   -- 0117: office staff (managers and the owner) are reached at their staff profile's contact or sign-in email
      select coalesce(nullif(btrim(sp.contact_email), ''), nullif(btrim(sp.login_email), '')) into v_email
        from ogevia.staff_profiles sp where sp.organization_id = v_d.organization_id and sp.user_id = v_d.recipient_user_id and sp.status = 'active' limit 1;
    end if;
    if v_email is null then
      update ogevia.notification_deliveries set status = 'skipped', last_error_code = 'no_email', updated_at = now() where id = v_d.id;
      insert into ogevia.notification_delivery_events (organization_id, delivery_id, event, detail, attempt) values (v_d.organization_id, v_d.id, 'skipped', 'no_email', v_d.attempts);
      continue;
    end if;
    if ogevia.email_is_suppressed(v_email) then   -- 0134: an address that hard-bounced or complained is never mailed again
      update ogevia.notification_deliveries set status = 'skipped', last_error_code = 'suppressed', updated_at = now() where id = v_d.id;
      insert into ogevia.notification_delivery_events (organization_id, delivery_id, event, detail, attempt) values (v_d.organization_id, v_d.id, 'skipped', 'suppressed', v_d.attempts);
      continue;
    end if;
    if v_d.status = 'sending' then
      insert into ogevia.notification_delivery_events (organization_id, delivery_id, event, detail, attempt) values (v_d.organization_id, v_d.id, 'reclaimed', 'stale_claim', v_d.attempts);
    end if;
    update ogevia.notification_deliveries set status = 'sending', attempts = attempts + 1, updated_at = now() where id = v_d.id;
    insert into ogevia.notification_delivery_events (organization_id, delivery_id, event, attempt) values (v_d.organization_id, v_d.id, 'claimed', v_d.attempts + 1);
    delivery_id := v_d.id; organization_id := v_d.organization_id; to_email := v_email; subject := v_d.title; body := v_d.body; link := v_d.link; attempt := v_d.attempts + 1;
    return next;
  end loop;
end;
$$;

create or replace function ogevia_api.system_coverage_digest_claim(p_limit integer default 10)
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
    if ogevia.email_is_suppressed(v_email) then   -- 0134
      update ogevia.coverage_report_deliveries set status = 'skipped', last_error_code = 'suppressed', updated_at = now() where id = v_d.id;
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

revoke all on function ogevia.email_hash(text) from public;
revoke all on function ogevia.email_masked(text) from public;
revoke all on function ogevia.email_is_suppressed(text) from public;
revoke all on function ogevia_api.email_is_suppressed(text) from public;
revoke all on function ogevia_api.system_email_event(text, text, text, text, text[], timestamptz) from public;
revoke all on function ogevia_api.get_caregiver_email_status(uuid, uuid) from public;
grant execute on function ogevia_api.email_is_suppressed(text) to ogevia_app;
grant execute on function ogevia_api.system_email_event(text, text, text, text, text[], timestamptz) to ogevia_app;
grant execute on function ogevia_api.get_caregiver_email_status(uuid, uuid) to ogevia_app;
