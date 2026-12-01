-- READ-ONLY evidence for the Release 2 TEST acceptance steps. Writes nothing (read-only transaction). Codes, statuses, counts, times and masked addresses only:
-- no name, no full email address, no phone number, no street address and no client record is printed.
--   bash TEST_DB_SESSION.sh psql -X -A -F ' | ' -v org=<agency uuid> -v area=<area> -f TEST_ACCEPTANCE_EVIDENCE.sql
-- areas: state | availability | readiness | override | series | signin | alerts | nfc | shiftlength | all
--   state         what is switched on in the database (run it first)
--   availability  rows 43 to 48: the pending count, each request, one notification per reviewer, read and archived states, no duplicates
--   readiness     row 49: whether readiness checks are active, who turned them on and why
--   override      rows 50 to 55: the one-shift availability overrides (who authorized, why, for which caregiver and hours, how many times used) and the audit trail
--   series        rows 59 to 60: repeating-shift dates that needed a decision, and what was decided for each
--   signin        rows 29 to 38: invitations, pending sign-in email changes, and the contact email on file (masked)
--   alerts        the latest open-shift alerts and what happened to each email
--   nfc           the latest taps and clock-ins, open visit exceptions and the latest visits
--   shiftlength   0133: are the guards installed, the confirmed long shifts (audit), and every shift over 12 hours with its length
-- @@
begin read only;
-- @@
select 'state' as sec, 'readiness checks' as item,
       case when s.enforcement_active_from is null then 'OFF (warnings only)' else 'ACTIVE since ' || (s.enforcement_active_from at time zone 'America/Los_Angeles')::text end as value
  from ogevia.organizations o left join ogevia.organization_readiness_settings s on s.organization_id = o.id where o.id = :'org'::uuid and :'area' in ('state', 'all');
-- @@
select 'state' as sec, f.item, case when exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ogevia_api' and p.proname = f.fn
                                                    and (f.nargs is null or p.pronargs = f.nargs)) then 'present' else 'MISSING' end as value
  from (values ('0128 coverage readiness', 'list_coverage_readiness', null::int), ('0130 availability attention', 'get_availability_attention', null::int),
               ('0131 series date decisions', 'list_series_date_decisions', null::int), ('0132 dashboard hours by location (location overload)', 'get_utilisation_overview', 4)) as f(item, fn, nargs)
 where :'area' in ('state', 'all');
-- @@
select 'availability' as sec, 'pending requests' as item, count(*)::text as value from ogevia.availability_requests r where r.organization_id = :'org'::uuid and r.status = 'pending' having :'area' in ('availability', 'all');
-- @@
select 'availability' as sec, left(r.id::text, 8) as request, cr.caregiver_code, r.status::text as status, r.source, (r.requested_at at time zone 'America/Los_Angeles') as requested_la, (r.reviewed_at at time zone 'America/Los_Angeles') as reviewed_la
  from ogevia.availability_requests r left join ogevia.caregiver_records cr on cr.id = r.caregiver_record_id
 where r.organization_id = :'org'::uuid and :'area' in ('availability', 'all') order by r.requested_at desc limit 8;
-- @@
select 'availability' as sec, 'notifications per reviewer' as item, coalesce(m.role::text, 'unknown') as reviewer_role, left(n.recipient_user_id::text, 8) as reviewer, count(*) as total,
       count(*) filter (where n.read_at is null and n.archived_at is null) as unread, count(*) filter (where n.read_at is not null) as read, count(*) filter (where n.archived_at is not null) as archived
  from ogevia.user_notifications n
  left join ogevia.organization_memberships m on m.organization_id = n.organization_id and m.user_id = n.recipient_user_id
 where n.organization_id = :'org'::uuid and n.category = 'availability_request' and :'area' in ('availability', 'all') group by 3, 4 order by 3, 4;
-- @@
select 'availability' as sec, 'duplicate notifications (expect 0 rows)' as item, left(n.recipient_user_id::text, 8) as reviewer, n.dedupe_key, count(*) as copies
  from ogevia.user_notifications n where n.organization_id = :'org'::uuid and n.category = 'availability_request' and :'area' in ('availability', 'all')
 group by n.recipient_user_id, n.dedupe_key having count(*) > 1;
