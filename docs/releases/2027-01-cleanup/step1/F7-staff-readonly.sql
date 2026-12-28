-- Read-only. Who holds Staff or Read-only today, per organization. Run as the schema owner (row-level security).
SELECT o.display_name AS organization, coalesce(sp.display_name, u.display_name, 'Name not set') AS person,
       m.role::text AS membership_role, m.caregiver_office_role::text AS caregiver_office_role, m.status::text AS membership_status, m.user_id
FROM ogevia.organization_memberships m
JOIN ogevia.organizations o ON o.id = m.organization_id
JOIN ogevia.app_users u ON u.id = m.user_id
LEFT JOIN ogevia.staff_profiles sp ON sp.organization_id = m.organization_id AND sp.user_id = m.user_id
WHERE (m.role IN ('staff','read_only') OR m.caregiver_office_role IN ('staff','read_only')) AND m.status <> 'revoked'
ORDER BY o.display_name, m.role, person;
