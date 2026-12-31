-- 0183 (PENDING: infra/aws/db/pending) | CLASS: TABLE (new) + FUNCTION. No existing table, column or row is added, changed or removed. Needs 0182.
-- Owner, 2026-12-31: a caregiver can ask the office for a change to their client assignments from My clients; the office decides in Action Needed.
-- Rules kept here, on the server:
--   * A request changes NOTHING by itself: no assignment, shift, visit, billing or payroll record is touched by any function below. The office makes the change
--     with the existing Unassign / Reassign / Assign actions and then marks the request completed.
--   * A caregiver can name only a client they are assigned to now or from a later date. No other client is ever shown, named or accepted
--     ('additional client' carries no client: the office chooses).
--   * One open request of a kind per client (no duplicates). A safety concern is marked urgent the moment it is sent.
--   * Every step is in the audit trail. The office needs assignments.manage and, with office access on, must be able to edit the caregiver.
-- Rollback: pending/rollback/0183_assignment_change_requests.down.sql (drops the requests; the audit events stay).

create table ogevia.assignment_change_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  caregiver_record_id uuid not null,
  requested_by uuid not null references ogevia.app_users(id),
  kind text not null check (kind in ('remove_client', 'reassignment', 'additional_client', 'temporary_change', 'compatibility_concern', 'safety_concern', 'other')),
  client_id uuid,
  requested_effective_date date,
  reason text not null check (length(btrim(reason)) between 3 and 500),
  -- read by the office only
  confidential_comments text check (confidential_comments is null or length(confidential_comments) <= 1000),
  urgent boolean not null default false,
  status text not null default 'pending' check (status in ('pending', 'under_review', 'approved', 'declined', 'completed')),
  -- the office's question to the caregiver, and the caregiver's answer
  clarification_question text check (clarification_question is null or length(clarification_question) <= 500),
  clarification_reply text check (clarification_reply is null or length(clarification_reply) <= 500),
  decision_note text check (decision_note is null or length(decision_note) <= 500),
  replacement_caregiver_record_id uuid,
  decided_effective_date date,
  decided_by uuid references ogevia.app_users(id),
  decided_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  foreign key (caregiver_record_id, organization_id) references ogevia.caregiver_records (id, organization_id),
  foreign key (client_id, organization_id) references ogevia.clients (id, organization_id),
  foreign key (replacement_caregiver_record_id, organization_id) references ogevia.caregiver_records (id, organization_id),
  constraint assignment_change_requests_client check ((kind = 'additional_client') = (client_id is null) or kind = 'other'),
  constraint assignment_change_requests_urgent check (urgent = (kind = 'safety_concern'))
);
create unique index assignment_change_requests_one_open on ogevia.assignment_change_requests
  (caregiver_record_id, kind, coalesce(client_id, '00000000-0000-0000-0000-000000000000'::uuid)) where status in ('pending', 'under_review');
create index assignment_change_requests_org_status on ogevia.assignment_change_requests (organization_id, status, created_at);
alter table ogevia.assignment_change_requests enable row level security;
revoke all on ogevia.assignment_change_requests from public;
grant select on table ogevia.assignment_change_requests to ogevia_readonly;
create policy readonly_select on ogevia.assignment_change_requests for select to ogevia_readonly using (true);

-- 0171 scopes the tables that exist when it runs; this later table carries a caregiver, so it takes the same two policies here.
do $scope$
begin
  if to_regprocedure('ogevia.scope_on()') is null then return; end if;
  alter table ogevia.assignment_change_requests force row level security;
  create policy office_owner_all on ogevia.assignment_change_requests for all to ogevia_owner using (true) with check (true);
  create policy office_scope on ogevia.assignment_change_requests as restrictive for select to ogevia_owner
    using (not ogevia.scope_on() or organization_id = any ((select ogevia.scope_open_orgs())::uuid[]) or (caregiver_record_id = any ((select ogevia.scope_caregivers())::uuid[])));
end;
$scope$;

-- The signed-in caregiver's own record (the existing ogevia.my_caregiver_record, 0021); refuses anyone who is not an active caregiver here.
create function ogevia.requesting_caregiver(p_organization_id uuid) returns uuid
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_id uuid;
begin
  perform ogevia.require_actor();
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  v_id := ogevia.my_caregiver_record(p_organization_id);
  if v_id is null then raise exception 'Only a caregiver can send this request' using errcode = 'OGA03'; end if;
  return v_id;
end;
$$;
revoke all on function ogevia.requesting_caregiver(uuid) from public;

