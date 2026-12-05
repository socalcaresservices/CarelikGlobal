-- Rollback 0138: restore the 0135 family and staff list functions and remove Approve/Reject. Decisions recorded since 0138 are lost (the audit trail keeps the events).
drop function ogevia_api.decide_care_request(uuid,uuid,text,text);
drop function ogevia_api.public_list_care_requests(text);
drop function ogevia_api.public_get_care_request(text,uuid);
drop function ogevia_api.list_care_requests(uuid,ogevia.care_request_status);

create function ogevia_api.public_list_care_requests(p_token_hash text)
returns table(request_id uuid,status ogevia.care_request_status,service_code text,service_name text,starts_at timestamptz,ends_at timestamptz,short_notice boolean,caregiver_name text)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_portal ogevia.client_care_portals%rowtype;
begin
  v_portal := ogevia.care_portal_by_token(p_token_hash);
  if v_portal.id is null then raise exception 'This link is not valid or is no longer active' using errcode='OGN04'; end if;
  return query
    select r.id,r.status,s.code,s.name,r.starts_at,r.ends_at,r.short_notice,
      case when r.status='assigned' then coalesce(cr.preferred_name,cr.first_name) else null end
    from ogevia.care_requests r
    join ogevia.services s on s.id=r.service_id
    left join ogevia.caregiver_records cr on cr.id=r.assigned_caregiver_record_id
    where r.client_id=v_portal.client_id and r.organization_id=v_portal.organization_id and r.ends_at>now()-interval '90 days'
    order by r.starts_at desc
    limit 50;
end;$$;

create function ogevia_api.public_get_care_request(p_token_hash text,p_request_id uuid)
returns table(request_id uuid,status ogevia.care_request_status,service_code text,service_name text,starts_at timestamptz,ends_at timestamptz,caregiver_name text)
language sql security definer set search_path = ogevia, pg_temp as $$
  select r.id,r.status,s.code,s.name,r.starts_at,r.ends_at,
    case when r.status='assigned' then coalesce(cr.preferred_name,cr.first_name) else null end
  from ogevia.care_portal_by_token(p_token_hash) p join ogevia.care_requests r on r.client_id=p.client_id and r.organization_id=p.organization_id
  join ogevia.services s on s.id=r.service_id
  left join ogevia.caregiver_records cr on cr.id=r.assigned_caregiver_record_id
  where p.id is not null and r.id=p_request_id;
$$;

create function ogevia_api.list_care_requests(p_organization_id uuid,p_status ogevia.care_request_status default null)
returns table(request_id uuid,client_code text,service_id uuid,service_code text,service_name text,starts_at timestamptz,ends_at timestamptz,requested_minutes integer,status ogevia.care_request_status,short_notice boolean,available_count bigint,awaiting_count bigint,assigned_caregiver_name text,office_review_flag text)
language sql stable security definer set search_path = ogevia, pg_temp as $$
  select r.id,c.client_code,s.id,s.code,s.name,r.starts_at,r.ends_at,r.requested_minutes,r.status,r.short_notice,
    count(o.id) filter(where o.status='available'),count(o.id) filter(where o.status='sent'),coalesce(cr.preferred_name,cr.first_name),r.office_review_flag
  from ogevia.care_requests r join ogevia.clients c on c.id=r.client_id join ogevia.services s on s.id=r.service_id
  left join ogevia.care_request_offers o on o.care_request_id=r.id
  left join ogevia.caregiver_records cr on cr.id=r.assigned_caregiver_record_id
  where r.organization_id=p_organization_id and ogevia.has_permission(p_organization_id,'care_requests.read') and (p_status is null or r.status=p_status)
  group by r.id,c.client_code,s.id,s.code,s.name,cr.preferred_name,cr.first_name,r.office_review_flag order by r.starts_at;
$$;

revoke all on function ogevia_api.public_list_care_requests(text) from public;
revoke all on function ogevia_api.public_get_care_request(text,uuid) from public;
revoke all on function ogevia_api.list_care_requests(uuid,ogevia.care_request_status) from public;
grant execute on function ogevia_api.public_list_care_requests(text) to ogevia_app;
grant execute on function ogevia_api.public_get_care_request(text,uuid) to ogevia_app;
grant execute on function ogevia_api.list_care_requests(uuid,ogevia.care_request_status) to ogevia_app;

alter table ogevia.care_requests drop constraint care_request_decision_check, drop column decision, drop column decided_at, drop column decided_by, drop column decision_reason;
