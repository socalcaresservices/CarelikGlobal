-- Read-only. Existing work that the office eligibility rule (pending 0175) would refuse if it were newly assigned. Nothing is changed, cancelled or removed.
-- Lists: current and future scheduled shifts, current and future standing assignments, and waiting pickup requests. It reads the office assignments as they are now and
-- reports whether or not the agency has office limits on. Needs 0171 and 0172 (no 0175 needed). A client or caregiver with no office is not listed.
-- Run: psql -v org_id=<organization uuid> -f E2-office-eligibility.sql
WITH work AS (
  SELECT 'shift' AS kind, s.id, s.organization_id, s.client_id, s.service_id, cr.id AS caregiver_record_id, s.starts_at AS from_at
  FROM ogevia.shifts s
  JOIN ogevia.caregiver_records cr ON cr.organization_id = s.organization_id
       AND (cr.id = s.caregiver_record_id OR (s.caregiver_record_id IS NULL AND cr.linked_user_id = s.caregiver_user_id AND cr.deleted_at IS NULL))
  WHERE s.status = 'scheduled' AND s.ends_at > now()
  UNION ALL
  SELECT 'standing assignment', a.id, a.organization_id, a.client_id, a.service_id, cr.id, a.effective_start::timestamptz
  FROM ogevia.caregiver_assignments a
  JOIN ogevia.organizations o ON o.id = a.organization_id
  JOIN ogevia.caregiver_records cr ON cr.organization_id = a.organization_id AND cr.deleted_at IS NULL
       AND (cr.id = a.caregiver_record_id OR (a.caregiver_record_id IS NULL AND cr.linked_user_id = a.caregiver_user_id))
  WHERE a.is_active AND (a.effective_end IS NULL OR a.effective_end >= (now() AT TIME ZONE o.timezone)::date)
  UNION ALL
  SELECT 'pickup request', r.id, r.organization_id, s.client_id, s.service_id, r.caregiver_record_id, s.starts_at
  FROM ogevia.shift_pickup_requests r JOIN ogevia.shifts s ON s.id = r.shift_id
  WHERE r.status = 'pending' AND s.status = 'scheduled' AND s.ends_at > now()
), placed AS (
  SELECT w.*,
    array(SELECT o.id FROM ogevia.office_assignments a JOIN ogevia.offices o ON o.id = a.office_id AND o.is_active WHERE a.organization_id = w.organization_id AND a.client_id = w.client_id) AS client_offices,
    array(SELECT o.id FROM ogevia.office_assignments a JOIN ogevia.offices o ON o.id = a.office_id AND o.is_active WHERE a.organization_id = w.organization_id AND a.caregiver_record_id = w.caregiver_record_id) AS caregiver_offices
  FROM work w WHERE w.organization_id = :'org_id'
), judged AS (
  SELECT p.*, array(SELECT x FROM unnest(p.client_offices) x
      WHERE NOT EXISTS (SELECT 1 FROM ogevia.service_office_offerings f WHERE f.organization_id = p.organization_id AND f.service_id = p.service_id)
         OR EXISTS (SELECT 1 FROM ogevia.service_office_offerings f WHERE f.organization_id = p.organization_id AND f.service_id = p.service_id AND f.office_id = x)) AS offered
  FROM placed p WHERE cardinality(p.client_offices) > 0
)
SELECT j.kind, j.id, concat_ws(' ', cr.first_name, cr.last_name) AS caregiver, c.client_code, sv.name AS service, j.from_at,
       CASE WHEN cardinality(j.caregiver_offices) > 0 AND NOT (j.caregiver_offices && j.client_offices) THEN 'office_caregiver_not_assigned' ELSE 'office_service_not_offered' END AS problem
FROM judged j
JOIN ogevia.clients c ON c.id = j.client_id
JOIN ogevia.caregiver_records cr ON cr.id = j.caregiver_record_id
LEFT JOIN ogevia.services sv ON sv.id = j.service_id
WHERE (cardinality(j.caregiver_offices) > 0 AND NOT (j.caregiver_offices && j.client_offices))
   OR cardinality(j.offered) = 0
   OR (cardinality(j.caregiver_offices) > 0 AND NOT (j.caregiver_offices && j.offered))
ORDER BY caregiver, j.from_at;
