-- Read-only. Caregivers the new CPR/TB rule (0170) would block, with their future shifts. Nothing is changed or cancelled.
-- Lists: CPR/TB missing, waiting for review, rejected, expired or without an expiry date today (one row per future shift, or one row with no shift);
-- and verified documents that expire before a future shift ends. A due-date extension is shown (extended_to) but does not remove a row.
-- A requirement the agency marked "not required" is left out. Unfinished agency setup is listed only when readiness checks are active, as the server blocks it only then.
-- Needs 0163 (agency requirement rules), which 0170 also needs.
-- Run: psql -v org_id=<organization uuid> -f D9-cpr-tb-blocked.sql
WITH org AS (SELECT id, timezone, (now() AT TIME ZONE timezone)::date AS today FROM ogevia.organizations WHERE id = :'org_id'),
base AS (
  SELECT cr.id, cr.organization_id, cr.linked_user_id, concat_ws(' ', cr.first_name, cr.last_name) AS caregiver, cr.status AS cg_status, req.requirement,
         org.today, org.timezone, t.id AS type_id, p.requirement AS pol, p.validity_basis, p.validity_days,
         v.id AS ver_id, v.issued_on, v.expires_on, l.review_status AS latest_status
  FROM org
  JOIN ogevia.caregiver_records cr ON cr.organization_id = org.id AND cr.deleted_at IS NULL AND cr.status <> 'inactive'
       AND coalesce(to_jsonb(cr)->>'employment_status', 'active') NOT IN ('inactive','resigned','terminated')
  CROSS JOIN (VALUES ('cpr'),('tb')) req(requirement)
  LEFT JOIN ogevia.document_types t ON t.organization_id = org.id AND t.work_requirement = req.requirement AND t.is_active
  LEFT JOIN ogevia.document_requirement_policies p ON p.organization_id = org.id AND p.requirement = req.requirement
  LEFT JOIN ogevia.staff_documents d ON d.organization_id = org.id AND d.caregiver_record_id = cr.id AND d.document_type_id = t.id AND d.closed_at IS NULL
  LEFT JOIN LATERAL (SELECT * FROM ogevia.document_versions x WHERE x.document_id = d.id AND x.review_status = 'verified' ORDER BY x.version_number DESC LIMIT 1) v ON true
  LEFT JOIN LATERAL (SELECT x.review_status FROM ogevia.document_versions x WHERE x.document_id = d.id ORDER BY x.version_number DESC LIMIT 1) l ON true
), calc AS (
  SELECT base.*, CASE validity_basis WHEN 'document_expiry' THEN expires_on WHEN 'issue_plus_days' THEN issued_on + validity_days END AS valid_until FROM base
), st AS (
  SELECT calc.*, CASE
      WHEN type_id IS NULL THEN 'type_not_set'
      WHEN pol IS NULL THEN 'policy_not_set'
      WHEN latest_status IS NULL THEN 'missing'
      WHEN ver_id IS NOT NULL AND valid_until >= today THEN 'ok'
      WHEN latest_status = 'awaiting_review' THEN 'awaiting_review'
      WHEN ver_id IS NULL THEN 'rejected'
      WHEN valid_until IS NULL THEN 'expiry_missing'
      ELSE 'expired' END AS status
  FROM calc
), ext AS (
  SELECT st.*, (SELECT max(e.new_due_date) FROM ogevia.caregiver_cpr_tb_extensions e
                WHERE e.organization_id = st.organization_id AND e.caregiver_record_id = st.id AND e.requirement = st.requirement
               ) AS extended_to,
         EXISTS (SELECT 1 FROM ogevia.organization_readiness_settings rs WHERE rs.organization_id = st.organization_id
                  AND rs.enforcement_active_from <= now()) AS enforcement_active
  FROM st
)
SELECT x.caregiver, x.cg_status, x.requirement, CASE WHEN x.status = 'ok' THEN 'expires_during' ELSE x.status END AS status, x.valid_until, x.extended_to,
       s.id AS shift_id, (s.starts_at AT TIME ZONE x.timezone) AS local_start, (s.ends_at AT TIME ZONE x.timezone) AS local_end,
       c.client_code, sv.name AS service
FROM ext x
LEFT JOIN ogevia.shifts s ON s.organization_id = x.organization_id AND s.status = 'scheduled' AND s.starts_at > now()
     AND to_jsonb(s)->>'archived_at' IS NULL
     AND (s.caregiver_record_id = x.id OR (s.caregiver_record_id IS NULL AND s.caregiver_user_id = x.linked_user_id))
     AND coalesce((SELECT e.event_type <> 'called_out' FROM ogevia.shift_coverage_events e WHERE e.shift_id = s.id ORDER BY e.created_at DESC LIMIT 1), true)
LEFT JOIN ogevia.clients c ON c.id = s.client_id
LEFT JOIN ogevia.services sv ON sv.id = s.service_id
WHERE coalesce((SELECT r.enforcement FROM ogevia.worker_requirement_rules r
                 WHERE r.organization_id = x.organization_id AND r.requirement = x.requirement AND r.superseded_at IS NULL AND (r.service_id = s.service_id OR r.service_id IS NULL)
                 ORDER BY (r.service_id IS NULL) LIMIT 1), '') <> 'not_required'
  AND (x.status IN ('missing', 'awaiting_review', 'rejected', 'expired', 'expiry_missing')
       OR (x.status IN ('type_not_set', 'policy_not_set') AND x.enforcement_active)
       OR (x.status = 'ok' AND x.valid_until < ((s.ends_at - interval '1 microsecond') AT TIME ZONE x.timezone)::date))
ORDER BY x.caregiver, x.requirement, s.starts_at;
