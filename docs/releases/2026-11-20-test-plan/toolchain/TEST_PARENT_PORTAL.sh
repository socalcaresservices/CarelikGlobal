#!/usr/bin/env bash
# Parent Portal TEST release helper (migrations 0141-0144; switches familySigning and language). TEST ONLY: it refuses anything that is not account 300094796789, us-west-2,
# database ogevia_sv_test and the Ogevia-prod-* stacks (the project's TEST stacks; Ogevia-prd-* and ogevia_prd are PRODUCTION and are never named, read or changed here).
# It adds no new deployment logic: it runs the existing, tested TEST_PENDING_LEDGER.sh and TEST_R2_N8_SWITCH.sh, but stops at the FIRST failure, keeps the rollback capture in
# your HOME folder (it survives a CloudShell reset; /tmp does not) and checks the deployed version. Run it with `bash`, never `source` it.
#
#   OGEVIA_EXPECT_COMMIT=<sha> OGEVIA_DEPLOY_APPROVAL=<ref> OGEVIA_TEST_SNAPSHOT=<id> bash TEST_PARENT_PORTAL.sh preflight        read-only
#   ... bash TEST_PARENT_PORTAL.sh db                                  0141, 0142, 0143, 0144: probe, apply, verify each; stops at the first failure   [APPROVAL: typed word]
#   ... OGEVIA_EXTRA_RECIPIENT=<addresses> bash TEST_PARENT_PORTAL.sh deploy familySigning|language              API + web, one switch per run                   [APPROVAL: typed word]
#   ... bash TEST_PARENT_PORTAL.sh confirm                             read-only: the deployed web build must carry the release commit
#   ... bash TEST_PARENT_PORTAL.sh rollback <familySigning|language> <web|routes|api>                           newest first                                    [APPROVAL: typed word]
#   ... bash TEST_PARENT_PORTAL.sh rollback-db <0144|0143|0142|0141>                                            newest first                                    [APPROVAL: typed word]
# OGEVIA_NO_CONFIRM=1 skips the typed words (automated test only).
set -euo pipefail
set +x +H
umask 077
stop() { echo "STOP: $*" >&2; exit 2; }
[[ "${BASH_SOURCE[0]}" == "$0" ]] || { echo "STOP: run this with bash, do not source it" >&2; return 2 2>/dev/null || exit 2; }

MODE="${1:-}"; ARG="${2:-}"
case "$MODE" in preflight|db|deploy|confirm|rollback|rollback-db) ;; *) stop "usage: preflight | db | deploy <familySigning|language> | confirm | rollback <switch> <web|routes|api> | rollback-db <migration>";; esac
TC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="${REPO:-$(cd "$TC/../../../.." && pwd)}"
ACCOUNT=300094796789; export AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER='' CDK_DISABLE_CLI_TELEMETRY=true
REFS="${OGEVIA_REFS_DIR:-$HOME/ogevia-rollback-refs}"          # durable: under HOME, not /tmp
WORK="${WORK:-/tmp/r2work}"                                     # disposable tooling and caches only; nothing in it is needed for a rollback
A() { aws --cli-connect-timeout 5 --cli-read-timeout 30 "$@"; }
confirm() { local got; echo; echo "$2"; if [[ "${OGEVIA_NO_CONFIRM:-}" == 1 ]]; then return 0; fi
  printf 'Type exactly  %s  to continue: ' "$1" > /dev/tty; read -r got < /dev/tty; [[ "$got" == "$1" ]] || stop "confirmation not given"; }
note() { mkdir -p "$REFS"; chmod 700 "$REFS"; printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >> "$REFS/parent-portal-progress.txt"; }
led() { bash "$TC/TEST_DB_SESSION.sh" bash "$TC/TEST_PENDING_LEDGER.sh" "$@"; }

APPBASE="$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['applicationCommit'])" "$TC/PINS_0109.json")"

