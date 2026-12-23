#!/usr/bin/env bash
# TEST ONLY (ogevia_sv_test). Guided, fail-closed runner for ONE pending migration (default 0158; set MIG=0157 for the earlier one). It only ORCHESTRATES the reviewed, pinned tools; it contains no SQL of its own.
#   bash TEST_RUN_MIGRATION.sh preflight   READ-ONLY: checkout, pin, tools, AWS account, snapshot, database reachable and in the expected state
#   bash TEST_RUN_MIGRATION.sh probe       READ-ONLY: the ledger tool's probe (needs the previous migration recorded, ${MIG} absent)
#   bash TEST_RUN_MIGRATION.sh apply       the ONLY write: re-runs the probe, asks you to type APPLY-${MIG}-TEST, applies ${MIG} with its ledger row in one transaction, then verifies
#   bash TEST_RUN_MIGRATION.sh verify      READ-ONLY: ledger row with the file checksum, object checks
# Required in the shell: REL (full 40-character release commit), and for apply: OGEVIA_TEST_SNAPSHOT (a fresh snapshot of ogevia-postgres) and OGEVIA_DEPLOY_APPROVAL (your approval reference).
set -uo pipefail
set +x +H
export AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER=""
MODE="${1:-}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="${REPO:-$(cd "$HERE/../../../.." && pwd)}"
REL_DIR="$REPO/docs/releases/2026-12-21-service-delivery-utilisation"
TC="${TC_DIR:-$REPO/docs/releases/2026-11-20-test-plan/toolchain}"
MIG="${MIG:-0158}"
APP_BASE="${APP_BASE:-64de11d6a0f08858cd9425b1c3d127b9e28b6d39}"   # the audited application commit the pin was made for
PIN="${PIN:-$REL_DIR/PROPOSED_INTEGRATED_PINS_${APP_BASE:0:8}.json}"
[[ "$MIG" =~ ^01[0-9]{2}$ ]] || { echo "MIG must look like 0158"; exit 1; }
PREV="$(printf %04d $((10#$MIG - 1)))"   # the ledger must end at the migration before this one
B=$'\e[1;34m'; G=$'\e[1;32m'; R=$'\e[1;31m'; Y=$'\e[1;33m'; N=$'\e[0m'
bad=0
cmd()  { echo "${B}[COMMAND]${N} $*"; }
pass() { echo "${G}[PASS]${N}    $*"; }
fail() { echo "${R}[FAIL]${N}    $*"; bad=$((bad+1)); }
stop() { echo "${R}[STOP]${N}    $*"; exit 1; }
note() { echo "${Y}[NOTE]${N}    $*"; }
case "$MODE" in preflight|probe|apply|verify) ;; *) stop "usage: bash TEST_RUN_MIGRATION.sh preflight|probe|apply|verify";; esac
[[ "${REL:-}" =~ ^[0-9a-f]{40}$ ]] || stop "set REL to the full 40-character release commit first (export REL=...)"
DBS=(bash "$TC/TEST_DB_SESSION.sh")
ledger() { cmd "TEST_DB_SESSION.sh -> TEST_PENDING_LEDGER.sh $1 ${MIG}"; "${DBS[@]}" bash "$TC/TEST_PENDING_LEDGER.sh" "$1" ${MIG}; }

checkout_checks() {
  [[ "$(git -C "$REPO" rev-parse HEAD)" == "$REL" ]] && pass "checkout is exactly $REL" || fail "checkout is $(git -C "$REPO" rev-parse HEAD), not $REL"
  [[ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ]] && pass "no tracked file is modified" || fail "tracked files are modified"
  git -C "$REPO" cat-file -e "$APP_BASE^{commit}" 2>/dev/null && pass "audited application commit is present" || fail "audited application commit $APP_BASE is not in this checkout"
  git -C "$REPO" diff --quiet "$APP_BASE" "$REL" -- apps packages infra/aws/lib infra/aws/bin infra/aws/package.json pnpm-lock.yaml infra/aws/db/pending/migrations && pass "application, infrastructure and migration files are identical to the audited commit" || fail "application files differ from the audited commit"
  if python3 "$REL_DIR/integrated_pins.py" check --pins "$PIN" >/dev/null 2>&1; then pass "pin check: PINS OK"; else fail "pin check failed"; fi
  for g in "infra/aws/db/pending/migrations/${MIG}_*.sql" "infra/aws/db/pending/rollback/${MIG}_*.down.sql"; do f="$(cd "$REPO" && compgen -G "$g" | head -1)"; [[ -n "$f" ]] && pass "found $f" || fail "missing $g"; done
}

