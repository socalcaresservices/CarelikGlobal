#!/usr/bin/env bash
# ONE consolidated TEST procedure: migrations 0165, 0166, 0167, then the code and web (switch dataManagement), then the post-deploy check and a final status report.
# TEST ONLY (ogevia_sv_test, stacks Ogevia-prod-*). Owner-run in CloudShell. Production is never touched. Every database command goes through TEST_DB_SESSION.sh.
# Needs: OGEVIA_TEST_SNAPSHOT (id of a fresh RDS snapshot of ogevia-postgres), OGEVIA_DEPLOY_APPROVAL (any value you choose, e.g. owner-2026-12-26-data-mgmt), repo checkout at REPO.
# Optional: OGEVIA_SD_ACCESS (owner|management|all; default all for this acceptance pass).
set -euo pipefail
set +x +H
umask 077
stop() { echo "STOP: $*" >&2; exit 2; }
REPO="${REPO:-/tmp/ogevia}"; cd "$REPO"
: "${OGEVIA_TEST_SNAPSHOT:?set OGEVIA_TEST_SNAPSHOT to a fresh RDS snapshot id}"; : "${OGEVIA_DEPLOY_APPROVAL:?set OGEVIA_DEPLOY_APPROVAL}"
export OGEVIA_SD_ACCESS="${OGEVIA_SD_ACCESS:-all}"
TC=docs/releases/2026-11-20-test-plan/toolchain; export TC
STATUS=docs/releases/2026-12-25-data-management; REPORT=""
say() { echo "$*"; REPORT="$REPORT$*"$'\n'; }
echo "== 1. Preflight"
[[ -z "$(git status --porcelain)" ]] || stop "the checkout is not clean"
git fetch -q origin claude/exceptions-employment && git checkout -q --detach origin/claude/exceptions-employment
COMMIT="$(git rev-parse HEAD)"; export OGEVIA_RELEASE_COMMIT="$COMMIT"
PINFILE=docs/releases/2026-12-21-service-delivery-utilisation/PROPOSED_INTEGRATED_PINS_f6c52759.json   # the pin for this release candidate (re-pinned at the application commit it names); other pin files in that folder are older candidates
PINOUT="$(python3 docs/releases/2026-12-21-service-delivery-utilisation/integrated_pins.py check --pins "$PINFILE" 2>&1)" || { echo "$PINOUT" >&2; stop "pin check failed"; }
echo "$PINOUT"
say "release commit: $COMMIT"
if [[ -n "${RESUME_AFTER_DB:-}" ]]; then
  echo "RESUME_AFTER_DB set: migrations are not applied again; each is only verified"
  for m in 0165 0166 0167; do bash "$TC/TEST_DB_SESSION.sh" bash "$TC/TEST_PENDING_LEDGER.sh" verify "$m" || stop "verify $m failed"; done
  say "migrations 0165-0167: already applied, verified"
else
# probe 0165 checks that 0164 is recorded and 0165 is absent; 0166 and 0167 are probed by their own apply (each needs the one before)
bash "$TC/TEST_DB_SESSION.sh" bash "$TC/TEST_PENDING_LEDGER.sh" probe 0165 || stop "probe 0165 failed (0164 must be recorded and 0165 absent)"
say "preflight: ok (0164 present, 0165 absent)"
echo "== 2. Migrations 0165, 0166, 0167 in order (each verified before the next; a failure stops here and leaves the earlier ones recorded)"
DONE=""
for m in 0165 0166 0167; do
  if ! bash "$TC/TEST_DB_SESSION.sh" bash "$TC/TEST_PENDING_LEDGER.sh" apply "$m"; then
    echo "FAILED at $m. Applied so far: ${DONE:-none}. The ledger script applies each file in one transaction, so $m itself left nothing behind." >&2
    echo "To undo what was applied, newest first: bash \$TC/TEST_DB_SESSION.sh bash \$TC/TEST_PENDING_LEDGER.sh rollback <migration>" >&2; exit 3; fi
  bash "$TC/TEST_DB_SESSION.sh" bash "$TC/TEST_PENDING_LEDGER.sh" verify "$m" || { echo "VERIFY FAILED at $m. Do not continue; roll back $m then earlier ones." >&2; exit 3; }
  DONE="$DONE $m"; say "migration $m: applied and verified"
