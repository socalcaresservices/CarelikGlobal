-- ROLLBACK 0134 | CLASS: DATA-LOSS (the suppression list and the email event log are dropped; BACKUP REQUIRED if production has recorded events)
-- Restores system_email_claim (0117) and system_coverage_digest_claim (0128) as they were, then drops what 0134 created, children first. Deliveries already marked failed by a bounce stay failed.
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
    update ogevia.coverage_report_deliveries set status = 'sending', attempts = attempts + 1, updated_at = now() where id = v_d.id;
    delivery_id := v_d.id; organization_id := v_d.organization_id; to_email := v_email; report_date := v_d.report_date;
    blocking_count := v_d.blocking_count; warning_count := v_d.warning_count; shifts_affected := v_d.shifts_affected; rows := v_d.rows;
    agency_name := (select o.display_name::text from ogevia.organizations o where o.id = v_d.organization_id);
    return next;
  end loop;
end;
$$;

drop function if exists ogevia_api.get_caregiver_email_status(uuid, uuid);
drop function if exists ogevia_api.system_email_event(text, text, text, text, text[], timestamptz);
drop function if exists ogevia_api.email_is_suppressed(text);
drop function if exists ogevia.email_is_suppressed(text);
drop table if exists ogevia.email_events;
drop table if exists ogevia.email_suppressions;
drop function if exists ogevia.email_masked(text);
drop function if exists ogevia.email_hash(text);