preflight() {   # $1 = need-snapshot|no-snapshot ; $2 = skip-disk (read-only checks and rollbacks must never be blocked by low space)
  local c
  for c in aws jq git psql python3 curl sha256sum; do command -v "$c" >/dev/null || stop "$c is not installed in this shell"; done
  # 1. Nothing here may point at production.
  local v
  for v in PGDATABASE PGHOST AWS_PROFILE REPO WORK OGEVIA_SWITCH OGEVIA_TEST_SNAPSHOT OGEVIA_REFS_DIR; do
    [[ "${!v:-}" =~ [Pp][Rr][Dd]|[Pp]roduction ]] && stop "$v mentions production ('${!v}'): this helper is TEST only"
  done
  [[ "${PGDATABASE:-ogevia_sv_test}" == ogevia_sv_test ]] || stop "PGDATABASE must be ogevia_sv_test (got '$PGDATABASE')"
  export PGDATABASE=ogevia_sv_test
  # 2. Account and region.
  [[ "$(A sts get-caller-identity --query Account --output text)" == "$ACCOUNT" ]] || stop "this shell is not AWS account $ACCOUNT"
  echo "OK account $ACCOUNT, region us-west-2"
  # 3. The checkout is exactly the release commit, clean, and its application files equal the audited application commit.
  [[ -n "${OGEVIA_EXPECT_COMMIT:-}" ]] || stop "set OGEVIA_EXPECT_COMMIT to the release commit you were given"
  COMMIT="$(git -C "$REPO" rev-parse HEAD)"
  [[ "$COMMIT" == "$OGEVIA_EXPECT_COMMIT" ]] || stop "this checkout is $COMMIT, not the release commit $OGEVIA_EXPECT_COMMIT (git fetch origin claude/family-portal-test && git checkout <sha>)"
  [[ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ]] || stop "the checkout has local changes"
  git -C "$REPO" cat-file -e "$APPBASE^{commit}" 2>/dev/null || stop "the application commit $APPBASE is not in this checkout"
  git -C "$REPO" diff --quiet "$APPBASE" "$COMMIT" -- apps packages infra/aws/lib infra/aws/bin infra/aws/package.json pnpm-lock.yaml infra/aws/db/pending/migrations || stop "application, infrastructure or migration files differ from the application commit $APPBASE"
  for m in 0141_family_relationship_and_signing_authority 0142_family_visit_signing 0143_family_signing_reminders 0144_user_language; do
    [[ -f "$REPO/infra/aws/db/pending/migrations/$m.sql" && -f "$REPO/infra/aws/db/pending/rollback/$m.down.sql" ]] || stop "missing migration or rollback file for $m"
  done
  echo "OK release commit $COMMIT (application commit $APPBASE), clean checkout, migrations and rollbacks present"
  # 4. The TEST stacks exist (the TEST stacks are named Ogevia-prod-*; no Ogevia-prd-* stack is read).
  local s st
  for s in Ogevia-prod-ServiceVerificationApi Ogevia-prod-WebHosting; do
    st="$(A cloudformation describe-stacks --stack-name "$s" --query 'Stacks[0].StackStatus' --output text)" || stop "cannot read stack $s"
    [[ "$st" == CREATE_COMPLETE || "$st" == UPDATE_COMPLETE ]] || stop "stack $s is $st (not a settled state)"
  done
  echo "OK TEST stacks Ogevia-prod-ServiceVerificationApi and Ogevia-prod-WebHosting are settled"
  # 5. Approval reference, disk space, snapshot.
  [[ -n "${OGEVIA_DEPLOY_APPROVAL:-}" ]] || stop "set OGEVIA_DEPLOY_APPROVAL to your TEST approval reference"
  mkdir -p "$REFS" "$WORK"; chmod 700 "$REFS"
  local need_mb="${OGEVIA_MIN_HOME_MB:-150}"   # one capture is about 65 MB (rt2n1 60 MB, rt2n2 62 MB, rt2n7 67 MB); this leaves room for it plus a margin
  if [[ "${2:-}" != skip-disk ]]; then
  [[ "$(df -Pk "$REFS" | awk 'NR==2{print $4}')" -ge $(( need_mb * 1024 )) ]] || stop "less than $need_mb MB free where the rollback captures are kept ($REFS); free space first (read-only list: bash $TC/EVALUATE_CLOUDSHELL_HOME.sh)"
  [[ "$(df -Pk "$WORK" | awk 'NR==2{print $4}')" -ge 1048576 ]] || stop "less than 1 GB free for the build tooling ($WORK); set WORK to a folder with space"
  fi
  echo "OK rollback captures go to $REFS (durable); build tooling goes to $WORK (disposable)"
  if [[ "$1" == need-snapshot ]]; then
    [[ -n "${OGEVIA_TEST_SNAPSHOT:-}" ]] || stop "set OGEVIA_TEST_SNAPSHOT to a fresh available snapshot of ogevia-postgres"
    local info age
    info="$(A rds describe-db-snapshots --db-snapshot-identifier "$OGEVIA_TEST_SNAPSHOT" --query 'DBSnapshots[0].{i:DBInstanceIdentifier,s:Status,t:SnapshotCreateTime}' --output json)" || stop "cannot read snapshot $OGEVIA_TEST_SNAPSHOT"
    [[ "$(jq -r .i <<<"$info")" == ogevia-postgres && "$(jq -r .s <<<"$info")" == available ]] || stop "snapshot $OGEVIA_TEST_SNAPSHOT is not an available snapshot of ogevia-postgres"
    age=$(( $(date +%s) - $(date -d "$(jq -r .t <<<"$info")" +%s 2>/dev/null || echo 0) ))
    [[ "$age" -ge -300 && "$age" -le 86400 ]] || stop "snapshot $OGEVIA_TEST_SNAPSHOT is older than 24 hours; take a fresh one"
    echo "OK snapshot $OGEVIA_TEST_SNAPSHOT of ogevia-postgres, available, taken $((age / 60)) min ago"
  fi
  # 6. The database session itself re-checks account, instance, host and security group; here we also read the ledger.
  local row
  row="$(bash "$TC/TEST_DB_SESSION.sh" psql -X -At -c "select current_database()||'|'||count(*)||'|'||max(version) from ogevia_meta.schema_migrations")" || stop "cannot read the TEST database ledger"
  [[ "${row%%|*}" == ogevia_sv_test ]] || stop "connected to '${row%%|*}', not ogevia_sv_test"
  echo "OK database ogevia_sv_test, ledger rows|last: ${row#*|}"
  echo "PREFLIGHT OK: TEST ONLY (account $ACCOUNT, us-west-2, ogevia_sv_test, stacks Ogevia-prod-*). Nothing was changed."
}

