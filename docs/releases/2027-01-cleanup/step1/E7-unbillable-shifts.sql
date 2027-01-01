-- Read-only. Future shifts with no authorization, past authorized hours, or no reservation held. An over month lists every future shift in it.
-- Run as the schema owner: psql -v org_id=<organization uuid> -f E7-unbillable-shifts.sql
WITH sh AS (
  SELECT s.id, s.organization_id, s.client_id, s.service_id, s.starts_at, o.timezone, (s.starts_at AT TIME ZONE o.timezone)::date AS d,
         floor(extract(epoch FROM (s.ends_at - s.starts_at))/60)::int AS minutes
  FROM ogevia.shifts s JOIN ogevia.organizations o ON o.id = s.organization_id
  WHERE s.organization_id = :'org_id' AND s.status = 'scheduled' AND s.ends_at > now() AND to_jsonb(s)->>'archived_at' IS NULL
), j AS (
  SELECT sh.*, a.lineage_id, a.monthly_authorized_minutes AS cap, r.id AS reservation_id,
         coalesce(sum(sh.minutes) FILTER (WHERE r.id IS NULL) OVER (PARTITION BY a.lineage_id, date_trunc('month', sh.d::timestamp)), 0) AS unreserved
  FROM sh
  LEFT JOIN ogevia.client_authorizations a ON a.organization_id = sh.organization_id AND a.client_id = sh.client_id AND a.service_id = sh.service_id
       AND a.is_current AND a.deleted_at IS NULL AND sh.d BETWEEN a.period_start AND a.period_end
  LEFT JOIN ogevia.authorization_reservations r ON r.shift_id = sh.id AND r.released_at IS NULL
), k AS (
  SELECT j.*, CASE WHEN lineage_id IS NOT NULL THEN ogevia.authorization_month_usage(lineage_id, d, NULL)
                   + ogevia.authorization_month_reserved(lineage_id, d) + unreserved END AS month_total
  FROM j
)
SELECT c.client_code, sv.name AS service, k.id AS shift_id, k.starts_at AT TIME ZONE k.timezone AS local_start, k.minutes, k.cap, k.month_total,
       CASE WHEN k.lineage_id IS NULL THEN 'no authorization' WHEN k.month_total > k.cap THEN 'month over authorized' ELSE 'no reservation held' END AS problem
FROM k JOIN ogevia.clients c ON c.id = k.client_id
LEFT JOIN ogevia.services sv ON sv.id = k.service_id
WHERE k.lineage_id IS NULL OR k.month_total > k.cap OR k.reservation_id IS NULL
ORDER BY c.client_code, k.starts_at;
