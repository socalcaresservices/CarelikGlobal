-- Read-only. Two result sets, both mirroring ogevia.service_approval_status; nothing is changed, cancelled or deleted.
--   1. Current and future scheduled shifts where the caregiver is not approved for the service on every date the shift touches.
--   2. Current and future standing assignments (planned ones included) with no approval on their first day from today.
-- Run: psql -v org_id=<organization uuid> -f E1-not-approved.sql
WITH sh AS (
  SELECT s.id, s.organization_id, s.service_id, s.client_id, s.starts_at, s.ends_at, o.timezone, cr.id AS cg_id, concat_ws(' ', cr.first_name, cr.last_name) AS caregiver,
         daterange((s.starts_at AT TIME ZONE o.timezone)::date, ((s.ends_at - interval '1 microsecond') AT TIME ZONE o.timezone)::date, '[]') AS need
  FROM ogevia.shifts s
  JOIN ogevia.organizations o ON o.id = s.organization_id
  JOIN ogevia.caregiver_records cr ON cr.organization_id = s.organization_id
       AND (cr.id = s.caregiver_record_id OR (s.caregiver_record_id IS NULL AND cr.linked_user_id = s.caregiver_user_id AND cr.deleted_at IS NULL))
  WHERE s.organization_id = :'org_id' AND s.status = 'scheduled' AND s.ends_at > now() AND to_jsonb(s)->>'archived_at' IS NULL
    AND coalesce((SELECT e.event_type <> 'called_out' FROM ogevia.shift_coverage_events e WHERE e.shift_id = s.id ORDER BY e.created_at DESC LIMIT 1), true)
)
SELECT sh.caregiver, c.client_code, sv.name AS service, sh.id AS shift_id,
       sh.starts_at AT TIME ZONE sh.timezone AS local_start, sh.ends_at AT TIME ZONE sh.timezone AS local_end,
       CASE WHEN sh.service_id IS NULL THEN 'no service on shift' WHEN cov.r && datemultirange(sh.need) THEN 'partial' ELSE 'not approved, expired or revoked' END AS problem
FROM sh
JOIN ogevia.clients c ON c.id = sh.client_id
LEFT JOIN ogevia.services sv ON sv.id = sh.service_id
LEFT JOIN LATERAL (
  SELECT range_agg(daterange(a.effective_from, least(a.effective_until, a.revoked_effective_on - 1), '[]')) AS r
  FROM ogevia.caregiver_service_approvals a
  WHERE a.organization_id = sh.organization_id AND a.caregiver_record_id = sh.cg_id AND a.service_id = sh.service_id
    AND (least(a.effective_until, a.revoked_effective_on - 1) IS NULL OR least(a.effective_until, a.revoked_effective_on - 1) >= a.effective_from)
) cov ON true
WHERE cov.r IS NULL OR NOT (cov.r @> sh.need)
ORDER BY sh.starts_at;

SELECT concat_ws(' ', cr.first_name, cr.last_name) AS caregiver, c.client_code, sv.name AS service, a.id AS assignment_id, a.effective_start, a.effective_end, d.first_day AS checked_on
FROM ogevia.caregiver_assignments a
JOIN ogevia.organizations o ON o.id = a.organization_id
JOIN ogevia.caregiver_records cr ON cr.organization_id = a.organization_id AND cr.deleted_at IS NULL
     AND (cr.id = a.caregiver_record_id OR (a.caregiver_record_id IS NULL AND cr.linked_user_id = a.caregiver_user_id))
JOIN ogevia.clients c ON c.id = a.client_id
JOIN ogevia.services sv ON sv.id = a.service_id
CROSS JOIN LATERAL (SELECT greatest(a.effective_start, (now() AT TIME ZONE o.timezone)::date) AS first_day) d
WHERE a.organization_id = :'org_id' AND a.is_active AND (a.effective_end IS NULL OR a.effective_end >= d.first_day)
  AND NOT EXISTS (SELECT 1 FROM ogevia.caregiver_service_approvals p
                   WHERE p.organization_id = a.organization_id AND p.caregiver_record_id = cr.id AND p.service_id = a.service_id
                     AND p.effective_from <= d.first_day AND coalesce(least(p.effective_until, p.revoked_effective_on - 1), d.first_day) >= d.first_day)
ORDER BY caregiver, a.effective_start;
