-- READ-ONLY. Lists every override that is in force for a whole caregiver or client (not one shift). Changes nothing: the transaction is read-only and rolled back.
-- Caregivers are shown by name, clients by code. The output is private: keep it out of chat, tickets and the repository. The "purpose" column holds free text typed by staff: review it in CloudShell and do not paste it into chat or tickets.
\set ON_ERROR_STOP on
\pset footer on
begin transaction read only;
set local statement_timeout = '60s';

select current_database() as database, now() as read_at, (select count(*) from ogevia_meta.schema_migrations) as applied_migrations,
       (select max(version) from ogevia_meta.schema_migrations) as last_migration;

select to_regclass('ogevia.caregiver_signin_overrides') is not null as has_signin,
       to_regclass('ogevia.caregiver_readiness_overrides') is not null as has_readiness,
       to_regclass('ogevia.operational_override_decisions') is not null as has_decisions,
       to_regclass('ogevia.override_delegations') is not null as has_delegations,
       to_regclass('ogevia.caregiver_cpr_tb_extensions') is not null as has_extensions \gset

\echo '=== A. First sign-in waivers (whole caregiver; no expiry; ends only at the first sign-in; no revoke exists) ==='
\if :has_signin
select o.slug as agency, concat_ws(' ', c.first_name, c.last_name) as affects, 'first sign-in waived' as type, x.reason as purpose, u.display_name as creator, x.approved_at as created,
       'NONE' as expires, 'FLAG: no expiry; whole caregiver' as flags,
       count(s.id) as future_shifts,
       array_to_string((array_agg(to_char(s.starts_at at time zone o.timezone, 'YYYY-MM-DD HH24:MI') order by s.starts_at) filter (where s.id is not null))[1:20], ', ') as shift_starts_first_20
  from ogevia.caregiver_signin_overrides x
  join ogevia.organizations o on o.id = x.organization_id
  join ogevia.caregiver_records c on c.id = x.caregiver_record_id
  join ogevia.app_users u on u.id = x.approved_by
  left join ogevia.shifts s on s.caregiver_record_id = x.caregiver_record_id and s.organization_id = x.organization_id and s.status = 'scheduled' and s.archived_at is null and s.starts_at > now()
 where not ogevia.caregiver_has_signed_in(x.organization_id, x.caregiver_record_id)
 group by x.id, o.slug, o.timezone, c.first_name, c.last_name, x.reason, u.display_name, x.approved_at
 order by 1, 2;
\else
\echo 'not installed here'
\endif

\echo '=== B. CPR/TB document exceptions (whole caregiver and document; no expiry) ==='
\if :has_readiness
select o.slug as agency, concat_ws(' ', c.first_name, c.last_name) as affects, upper(x.requirement) || ' ' || x.issue_status as type, x.reason as purpose, u.display_name as creator, x.approved_at as created,
       'NONE' as expires, 'FLAG: no expiry; whole caregiver, not one shift' as flags,
       count(s.id) as future_shifts,
       array_to_string((array_agg(to_char(s.starts_at at time zone o.timezone, 'YYYY-MM-DD HH24:MI') order by s.starts_at) filter (where s.id is not null))[1:20], ', ') as shift_starts_first_20
  from ogevia.caregiver_readiness_overrides x
  join ogevia.organizations o on o.id = x.organization_id
  join ogevia.caregiver_records c on c.id = x.caregiver_record_id
  join ogevia.app_users u on u.id = x.approved_by
  left join ogevia.shifts s on s.caregiver_record_id = x.caregiver_record_id and s.organization_id = x.organization_id and s.status = 'scheduled' and s.archived_at is null and s.starts_at > now()
 where x.revoked_at is null
 group by x.id, o.slug, o.timezone, c.first_name, c.last_name, x.requirement, x.issue_status, x.reason, u.display_name, x.approved_at
 order by 1, 2;
\else
\echo 'not installed here'
\endif

