-- 0180 (PENDING: infra/aws/db/pending) | CLASS: TABLE (new, append-only) + FUNCTION. No existing row is changed. Needs 0174.
-- Owner, 2026-12-31: management decides by extending or stopping the extension; a block that ignores the extension is not wanted.
--   * A CPR or TB date that management has extended no longer blocks work on or before the new date. The document stays unverified.
--   * "Stop extension" ends it at once, and the block returns.
-- Replaces the 2026-12-28 rule "a due-date extension does not lift the block". The background check is unchanged: it always blocks.
-- Extensions already on file count from the moment this is applied.
-- Rollback: pending/rollback/0180_cpr_tb_extension_allows_work.down.sql

create table ogevia.caregiver_cpr_tb_extension_stops (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ogevia.organizations(id),
  caregiver_record_id uuid not null,
  requirement text not null check (requirement in ('cpr', 'tb')),
  reason text not null check (length(btrim(reason)) between 3 and 500),
  stopped_by uuid not null references ogevia.app_users(id),
  stopped_at timestamptz not null default clock_timestamp(),
  foreign key (caregiver_record_id, organization_id) references ogevia.caregiver_records (id, organization_id)
);
create index caregiver_cpr_tb_extension_stops_lookup_idx on ogevia.caregiver_cpr_tb_extension_stops (caregiver_record_id, requirement, stopped_at desc);
alter table ogevia.caregiver_cpr_tb_extension_stops enable row level security;
create trigger caregiver_cpr_tb_extension_stops_append_only before update or delete on ogevia.caregiver_cpr_tb_extension_stops
for each row execute function ogevia.append_only_guard();
revoke all on ogevia.caregiver_cpr_tb_extension_stops from public;
grant select on table ogevia.caregiver_cpr_tb_extension_stops to ogevia_readonly;
create policy readonly_select on ogevia.caregiver_cpr_tb_extension_stops for select to ogevia_readonly using (true);

-- 0171 scopes the tables that exist when it runs; this later table carries a caregiver, so it takes the same two policies here.
do $scope$
begin
  if to_regprocedure('ogevia.scope_on()') is null then return; end if;
  alter table ogevia.caregiver_cpr_tb_extension_stops force row level security;
  create policy office_owner_all on ogevia.caregiver_cpr_tb_extension_stops for all to ogevia_owner using (true) with check (true);
  create policy office_scope on ogevia.caregiver_cpr_tb_extension_stops as restrictive for select to ogevia_owner
    using (not ogevia.scope_on() or organization_id = any ((select ogevia.scope_open_orgs())::uuid[]) or (caregiver_record_id = any ((select ogevia.scope_caregivers())::uuid[])));
end;
$scope$;

-- The last day the extension in force covers, or null when none is in force (never extended, or stopped since).
create function ogevia.cpr_tb_extended_to(p_organization_id uuid, p_caregiver_record_id uuid, p_requirement text) returns date
language sql stable set search_path = ogevia, pg_temp as $$
  select max(x.new_due_date) from ogevia.caregiver_cpr_tb_extensions x
   where x.organization_id = p_organization_id and x.caregiver_record_id = p_caregiver_record_id and x.requirement = p_requirement
     and x.extended_at > coalesce((select max(s.stopped_at) from ogevia.caregiver_cpr_tb_extension_stops s
                                    where s.organization_id = p_organization_id and s.caregiver_record_id = p_caregiver_record_id and s.requirement = p_requirement), '-infinity');
$$;
revoke all on function ogevia.cpr_tb_extended_to(uuid, uuid, text) from public;

