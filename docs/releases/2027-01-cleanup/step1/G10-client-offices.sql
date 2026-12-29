-- Read-only. For the Owner: clients that do not have exactly one office, by name. Nothing is changed; the Owner chooses which office each keeps.
-- Run: psql -v org_id=<organization uuid> -f G10-client-offices.sql   (names are private: do not paste the output into tickets or logs)
BEGIN TRANSACTION READ ONLY;
SELECT coalesce(nullif(btrim(concat_ws(' ', n.legal_first_name, n.legal_last_name)), ''), 'Name not entered') AS client,
       c.status, count(a.id) AS office_count,
       coalesce(string_agg(o.name || CASE WHEN a.is_primary THEN ' (primary)' ELSE '' END, ', ' ORDER BY a.is_primary DESC, o.name), 'No office') AS offices
FROM ogevia.clients c
LEFT JOIN ogevia.client_private_names n ON n.client_id = c.id
LEFT JOIN ogevia.office_assignments a ON a.client_id = c.id AND a.organization_id = c.organization_id
LEFT JOIN ogevia.offices o ON o.id = a.office_id AND o.organization_id = c.organization_id
WHERE c.organization_id = :'org_id' AND c.deleted_at IS NULL
GROUP BY c.id, c.status, n.legal_first_name, n.legal_last_name
HAVING count(a.id) <> 1
ORDER BY office_count DESC, client;
COMMIT;