\echo '=== C. Override decisions for a whole caregiver, client, series or request ==='
\if :has_decisions
select o.slug as agency, coalesce(nullif(concat_ws(' ', c.first_name, c.last_name), ''), cl.client_code, x.subject_type || ' ' || left(x.subject_id::text, 8)) as affects,
       x.family || ' / ' || x.issue_key as type, x.reason as purpose, u.display_name as creator, x.decided_at as created, coalesce(x.effective_until::text, 'NONE') as expires,
       concat_ws('; ', case when x.effective_until is null then 'FLAG: no expiry' end, 'FLAG: not one shift',
                 case when x.family in ('authorization_shortfall', 'concurrent_care', 'worker_documentation') then 'FLAG: never overridable' end) as flags,
       count(s.id) as future_shifts,
       array_to_string((array_agg(to_char(s.starts_at at time zone o.timezone, 'YYYY-MM-DD HH24:MI') order by s.starts_at) filter (where s.id is not null))[1:20], ', ') as shift_starts_first_20
  from ogevia.operational_override_decisions x
  join ogevia.organizations o on o.id = x.organization_id
  join ogevia.app_users u on u.id = x.decided_by
  left join ogevia.caregiver_records c on x.subject_type = 'caregiver' and c.id = x.subject_id
  left join ogevia.clients cl on x.subject_type = 'client_service' and cl.id = x.subject_id
  left join ogevia.shifts s on s.organization_id = x.organization_id and s.status = 'scheduled' and s.archived_at is null and s.starts_at > now()
       and ((x.subject_type = 'caregiver' and s.caregiver_record_id = x.subject_id) or (x.subject_type = 'client_service' and s.client_id = x.subject_id))
 where x.revoked_at is null and (x.effective_until is null or x.effective_until > now()) and x.subject_type <> 'shift'
 group by x.id, o.slug, o.timezone, c.first_name, c.last_name, cl.client_code, x.subject_type, x.subject_id, x.family, x.issue_key, x.reason, u.display_name, x.decided_at, x.effective_until
 order by 1, 2;
\else
\echo 'not installed here'
\endif

\echo '=== D. Override rights delegated to a role (not tied to a caregiver or client) ==='
\if :has_delegations
select o.slug as agency, x.role::text as affects, x.family as type, x.reason as purpose, u.display_name as creator, x.granted_at as created, 'NONE' as expires,
       'FLAG: only the Owner may override' as flags
  from ogevia.override_delegations x join ogevia.organizations o on o.id = x.organization_id join ogevia.app_users u on u.id = x.granted_by
 where x.revoked_at is null order by 1, 2, 3;
\else
\echo 'not installed here'
\endif

\echo '=== E. CPR/TB date extensions still running (whole caregiver; releases the block only until migration 0170 is applied) ==='
\if :has_extensions
select o.slug as agency, concat_ws(' ', c.first_name, c.last_name) as affects, upper(x.requirement) || ' date extension' as type, x.reason as purpose, u.display_name as creator, x.extended_at as created,
       x.new_due_date as expires, 'whole caregiver, not one shift' as flags,
       count(s.id) as future_shifts,
       array_to_string((array_agg(to_char(s.starts_at at time zone o.timezone, 'YYYY-MM-DD HH24:MI') order by s.starts_at) filter (where s.id is not null))[1:20], ', ') as shift_starts_first_20
  from (select distinct on (caregiver_record_id, requirement) * from ogevia.caregiver_cpr_tb_extensions order by caregiver_record_id, requirement, extended_at desc) x
  join ogevia.organizations o on o.id = x.organization_id
  join ogevia.caregiver_records c on c.id = x.caregiver_record_id
  join ogevia.app_users u on u.id = x.extended_by
  left join ogevia.shifts s on s.caregiver_record_id = x.caregiver_record_id and s.organization_id = x.organization_id and s.status = 'scheduled' and s.archived_at is null and s.starts_at > now()
 where x.new_due_date >= current_date
 group by x.id, o.slug, o.timezone, c.first_name, c.last_name, x.requirement, x.reason, u.display_name, x.extended_at, x.new_due_date
 order by 1, 2;
\else
\echo 'not installed here'
\endif

rollback;
