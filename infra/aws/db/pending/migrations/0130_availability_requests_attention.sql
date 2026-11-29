-- 0130 (PENDING): Availability requests in the dashboard's Needs action section, and one in-app notification per authorized reviewer.
-- Owner request 2026-11-29. A caregiver's pending availability request (0039) was only visible by opening Care Team. This adds:
--   * ogevia_api.get_availability_attention(org): the pending count for the dashboard, for people who may REVIEW availability (availability.review), in their own agency only; null for everyone else (never a false zero).
--     The count is computed live from availability_requests, so it rises when a request is submitted and falls when it is approved, declined or withdrawn, and a notification being read or archived never changes it.
--   * A trigger on a NEW pending request: exactly one in-app notification per authorized reviewer (active member whose role holds availability.review), never the requester, deduplicated by request. It opens
--     /care-team/availability-requests?request=<id>. In-app only (no email, no text). The text carries the caregiver code, the kind and the start date: no name, no reason, no hours.
--   * The notification centre accepts the new category 'availability_request' and the link above.
-- Offices: no office-level access restriction exists for reviewers (offices identify and filter; they do not limit what a role can see), so the count is the agency's pending requests. Nothing here changes who may review.
-- Depends on 0039, 0113, 0117, 0120. Rollback: rollback/0130_availability_requests_attention.down.sql (deletes these notifications; restores the 0120 constraints and list function).

alter table ogevia.user_notifications drop constraint user_notifications_category_check;
alter table ogevia.user_notifications add constraint user_notifications_category_check check (category in ('cover_shift', 'cover_office', 'availability_request'));
alter table ogevia.user_notifications drop constraint user_notifications_link_check;
alter table ogevia.user_notifications add constraint user_notifications_link_check
  check (link is null or link ~ '^/[a-z0-9/_-]*$' or link ~ '^/my-shifts\?shift=[0-9a-f-]{36}$' or link ~ '^/care-team/availability-requests\?request=[0-9a-f-]{36}$');

create function ogevia.availability_reviewers(p_organization_id uuid)
returns setof uuid language sql stable set search_path = ogevia, pg_temp as $$
  select distinct m.user_id
    from ogevia.organization_memberships m
    join ogevia.role_permissions rp on rp.role = m.role and rp.permission_key = 'availability.review'
    join ogevia.app_users u on u.id = m.user_id and u.status = 'active'
    join ogevia.organizations o on o.id = m.organization_id and o.status = 'active'
   where m.organization_id = p_organization_id and m.status = 'active';
$$;

create function ogevia_api.get_availability_attention(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); v_n integer; v_oldest timestamptz;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'availability.review') then return null; end if;
  select count(*)::integer, min(r.requested_at) into v_n, v_oldest
    from ogevia.availability_requests r where r.organization_id = p_organization_id and r.status = 'pending' and r.source = 'caregiver';
  return jsonb_build_object('pending', v_n, 'oldestRequestedAt', v_oldest);
end;
$$;

create function ogevia.availability_request_notify()
returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_code text; v_reviewer uuid;
begin
  select c.caregiver_code into v_code from ogevia.caregiver_records c where c.id = new.caregiver_record_id and c.organization_id = new.organization_id;
  for v_reviewer in select * from ogevia.availability_reviewers(new.organization_id) loop
    continue when v_reviewer = new.requested_by;
    insert into ogevia.user_notifications (organization_id, recipient_user_id, category, title, body, link, dedupe_key, in_app)
    values (new.organization_id, v_reviewer, 'availability_request', 'Availability request to review',
            left('Caregiver ' || coalesce(v_code, '') || ' asked to change their ' || case when new.kind = 'weekly' then 'weekly hours' else 'availability for one date' end || ' from ' || to_char(new.effective_from, 'Mon FMDD, YYYY') || '.', 500),
            '/care-team/availability-requests?request=' || new.id::text, 'availability:' || new.id::text, true)
    on conflict (organization_id, recipient_user_id, dedupe_key) do nothing;
  end loop;
  return new;
end;
$$;
create trigger availability_requests_notify after insert on ogevia.availability_requests
  for each row when (new.status = 'pending' and new.source = 'caregiver') execute function ogevia.availability_request_notify();

create or replace function ogevia_api.list_user_notifications(
  p_organization_id uuid, p_state text default 'inbox', p_category text default null, p_limit integer default 30, p_before timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_items jsonb; v_unread integer;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if p_state not in ('inbox', 'unread', 'archived', 'all') then raise exception 'Unknown filter' using errcode = 'OGV22'; end if;
  if p_category is not null and p_category not in ('cover_shift', 'cover_office', 'availability_request') then raise exception 'Unknown category' using errcode = 'OGV22'; end if;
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

revoke all on function ogevia.availability_reviewers(uuid) from public;
revoke all on function ogevia.availability_request_notify() from public;
revoke all on function ogevia_api.get_availability_attention(uuid) from public;
grant execute on function ogevia_api.get_availability_attention(uuid) to ogevia_app;
