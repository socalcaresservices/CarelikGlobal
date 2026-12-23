#!/usr/bin/env bash
# READ-ONLY. TEST only. Traces "7 worked / 3 vs 4 billable" and "approved 0.07 h / $2.13". Changes nothing; prints visit numbers and dates only (no names).
# From AWS CloudShell through the reviewed TEST session helper (no security-group change). Dates = the month you saw the figures in:
#   bash ogevia-tool/docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_READONLY_BILLING_TRACE.sh 2026-12-01 2026-12-31
set -euo pipefail
set +x +H
stop() { echo "STOP: $*" >&2; exit 2; }
FROM="${1:-}"; TO="${2:-}"
[[ "$FROM" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ && "$TO" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || stop "give two dates: FROM TO (YYYY-MM-DD)"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SQL="$(cd "$HERE/.." && pwd)/TEST_READONLY_BILLING_TRACE.sql"
SESSION="$(cd "$HERE/../../2026-11-20-test-plan/toolchain" && pwd)/TEST_DB_SESSION.sh"
[[ -f "$SESSION" && -f "$SQL" ]] || stop "TEST_DB_SESSION.sh or the SQL file was not found next to the tool checkout"
bash "$SESSION" psql -X -P pager=off -v ON_ERROR_STOP=1 -v "from=$FROM" -v "to=$TO" -f "$SQL" 2>&1 | sed -E 's#postgres://[^ ]*#postgres://<redacted>#g'
echo "TRACE DONE (read-only). Copy everything above back to Claude."