case "$MODE" in
preflight)
  echo "${B}== PREFLIGHT (read-only) ==${N}"
  checkout_checks
  for t in aws jq psql curl python3 session-manager-plugin; do command -v "$t" >/dev/null && pass "tool present: $t" || fail "tool missing: $t"; done
  acct="$(aws sts get-caller-identity --query Account --output text 2>/dev/null)"; [[ "$acct" == 300094796789 ]] && pass "AWS account 300094796789 (us-west-2)" || fail "wrong AWS account or no AWS access (got '${acct:-none}')"
  if [[ -n "${OGEVIA_TEST_SNAPSHOT:-}" ]]; then cmd "TEST_SNAPSHOT.sh verify $OGEVIA_TEST_SNAPSHOT"
    if bash "${SNAPSHOT_TOOL:-$REL_DIR/cloudshell/TEST_SNAPSHOT.sh}" verify "$OGEVIA_TEST_SNAPSHOT" 2>&1 | grep -q "SNAPSHOT VERIFIED"; then pass "snapshot $OGEVIA_TEST_SNAPSHOT verified (available, manual, ogevia-postgres, encrypted)"; else fail "snapshot not verified"; fi
  else fail "OGEVIA_TEST_SNAPSHOT is not set"; fi
  cmd "TEST_DB_SESSION.sh psql (read-only select)"
  L="$("${DBS[@]}" psql -X -At -c "select current_database()||'|'||count(*)||'|'||max(version) from ogevia_meta.schema_migrations" 2>&1 | tail -1)"
  [[ "$L" == ogevia_sv_test\|*\|$PREV ]] && pass "database ogevia_sv_test, ledger ends at $PREV ($L)" || fail "unexpected database state: $L (expected ogevia_sv_test|<n>|$PREV)"
  if [[ $bad -eq 0 ]]; then echo "${G}PREFLIGHT OK${N}: nothing was changed. Next: bash TEST_RUN_MIGRATION.sh probe"; else echo "${R}PREFLIGHT FAILED ($bad)${N}: fix the FAIL lines above (or send them to Claude). Do not continue."; exit 1; fi;;
probe)
  echo "${B}== PROBE (read-only) ==${N}"
  out="$(ledger probe 2>&1)"; echo "$out"
  if grep -q "PROBE OK" <<<"$out"; then pass "probe: prerequisites present, ${MIG} absent, nothing changed. Next (only after you approve): bash TEST_RUN_MIGRATION.sh apply"; else fail "probe did not pass. Do NOT apply."; exit 1; fi;;
apply)
  echo "${B}== APPLY ${MIG} to TEST (the only write) ==${N}"
  [[ -n "${OGEVIA_TEST_SNAPSHOT:-}" ]] || stop "set OGEVIA_TEST_SNAPSHOT to the verified snapshot id"
  [[ "${OGEVIA_DEPLOY_APPROVAL:-}" =~ ^[A-Za-z0-9._-]{6,64}$ ]] || stop "set OGEVIA_DEPLOY_APPROVAL to your approval reference (6-64 letters, digits, dot, dash, underscore)"
  export OGEVIA_DEPLOY_APPROVAL OGEVIA_TEST_SNAPSHOT
  checkout_checks; [[ $bad -eq 0 ]] || stop "the checkout checks failed; nothing was changed"
  out="$(ledger probe 2>&1)"; echo "$out"
  grep -q "PROBE OK" <<<"$out" || stop "the probe did not pass; nothing was changed"
  pass "probe passed just now"
  note "This will apply migration ${MIG} to the TEST database ogevia_sv_test, with its ledger row, in ONE transaction. Snapshot $OGEVIA_TEST_SNAPSHOT is the restore point."
  read -r -p "Type APPLY-${MIG}-TEST to apply, anything else cancels: " ans
  [[ "$ans" == APPLY-${MIG}-TEST ]] || stop "cancelled; nothing was changed"
  out="$(ledger apply 2>&1)"; echo "$out"
  grep -q "APPLIED ${MIG}" <<<"$out" || stop "apply did not complete (the transaction rolled back, nothing changed)"
  pass "applied"
  out="$(ledger verify 2>&1)"; echo "$out"
  if grep -q "VERIFIED ${MIG}" <<<"$out"; then pass "verified: ledger row with this checkout's checksum, object checks pass. Database step DONE."; else fail "verify failed. Send the output to Claude. Rollback: TEST_DB_SESSION.sh bash TEST_PENDING_LEDGER.sh rollback ${MIG} (needs OGEVIA_DEPLOY_APPROVAL)"; exit 1; fi;;
verify)
  echo "${B}== VERIFY (read-only) ==${N}"
  out="$(ledger verify 2>&1)"; echo "$out"
  if grep -q "VERIFIED ${MIG}" <<<"$out"; then pass "verified"; else fail "not verified"; exit 1; fi;;
esac