MIGS_ALL="0141 0142 0143 0144"
db_stop() {   # $1 migration, $2 step, $3 applied-so-far
  echo >&2; echo "=== STOPPED at $1 ($2). Nothing after it was run. ===" >&2
  echo "Applied in this run before the stop: ${3:-none}" >&2
  case "$2" in
    probe) echo "$1 was NOT changed. A probe failure means a prerequisite is missing or the objects already exist. Send me this output; do not continue." >&2;;
    apply) echo "$1 is NOT applied: each migration runs in ONE transaction that rolled back. Earlier migrations in this run stay applied; they are additive and change nothing visible while the switches are OFF. Send me this output." >&2;;
    verify) echo "$1 WAS applied but its post-check failed. Do not continue. Roll it back first: bash $0 rollback-db $1   then send me this output." >&2;;
  esac
  echo "To undo what this run applied (newest first): bash $0 rollback-db <migration>" >&2
  note "db STOPPED at $1 step $2; applied before: ${3:-none}"
  exit 1
}

case "$MODE" in
preflight) preflight need-snapshot;;
db)
  preflight need-snapshot
  confirm "DB-TEST-0141-0144" "APPROVAL: applies migrations 0141, 0142, 0143 and 0144 to the TEST database ogevia_sv_test, one transaction each, from snapshot $OGEVIA_TEST_SNAPSHOT. All four are additive. Approval reference: $OGEVIA_DEPLOY_APPROVAL"
  export REPO OGEVIA_DEPLOY_APPROVAL OGEVIA_TEST_SNAPSHOT
  applied=""
  for m in $MIGS_ALL; do
    if led verify "$m" >/dev/null 2>&1; then echo "== $m is already applied and verified: skipped"; applied="$applied $m(already)"; continue; fi
    echo "== $m probe";  led probe "$m"  || db_stop "$m" probe "$applied"
    echo "== $m apply";  led apply "$m"  || db_stop "$m" apply "$applied"
    echo "== $m verify"; led verify "$m" || db_stop "$m" verify "$applied $m"
    applied="$applied $m"; note "db $m applied and verified"
  done
  echo "DB DONE: 0141 0144 applied and verified (or already were):$applied. Next: bash $0 deploy familySigning";;
