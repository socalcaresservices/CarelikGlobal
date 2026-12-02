#!/usr/bin/env bash
# READ-ONLY. Shows the database evidence for one acceptance area of the Release 2 TEST run (codes, counts, statuses, times, masked addresses; nothing is written).
#   bash TEST_ACCEPTANCE_EVIDENCE.sh <state|availability|readiness|override|series|signin|alerts|nfc|shiftlength|all>
# Run it from the checkout (cd /tmp/ogevia) right after you do the matching steps in the app, and paste the output.
set -euo pipefail
set +x +H
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AREA="${1:-}"
case "$AREA" in state|availability|readiness|override|series|signin|alerts|nfc|shiftlength|all) ;; *) echo "usage: bash TEST_ACCEPTANCE_EVIDENCE.sh <state|availability|readiness|override|series|signin|alerts|nfc|shiftlength|all>" >&2; exit 2;; esac
export PGDATABASE=ogevia_sv_test AWS_REGION=us-west-2 AWS_PAGER=''
ORGS="$(bash "$HERE/TEST_DB_SESSION.sh" psql -X -At -c "select id from ogevia.organizations order by created_at")"
[[ "$(printf '%s\n' "$ORGS" | grep -c .)" == 1 ]] || { echo "STOP: expected exactly one agency in TEST, found:"; printf '%s\n' "$ORGS"; exit 2; }
echo "evidence: $AREA   agency ${ORGS:0:8}...   captured $(date -u +%Y-%m-%dT%H:%M:%SZ)"
bash "$HERE/TEST_DB_SESSION.sh" psql -X -A -F ' | ' -v org="$ORGS" -v area="$AREA" -f "$HERE/TEST_ACCEPTANCE_EVIDENCE.sql" 2>&1 | grep -v -E '^(BEGIN|ROLLBACK|\([0-9]+ rows?\))$'
