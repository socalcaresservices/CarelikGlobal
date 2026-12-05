-- 0138 (PENDING) - Care request Approve and Reject (owner request 2026-12-05). Until now staff could only Offer and Assign; nothing let the agency say "we accept this
-- request" or close one it cannot serve.
-- MODEL: the status column and every existing rule on it are UNCHANGED. A new DECISION sits beside it (null, 'approved' or 'rejected'), so no existing function that reads
--   status needs to change and no enum value is added.
--   APPROVE  = the agency accepts the request and will work on coverage. Allowed only while the status is requested ("New request") or accepted_pending_assignment
--              ("Caregiver available, needs assignment"). It assigns nobody and reserves no authorized time (an Assign still does that, with all its checks).
--   REJECT   = the agency cannot serve it. Same two statuses. A reason (3 to 300 characters) is REQUIRED, stored, and shown to the family exactly as written; the status
--              becomes closed and offers still waiting are cancelled. A rejected request cannot be approved. An approved request can still be rejected.
-- Who: care_requests.manage (Owner, Administrator, Manager, Scheduler). One function, ogevia_api.decide_care_request; repeating the same decision is a no-op.
-- AUDITED: a care_request_events row (before/after) and an audit event for every decision. The family portal functions and the staff list return the decision; the family
-- functions return the reason only for a rejected request. Rollback restores the 0135 functions and drops the columns (decisions recorded since are lost).
-- NOT applied to TEST or production.

alter table ogevia.care_requests
  add column decision text check (decision in ('approved','rejected')),
  add column decided_at timestamptz,
  add column decided_by uuid references ogevia.app_users(id),
  add column decision_reason text check (decision_reason is null or char_length(decision_reason) between 3 and 300),
  add constraint care_request_decision_check check ((decision is null) = (decided_at is null) and (decision is distinct from 'rejected' or decision_reason is not null));

create function ogevia_api.decide_care_request(p_organization_id uuid,p_request_id uuid,p_decision text,p_reason text default null)
returns table(request_id uuid,status ogevia.care_request_status,decision text,decision_reason text,decided_at timestamptz)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare r ogevia.care_requests%rowtype; v_actor uuid; v_reason text:=nullif(btrim(coalesce(p_reason,'')),'');
begin
  if not ogevia.has_permission(p_organization_id,'care_requests.manage') then raise exception 'Forbidden' using errcode='OGA03'; end if;
  v_actor:=ogevia.require_actor();
  if p_decision is null or p_decision not in ('approved','rejected') then raise exception 'Choose Approve or Reject' using errcode='OGV22'; end if;
  select * into r from ogevia.care_requests cr where cr.id=p_request_id and cr.organization_id=p_organization_id for update;
  if r.id is null then raise exception 'Request not found' using errcode='OGN04'; end if;
  if r.decision=p_decision then
    return query select r.id,r.status,r.decision,r.decision_reason,r.decided_at; return;                 -- a repeat or a double tap changes nothing
  end if;
  if r.decision='rejected' or r.status not in ('requested','accepted_pending_assignment') then
    raise exception 'This request can no longer be approved or rejected' using errcode='OGC09';
  end if;
  if p_decision='approved' then
    if r.ends_at<=now() then raise exception 'This request is in the past and cannot be approved' using errcode='OGC09'; end if;
    update ogevia.care_requests set decision='approved',decided_at=now(),decided_by=v_actor,decision_reason=null,updated_at=now() where id=r.id;
  else
    if v_reason is null or char_length(v_reason)<3 then raise exception 'Give the reason; the family will see it' using errcode='OGV22'; end if;
    if char_length(v_reason)>300 then raise exception 'The reason is too long (300 characters at most)' using errcode='OGV22'; end if;
    update ogevia.care_requests set decision='rejected',status='closed',decided_at=now(),decided_by=v_actor,decision_reason=v_reason,updated_at=now() where id=r.id;
    update ogevia.care_request_offers o set status='cancelled',updated_at=now() where o.care_request_id=r.id and o.status in('sent','available');
  end if;
  insert into ogevia.care_request_events(organization_id,care_request_id,event_key,actor_user_id,reason,before_snapshot,after_snapshot)
  values(r.organization_id,r.id,case when p_decision='approved' then 'request_approved' else 'request_rejected' end,v_actor,v_reason,
    jsonb_build_object('status',r.status,'decision',r.decision),jsonb_build_object('status',case when p_decision='rejected' then 'closed' else r.status::text end,'decision',p_decision));
  perform ogevia.write_audit(r.organization_id,'care_request.'||case when p_decision='approved' then 'approved' else 'rejected' end,'care_requests',r.id,
    jsonb_build_object('status',r.status,'decision',r.decision),jsonb_build_object('status',case when p_decision='rejected' then 'closed' else r.status::text end,'decision',p_decision),v_reason);
  insert into ogevia.care_notifications(organization_id,care_request_id,recipient_type,event_key)
  values(r.organization_id,r.id,'client_portal',case when p_decision='approved' then 'request_approved' else 'request_rejected' end);
  return query select c.id,c.status,c.decision,c.decision_reason,c.decided_at from ogevia.care_requests c where c.id=r.id;
