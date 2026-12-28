-- Read-only. Run: psql -v org_id=<organization uuid> -f G1-offices.sql
\echo 'Active staff with no office'
SELECT sp.id, sp.display_name, st.name AS staff_type
FROM ogevia.staff_profiles sp
LEFT JOIN ogevia.staff_types st ON st.id = sp.staff_type_id AND st.organization_id = sp.organization_id
WHERE sp.organization_id = :'org_id' AND sp.status = 'active'
  AND NOT EXISTS (SELECT 1 FROM ogevia.caregiver_records cr JOIN ogevia.office_assignments oa ON oa.caregiver_record_id = cr.id
    WHERE cr.organization_id = sp.organization_id AND cr.linked_user_id = sp.user_id AND cr.deleted_at IS NULL)
ORDER BY sp.display_name;

\echo 'Caregivers with no office'
SELECT concat_ws(' ', cr.first_name, cr.last_name) AS caregiver, cr.status FROM ogevia.caregiver_records cr
WHERE cr.organization_id = :'org_id' AND cr.deleted_at IS NULL AND cr.status <> 'inactive'
  AND NOT EXISTS (SELECT 1 FROM ogevia.office_assignments oa WHERE oa.caregiver_record_id = cr.id)
ORDER BY caregiver;

\echo 'Active clients with not exactly one office'
SELECT c.client_code, count(oa.id) AS office_count,
       string_agg(o.name || CASE WHEN oa.is_primary THEN ' (primary)' ELSE '' END, ', ' ORDER BY oa.is_primary DESC, o.name) AS offices
FROM ogevia.clients c
LEFT JOIN ogevia.office_assignments oa ON oa.client_id = c.id AND oa.organization_id = c.organization_id
LEFT JOIN ogevia.offices o ON o.id = oa.office_id
WHERE c.organization_id = :'org_id' AND c.deleted_at IS NULL AND c.status = 'active'
GROUP BY c.id, c.client_code, c.responsible_office_id
HAVING count(oa.id) <> 1 OR c.responsible_office_id IS DISTINCT FROM (array_agg(oa.office_id) FILTER (WHERE oa.is_primary))[1]
ORDER BY office_count, c.client_code;
