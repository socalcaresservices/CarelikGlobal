-- 0151: a caregiver can see what happened to her own recent pickup requests.
-- Before this, a declined request simply disappeared from her list and she was never told. This is a READ-ONLY function: it returns only the caller's OWN requests
-- decided in the last 14 days (confirmed, declined, superseded because another caregiver was chosen), with the shift time and service name. It does NOT return the office's
-- decision reason (what the office writes about a person is not shown to her until the owner decides that), the client, the address, or anyone else's request.
-- No table or existing function is changed. Rollback drops the function.
create function ogevia_api.list_my_pickup_decisions(p_organization_id uuid)
returns table (shift_id uuid, status text, decided_at timestamptz, starts_at timestamptz, ends_at timestamptz, service_name text)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor();
begin
  if not ogevia.is_active_member(p_organization_id) or not ogevia.is_active_caregiver(p_organization_id) then
    raise exception 'Only an active caregiver can see her pickup requests' using errcode = 'OGA03';
  end if;
  return query
    select r.shift_id, r.status, r.decided_at, s.starts_at, s.ends_at, sv.name
    from ogevia.shift_pickup_requests r
    join ogevia.caregiver_records cr on cr.id = r.caregiver_record_id and cr.organization_id = r.organization_id
    join ogevia.shifts s on s.id = r.shift_id
    left join ogevia.services sv on sv.id = s.service_id
    where r.organization_id = p_organization_id and cr.linked_user_id = v_actor
      and r.status in ('confirmed', 'declined', 'superseded') and r.decided_at > now() - interval '14 days'
    order by r.decided_at desc
    limit 20;
end;
$$;
revoke all on function ogevia_api.list_my_pickup_decisions(uuid) from public;
grant execute on function ogevia_api.list_my_pickup_decisions(uuid) to ogevia_app;