-- Existing rules, each changed in one place. The migration stops if a line is no longer there.
do $do$
declare r record; v_def text;
begin
  for r in select * from (values
    -- scheduling and standing assignments: an extension covering the work's date shows as pending, not blocked
    ('readiness_checks_before_0173',
     'if v_assigning and d.status in (''missing'', ''awaiting_review'', ''rejected'', ''expired'', ''expiry_missing'', ''expires_during'') then',
     'if v_assigning and d.status in (''missing'', ''awaiting_review'', ''rejected'', ''expired'', ''expiry_missing'', ''expires_during'')
       and (p_starts at time zone (select o.timezone from ogevia.organizations o where o.id = p_organization_id))::date <= ogevia.cpr_tb_extended_to(p_organization_id, p_caregiver_record_id, d.requirement) then
      return query select d.requirement, ''pending''::text, d.status, (upper(d.requirement) || '': date extended to '' || to_char(ogevia.cpr_tb_extended_to(p_organization_id, p_caregiver_record_id, d.requirement), ''MM/DD/YYYY''))::text, false;
      continue;
    end if;
    if v_assigning and d.status in (''missing'', ''awaiting_review'', ''rejected'', ''expired'', ''expiry_missing'', ''expires_during'') then'),
    -- the hold list answers the same question
    ('compliance_blockers',
     'if c.status = ''ok'' then continue; end if;',
     'if c.status = ''ok'' then continue; end if;
    if c.status in (''missing'', ''awaiting_review'', ''rejected'', ''expired'', ''expiry_missing'', ''expires_during'')
       and (p_as_of at time zone (select o.timezone from ogevia.organizations o where o.id = p_organization_id))::date <= ogevia.cpr_tb_extended_to(p_organization_id, p_caregiver_record_id, r) then
      return query select r, c.status || ''_extended'', (upper(r) || '': date extended to '' || to_char(ogevia.cpr_tb_extended_to(p_organization_id, p_caregiver_record_id, r), ''MM/DD/YYYY''))::text, false,
                          ogevia.cpr_tb_extended_to(p_organization_id, p_caregiver_record_id, r);
      continue;
    end if;'),
    -- a stopped extension no longer moves the due date
    ('compliance_grace_for',
     'where x.caregiver_record_id = p_caregiver_record_id and x.requirement = p_requirement;',
     'where x.caregiver_record_id = p_caregiver_record_id and x.requirement = p_requirement
        and x.extended_at > coalesce((select max(s.stopped_at) from ogevia.caregiver_cpr_tb_extension_stops s where s.caregiver_record_id = p_caregiver_record_id and s.requirement = p_requirement), ''-infinity'');'),
    -- the checklist says until when, so the screen can offer Stop extension
    ('caregiver_readiness',
     '''canExtend'', ogevia.can_extend_cpr_tb(p_organization_id));',
     '''canExtend'', ogevia.can_extend_cpr_tb(p_organization_id), ''extendedTo'', ogevia.cpr_tb_extended_to(p_organization_id, v_rec.id, r));')
  ) as t(fn, was, now_is)
  loop
    select pg_get_functiondef(p.oid) into v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'ogevia' and p.proname = r.fn and position(r.was in p.prosrc) > 0;
    if v_def is null then raise exception '0180: % no longer contains the expected line', r.fn; end if;
    execute replace(v_def, r.was, r.now_is);
  end loop;
end;
$do$;

-- Who may stop is who may extend: the Owner, an Administrator, or a Manager with the Owner's delegation.
create function ogevia_api.stop_cpr_tb_extension(p_organization_id uuid, p_caregiver_record_id uuid, p_requirement text, p_reason text, p_idempotency_key uuid default null)
returns jsonb language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_fp text := concat_ws('|', p_organization_id, p_caregiver_record_id, p_requirement, v_reason);
  v_prior jsonb;
  v_rec ogevia.caregiver_records%rowtype;
  v_until date;
  v_out jsonb;
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if not ogevia.has_permission(p_organization_id, 'caregivers.compliance.extend') or not ogevia.can_extend_cpr_tb(p_organization_id) then
    raise exception 'You do not have permission to stop a CPR or TB extension' using errcode = 'OGA03';
  end if;
  v_prior := ogevia.idempotency_begin('stop_cpr_tb_extension', p_idempotency_key, p_organization_id, v_fp);
  if v_prior is not null then return v_prior; end if;
  if p_requirement is null or p_requirement not in ('cpr', 'tb') then raise exception 'Choose CPR or TB' using errcode = 'OGV22'; end if;
  if length(v_reason) not between 3 and 500 then raise exception 'Enter a reason' using errcode = 'OGV22'; end if;
  perform ogevia.lock_caregiver(p_caregiver_record_id);
  select * into v_rec from ogevia.caregiver_records c where c.id = p_caregiver_record_id and c.organization_id = p_organization_id and c.deleted_at is null for update;
  if v_rec.id is null then raise exception 'Caregiver not found' using errcode = 'OGN04'; end if;
  v_until := ogevia.cpr_tb_extended_to(p_organization_id, v_rec.id, p_requirement);
  if v_until is null then raise exception 'There is no extension to stop' using errcode = 'OGC09'; end if;
  insert into ogevia.caregiver_cpr_tb_extension_stops (organization_id, caregiver_record_id, requirement, reason, stopped_by)
  values (p_organization_id, v_rec.id, p_requirement, v_reason, v_actor);
  perform ogevia.write_audit(p_organization_id, 'caregiver.cpr_tb_extension_stopped', 'caregiver_records', v_rec.id,
    jsonb_build_object('requirement', p_requirement, 'due_date', v_until), jsonb_build_object('requirement', p_requirement, 'due_date', null), v_reason);
  perform ogevia.compliance_evaluate(p_organization_id, v_rec.id, v_actor);
  v_out := ogevia.caregiver_readiness_summary(p_organization_id, v_rec.id);
  perform ogevia.idempotency_finish('stop_cpr_tb_extension', p_idempotency_key, p_organization_id, v_fp, v_out);
  return v_out;
end;
$$;
revoke all on function ogevia_api.stop_cpr_tb_extension(uuid, uuid, text, text, uuid) from public;
grant execute on function ogevia_api.stop_cpr_tb_extension(uuid, uuid, text, text, uuid) to ogevia_app;
