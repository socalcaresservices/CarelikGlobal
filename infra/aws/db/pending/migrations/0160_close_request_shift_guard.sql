-- 0160 (PENDING) - Close request safety fix (found by the independent read of PR #160, 2026-12-23). 0159 allowed Close from Coverage needed. A request reaches Coverage needed
-- when its assigned caregiver calls out (public_cancel_assigned_offer): it then KEEPS assigned_shift_id and its live authorization reservation. Closing it would have left a scheduled
-- shift and reserved authorized time attached to a closed request. Close is now refused (OGC09) whenever the request has a shift. A Coverage needed request that never had a shift,
-- and every other allowed status, closes exactly as in 0159. Same function and signature; no data change. Needs 0159.
-- Rollback restores the 0159 function. NOT applied to TEST or production.

create or replace function ogevia_api.decide_care_request(p_organization_id uuid,p_request_id uuid,p_decision text,p_reason text default null)
returns table(request_id uuid,status ogevia.care_request_status,decision text,decision_reason text,decided_at timestamptz)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare r ogevia.care_requests%rowtype; v_actor uuid; v_reason text:=nullif(btrim(coalesce(p_reason,'')),'');
begin
  if not ogevia.has_permission(p_organization_id,'care_requests.manage') then raise exception 'Forbidden' using errcode='OGA03'; end if;
  v_actor:=ogevia.require_actor();
  if p_decision is null or p_decision not in ('approved','rejected','closed') then raise exception 'Choose Approve, Reject or Close' using errcode='OGV22'; end if;
  select * into r from ogevia.care_requests cr where cr.id=p_request_id and cr.organization_id=p_organization_id for update;
  if r.id is null then raise exception 'Request not found' using errcode='OGN04'; end if;
  if r.decision=p_decision then
    return query select r.id,r.status,r.decision,r.decision_reason,r.decided_at; return;                 -- a repeat or a double tap changes nothing
  end if;
  if p_decision='closed' then
    if r.decision='rejected' or r.status not in ('requested','offering','accepted_pending_assignment','coverage_needed') then
      raise exception 'This request can no longer be closed' using errcode='OGC09';
    end if;
    -- 0160: a request whose caregiver called out is Coverage needed but STILL owns its shift and reserved authorized time. Closing it would orphan both, so it is refused here;
    -- the shift is cancelled or reassigned through the existing coverage and shift flow.
    if r.assigned_shift_id is not null then
      raise exception 'This request still has a shift. Find coverage or cancel the shift first; it cannot be closed here' using errcode='OGC09';
    end if;
  elsif r.decision in ('rejected','closed') or r.status not in ('requested','accepted_pending_assignment') then
    raise exception 'This request can no longer be approved or rejected' using errcode='OGC09';
  end if;
  if p_decision='approved' then
    if r.ends_at<=now() then raise exception 'This request is in the past and cannot be approved' using errcode='OGC09'; end if;
    update ogevia.care_requests set decision='approved',decided_at=now(),decided_by=v_actor,decision_reason=null,updated_at=now() where id=r.id;
  else
    if v_reason is null or char_length(v_reason)<3 then
      if p_decision='closed' then raise exception 'Give the reason for closing this request' using errcode='OGV22'; end if;
      raise exception 'Give the reason; the family will see it' using errcode='OGV22';
    end if;
    if char_length(v_reason)>300 then raise exception 'The reason is too long (300 characters at most)' using errcode='OGV22'; end if;
    update ogevia.care_requests set decision=p_decision,status='closed',decided_at=now(),decided_by=v_actor,decision_reason=v_reason,updated_at=now() where id=r.id;
    update ogevia.care_request_offers o set status='cancelled',updated_at=now() where o.care_request_id=r.id and o.status in('sent','available');
  end if;
  insert into ogevia.care_request_events(organization_id,care_request_id,event_key,actor_user_id,reason,before_snapshot,after_snapshot)
  values(r.organization_id,r.id,case p_decision when 'approved' then 'request_approved' when 'closed' then 'request_closed_by_office' else 'request_rejected' end,v_actor,v_reason,
    jsonb_build_object('status',r.status,'decision',r.decision),jsonb_build_object('status',case when p_decision in ('rejected','closed') then 'closed' else r.status::text end,'decision',p_decision));
  perform ogevia.write_audit(r.organization_id,'care_request.'||case p_decision when 'approved' then 'approved' when 'closed' then 'closed' else 'rejected' end,'care_requests',r.id,
    jsonb_build_object('status',r.status,'decision',r.decision),jsonb_build_object('status',case when p_decision in ('rejected','closed') then 'closed' else r.status::text end,'decision',p_decision),v_reason);
  if p_decision<>'closed' then   -- the family is told about an approval or a rejection; a close is an internal housekeeping decision with an internal reason
    insert into ogevia.care_notifications(organization_id,care_request_id,recipient_type,event_key)
    values(r.organization_id,r.id,'client_portal',case when p_decision='approved' then 'request_approved' else 'request_rejected' end);
  end if;
  return query select c.id,c.status,c.decision,c.decision_reason,c.decided_at from ogevia.care_requests c where c.id=r.id;
end;$$;

revoke all on function ogevia_api.decide_care_request(uuid,uuid,text,text) from public;
grant execute on function ogevia_api.decide_care_request(uuid,uuid,text,text) to ogevia_app;
