-- 0169: Records history shows WHO put each record away (an "archived by" / "changed by" name next to the reason), as requested by the owner on 2026-12-26.
-- Changes one function only: ogevia_api.list_records_history gains an 'archivedBy' text (the staff member's display name) on each record. No table, column, permission or grant changes.
--   shifts: shifts.archived_by (null for a cancelled shift that was never archived: no actor is stored for a cancellation, and none is invented)
--   authorizations / clients: the actor of the newest 'authorization.voided' / 'client.status_changed' audit event for that record
--   caregivers: caregiver_records.employment_changed_by    exceptions: visit_exceptions.reviewer_user_id
-- Same signature and security as 0167, so the existing grants stay in place and the older web build ignores the new key.
create or replace function ogevia_api.list_records_history(p_organization_id uuid, p_kind text, p_from date, p_to date, p_client_id uuid default null, p_caregiver_record_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = ogevia, pg_temp
as $$
declare v_tz text; v_out jsonb;
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if p_kind not in ('shifts', 'authorizations', 'clients', 'caregivers', 'exceptions') then raise exception 'Choose what to show' using errcode = 'OGV22'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'Choose a date range of up to a year' using errcode = 'OGV22'; end if;
  select o.timezone into v_tz from ogevia.organizations o where o.id = p_organization_id;
  if p_kind = 'shifts' then
    if not (ogevia.has_permission(p_organization_id, 'shifts.manage') or ogevia.has_permission(p_organization_id, 'visits.manage')) then raise exception 'You do not have permission to see this' using errcode = 'OGA03'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'kind', 'shift', 'date', (s.starts_at at time zone v_tz)::date, 'status', case when s.archived_at is not null then 'archived' else s.status::text end,
             'clientCode', c.client_code, 'serviceName', sv.name, 'caregiverName', case when cr.id is not null then coalesce(cr.preferred_name, cr.first_name) || ' ' || cr.last_name end,
             'reason', coalesce(s.archive_reason, s.cancel_reason), 'archivedAt', s.archived_at, 'archivedBy', (select u.display_name from ogevia.app_users u where u.id = s.archived_by), 'restorable', s.archived_at is not null) order by s.starts_at desc), '[]'::jsonb) into v_out
    from ogevia.shifts s join ogevia.clients c on c.id = s.client_id left join ogevia.services sv on sv.id = s.service_id
    left join ogevia.caregiver_records cr on cr.organization_id = s.organization_id and cr.deleted_at is null and (cr.id = s.caregiver_record_id or (s.caregiver_record_id is null and cr.linked_user_id = s.caregiver_user_id))
    where s.organization_id = p_organization_id and (s.status in ('cancelled', 'no_show') or s.archived_at is not null)
      and (s.starts_at at time zone v_tz)::date between p_from and p_to
      and (p_client_id is null or s.client_id = p_client_id) and (p_caregiver_record_id is null or cr.id = p_caregiver_record_id);
  elsif p_kind = 'authorizations' then
    if not ogevia.has_permission(p_organization_id, 'authorizations.read') then raise exception 'You do not have permission to see this' using errcode = 'OGA03'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'kind', 'authorization', 'date', a.period_start, 'status', 'voided', 'clientCode', c.client_code, 'serviceName', sv.name,
             'reason', (select l.reason from ogevia.audit_events l where l.organization_id = a.organization_id and l.entity_id = a.id and l.action = 'authorization.voided' order by l.occurred_at desc limit 1),
             'archivedAt', a.deleted_at, 'archivedBy', (select u.display_name from ogevia.audit_events l join ogevia.app_users u on u.id = l.actor_user_id where l.organization_id = a.organization_id and l.entity_id = a.id and l.action = 'authorization.voided' order by l.occurred_at desc limit 1), 'restorable', true) order by a.deleted_at desc), '[]'::jsonb) into v_out
    from ogevia.client_authorizations a join ogevia.clients c on c.id = a.client_id left join ogevia.services sv on sv.id = a.service_id
    where a.organization_id = p_organization_id and a.deleted_at is not null and a.is_current and a.period_start <= p_to and a.period_end >= p_from and (p_client_id is null or a.client_id = p_client_id);
  elsif p_kind = 'clients' then
    if not ogevia.has_permission(p_organization_id, 'clients.manage') then raise exception 'You do not have permission to see this' using errcode = 'OGA03'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', 'client', 'date', (c.updated_at at time zone v_tz)::date, 'status', c.status::text, 'clientCode', c.client_code,
             'reason', (select l.reason from ogevia.audit_events l where l.organization_id = c.organization_id and l.entity_id = c.id and l.action = 'client.status_changed' order by l.occurred_at desc limit 1),
             'archivedBy', (select u.display_name from ogevia.audit_events l join ogevia.app_users u on u.id = l.actor_user_id where l.organization_id = c.organization_id and l.entity_id = c.id and l.action = 'client.status_changed' order by l.occurred_at desc limit 1), 'restorable', true) order by c.updated_at desc), '[]'::jsonb) into v_out
    from ogevia.clients c where c.organization_id = p_organization_id and c.deleted_at is null and c.status <> 'active' and (c.updated_at at time zone v_tz)::date between p_from and p_to and (p_client_id is null or c.id = p_client_id);
  elsif p_kind = 'caregivers' then
    if not ogevia.has_permission(p_organization_id, 'caregivers.manage') then raise exception 'You do not have permission to see this' using errcode = 'OGA03'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'kind', 'caregiver', 'date', coalesce(r.separation_effective_date, (r.employment_changed_at at time zone v_tz)::date), 'status', r.employment_status,
             'caregiverName', coalesce(r.preferred_name, r.first_name) || ' ' || r.last_name, 'reason', r.employment_reason, 'archivedBy', (select u.display_name from ogevia.app_users u where u.id = r.employment_changed_by), 'restorable', true) order by r.employment_changed_at desc nulls last), '[]'::jsonb) into v_out
    from ogevia.caregiver_records r where r.organization_id = p_organization_id and r.deleted_at is null and r.employment_status <> 'active'
      and coalesce(r.separation_effective_date, (r.employment_changed_at at time zone v_tz)::date, p_from) between p_from and p_to and (p_caregiver_record_id is null or r.id = p_caregiver_record_id);
  else
    if not ogevia.has_permission(p_organization_id, 'visits.manage') then raise exception 'You do not have permission to see this' using errcode = 'OGA03'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'kind', 'exception', 'date', (e.opened_at at time zone v_tz)::date, 'status', case when e.resolution_code = 'not_applicable' then 'not_applicable' else e.status::text end,
             'exceptionKind', e.kind, 'reason', e.resolution, 'archivedBy', (select u.display_name from ogevia.app_users u where u.id = e.reviewer_user_id), 'restorable', false) order by e.opened_at desc), '[]'::jsonb) into v_out
    from ogevia.visit_exceptions e where e.organization_id = p_organization_id and e.status in ('resolved', 'dismissed') and (e.opened_at at time zone v_tz)::date between p_from and p_to;
  end if;
  return jsonb_build_object('records', v_out);
end;
$$;
