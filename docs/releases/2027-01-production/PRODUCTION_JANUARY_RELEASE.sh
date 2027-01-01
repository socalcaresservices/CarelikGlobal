#!/usr/bin/env bash
# PRODUCTION: the January release as ONE release. Production today: commit 88382526, ledger 168 rows, last 0169.
#   Database: migrations 0170-0185, 0187, 0188 (18). 0186 (shift swap) is HELD and is refused by the tools.
#   API:      the Handler code accepted on TEST + EXACTLY 20 reviewed routes (cprTbReceived, officeAccess, officeProfile, shiftExceptions, assignmentRequests). No shift-swap route.
#   Web:      built from the release commit and published after the routes exist.
#   Office limits stay OFF. They are a per-agency setting the Owner turns on in the app, only after reading and approving the G1 list (step g1).
# Run in AWS CloudShell, one tab. NOT RUN ANYWHERE. Nothing here runs until the Owner has recorded the production GO and the release commit is merged to main.
# Every step stops on the first failure. Typed confirmation words are built into the production tools (type them; never paste). It wraps the existing tools; it adds none.
# Usage:  REL=<merged main sha> bash PRODUCTION_JANUARY_RELEASE.sh <step>
#   read-only:  setup | audit | preflight | counts | routes | hash | verify | g1 | g10
#   CHANGES PRODUCTION:  snapshot (adds one stored snapshot) | migrations | code | web
#   rollback:   rollback-web | rollback-code | rollback-migrations
set -euo pipefail
: "${REL:?set REL to the merged main commit sha}"
[[ "$REL" =~ ^[0-9a-f]{40}$ ]] || { echo "STOP: REL must be the full 40-character commit sha"; exit 2; }
export OGEVIA_DEPLOY_APPROVAL="${OGEVIA_DEPLOY_APPROVAL:-OWNER-GO-PRD-JANUARY-2027}"
export AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER=''
export REPO=/tmp/cg TC=/tmp/cg/docs/releases/2026-11-20-test-plan/toolchain OGEVIA_RELEASE_COMMIT=$REL WORK="${WORK:-/tmp/prdwork/january}"
N=node-v22.23.5-linux-x64
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 COREPACK_HOME=/tmp/prdwork/corepack XDG_CACHE_HOME=/tmp/prdwork/cache npm_config_cache=/tmp/prdwork/npm PATH=/tmp/prdwork/$N/bin:/tmp/prdwork/bin:$PATH
S=$REPO/infra/aws/scripts/production-r2-release.sh
MIGS="0170 0171 0172 0173 0174 0175 0176 0177 0178 0179 0180 0181 0182 0183 0184 0185 0187 0188"
snap() { [[ -n "${OGEVIA_PRD_SNAPSHOT:-}" ]] || { echo "STOP: run the snapshot step first and export OGEVIA_PRD_SNAPSHOT"; exit 2; }; }
at_rel() { [[ "$(git -C "$REPO" rev-parse HEAD 2>/dev/null)" == "$REL" ]] || { echo "STOP: run the setup step first (/tmp/cg is not at REL)"; exit 2; }; }
live_routes() { aws cloudformation get-template --stack-name Ogevia-prd-ServiceVerificationApi --template-stage Original --query TemplateBody --output json | python3 -I -c "import json,sys; t=json.load(sys.stdin); print(sum(1 for r in t['Resources'].values() if r['Type']=='AWS::ApiGatewayV2::Route'))"; }
case "${1:-}" in
setup)   # changes nothing in production: tools and the release checkout under /tmp (the CloudShell home disk is small; a CloudShell restart clears /tmp, so run setup again after one)
  mkdir -p /tmp/prdwork/bin && cd /tmp/prdwork
  [[ -x /tmp/prdwork/$N/bin/node ]] || { curl -fsSO https://nodejs.org/dist/v22.23.5/$N.tar.xz && curl -fsS https://nodejs.org/dist/v22.23.5/SHASUMS256.txt | grep " $N.tar.xz\$" | sha256sum --check - && tar -xJf $N.tar.xz; }
  corepack enable --install-directory /tmp/prdwork/bin
  [[ -d /tmp/cg/.git ]] || git clone -q https://github.com/socalcaresservices/CarelikGlobal.git /tmp/cg
  cd /tmp/cg && git fetch -q origin && git checkout -q "$REL" && test "$(git rev-parse HEAD)" = "$REL" && test -z "$(git status --porcelain --untracked-files=no)" && echo "checked out $REL"
  git merge-base --is-ancestor "$REL" origin/main || { echo "STOP: $REL is not on main. Production is released only from a commit merged to main."; exit 2; }
  pnpm install --frozen-lockfile --store-dir /tmp/prdwork/store >/tmp/prdwork/install.log 2>&1 || { echo "STOP: pnpm install failed; see /tmp/prdwork/install.log"; exit 2; }
  # the CURRENT pin is the one the pin test names INTEGRATED (the file also lists older, superseded pins, so "the first one in the file" is wrong)
  PIN=$(grep -o '^const INTEGRATED = "PROPOSED_INTEGRATED_PINS_[0-9a-f]\{8\}\.json"' infra/aws/test/release-pins.test.ts | grep -o 'PROPOSED_INTEGRATED_PINS_[0-9a-f]\{8\}\.json')
  [[ -n "$PIN" && -f "docs/releases/2026-12-21-service-delivery-utilisation/$PIN" ]] || { echo "STOP: could not read the current pin from release-pins.test.ts"; exit 2; }
  git fetch -q origin claude/youthful-cori-1jojcw 2>/dev/null || true   # the pinned application commit lives on the release branch
  python3 -I docs/releases/2026-12-21-service-delivery-utilisation/integrated_pins.py check --pins "docs/releases/2026-12-21-service-delivery-utilisation/$PIN"
  for m in $MIGS; do test -f infra/aws/db/pending/migrations/${m}_*.sql; done
  echo "JANUARY-SETUP-DONE (pin $PIN; expect PINS OK above)";;
audit)      at_rel; bash $TC/PRD_READONLY_SQL.sh PRD_OWNERSHIP_AUDIT.sql;;       # read-only: every object ogevia_owner does not own
preflight)  at_rel; bash $TC/PRD_READONLY_SQL.sh PRD_JANUARY_PREFLIGHT.sql;;     # read-only: ledger 168/0169 before; only the two hand-over tables; function rows are handled by the migrations step
counts)     at_rel; bash $TC/PRD_READONLY_SQL.sh PRD_JANUARY_COUNTS.sql;;        # read-only, numbers only: run BEFORE migrations and AGAIN after; keep both outputs
g10)        at_rel; bash $TC/PRD_READONLY_SQL.sh PRD_G10_CLIENT_OFFICES.sql;;    # read-only, PRIVATE output (client codes, caregiver names)
g1)         at_rel; bash $TC/PRD_READONLY_SQL.sh PRD_G1_OFFICE_GAIN_LOSS.sql;;   # read-only, PRIVATE output (staff names); run AFTER migrations, BEFORE office limits are turned on
snapshot)
  SNAP=ogevia-prd-january-$(date -u +%Y%m%d%H%M); aws rds create-db-snapshot --db-instance-identifier ogevia-prod-postgres --db-snapshot-identifier "$SNAP" --query 'DBSnapshot.Status' --output text
  aws rds wait db-snapshot-available --db-snapshot-identifier "$SNAP"; aws rds describe-db-snapshots --db-snapshot-identifier "$SNAP" --query 'DBSnapshots[0].[DBSnapshotIdentifier,Status,Encrypted,SnapshotType]' --output text
  echo "now run:  export OGEVIA_PRD_SNAPSHOT=$SNAP";;