end;$$;

-- Family view: the decision, and the reason only when the request was rejected. Return types change, so the functions are dropped and recreated.
drop function ogevia_api.public_list_care_requests(text);
create function ogevia_api.public_list_care_requests(p_token_hash text)
returns table(request_id uuid,status ogevia.care_request_status,service_code text,service_name text,starts_at timestamptz,ends_at timestamptz,short_notice boolean,caregiver_name text,decision text,decision_reason text)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_portal ogevia.client_care_portals%rowtype;
begin
  v_portal := ogevia.care_portal_by_token(p_token_hash);
  if v_portal.id is null then raise exception 'This link is not valid or is no longer active' using errcode='OGN04'; end if;
  return query
    select r.id,r.status,s.code,s.name,r.starts_at,r.ends_at,r.short_notice,
      case when r.status='assigned' then coalesce(cr.preferred_name,cr.first_name) else null end,
      r.decision,case when r.decision='rejected' then r.decision_reason else null end
    from ogevia.care_requests r
    join ogevia.services s on s.id=r.service_id
    left join ogevia.caregiver_records cr on cr.id=r.assigned_caregiver_record_id
    where r.client_id=v_portal.client_id and r.organization_id=v_portal.organization_id and r.ends_at>now()-interval '90 days'
    order by r.starts_at desc
    limit 50;
end;$$;

drop function ogevia_api.public_get_care_request(text,uuid);
create function ogevia_api.public_get_care_request(p_token_hash text,p_request_id uuid)
returns table(request_id uuid,status ogevia.care_request_status,service_code text,service_name text,starts_at timestamptz,ends_at timestamptz,caregiver_name text,decision text,decision_reason text)
language sql security definer set search_path = ogevia, pg_temp as $$
  select r.id,r.status,s.code,s.name,r.starts_at,r.ends_at,
    case when r.status='assigned' then coalesce(cr.preferred_name,cr.first_name) else null end,
    r.decision,case when r.decision='rejected' then r.decision_reason else null end
  from ogevia.care_portal_by_token(p_token_hash) p join ogevia.care_requests r on r.client_id=p.client_id and r.organization_id=p.organization_id
  join ogevia.services s on s.id=r.service_id
  left join ogevia.caregiver_records cr on cr.id=r.assigned_caregiver_record_id
  where p.id is not null and r.id=p_request_id;
$$;

-- Staff list: the decision, who decided is not exposed here (it is in the audit trail).
drop function ogevia_api.list_care_requests(uuid,ogevia.care_request_status);
create function ogevia_api.list_care_requests(p_organization_id uuid,p_status ogevia.care_request_status default null)
returns table(request_id uuid,client_code text,service_id uuid,service_code text,service_name text,starts_at timestamptz,ends_at timestamptz,requested_minutes integer,status ogevia.care_request_status,short_notice boolean,available_count bigint,awaiting_count bigint,assigned_caregiver_name text,office_review_flag text,decision text,decision_reason text,decided_at timestamptz)
language sql stable security definer set search_path = ogevia, pg_temp as $$
  select r.id,c.client_code,s.id,s.code,s.name,r.starts_at,r.ends_at,r.requested_minutes,r.status,r.short_notice,
    count(o.id) filter(where o.status='available'),count(o.id) filter(where o.status='sent'),coalesce(cr.preferred_name,cr.first_name),r.office_review_flag,
    r.decision,r.decision_reason,r.decided_at
  from ogevia.care_requests r join ogevia.clients c on c.id=r.client_id join ogevia.services s on s.id=r.service_id
  left join ogevia.care_request_offers o on o.care_request_id=r.id
  left join ogevia.caregiver_records cr on cr.id=r.assigned_caregiver_record_id
  where r.organization_id=p_organization_id and ogevia.has_permission(p_organization_id,'care_requests.read') and (p_status is null or r.status=p_status)
  group by r.id,c.client_code,s.id,s.code,s.name,cr.preferred_name,cr.first_name,r.office_review_flag order by r.starts_at;
$$;

revoke all on function ogevia_api.decide_care_request(uuid,uuid,text,text) from public;
revoke all on function ogevia_api.public_list_care_requests(text) from public;
revoke all on function ogevia_api.public_get_care_request(text,uuid) from public;
revoke all on function ogevia_api.list_care_requests(uuid,ogevia.care_request_status) from public;
grant execute on function ogevia_api.decide_care_request(uuid,uuid,text,text) to ogevia_app;
grant execute on function ogevia_api.public_list_care_requests(text) to ogevia_app;
grant execute on function ogevia_api.public_get_care_request(text,uuid) to ogevia_app;
grant execute on function ogevia_api.list_care_requests(uuid,ogevia.care_request_status) to ogevia_app;
