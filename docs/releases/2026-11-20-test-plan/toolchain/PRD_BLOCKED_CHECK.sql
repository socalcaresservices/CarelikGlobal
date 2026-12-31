-- READ-ONLY production check (ogevia_prd, at 0169): who the January release would block or affect. Writes nothing.
--   run through the approved access window:  bash PRD_READONLY_SQL.sh PRD_BLOCKED_CHECK.sql
-- "1 COUNT" rows hold no names and may be shared. "2 NAMES" rows are private: do not paste them into chat, tickets or Git.
-- Rules mirrored: 0170/0180 (CPR, TB, background), service approval, 0175/0177 (one office), 0185 (availability for cover alerts).
begin read only;
with org as (
  select id, (now() at time zone timezone)::date as today from ogevia.organizations
), cg as (
  select c.organization_id, c.id, c.linked_user_id, concat_ws(' ', c.first_name, c.last_name) as who, org.today
  from ogevia.caregiver_records c join org on org.id = c.organization_id
  where c.deleted_at is null and c.status <> 'inactive'
    and coalesce(to_jsonb(c)->>'employment_status', 'active') not in ('inactive', 'resigned', 'terminated')
), docs as (
  select cg.*, d.requirement, d.status,
         (select max(e.new_due_date) from ogevia.caregiver_cpr_tb_extensions e
           where e.organization_id = cg.organization_id and e.caregiver_record_id = cg.id and e.requirement = d.requirement) as extended_to
  from cg cross join lateral ogevia.document_readiness(cg.organization_id, cg.id) d
  where d.status <> 'ok'
    and not exists (select 1 from ogevia.worker_requirement_rules r where r.organization_id = cg.organization_id
                     and r.requirement = d.requirement and r.service_id is null and r.superseded_at is null and r.enforcement = 'not_required')
), work as (
  select s.organization_id, coalesce(s.caregiver_record_id, cg.id) as cg_id, s.service_id, s.starts_at, s.ends_at
  from ogevia.shifts s
  join cg on cg.organization_id = s.organization_id
       and (cg.id = s.caregiver_record_id or (s.caregiver_record_id is null and cg.linked_user_id = s.caregiver_user_id))
  where s.status = 'scheduled' and s.ends_at > now() and to_jsonb(s)->>'archived_at' is null
  union all
  select a.organization_id, cg.id, a.service_id, now(), now() + interval '1 minute'
  from ogevia.caregiver_assignments a
  join cg on cg.organization_id = a.organization_id
       and (cg.id = a.caregiver_record_id or (a.caregiver_record_id is null and cg.linked_user_id = a.caregiver_user_id))
  where a.is_active and (a.effective_end is null or a.effective_end >= cg.today)
), issue(n, problem, who) as (
  select 1, 'BLOCKED background not approved', who from cg
   where ogevia.background_clearance_state(organization_id, id) <> 'approved'
  union all
  select 2, 'BLOCKED ' || upper(requirement) || ' not verified', who from docs
   where status not in ('type_not_set', 'policy_not_set') and (extended_to is null or extended_to < today)
  union all
  select 3, upper(requirement) || ' extended, can work until the date', who || ' (' || to_char(extended_to, 'MM/DD/YYYY') || ')' from docs
   where status not in ('type_not_set', 'policy_not_set') and extended_to >= today
  union all
  select distinct 4, 'CHECK agency setup, may block: ' || upper(requirement) || ' ' || status, 'agency setting' from docs
   where status in ('type_not_set', 'policy_not_set')
  union all
  select distinct 5, 'BLOCKED not approved for a service they are scheduled or assigned to', cg.who || ' (' || coalesce(sv.name, 'no service') || ')'
    from work w join cg on cg.organization_id = w.organization_id and cg.id = w.cg_id
    left join ogevia.services sv on sv.id = w.service_id
   where w.service_id is null
      or ogevia.service_approval_status(w.organization_id, w.cg_id, w.service_id, w.starts_at, w.ends_at) <> 'approved'
  union all
  select 6, 'OFFICE caregiver has no primary office', who from cg
   where not exists (select 1 from ogevia.office_assignments a where a.organization_id = cg.organization_id and a.caregiver_record_id = cg.id and a.is_primary)
  union all
  select 7, 'OFFICE client does not have exactly one office',
         coalesce(nullif(btrim(concat_ws(' ', p.legal_first_name, p.legal_last_name)), ''), c.client_code, 'Name not entered')
    from ogevia.clients c
    left join ogevia.client_private_names p on p.client_id = c.id
   where c.deleted_at is null
     and (select count(*) from ogevia.office_assignments a where a.organization_id = c.organization_id and a.client_id = c.id) <> 1
  union all
  select 8, 'ALERTS no availability on file (no automatic cover alerts)', who from cg
   where not exists (select 1 from ogevia.caregiver_availability_windows v where v.organization_id = cg.organization_id and v.caregiver_record_id = cg.id)
), report(section, n, item, value) as (
  select '1 COUNT', 0, 'caregivers checked', count(*)::text from cg
  union all select '1 COUNT', 0, 'clients checked', count(*)::text from ogevia.clients where deleted_at is null
  union all select '1 COUNT', n, problem, count(*)::text from issue group by n, problem
  union all select '2 NAMES', n, problem, who from issue
)
select section, item, value from report order by section, n, item, value;
rollback;
