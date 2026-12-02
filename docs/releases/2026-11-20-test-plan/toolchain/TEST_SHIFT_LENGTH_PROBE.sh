#!/usr/bin/env bash
# Proves the 0133 guard is in the DATABASE: a 22-hour shift written directly (bypassing every screen and API route) is refused. Nothing is kept (everything is rolled back).
#   bash TEST_SHIFT_LENGTH_PROBE.sh
set -uo pipefail
set +x +H
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export PGDATABASE=ogevia_sv_test AWS_REGION=us-west-2 AWS_PAGER=''
ORGS="$(bash "$HERE/TEST_DB_SESSION.sh" psql -X -At -c "select id from ogevia.organizations order by created_at")" || { echo "FAIL: cannot read the agency"; exit 2; }
[[ "$(printf '%s\n' "$ORGS" | grep -c .)" == 1 ]] || { echo "STOP: expected exactly one agency, found:"; printf '%s\n' "$ORGS"; exit 2; }
OUT="$(bash "$HERE/TEST_DB_SESSION.sh" psql -X -A -v org="$ORGS" -f "$HERE/TEST_SHIFT_LENGTH_PROBE.sql" 2>&1)"
printf '%s\n' "$OUT" | grep -v -E '^(BEGIN|ROLLBACK)$'
if grep -q "longer than 12 hours" <<<"$OUT"; then echo "PASS: the database refused a 22-hour shift written directly. Nothing was kept."
elif grep -q "INSERT 0 1" <<<"$OUT"; then echo "FAIL: the insert was ACCEPTED (and rolled back). The 0133 guard is not installed."; exit 1
else echo "INCONCLUSIVE: no refusal and no insert; read the output above (for example no client or service exists in the agency)."; exit 2; fi
