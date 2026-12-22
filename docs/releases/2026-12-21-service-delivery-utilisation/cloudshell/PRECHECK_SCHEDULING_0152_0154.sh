#!/usr/bin/env bash
# READ-ONLY. TEST only. Existing scheduling duplicates/overlaps and 0150-0154 prerequisites. Changes nothing. Counts only, no identifiers.
# From AWS CloudShell through the reviewed TEST session helper (no security-group change):
#   bash ogevia-tool/docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/PRECHECK_SCHEDULING_0152_0154.sh
set -euo pipefail
set +x +H
stop() { echo "STOP: $*" >&2; exit 2; }
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SESSION="$(cd "$HERE/../../2026-11-20-test-plan/toolchain" && pwd)/TEST_DB_SESSION.sh"
[[ -f "$SESSION" ]] || stop "TEST_DB_SESSION.sh not found next to the tool checkout"
OUT="$(bash "$SESSION" psql -X -At -F '|' -v ON_ERROR_STOP=1 -f "$HERE/PRECHECK_SCHEDULING_0152_0154.sql" 2>&1 | sed -E 's#postgres://[^ ]*#postgres://<redacted>#g')"
echo "$OUT" | grep -E '\|(t|f)\|' | awk -F'|' '{printf "%s  %s%s\n", ($2=="t"?"OK  ":"FAIL"), $1, ($3!=""?"  ["$3"]":"")}'
ROWS="$(echo "$OUT" | grep -cE '\|(t|f)\|' || true)"; BAD="$(echo "$OUT" | grep -c '|f|' || true)"
[[ "$ROWS" -ge 8 ]] || stop "only $ROWS checks ran (expected 8); do not rely on this run"
[[ "$BAD" -eq 0 ]] && echo "SCHEDULING PRECHECK OK: $ROWS checks, 0 failing. Nothing was changed." || { echo "SCHEDULING PRECHECK FAILED: $BAD failing. STOP. Nothing was changed."; exit 1; }