-- @@
select 'readiness' as sec, e.setting, e.old_value, e.new_value, e.reason, (e.changed_at at time zone 'America/Los_Angeles') as changed_la
  from ogevia.readiness_setting_events e where e.organization_id = :'org'::uuid and :'area' in ('readiness', 'all') order by e.changed_at desc limit 5;
-- @@
select 'override' as sec, left(o.id::text, 8) as override_id, cr.caregiver_code, (o.range_start at time zone 'America/Los_Angeles') as from_la, (o.range_end at time zone 'America/Los_Angeles') as to_la, o.reason,
       coalesce(m.role::text, 'unknown') as authorized_by_role, o.used_count, (o.created_at at time zone 'America/Los_Angeles') as created_la, (o.expires_at at time zone 'America/Los_Angeles') as expires_la
  from ogevia.availability_overrides o
  left join ogevia.caregiver_records cr on cr.id = o.caregiver_record_id
  left join ogevia.organization_memberships m on m.organization_id = o.organization_id and m.user_id = o.authorised_by
 where o.organization_id = :'org'::uuid and :'area' in ('override', 'all') order by o.created_at desc limit 8;
-- @@
select 'override' as sec, 'audit' as item, a.action, a.entity_type, a.reason, (a.occurred_at at time zone 'America/Los_Angeles') as at_la
  from ogevia.audit_events a where a.organization_id = :'org'::uuid and a.action ~* 'override' and :'area' in ('override', 'all') order by a.occurred_at desc limit 8;
-- @@
select 'series' as sec, 'needed a decision' as item, left(k.series_id::text, 8) as series, k.local_date, k.reason as why, round(k.minutes / 60.0, 2) as hours,
       coalesce(d.decision, 'NOT DECIDED YET') as decision, d.reason as decision_reason, coalesce(m.role::text, '') as decided_by_role, left(d.shift_id::text, 8) as shift
  from ogevia.shift_series_skipped_dates k
  left join ogevia.shift_series_date_decisions d on d.series_id = k.series_id and d.local_date = k.local_date
  left join ogevia.organization_memberships m on m.organization_id = d.organization_id and m.user_id = d.decided_by
 where k.organization_id = :'org'::uuid and :'area' in ('series', 'all') order by k.recorded_at desc, k.local_date limit 12;
-- @@
select 'signin' as sec, 'invitation' as item, cr.caregiver_code, regexp_replace(i.email, '^(.).*@(.).*(\..*)$', '\1***@\2***\3') as invited_email, i.existing_account, i.send_count,
       (i.first_signed_in_at is not null) as signed_in, (i.last_sent_at at time zone 'America/Los_Angeles') as last_sent_la
  from ogevia.caregiver_invitations i join ogevia.caregiver_records cr on cr.id = i.caregiver_record_id
 where i.organization_id = :'org'::uuid and :'area' in ('signin', 'all') order by i.last_sent_at desc limit 8;
-- @@
select 'signin' as sec, 'sign-in email change' as item, cr.caregiver_code, regexp_replace(c.new_email, '^(.).*@(.).*(\..*)$', '\1***@\2***\3') as new_email,
       case when c.used_at is not null then 'CONFIRMED' when c.cancelled_at is not null then 'cancelled' when c.expires_at < now() then 'expired' else 'WAITING for the caregiver' end as state,
       (c.requested_at at time zone 'America/Los_Angeles') as requested_la, (c.used_at at time zone 'America/Los_Angeles') as confirmed_la
  from ogevia.signin_email_changes c join ogevia.caregiver_records cr on cr.id = c.caregiver_record_id
 where c.organization_id = :'org'::uuid and :'area' in ('signin', 'all') order by c.requested_at desc limit 8;
-- @@
select 'signin' as sec, 'contact email on file' as item, cr.caregiver_code, regexp_replace(coalesce(ct.contact_email, ''), '^(.).*@(.).*(\..*)$', '\1***@\2***\3') as contact_email, (cr.linked_user_id is not null) as has_app_sign_in
  from ogevia.caregiver_records cr left join ogevia.caregiver_contacts ct on ct.caregiver_record_id = cr.id
 where cr.organization_id = :'org'::uuid and cr.deleted_at is null and :'area' in ('signin', 'all') order by cr.caregiver_code limit 12;