done
fi
AVAIL_MB="$(df -Pm "$HOME" | awk 'NR==2{print $4}')"
[[ "${AVAIL_MB:-0}" -ge 400 ]] || stop "only ${AVAIL_MB:-0} MB free in $HOME (need 400). Nothing was changed. Run: bash docs/releases/rollback-archive/ROLLBACK_ARCHIVE.sh status   then archive-all (after the bucket exists). Never delete rollback folders by hand."
export REPO
echo "== 3. Code and web (switch dataManagement: exactly 12 routes, new Handler code, SERVICE_DELIVERY_ACCESS=$OGEVIA_SD_ACCESS)"
export OGEVIA_APP_BASE="$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['applicationCommit'])" "$PINFILE")" WORK="${WORK:-/tmp/r2work}"; mkdir -p "$WORK"
export OGEVIA_EXTRA_RECIPIENT="$(grep -o 'OGEVIA_EXTRA_RECIPIENT=[^ ]*' docs/releases/2026-12-21-service-delivery-utilisation/TEST_APPLY_DEPLOY_0156.md | head -1 | cut -d= -f2)"
export OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn,coverageReadiness,seriesDecisions,careDecisions,staffDuplicates,importRollback,operationsReadiness,emailBounce,familyAccess,familySigning,language,parentPortalOffice,serviceDelivery
export RT2N8_DIR="$HOME/ogevia-rollback-refs/rt2n8-dataManagement-$(date +%Y%m%d%H%M)"
if ! OGEVIA_SWITCH=dataManagement bash "$TC/TEST_R2_N8_SWITCH.sh"; then
  echo "CODE/WEB STEP FAILED OR STOPPED. The database already has 0165-0167 (additive; the old code keeps working). Nothing is half-deployed if the gate stopped before changing anything." >&2
  echo "Rollback of the code: OGEVIA_SWITCH=dataManagement bash \$TC/TEST_R2_N8_SWITCH.sh rollback-web, then rollback-api." >&2; exit 4; fi
say "code and web: deployed (dataManagement)"
# keep CloudShell small: copy this run's rollback reference to the private S3 archive when it exists (verified; the local folder is left in place)
if aws s3api head-bucket --bucket "ogevia-rollback-archive-300094796789-us-west-2" >/dev/null 2>&1; then
  bash docs/releases/rollback-archive/ROLLBACK_ARCHIVE.sh archive "$(basename "$RT2N8_DIR")" && say "rollback reference archived to S3" || echo "WARNING: archiving the rollback reference failed; the local copy is intact" >&2
else echo "NOTE: the rollback archive bucket does not exist yet (ROLLBACK_ARCHIVE.sh setup); the rollback reference stays in $RT2N8_DIR"; fi
echo "== 4. Post-deploy check"
bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_POST_DEPLOY_CHECK.sh "$COMMIT" on | tee /tmp/postdeploy.out
grep -q "POST-DEPLOY CHECK OK" /tmp/postdeploy.out && say "post-deploy check: OK" || { echo "POST-DEPLOY CHECK FAILED" >&2; exit 5; }
echo "== 5. Final status report (paste this back)"
echo "$REPORT"; echo "ledger: $(bash "$TC/TEST_DB_SESSION.sh" psql -X -At -c "select count(*), max(version) from ogevia_meta.schema_migrations")"
echo "TEST ONLY. Production unchanged. Nothing counts as verified on TEST until you confirm the acceptance checklist."
