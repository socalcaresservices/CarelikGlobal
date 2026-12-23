-- 0159 (PENDING) - Close request (owner request 2026-12-23). The office could Approve or Reject a request, but a request that was approved (or offered) and that nobody can cover had
-- no way to be closed: the row button only expanded the details. This adds ONE more decision, 'closed', to the same function and the same route (decision "close").
-- WHAT IT DOES: a manager closes a request that has NOT been assigned (New request, Offered to caregivers, Caregiver available needs assignment, Coverage needed) and gives a
--   reason (3 to 300 characters). The status becomes closed, offers still waiting are cancelled, and the decision is recorded as 'closed' with who, when and why.
-- WHAT IT DOES NOT DO: it never touches an assigned or filled request (those own a shift and reserved authorized time; they are cancelled through the existing shift flow),
--   it releases no authorized time because a request that is not assigned has reserved none (only Assign reserves, in assign_care_request), and the REASON IS INTERNAL: the family
--   functions still return a reason only for a rejected request, so the family sees the status Closed and no reason. A rejected request cannot be closed. Repeating a Close is a no-op.
-- AUDITED: care_request_events (request_closed_by_office, before/after) and an audit event. Same permission as Approve and Reject (care_requests.manage).
-- Rollback restores the 0138 function and constraints; a closed decision recorded since is cleared (the request stays closed; the events and audit rows keep who and why).
-- NOT applied to TEST or production.

do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid='ogevia.care_requests'::regclass and contype='c' and conname in ('care_requests_decision_check','care_request_decision_check') loop
    execute format('alter table ogevia.care_requests drop constraint %I',c);
  end loop;
end $$;
alter table ogevia.care_requests
  add constraint care_requests_decision_check check (decision is null or decision in ('approved','rejected','closed')),
  add constraint care_request_decision_check check ((decision is null) = (decided_at is null) and (decision not in ('rejected','closed') or decision_reason is not null));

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
