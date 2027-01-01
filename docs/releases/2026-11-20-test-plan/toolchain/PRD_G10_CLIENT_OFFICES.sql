-- READ-ONLY, for the Owner (release checklist section E, tracker row G10): the clients that do not have exactly one office and the caregivers without a primary office.
-- Production copy of docs/releases/2027-01-cleanup/step1/G10-client-offices.sql. It prints the Ogevia client code, never a client's name: look the code up in the app.
-- Caregivers are listed by name (staff, not client records). Keep the output private: do not paste it into tickets, chats or logs. Nothing is changed.
--   bash PRD_READONLY_SQL.sh PRD_G10_CLIENT_OFFICES.sql
begin read only;
select g.display_name as agency, c.client_code, c.status, count(a.id) as office_count,
       coalesce(string_agg(o.name || case when a.is_primary then ' (primary)' else '' end, ', ' order by a.is_primary desc, o.name), 'No office') as offices
  from ogevia.clients c
  join ogevia.organizations g on g.id = c.organization_id
  left join ogevia.office_assignments a on a.client_id = c.id and a.organization_id = c.organization_id
  left join ogevia.offices o on o.id = a.office_id and o.organization_id = c.organization_id
 where c.deleted_at is null
 group by g.display_name, c.id, c.client_code, c.status
having count(a.id) <> 1
 order by 1, office_count desc, c.client_code;
select g.display_name as agency, pg_catalog.concat_ws(' ', cr.first_name, cr.last_name) as caregiver_without_primary_office, cr.status
  from ogevia.caregiver_records cr join ogevia.organizations g on g.id = cr.organization_id
 where cr.deleted_at is null and cr.status <> 'inactive'
   and not exists (select 1 from ogevia.office_assignments a where a.caregiver_record_id = cr.id and a.is_primary)
 order by 1, 2;
rollback;
