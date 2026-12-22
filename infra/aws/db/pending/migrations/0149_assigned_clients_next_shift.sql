-- 0149 (PENDING): the visit screen learns WHICH scheduled shift is next, so Start Service can use the verified punch path (0148) instead of guessing.
-- CLASS: ADDITIVE (one output column appended to a read function; nothing stored changes). The shift is only ever one this caller is assigned to / may manage (same lateral filter as before).
-- Rollback: pending/rollback/0149_assigned_clients_next_shift.down.sql
drop function if exists ogevia_api.list_assigned_visit_clients(uuid);
create function ogevia_api.list_assigned_visit_clients(p_organization_id uuid)
returns table (
  client_id uuid,
  client_code text,
  next_scheduled_starts_at timestamptz,
  next_scheduled_ends_at timestamptz,
  active_service_count integer,
  next_scheduled_service_id uuid,
  display_label text,
  next_scheduled_shift_id uuid
)
language sql
stable
security definer
set search_path = ogevia, pg_temp
as $$
  with ctx as (
    select ogevia.require_actor() as actor,
           ogevia.has_permission(p_organization_id, 'visits.manage') as can_manage,
           ogevia.organization_local_date(p_organization_id, now()) as today
  )
  select
    c.id,
    coalesce(nullif(btrim(c.caregiver_display_code), ''), c.client_code),
    next_shift.starts_at,
    next_shift.ends_at,
    (
      select count(distinct a.service_id)::integer
      from ogevia.client_authorizations a
      join ogevia.services sv on sv.id = a.service_id and sv.deleted_at is null and sv.is_active
      where a.organization_id = c.organization_id
        and a.client_id = c.id
        and a.is_current and a.deleted_at is null
        and ctx.today between a.period_start and a.period_end
        and (ctx.can_manage
             or ogevia.caregiver_has_active_assignment(p_organization_id, c.id, a.service_id)
             or ogevia.caregiver_has_current_shift(p_organization_id, c.id, a.service_id))
    ),
    next_shift.service_id,
    -- 0091 (owner decision R23): a caregiver sees first name + last initial for a client they are assigned to or scheduled with; never the full
    -- surname, never for a client they have no assignment or shift with (a manager who is not assigned gets none here: the Clients page has names).
    case when ogevia.caregiver_has_active_assignment(p_organization_id, c.id, null) or ogevia.caregiver_has_current_shift(p_organization_id, c.id, null)
         then (select nullif(btrim(concat_ws(' ', nullif(btrim(n.legal_first_name), ''), case when nullif(btrim(n.legal_last_name), '') is not null then upper(left(btrim(n.legal_last_name), 1)) || '.' end)), '')
                 from ogevia.client_private_names n where n.client_id = c.id)
    end,
    next_shift.id
  from ctx
  cross join ogevia.clients c
  left join lateral (
    select s.id, s.starts_at, s.ends_at, s.service_id
    from ogevia.shifts s
    left join ogevia.caregiver_records cr
      on cr.id = s.caregiver_record_id and cr.deleted_at is null
    where s.organization_id = c.organization_id
      and s.client_id = c.id
      and s.status = 'scheduled'
      and ogevia.organization_local_date(p_organization_id, s.starts_at) = ctx.today
      and (ctx.can_manage or s.caregiver_user_id = ctx.actor or cr.linked_user_id = ctx.actor)
      and not ogevia.shift_is_called_out(s.id)
    order by s.starts_at
    limit 1
  ) next_shift on true
  where c.organization_id = p_organization_id
    and c.deleted_at is null
    and c.status = 'active'
    and ogevia.is_active_member(p_organization_id)
    and (ctx.can_manage
         or ogevia.caregiver_has_active_assignment(p_organization_id, c.id, null)
         or ogevia.caregiver_has_current_shift(p_organization_id, c.id, null))
  order by next_shift.starts_at nulls last,
    coalesce(nullif(btrim(c.caregiver_display_code), ''), c.client_code);
$$;
revoke all on function ogevia_api.list_assigned_visit_clients(uuid) from public;
grant execute on function ogevia_api.list_assigned_visit_clients(uuid) to ogevia_app;
