-- 0158 rollback (PENDING). Restores the 0045 send_care_offer (no notification) and the 0130 list function. Notifications already created are KEPT (append-only history, 0113 guard);
-- the widened category constraint stays (it only permits more) and a kept care_offer notification still lists and still opens /availability.
create or replace function ogevia_api.send_care_offer(p_organization_id uuid, p_request_id uuid, p_caregiver_record_id uuid, p_token_hash text)
returns uuid
language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_offer uuid;
begin
  if not ogevia.has_permission(p_organization_id, 'care_requests.manage') then raise exception 'Forbidden' using errcode = 'OGA03'; end if;
  if not exists (select 1 from ogevia.care_requests r where r.id = p_request_id and r.organization_id = p_organization_id
                   and r.status in ('requested', 'offering', 'accepted_pending_assignment', 'coverage_needed')) then
    raise exception 'Request not found or no longer open' using errcode = 'OGN04';
  end if;
  if not exists (select 1 from ogevia.caregiver_records cr where cr.id = p_caregiver_record_id and cr.organization_id = p_organization_id
                   and cr.status in ('ready', 'active') and cr.deleted_at is null) then
    raise exception 'Caregiver is not active in this organization' using errcode = 'OGV22';
  end if;
  if p_token_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid token hash' using errcode = 'OGV22'; end if;
  insert into ogevia.care_request_offers(organization_id, care_request_id, caregiver_record_id, token_hash)
  values (p_organization_id, p_request_id, p_caregiver_record_id, p_token_hash)
  on conflict (care_request_id, caregiver_record_id) do update set token_hash = excluded.token_hash, status = 'sent', responded_at = null, updated_at = now()
  returning id into v_offer;
  update ogevia.care_requests set status = 'offering', updated_at = now() where id = p_request_id and status in ('requested', 'coverage_needed');
  return v_offer;
end;$$;

create or replace function ogevia_api.list_user_notifications(
  p_organization_id uuid, p_state text default 'inbox', p_category text default null, p_limit integer default 30, p_before timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_items jsonb; v_unread integer;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if p_state not in ('inbox', 'unread', 'archived', 'all') then raise exception 'Unknown filter' using errcode = 'OGV22'; end if;
  if p_category is not null and p_category not in ('cover_shift', 'cover_office', 'availability_request', 'care_offer') then raise exception 'Unknown category' using errcode = 'OGV22'; end if;
  p_limit := greatest(1, least(coalesce(p_limit, 30), 100));
  select count(*)::integer into v_unread from ogevia.user_notifications n
   where n.organization_id = p_organization_id and n.recipient_user_id = v_actor and n.in_app and n.read_at is null and n.archived_at is null;
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'category', t.category, 'title', t.title, 'body', t.body, 'link', t.link, 'shiftId', t.shift_id,
           'shift', case when t.category = 'cover_shift' and t.shift_id is not null then ogevia.cover_shift_summary(p_organization_id, t.shift_id, v_actor) end,
           'createdAt', t.created_at, 'readAt', t.read_at, 'archivedAt', t.archived_at,
           'state', case when t.archived_at is not null then 'archived' when t.read_at is not null then 'read' else 'unread' end) order by t.created_at desc, t.id), '[]'::jsonb)
    into v_items
  from (select n.* from ogevia.user_notifications n
         where n.organization_id = p_organization_id and n.recipient_user_id = v_actor and n.in_app
           and (p_category is null or n.category = p_category)
           and (p_before is null or n.created_at < p_before)
           and case p_state when 'inbox' then n.archived_at is null when 'unread' then n.archived_at is null and n.read_at is null
                            when 'archived' then n.archived_at is not null else true end
         order by n.created_at desc, n.id limit p_limit) t;
  return jsonb_build_object('asOf', now(), 'unread', v_unread, 'items', v_items);
end;
$$;
