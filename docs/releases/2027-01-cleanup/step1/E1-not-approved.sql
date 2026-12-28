-- Read-only. Current and future shifts where the caregiver is not approved for the service (mirrors service_approval_status).
-- Run: psql -v org_id=<organization uuid> -f E1-not-approved.sql
WITH sh AS (
  SELECT s.id, s.organization_id, s.service_id, s.client_id, s.starts_at, s.ends_at, o.timezone, cr.id AS cg_id, cr.caregiver_code,
         daterange((s.starts_at AT TIME ZONE o.timezone)::date, ((s.ends_at - interval '1 microsecond') AT TIME ZONE o.timezone)::date, '[]') AS need
  FROM ogevia.shifts s
  JOIN ogevia.organizations o ON o.id = s.organization_id
  JOIN ogevia.caregiver_records cr ON cr.organization_id = s.organization_id
       AND (cr.id = s.caregiver_record_id OR (s.caregiver_record_id IS NULL AND cr.linked_user_id = s.caregiver_user_id AND cr.deleted_at IS NULL))
  WHERE s.organization_id = :'org_id' AND s.status = 'scheduled' AND s.ends_at > now() AND to_jsonb(s)->>'archived_at' IS NULL
    AND coalesce((SELECT e.event_type <> 'called_out' FROM ogevia.shift_coverage_events e WHERE e.shift_id = s.id ORDER BY e.created_at DESC LIMIT 1), true)
)
SELECT sh.caregiver_code, c.client_code, sv.name AS service, sh.id AS shift_id,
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
