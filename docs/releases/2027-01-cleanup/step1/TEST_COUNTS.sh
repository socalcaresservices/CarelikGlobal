#!/usr/bin/env bash
# Read-only counts for tracker rows E7, D9, G10, I1 and I2. Prints numbers only: no names, client codes or ids. Nothing is changed.
# Run inside the TEST database session: bash <toolchain>/TEST_DB_SESSION.sh bash <this file>
# It reuses the row queries beside it, so a count means the same as the full list.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
export PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=120000'
q() { psql -X -q -v ON_ERROR_STOP=1 -P pager=off "$@"; }
body() { grep -v '^--' "$here/$1" | sed '$ s/;[[:space:]]*$//'; }

echo "== I1/I2: records on TEST now (whole database)"
q <<'SQL'
select 'clients' as record, count(*)::text as total from ogevia.clients
union all select 'caregiver records', count(*)::text from ogevia.caregiver_records
union all select 'shifts', count(*)::text from ogevia.shifts
union all select 'visits', count(*)::text from ogevia.service_visits
union all select 'punches', count(*)::text from ogevia.visit_punches
union all select 'visit confirmations', count(*)::text from ogevia.visit_confirmations
union all select 'authorizations', count(*)::text from ogevia.client_authorizations
union all select 'audit events', count(*)::text from ogevia.audit_events
union all select 'authorized minutes', coalesce(sum(monthly_authorized_minutes), 0)::text from ogevia.client_authorizations
union all select 'worked minutes', coalesce(floor(sum(extract(epoch from time_out - time_in)) / 60), 0)::text from ogevia.service_visits;
SQL

n=0
for org in $(q -At -c "select id from ogevia.organizations order by created_at"); do
  n=$((n + 1))
  echo "== Agency $n, E7: future shifts that cannot be billed"
  q -v org_id="$org" <<SQL
select problem, count(*) as shifts from ($(body E7-unbillable-shifts.sql)
) x group by problem order by problem;
SQL
  echo "== Agency $n, D9: caregivers the CPR/TB rule blocks"
  q -v org_id="$org" <<SQL
select requirement, status, count(distinct caregiver) as caregivers, count(shift_id) as future_shifts from ($(body D9-cpr-tb-blocked.sql)
) x group by requirement, status order by requirement, status;
SQL
  echo "== Agency $n, G10: clients without exactly one office"
  q -v org_id="$org" <<'SQL'
select offices, count(*) as clients from (
  select c.id, count(a.id) as offices from ogevia.clients c
  left join ogevia.office_assignments a on a.client_id = c.id and a.organization_id = c.organization_id
  where c.organization_id = :'org_id' and c.deleted_at is null group by c.id having count(a.id) <> 1
) x group by offices order by offices;
SQL
done
echo "== Done. Counts only."
