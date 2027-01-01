-- READ-ONLY, for the Owner (tracker row G1): what each office person sees today and would see once office limits are turned on, office by office.
-- Production copy of docs/releases/2027-01-cleanup/step1/G1-gain-loss.sql. Run it AFTER migration 0171 is applied and BEFORE office limits are turned on.
-- Office limits stay OFF at the release. They are turned on only after the Owner has read this list and approved it.
-- Today every office person with access to records sees every office. With limits on, the Owner still sees every office and everyone else only the offices granted.
-- The list holds staff names (no client information). Keep it private: do not paste it into tickets, chats or logs. The last block is numbers only and may be shared.
--   bash PRD_READONLY_SQL.sh PRD_G1_OFFICE_GAIN_LOSS.sql
begin read only;
select g.display_name as agency, case when s.enforced then 'office limits are ON' else 'office limits are OFF' end as state
  from ogevia.organizations g left join ogevia.office_access_settings s on s.organization_id = g.id order by 1;
select g.display_name as agency, u.display_name as person, coalesce(m.caregiver_office_role, m.role)::text as role, o.name as office, 'sees' as today,
       case when coalesce(m.caregiver_office_role, m.role) = 'organization_owner' then 'sees and edits'
            when x.can_edit then 'sees and edits'
            when x.user_id is not null then 'sees'
            else 'LOSES' end as with_limits_on
  from ogevia.organization_memberships m
  join ogevia.organizations g on g.id = m.organization_id
  join ogevia.app_users u on u.id = m.user_id
  join ogevia.offices o on o.organization_id = m.organization_id and o.is_active
  left join ogevia.office_access_grants x on x.organization_id = m.organization_id and x.user_id = m.user_id and x.office_id = o.id
 where m.status = 'active' and coalesce(m.caregiver_office_role, m.role) <> 'caregiver'
 order by 1, 3, 2, 4;
select g.display_name as agency, count(*) filter (where coalesce(m.caregiver_office_role, m.role) <> 'organization_owner' and x.user_id is null) as person_office_pairs_that_lose_sight,
       count(distinct m.user_id) filter (where coalesce(m.caregiver_office_role, m.role) <> 'organization_owner' and x.user_id is null) as people_who_lose_at_least_one_office,
       count(distinct m.user_id) as office_people
  from ogevia.organization_memberships m
  join ogevia.organizations g on g.id = m.organization_id
  join ogevia.offices o on o.organization_id = m.organization_id and o.is_active
  left join ogevia.office_access_grants x on x.organization_id = m.organization_id and x.user_id = m.user_id and x.office_id = o.id
 where m.status = 'active' and coalesce(m.caregiver_office_role, m.role) <> 'caregiver'
 group by g.display_name order by 1;
rollback;