hash)    # read-only: the hash of the Handler code that is live on TEST (the accepted code). The TEST stack is the one named Ogevia-prod-...; production is Ogevia-prd-...
  FN=$(aws cloudformation list-stack-resources --stack-name Ogevia-prod-ServiceVerificationApi --query 'StackResourceSummaries[?ResourceType==`AWS::Lambda::Function` && starts_with(LogicalResourceId,`Handler`)].PhysicalResourceId' --output text)
  mkdir -p /tmp/prdwork; curl -fsS "$(aws lambda get-function --function-name "$FN" --query Code.Location --output text)" -o /tmp/prdwork/test-handler.zip
  H=$(unzip -p /tmp/prdwork/test-handler.zip index.js | sha256sum | cut -d' ' -f1); echo "TEST code hash: $H"; echo "now run:  export OGEVIA_EXPECT_JS_SHA256=$H";;
routes)  # read-only: the live production route count (415 expected before this release; 435 after)
  R=$(live_routes); echo "live production routes: $R"; echo "now run:  export OGEVIA_EXPECT_ROUTES=$R";;
migrations)   # CHANGES PRODUCTION. One migration per run, each in one transaction with its ledger row. Resume after a stop with FROM=<migration>.
  # OGEVIA_ALIGN_TABLE_OWNER=tables acts in 0171 only: it hands ogevia.client_qr_cards and ogevia.missing_visit_reason_labels (owned by the admin login in production) to
  # ogevia_owner inside 0171's own transaction, and gives the previous owner every right on them back. Approved by the Owner as part of the GO (PRODUCTION_PLAN.md).
  at_rel; snap; export OGEVIA_ALIGN_OWNER=functions OGEVIA_ALIGN_TABLE_OWNER=tables; mkdir -p /tmp/prdwork
  # BATCH=1 (Owner's choice): type ONE word for the whole reviewed list instead of one per migration. Each migration still runs in its own transaction, is verified, and the
  # run stops at the first that fails. Without BATCH=1 the tool asks for a word per migration, as on the release night.
  if [[ "${BATCH:-}" == 1 ]]; then
    FIRST="${FROM:-${MIGS%% *}}"; WORD="PRODUCTION-APPLY-$FIRST-TO-${MIGS##* }"
    echo "THIS CHANGES THE PRODUCTION DATABASE: $(for m in $MIGS; do [[ "$m" < "$FIRST" ]] || printf '%s ' "$m"; done)(one transaction each, verified after each, stops at the first failure)."
    printf 'Type exactly  %s  to continue: ' "$WORD"; read -r GOT < /dev/tty; [[ "$GOT" == "$WORD" ]] || { echo "STOP: confirmation not given"; exit 2; }
    export OGEVIA_BATCH_CONFIRMED="$WORD"
  fi
  for m in $MIGS; do
    [[ -z "${FROM:-}" || ! "$m" < "$FROM" ]] || continue
    bash $TC/PRD_PENDING_LEDGER.sh apply $m 2>&1 | tee /tmp/prdwork/january-apply-$m.log || true   # the check on the next line decides; a failed apply rolled its transaction back
    grep -q "^VERIFIED $m after apply\.$" /tmp/prdwork/january-apply-$m.log || { echo "STOP at $m: it was not applied and verified. Nothing after it ran. Read the output above; resume with FROM=$m only once the cause is understood."; exit 2; }
  done
  bash $TC/PRD_PENDING_LEDGER.sh verify 0188
  echo "JANUARY-MIGRATIONS-DONE: 0170-0185, 0187, 0188 applied and verified. Run the counts step again and compare with the first output.";;
