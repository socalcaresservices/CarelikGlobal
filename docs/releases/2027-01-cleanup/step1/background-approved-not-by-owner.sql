-- Read-only. Background checks recorded as approved by someone who is not an Owner (for example through a delegation), for the Owner to review. Nothing is changed.
-- Run: psql -v org_id=<organization uuid> -f background-approved-not-by-owner.sql
SELECT concat_ws(' ', cr.first_name, cr.last_name) AS caregiver, b.verified_at, u.display_name AS recorded_by, m.role AS recorder_role_today
FROM ogevia.caregiver_background_checks b
JOIN ogevia.caregiver_records cr ON cr.id = b.caregiver_record_id AND cr.organization_id = b.organization_id AND cr.deleted_at IS NULL
LEFT JOIN ogevia.app_users u ON u.id = b.verified_by
LEFT JOIN ogevia.organization_memberships m ON m.organization_id = b.organization_id AND m.user_id = b.verified_by
WHERE b.organization_id = :'org_id' AND b.result = 'approved' AND coalesce(m.role::text, '') <> 'organization_owner'
ORDER BY b.verified_at DESC;
