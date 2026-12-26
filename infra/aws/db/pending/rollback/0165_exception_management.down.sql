-- Rollback of 0165: restores the 0124 definitions (a resolved exception may be re-flagged again) and drops what 0165 added. Exception rows are kept; only the resolution_code column is dropped.
drop function if exists ogevia_api.bulk_resolve_visit_exceptions(uuid, uuid[], text, text);
create or replace function ogevia_api.flag_overdue_visits(p_organization_id uuid)
returns integer language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_n integer := 0; r record; v_grace integer;
begin
  perform ogevia.require_actor();
  if not ogevia.has_permission(p_organization_id, 'visits.manage') then raise exception 'You do not have permission to review visits' using errcode = 'OGA03'; end if;
  v_grace := (ogevia.vv_settings(p_organization_id)).overdue_grace_minutes;
  for r in select v.id, v.scheduled_shift_id, v.caregiver_user_id, v.client_id from ogevia.service_visits v left join ogevia.shifts s on s.id = v.scheduled_shift_id
            where v.organization_id = p_organization_id and v.status = 'draft'
              and coalesce(s.ends_at + make_interval(mins => v_grace), v.time_in + interval '12 hours') < now()
  loop
    if ogevia.vv_open_exception(p_organization_id, 'overdue_clock_out', 'overdue:' || r.id::text, r.id, r.scheduled_shift_id, r.caregiver_user_id, r.client_id, null, '{}'::jsonb) is not null then v_n := v_n + 1; end if;
  end loop;
  -- A shift that ended with no visit at all is a missing punch.
  for r in select s.id, s.caregiver_user_id, s.client_id from ogevia.shifts s
            where s.organization_id = p_organization_id and s.status = 'scheduled' and s.ends_at + make_interval(mins => v_grace) < now() and s.ends_at > now() - interval '14 days'
              and s.service_id is not null and not ogevia.shift_is_called_out(s.id)
              and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected'))
              and (s.caregiver_user_id is not null or s.caregiver_record_id is not null)
  loop
    if ogevia.vv_open_exception(p_organization_id, 'missing_punch', 'missing:' || r.id::text, null, r.id, r.caregiver_user_id, r.client_id, null, '{}'::jsonb) is not null then v_n := v_n + 1; end if;
  end loop;
  return v_n;
end;
$$;

drop function ogevia_api.list_visit_exceptions(uuid, text, text, date, date, uuid, uuid, uuid, uuid);
create function ogevia_api.list_visit_exceptions(p_organization_id uuid, p_status text default null, p_kind text default null, p_from date default null, p_to date default null,
  p_caregiver_user_id uuid default null, p_client_id uuid default null, p_service_id uuid default null, p_office_id uuid default null)
returns table (exception_id uuid, kind text, status text, opened_at timestamptz, age_hours integer, visit_id uuid, shift_id uuid, caregiver_name text, client_code text, service_name text,
               scheduled_start timestamptz, scheduled_end timestamptz, actual_time_in timestamptz, actual_time_out timestamptz, detail jsonb, reviewer_name text, resolved_at timestamptz, resolution text)
language plpgsql security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.has_permission(p_organization_id, 'visits.read') then raise exception 'You do not have permission to see visit exceptions' using errcode = 'OGA03'; end if;
  perform ogevia.vv_sync_followups(p_organization_id);
  if ogevia.has_permission(p_organization_id, 'visits.manage') then perform ogevia_api.flag_overdue_visits(p_organization_id); end if;
  return query
  select e.id, e.kind, e.status, e.opened_at, (extract(epoch from (coalesce(e.resolved_at, now()) - e.opened_at)) / 3600)::integer, e.visit_id, e.shift_id,
         coalesce(v.caregiver_name_snapshot, cu.display_name), c.client_code, sv.name, s.starts_at, s.ends_at, v.time_in, v.time_out, e.detail, ru.display_name, e.resolved_at, e.resolution
    from ogevia.visit_exceptions e
    left join ogevia.service_visits v on v.id = e.visit_id
    left join ogevia.shifts s on s.id = coalesce(e.shift_id, v.scheduled_shift_id)
    left join ogevia.app_users cu on cu.id = e.caregiver_user_id
    left join ogevia.clients c on c.id = coalesce(e.client_id, v.client_id)
    left join ogevia.services sv on sv.id = coalesce(v.service_id, s.service_id)
    left join ogevia.app_users ru on ru.id = e.reviewer_user_id
   where e.organization_id = p_organization_id
     and (p_status is null or e.status = p_status or (p_status = 'open' and e.status in ('open', 'in_review')))
     and (p_kind is null or e.kind = p_kind)
     and (p_from is null or e.opened_at::date >= p_from) and (p_to is null or e.opened_at::date <= p_to)
     and (p_caregiver_user_id is null or e.caregiver_user_id = p_caregiver_user_id)
     and (p_client_id is null or coalesce(e.client_id, v.client_id) = p_client_id)
     and (p_service_id is null or coalesce(v.service_id, s.service_id) = p_service_id)
     and (p_office_id is null or ogevia.vv_client_office(coalesce(e.client_id, v.client_id)) = p_office_id)
   order by e.opened_at desc limit 500;
end;
$$;

create or replace function ogevia_api.resolve_visit_exception(p_organization_id uuid, p_exception_id uuid, p_action text, p_note text)
returns void language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.require_actor(); e ogevia.visit_exceptions%rowtype;
begin
  if not ogevia.has_permission(p_organization_id, 'visits.manage') then raise exception 'You do not have permission to review visits' using errcode = 'OGA03'; end if;
  if p_action not in ('reviewing', 'resolved', 'dismissed') then raise exception 'Unknown action' using errcode = 'OGV22'; end if;
  if length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'A note is required' using errcode = 'OGV22'; end if;
  select * into e from ogevia.visit_exceptions x where x.id = p_exception_id and x.organization_id = p_organization_id for update;
  if e.id is null then raise exception 'Exception not found' using errcode = 'OGN04'; end if;
  if e.status in ('resolved', 'dismissed') then raise exception 'This exception is already closed' using errcode = 'OGC09'; end if;
  update ogevia.visit_exceptions x set status = case p_action when 'reviewing' then 'in_review' else p_action end, reviewer_user_id = v_actor,
         resolved_at = case when p_action = 'reviewing' then null else now() end, resolution = case when p_action = 'reviewing' then null else btrim(p_note) end
   where x.id = e.id;
  insert into ogevia.visit_exception_events (organization_id, exception_id, action, actor_user_id, note) values (p_organization_id, e.id, p_action, v_actor, btrim(p_note));
  perform ogevia.write_audit(p_organization_id, 'visit_exception.' || p_action, 'visit_exceptions', e.id, null, jsonb_build_object('kind', e.kind), btrim(p_note));
end;
$$;

drop function if exists ogevia.vv_close_exception(uuid, uuid, uuid, text, text);
alter table ogevia.visit_exceptions drop column if exists resolution_code;