code)    # CHANGES PRODUCTION
  at_rel; snap; : "${OGEVIA_EXPECT_JS_SHA256:?run the hash step and export it}" "${OGEVIA_EXPECT_ROUTES:?run the routes step and export it (it must be what is live now)}"
  bash $TC/PRD_PENDING_LEDGER.sh verify 0188 >/dev/null && OGEVIA_LEDGER_ATTESTED=0188 bash $S january;;
web)     at_rel; snap; echo "BACKUP FOLDER: ${WORK##*/}"; bash $S web;;   # CHANGES PRODUCTION
verify)  # read-only
  API=$(aws cloudformation describe-stacks --stack-name Ogevia-prd-ServiceVerificationApi --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text); Z=00000000-0000-0000-0000-000000000000
  for r in /v1/me /v1/office-access /v1/office-profile /v1/caregivers/$Z/shift-exceptions /v1/shift-override /v1/assignment-change-requests /v1/records-history; do printf '%s %s (expect 401)\n' "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}$r")" "$r"; done
  printf '%s POST /v1/shift-swaps (expect 404: held)\n' "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' -X POST "${API%/}/v1/shift-swaps")"
  echo "live production routes: $(live_routes) (expect the count before the code step + 20)"
  echo "Then sign in to the production app and walk the acceptance list in PRODUCTION_PLAN.md; record pass or fail for each.";;
rollback-web)   at_rel; bash $S rollback-web;;
rollback-code)  at_rel; bash $S rollback-january;;
rollback-migrations)   # newest first, one per run; stops on the first failure. Needs the web and code rolled back first. TO=<migration> rolls back down to and including it (default 0170).
  at_rel; for m in $(echo $MIGS | tr ' ' '\n' | sort -r); do [[ "$m" < "${TO:-0170}" ]] && break; bash $TC/PRD_PENDING_LEDGER.sh rollback $m; done;;
*) echo "steps: setup audit preflight counts snapshot hash routes migrations code web verify g1 g10 | rollback-web rollback-code rollback-migrations"; exit 2;;
esac
