-- Rollback of 0145: restores the 0089 body of list_missing_scheduled_visits and drops the new functions. Nothing stored by 0145 exists (it adds no table).
create or replace function ogevia_api.list_missing_scheduled_visits(
  p_organization_id uuid, p_from date, p_to date,
  p_client_id uuid default null, p_service_id uuid default null, p_caregiver_user_id uuid default null
)
returns table (shift_id uuid, client_id uuid, client_code text, service_name text,
  caregiver_name text, starts_at timestamptz, ends_at timestamptz, can_record boolean)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'visits.read') then raise exception 'Visit report access required' using errcode = 'OGA03'; end if;
  if p_from is not null and p_to is not null and p_to < p_from then raise exception 'Choose a valid date range' using errcode = 'OGV22'; end if;
  return query select s.id, s.client_id, c.client_code, sv.name,
    coalesce(nullif(btrim(concat_ws(' ', cr.first_name, cr.last_name)), ''), u.display_name, 'Unassigned'),
    s.starts_at, s.ends_at, s.service_id is not null and (s.caregiver_record_id is not null or s.caregiver_user_id is not null)
  from ogevia.shifts s join ogevia.clients c on c.id = s.client_id
  left join ogevia.services sv on sv.id = s.service_id
  left join ogevia.caregiver_records cr on cr.id = s.caregiver_record_id
  left join ogevia.app_users u on u.id = s.caregiver_user_id
  where s.organization_id = p_organization_id and s.ends_at < now() and s.status <> 'cancelled'
    and (p_from is null or ogevia.organization_local_date(p_organization_id, s.starts_at) >= p_from)
    and (p_to is null or ogevia.organization_local_date(p_organization_id, s.starts_at) <= p_to)
    and (p_client_id is null or s.client_id = p_client_id)
    and (p_service_id is null or s.service_id = p_service_id)
    and (p_caregiver_user_id is null or s.caregiver_user_id = p_caregiver_user_id)
    and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected'))
    and not exists (select 1 from ogevia.shift_reconciliations r where r.shift_id = s.id and r.outcome = 'no_service_delivered')
    and not exists (select 1 from ogevia.service_visits v join ogevia.audit_events e on e.entity_id=v.id
      where v.scheduled_shift_id=s.id and e.action='service_visit.voided' and e.after_state->>'service_delivered'='false')
  order by s.starts_at, s.id;
end;
$$;
revoke all on function ogevia_api.list_missing_scheduled_visits(uuid,date,date,uuid,uuid,uuid) from public;
grant execute on function ogevia_api.list_missing_scheduled_visits(uuid,date,date,uuid,uuid,uuid) to ogevia_app;
drop function ogevia_api.list_service_delivery(uuid, date, date, uuid, uuid, uuid, text, boolean);
drop function ogevia.service_delivery_rows(uuid, date, date);