-- Assigned now or from a later date: the only clients a caregiver may name.
create function ogevia.caregiver_is_assigned(p_organization_id uuid, p_caregiver_record_id uuid, p_client_id uuid) returns boolean
language sql stable set search_path = ogevia, pg_temp as $$
  select exists (
    select 1 from ogevia.caregiver_assignments a join ogevia.caregiver_records c on c.id = p_caregiver_record_id and c.organization_id = p_organization_id
     where a.organization_id = p_organization_id and a.client_id = p_client_id and a.is_active
       and (a.caregiver_record_id = c.id or (a.caregiver_record_id is null and a.caregiver_user_id = c.linked_user_id))
       and (a.effective_end is null or a.effective_end >= ogevia.organization_local_date(p_organization_id, now())));
$$;
revoke all on function ogevia.caregiver_is_assigned(uuid, uuid, uuid) from public;

create function ogevia_api.submit_assignment_change_request(
  p_organization_id uuid, p_kind text, p_client_id uuid, p_effective_date date, p_reason text, p_confidential_comments text, p_idempotency_key uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare
  v_rec uuid := ogevia.requesting_caregiver(p_organization_id);
  v_actor uuid := ogevia.require_actor();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_comments text := nullif(btrim(coalesce(p_confidential_comments, '')), '');
  v_today date := ogevia.organization_local_date(p_organization_id, now());
  v_fp text := concat_ws('|', p_organization_id, p_kind, p_client_id, p_effective_date, md5(v_reason));
  v_prior jsonb; v_id uuid; v_out jsonb;
begin
  v_prior := ogevia.idempotency_begin('submit_assignment_change_request', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then return v_prior; end if;
  if p_kind is null or p_kind not in ('remove_client', 'reassignment', 'additional_client', 'temporary_change', 'compatibility_concern', 'safety_concern', 'other') then
    raise exception 'Choose what you are asking for' using errcode = 'OGV22';
  end if;
  if length(v_reason) not between 3 and 500 then raise exception 'Give a reason' using errcode = 'OGV22'; end if;
  if v_comments is not null and length(v_comments) > 1000 then raise exception 'The comments are too long' using errcode = 'OGV22'; end if;
  if p_kind = 'additional_client' and p_client_id is not null then raise exception 'A request for an additional client names no client; the office chooses' using errcode = 'OGV22'; end if;
  if p_kind not in ('additional_client', 'other') and p_client_id is null then raise exception 'Choose the client this is about' using errcode = 'OGV22'; end if;
  -- One answer for "not yours" and "does not exist": nothing about another client is revealed.
  if p_client_id is not null and not ogevia.caregiver_is_assigned(p_organization_id, v_rec, p_client_id) then
    raise exception 'Client not found' using errcode = 'OGN04';
  end if;
  if p_effective_date is not null and (p_effective_date < v_today or p_effective_date > v_today + 365) then
    raise exception 'The requested date must be today or later, within a year' using errcode = 'OGV22';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('assignment_change_request:' || v_rec::text, 0));
  if exists (select 1 from ogevia.assignment_change_requests r where r.caregiver_record_id = v_rec and r.kind = p_kind
              and r.client_id is not distinct from p_client_id and r.status in ('pending', 'under_review')) then
    raise exception 'You already have an open request like this. The office will answer it.' using errcode = 'OGC09';
  end if;
  insert into ogevia.assignment_change_requests (organization_id, caregiver_record_id, requested_by, kind, client_id, requested_effective_date, reason, confidential_comments, urgent)
  values (p_organization_id, v_rec, v_actor, p_kind, p_client_id, p_effective_date, v_reason, v_comments, p_kind = 'safety_concern') returning id into v_id;
  perform ogevia.write_audit(p_organization_id, 'assignment_change_request.submitted', 'assignment_change_requests', v_id, null,
    jsonb_build_object('kind', p_kind, 'client_id', p_client_id, 'requested_effective_date', p_effective_date, 'urgent', p_kind = 'safety_concern', 'caregiver_record_id', v_rec), v_reason);
  v_out := jsonb_build_object('requestId', v_id, 'status', 'pending', 'urgent', p_kind = 'safety_concern');
  perform ogevia.idempotency_finish('submit_assignment_change_request', p_idempotency_key, p_organization_id, v_fp, v_out);
  return v_out;
end;
$$;
revoke all on function ogevia_api.submit_assignment_change_request(uuid, text, uuid, date, text, text, uuid) from public;
grant execute on function ogevia_api.submit_assignment_change_request(uuid, text, uuid, date, text, text, uuid) to ogevia_app;

-- The caregiver answers the office's question on their own open request.
create function ogevia_api.reply_assignment_change_request(p_organization_id uuid, p_request_id uuid, p_reply text)
returns jsonb language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare
  v_rec uuid := ogevia.requesting_caregiver(p_organization_id);
  v_reply text := btrim(coalesce(p_reply, ''));
  r ogevia.assignment_change_requests%rowtype;
begin
  select * into r from ogevia.assignment_change_requests x where x.id = p_request_id and x.organization_id = p_organization_id and x.caregiver_record_id = v_rec for update;
  if r.id is null then raise exception 'Request not found' using errcode = 'OGN04'; end if;
  if r.status <> 'under_review' or r.clarification_question is null then raise exception 'The office has not asked a question on this request' using errcode = 'OGC09'; end if;
  if length(v_reply) not between 3 and 500 then raise exception 'Write your answer' using errcode = 'OGV22'; end if;
  update ogevia.assignment_change_requests set clarification_reply = v_reply, updated_at = clock_timestamp() where id = r.id;
  perform ogevia.write_audit(p_organization_id, 'assignment_change_request.clarified', 'assignment_change_requests', r.id,
    jsonb_build_object('clarification_reply', r.clarification_reply), jsonb_build_object('clarification_reply', v_reply), null);
  return jsonb_build_object('requestId', r.id, 'status', r.status);
end;
$$;
revoke all on function ogevia_api.reply_assignment_change_request(uuid, uuid, text) from public;
grant execute on function ogevia_api.reply_assignment_change_request(uuid, uuid, text) to ogevia_app;

-- One list, two readers. The office (assignments.manage) sees every request it may see by office; a caregiver sees only their own, without the office-only fields.
create function ogevia_api.list_assignment_change_requests(p_organization_id uuid) returns jsonb
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_office boolean; v_names boolean; v_rec uuid;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  v_office := ogevia.has_permission(p_organization_id, 'assignments.manage');
  v_names := ogevia.has_permission(p_organization_id, 'clients.names.read');
  if not v_office then
    v_rec := ogevia.my_caregiver_record(p_organization_id);
    if v_rec is null then return jsonb_build_object('office', false, 'requests', '[]'::jsonb); end if;
  end if;
  return jsonb_build_object('office', v_office, 'requests', coalesce((
    select jsonb_agg(x.j order by x.open desc, x.urgent desc, x.created_at desc) from (
      select r.status in ('pending', 'under_review') as open, r.urgent, r.created_at,
             jsonb_build_object(
               'requestId', r.id, 'kind', r.kind, 'status', r.status, 'urgent', r.urgent, 'clientId', r.client_id, 'clientCode', c.client_code,
               'clientName', case when r.client_id is null then null
                                  when v_office then case when v_names then nullif(btrim(coalesce(n.legal_first_name, '') || ' ' || coalesce(n.legal_last_name, '')), '') end
                                  else ogevia_api.caregiver_visible_client_name(p_organization_id, r.client_id, 'client') end,
               'requestedEffectiveDate', r.requested_effective_date, 'reason', r.reason, 'createdAt', r.created_at,
               'clarificationQuestion', r.clarification_question, 'clarificationReply', r.clarification_reply,
               'decisionNote', r.decision_note, 'decidedEffectiveDate', r.decided_effective_date, 'decidedAt', r.decided_at)
             || case when v_office then jsonb_build_object(
               'caregiverRecordId', cr.id, 'caregiverCode', cr.caregiver_code, 'caregiverName', coalesce(cr.preferred_name, cr.first_name) || ' ' || cr.last_name,
               'confidentialComments', r.confidential_comments,
               'replacementCaregiverRecordId', r.replacement_caregiver_record_id,
               'replacementCaregiverName', (select coalesce(p.preferred_name, p.first_name) || ' ' || p.last_name from ogevia.caregiver_records p where p.id = r.replacement_caregiver_record_id),
               'futureShifts', case when r.client_id is null then 0 else (select count(*) from ogevia.shifts s
                                 where s.organization_id = r.organization_id and s.caregiver_record_id = r.caregiver_record_id and s.client_id = r.client_id
                                   and s.status = 'scheduled' and s.starts_at > now()) end)
               else '{}'::jsonb end as j
        from ogevia.assignment_change_requests r
        join ogevia.caregiver_records cr on cr.id = r.caregiver_record_id
        left join ogevia.clients c on c.id = r.client_id
        left join ogevia.client_private_names n on n.client_id = r.client_id
       where r.organization_id = p_organization_id
         and (v_office or r.caregiver_record_id = v_rec)
         and (r.status in ('pending', 'under_review', 'approved') or r.updated_at > now() - interval '60 days')) x), '[]'::jsonb));
end;
$$;
revoke all on function ogevia_api.list_assignment_change_requests(uuid) from public;
grant execute on function ogevia_api.list_assignment_change_requests(uuid) to ogevia_app;

-- The office's step. p_expected_status is what the screen showed: a request someone else has already moved is refused, never overwritten.
create function ogevia_api.decide_assignment_change_request(
  p_organization_id uuid, p_request_id uuid, p_action text, p_note text, p_replacement_caregiver_record_id uuid, p_effective_date date, p_expected_status text default null)
returns jsonb language plpgsql volatile security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.assignment_admin_guard(p_organization_id);
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  r ogevia.assignment_change_requests%rowtype; v_next text;
begin
  select * into r from ogevia.assignment_change_requests x where x.id = p_request_id and x.organization_id = p_organization_id for update;
  if r.id is null then raise exception 'Request not found' using errcode = 'OGN04'; end if;
  if to_regprocedure('ogevia.require_record(uuid,text,uuid,boolean)') is not null then perform ogevia.require_record(p_organization_id, 'caregiver', r.caregiver_record_id, true); end if;
  if p_expected_status is not null and p_expected_status <> r.status then
    raise exception 'This request was changed by someone else. Reload and review it again.' using errcode = 'OGC09';
  end if;
  if p_action is null or p_action not in ('review', 'clarify', 'approve', 'decline', 'complete') then raise exception 'Choose what to do with the request' using errcode = 'OGV22'; end if;
  if v_note is not null and length(v_note) > 500 then raise exception 'The note is too long' using errcode = 'OGV22'; end if;
  if p_action = 'complete' then
    if r.status <> 'approved' then raise exception 'Only an approved request can be marked completed' using errcode = 'OGC09'; end if;
    v_next := 'completed';
  else
    if r.status not in ('pending', 'under_review') then raise exception 'This request has already been decided' using errcode = 'OGC09'; end if;
    v_next := case p_action when 'approve' then 'approved' when 'decline' then 'declined' else 'under_review' end;
  end if;
  if p_action = 'clarify' and (v_note is null or length(v_note) < 3) then raise exception 'Write the question for the caregiver' using errcode = 'OGV22'; end if;
  if p_action = 'decline' and (v_note is null or length(v_note) < 3) then raise exception 'Give the caregiver a reason for declining' using errcode = 'OGV22'; end if;
  if p_action = 'approve' then
    if p_replacement_caregiver_record_id is not null then
      if p_replacement_caregiver_record_id = r.caregiver_record_id
         or not exists (select 1 from ogevia.caregiver_records c where c.id = p_replacement_caregiver_record_id and c.organization_id = p_organization_id and c.deleted_at is null and c.status <> 'inactive') then
        raise exception 'Choose another caregiver who is not inactive as the replacement' using errcode = 'OGV22';
      end if;
      if to_regprocedure('ogevia.require_record(uuid,text,uuid,boolean)') is not null then perform ogevia.require_record(p_organization_id, 'caregiver', p_replacement_caregiver_record_id, false); end if;
    end if;
    if p_effective_date is not null and p_effective_date < ogevia.organization_local_date(p_organization_id, now()) - 31 then
      raise exception 'The effective date is too far in the past' using errcode = 'OGV22';
    end if;
  end if;
  update ogevia.assignment_change_requests set
    status = v_next,
    clarification_question = case when p_action = 'clarify' then v_note else clarification_question end,
    clarification_reply = case when p_action = 'clarify' then null else clarification_reply end,
    decision_note = case when p_action in ('approve', 'decline', 'complete') then coalesce(v_note, decision_note) else decision_note end,
    replacement_caregiver_record_id = case when p_action = 'approve' then p_replacement_caregiver_record_id else replacement_caregiver_record_id end,
    decided_effective_date = case when p_action = 'approve' then p_effective_date else decided_effective_date end,
    decided_by = case when p_action in ('approve', 'decline') then v_actor else decided_by end,
    decided_at = case when p_action in ('approve', 'decline') then clock_timestamp() else decided_at end,
    updated_at = clock_timestamp()
  where id = r.id;
  perform ogevia.write_audit(p_organization_id, 'assignment_change_request.' || case p_action when 'review' then 'under_review' when 'clarify' then 'clarification_asked'
      when 'approve' then 'approved' when 'decline' then 'declined' else 'completed' end, 'assignment_change_requests', r.id,
    jsonb_build_object('status', r.status), jsonb_build_object('status', v_next, 'replacement_caregiver_record_id', case when p_action = 'approve' then p_replacement_caregiver_record_id end,
      'effective_date', case when p_action = 'approve' then p_effective_date end), v_note);
  return jsonb_build_object('requestId', r.id, 'status', v_next);
end;
$$;
revoke all on function ogevia_api.decide_assignment_change_request(uuid, uuid, text, text, uuid, date, text) from public;
grant execute on function ogevia_api.decide_assignment_change_request(uuid, uuid, text, text, uuid, date, text) to ogevia_app;