-- @@
select 'alerts' as sec, (n.created_at at time zone 'America/Los_Angeles') as created_la, left(n.title, 40) as title, cr.caregiver_code, d.status as email_status, d.attempts, d.last_error_code, (d.sent_at at time zone 'America/Los_Angeles') as sent_la,
       regexp_replace(coalesce(ct.contact_email, ''), '^(.).*@(.).*(\..*)$', '\1***@\2***\3') as masked_email, (d.provider_message_id is not null) as provider_accepted
  from ogevia.user_notifications n
  left join ogevia.caregiver_records cr on cr.linked_user_id = n.recipient_user_id and cr.organization_id = n.organization_id and cr.deleted_at is null
  left join ogevia.caregiver_contacts ct on ct.caregiver_record_id = cr.id
  left join ogevia.notification_deliveries d on d.notification_id = n.id and d.channel = 'email'
 where n.organization_id = :'org'::uuid and n.category = 'cover_shift' and :'area' in ('alerts', 'all') order by n.created_at desc limit 8;
-- @@
select 'nfc' as sec, 'tap' as item, p.source, p.intent, p.outcome, p.reason, p.location_result, cr.caregiver_code, (p.recorded_at at time zone 'America/Los_Angeles') as at_la
  from ogevia.visit_punches p left join ogevia.caregiver_records cr on cr.linked_user_id = p.caregiver_user_id and cr.organization_id = p.organization_id
 where p.organization_id = :'org'::uuid and :'area' in ('nfc', 'all') order by p.recorded_at desc limit 10;
-- @@
select 'nfc' as sec, 'open exception' as item, e.kind, e.status, (e.opened_at at time zone 'America/Los_Angeles') as opened_la
  from ogevia.visit_exceptions e where e.organization_id = :'org'::uuid and e.status in ('open', 'in_review') and :'area' in ('nfc', 'all') order by e.opened_at desc limit 8;
-- @@
select 'nfc' as sec, 'visit' as item, left(v.id::text, 8) as visit, v.status::text as status, (v.time_in at time zone 'America/Los_Angeles') as in_la, (v.time_out at time zone 'America/Los_Angeles') as out_la,
       v.worked_minutes, (v.signed_at is not null) as signed
  from ogevia.service_visits v where v.organization_id = :'org'::uuid and :'area' in ('nfc', 'all') order by coalesce(v.time_in, v.created_at) desc limit 8;
-- @@
select 'shiftlength' as sec, 'guards installed (expect 2)' as item, count(*)::text as value from pg_trigger t where t.tgname in ('shifts_length_guard', 'shift_series_length_guard') having :'area' in ('shiftlength', 'all');
-- @@
select 'shiftlength' as sec, 'confirmed long shift (audit)' as item, a.action, left(a.entity_id::text, 8) as entity, (a.after_state ->> 'minutes')::int as minutes, coalesce(m.role::text, 'unknown') as confirmed_by_role,
       (a.occurred_at at time zone 'America/Los_Angeles') as at_la
  from ogevia.audit_events a
  left join ogevia.organization_memberships m on m.organization_id = a.organization_id and m.user_id = a.actor_user_id
 where a.organization_id = :'org'::uuid and a.action in ('shift.long_confirmed', 'shift_series.long_confirmed') and :'area' in ('shiftlength', 'all') order by a.occurred_at desc limit 10;
-- @@
select 'shiftlength' as sec, 'shift over 12 hours' as item, left(sh.id::text, 8) as shift, round(extract(epoch from (sh.ends_at - sh.starts_at)) / 3600, 2) as hours, (sh.starts_at at time zone 'America/Los_Angeles') as starts_la,
       exists (select 1 from ogevia.audit_events a where a.entity_id = sh.id and a.action = 'shift.long_confirmed') as confirmed_in_audit
  from ogevia.shifts sh where sh.organization_id = :'org'::uuid and sh.ends_at - sh.starts_at > interval '12 hours' and :'area' in ('shiftlength', 'all') order by sh.starts_at desc limit 12;
-- @@
rollback;