deploy)
  case "$ARG" in familySigning) NEEDS="0141 0142 0143"; ON_DEFAULT="homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn,coverageReadiness,seriesDecisions,staffDuplicates,importRollback,operationsReadiness,emailBounce,familyAccess";;
    language) NEEDS="0143 0144"; ON_DEFAULT="homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn,coverageReadiness,seriesDecisions,staffDuplicates,importRollback,operationsReadiness,emailBounce,familyAccess,familySigning";;
    *) stop "usage: deploy <familySigning|language>";; esac
  preflight no-snapshot
  : "${OGEVIA_EXTRA_RECIPIENT:?set OGEVIA_EXTRA_RECIPIENT to the approved TEST test addresses, comma separated}"
  export REPO OGEVIA_DEPLOY_APPROVAL
  for m in $NEEDS; do led verify "$m" >/dev/null 2>&1 || stop "migration $m is not applied and verified in TEST: run  bash $0 db  first"; done
  echo "OK the database has $NEEDS applied and verified"
  [[ "$ARG" != language ]] || [[ -f "$REFS/rt2n8-familySigning.done" ]] || echo "NOTE: run familySigning first (the language stage keeps it ON)"
  RT="$REFS/rt2n8-$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "$REFS/logs"; OUTF="$REFS/logs/deploy-$ARG-$(date -u +%Y%m%dT%H%M%SZ).log"   # kept: the full output survives scrollback and a CloudShell reset
  note "deploy $ARG starting; capture $RT; commit $COMMIT"
  echo "APPROVAL: the next program asks you to type  DEPLOY-TEST-$ARG  before it changes anything. Rollback capture (durable): $RT"
  set +e
  OGEVIA_SWITCH="$ARG" OGEVIA_SWITCHES_ON="${OGEVIA_SWITCHES_ON:-$ON_DEFAULT}" OGEVIA_RELEASE_COMMIT="$COMMIT" OGEVIA_APP_BASE="$APPBASE" WORK="$WORK" RT2N8_DIR="$RT" OGEVIA_EXTRA_RECIPIENT="$OGEVIA_EXTRA_RECIPIENT" \
    bash "$TC/TEST_R2_N8_SWITCH.sh" deploy 2>&1 | tee "$OUTF"
  rc="${PIPESTATUS[0]}"; set -e
  if [[ "$rc" != 0 ]]; then
    note "deploy $ARG FAILED (exit $rc); capture $RT"
    echo >&2; echo "=== DEPLOY $ARG FAILED (exit $rc). The capture is kept at $RT; the full output is in $OUTF ===" >&2
    echo "--- last 25 lines of the output ---" >&2; tail -25 "$OUTF" >&2; echo "---" >&2
    echo "Read the last lines above: if they say the API or web was already changed, roll back newest first:" >&2
    echo "  RT2N8_DIR=$RT bash $0 rollback $ARG web ; ... routes ; ... api     (each asks for its own typed word)" >&2
    echo "If it stopped before any change (a STOP: line at the gate or the capture), nothing was changed. Send me the output either way." >&2
    exit 1
  fi
  grep -q "^API OK: new Handler code live" "$OUTF" && grep -q "the bundle carries commit $COMMIT" "$OUTF" || { note "deploy $ARG finished but the version lines are missing"; stop "the deploy ended but the 'API OK' and 'bundle carries commit $COMMIT' lines were not both printed: do not treat it as deployed; send me the output"; }
  : > "$REFS/rt2n8-$ARG.done"; echo "$COMMIT $RT" > "$REFS/rt2n8-$ARG.done"
  note "deploy $ARG OK; commit $COMMIT; capture $RT"
  echo; echo "DEPLOYED AND VERSION CONFIRMED (this run): $ARG, release commit $COMMIT"; grep -E "^(API OK|PASS the bundle carries|PASS built for TEST)" "$OUTF" || true
  echo "Keep $RT (it is the rollback reference). Next: $( [[ "$ARG" == familySigning ]] && echo "bash $0 deploy language" || echo "bash $0 confirm, then the acceptance table" )";;
