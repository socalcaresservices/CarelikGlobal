-- G1: what each office person sees today and would see once office limits are turned on, office by office. Read-only. Run after 0171, BEFORE turning limits on.
-- Today every office person with access to records sees every office. With limits on, the Owner still sees every office and everyone else only the offices granted.
-- psql -v org_id=<organization uuid> -f G1-gain-loss.sql      Output holds names: keep it private.
select u.display_name as person,
       coalesce(m.caregiver_office_role, m.role)::text as role,
       o.name as office,
       'sees' as today,
       case when coalesce(m.caregiver_office_role, m.role) = 'organization_owner' then 'sees and edits'
            when g.can_edit then 'sees and edits'
            when g.user_id is not null then 'sees'
            else 'LOSES' end as with_limits_on
  from ogevia.organization_memberships m
  join ogevia.app_users u on u.id = m.user_id
  join ogevia.offices o on o.organization_id = m.organization_id and o.is_active
  left join ogevia.office_access_grants g on g.organization_id = m.organization_id and g.user_id = m.user_id and g.office_id = o.id
 where m.organization_id = :'org_id' and m.status = 'active' and coalesce(m.caregiver_office_role, m.role) <> 'caregiver'
 order by 2, 1, 3;
