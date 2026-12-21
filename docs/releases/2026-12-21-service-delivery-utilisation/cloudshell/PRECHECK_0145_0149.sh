#!/usr/bin/env bash
# READ-ONLY. TEST only. Checks the TEST ledger and prerequisites before 0145-0149 are applied. Changes nothing (no security group, no rule, no data).
# Run from AWS CloudShell, account 300094796789, through the reviewed TEST session helper (SSM port-forward; the master credential stays in memory):
#   git clone -q https://github.com/socalcaresservices/CarelikGlobal.git ogevia-rel && cd ogevia-rel && git checkout -q <RELEASE_COMMIT_OF_PR_155>      # the merged PR #155 commit (0139-0144 files)
#   git clone -q --branch claude/service-delivery-utilisation https://github.com/socalcaresservices/CarelikGlobal.git ../ogevia-tool
#   bash ../ogevia-tool/docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/PRECHECK_0145_0149.sh .   (the helper path below is read from the same checkout)
# The expected checksums are computed HERE from the 0139-0144 files of the checkout you pass, so they are always the ones the release actually contains.
set -euo pipefail
set +x +H
stop() { echo "STOP: $*" >&2; exit 2; }
REL="${1:-}"; [[ -n "$REL" && -d "$REL/infra/aws/db/pending/migrations" ]] || stop "usage: PRECHECK_0145_0149.sh <path to the PR #155 release checkout>"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SESSION="$(cd "$HERE/../../2026-11-20-test-plan/toolchain" && pwd)/TEST_DB_SESSION.sh"
[[ -f "$SESSION" ]] || stop "TEST_DB_SESSION.sh not found next to the tool checkout"
EXP=""
for n in 0139 0140 0141 0142 0143 0144; do
  f="$(ls "$REL"/infra/aws/db/pending/migrations/${n}_*.sql 2>/dev/null | head -n1)"; [[ -n "$f" ]] || stop "the release checkout has no migration $n (is it the merged PR #155 commit?)"
  EXP="$EXP${EXP:+,}$n=$(sha256sum -- "$f" | cut -d' ' -f1)"
done
VERS="$(ls "$REL"/infra/aws/db/pending/migrations/*.sql | sed -E 's#.*/([0-9]{4})_.*#\1#' | awk '$1>="0103" && $1<="0144"' | sort -u | paste -sd, -)"
[[ -n "$VERS" ]] || stop "no migration versions found in the release checkout"
echo "release commit: $(git -C "$REL" rev-parse --short HEAD)   expected checksums computed from its 0139-0144 files"
OUT="$(bash "$SESSION" psql -X -At -F '|' -v ON_ERROR_STOP=1 -v expected_0139_0144="$EXP" -v expected_versions="$VERS" -f "$HERE/PRECHECK_0145_0149.sql" 2>&1 | sed -E 's#postgres://[^ ]*#postgres://<redacted>#g')" || { echo "$OUT"; stop "the check could not run"; }
echo "$OUT" | grep -E '\|(t|f)\|' | awk -F'|' '{printf "%s  %s%s\n", ($2=="t"?"PASS":"FAIL"), $1, ($3!=""?"  ["$3"]":"")}'
BAD="$(echo "$OUT" | grep -c '|f|' || true)"; ROWS="$(echo "$OUT" | grep -cE '\|(t|f)\|' || true)"
[[ "$ROWS" -ge 30 ]] || stop "only $ROWS checks ran (expected 30 or more); do not rely on this run"
[[ "$BAD" -eq 0 ]] && echo "PRECHECK OK: $ROWS checks, 0 failing. Nothing was changed." || { echo "PRECHECK FAILED: $BAD of $ROWS checks failing. STOP. Nothing was changed."; exit 1; }