confirm)
  preflight no-snapshot skip-disk
  SITE="$(A cloudformation describe-stacks --stack-name Ogevia-prod-WebHosting --query "Stacks[0].Outputs[?OutputKey=='WebOrigin'].OutputValue" --output text)"
  [[ "$SITE" == https://* ]] || stop "cannot read the TEST site address"
  IDX="$(curl -fsS --max-time 60 "$SITE/index.html")" || stop "cannot fetch $SITE/index.html"
  ASSET="$(grep -o 'assets/index-[A-Za-z0-9_-]*\.js' <<<"$IDX" | head -1)"; [[ -n "$ASSET" ]] || stop "index.html references no main script"
  JS="$(curl -fsS --max-time 60 "$SITE/$ASSET")" || stop "cannot fetch the main script"
  got="$(grep -o 'VITE_APP_VERSION:"[^"]*"' <<<"$JS" | head -1 || true)"
  echo "site: $SITE"; echo "deployed web build: ${got:-none found}"; echo "release commit:     $COMMIT"
  [[ "$got" == "VITE_APP_VERSION:\"$COMMIT\"" ]] || stop "the deployed web build is NOT the release commit: record nothing as TEST-verified"
  grep -q 'VITE_APP_ENV:"test"' <<<"$JS" || stop "the bundle is not built for TEST"
  echo "CONFIRMED: the deployed TEST web build is release commit $COMMIT (built for TEST). The API Handler version is confirmed by the 'API OK' line of each deploy run.";;
rollback)
  case "$ARG" in familySigning|language) ;; *) stop "usage: rollback <familySigning|language> <web|routes|api>";; esac
  case "${3:-}" in web|routes|api) ;; *) stop "usage: rollback <familySigning|language> <web|routes|api>";; esac
  preflight no-snapshot skip-disk
  : "${OGEVIA_EXTRA_RECIPIENT:?set OGEVIA_EXTRA_RECIPIENT as for the deploy}"
  # the capture of THIS switch only: never "the newest folder" (after both switches are deployed that is the other switch's capture)
  RT="${RT2N8_DIR:-}"
  if [[ -z "$RT" && -s "$REFS/rt2n8-$ARG.done" ]]; then RT="$(awk '{print $2}' "$REFS/rt2n8-$ARG.done")"; fi
  [[ -n "$RT" && -d "$RT" ]] || stop "no recorded capture for $ARG (it has no completed deploy in $REFS). Set RT2N8_DIR to the capture folder of the $ARG run to undo, e.g. ls -d $REFS/rt2n8-2*"
  echo "Using capture $RT"; export REPO OGEVIA_DEPLOY_APPROVAL
  case "$ARG" in familySigning) ON_DEFAULT="homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn,coverageReadiness,seriesDecisions,staffDuplicates,importRollback,operationsReadiness,emailBounce,familyAccess";;
    language) ON_DEFAULT="homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn,coverageReadiness,seriesDecisions,staffDuplicates,importRollback,operationsReadiness,emailBounce,familyAccess,familySigning";; esac
  note "rollback $ARG ${3} using $RT"
  OGEVIA_SWITCH="$ARG" OGEVIA_SWITCHES_ON="${OGEVIA_SWITCHES_ON:-$ON_DEFAULT}" OGEVIA_RELEASE_COMMIT="$COMMIT" OGEVIA_APP_BASE="$APPBASE" WORK="$WORK" RT2N8_DIR="$RT" OGEVIA_EXTRA_RECIPIENT="$OGEVIA_EXTRA_RECIPIENT" \
    bash "$TC/TEST_R2_N8_SWITCH.sh" "rollback-$3";;
rollback-db)
  case "$ARG" in 0141|0142|0143|0144) ;; *) stop "usage: rollback-db <0144|0143|0142|0141> (newest first)";; esac
  preflight no-snapshot skip-disk
  confirm "ROLLBACK-DB-TEST-$ARG" "APPROVAL: rolls migration $ARG back in the TEST database (one transaction). Roll back the API and web FIRST. 0142 refuses once a portal signature exists; 0143 and 0144 discard reminder history and saved languages."
  export REPO OGEVIA_DEPLOY_APPROVAL
  note "rollback-db $ARG"; led rollback "$ARG";;
esac
