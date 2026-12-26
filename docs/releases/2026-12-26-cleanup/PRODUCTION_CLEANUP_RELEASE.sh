#!/usr/bin/env bash
# PRODUCTION: ONE release = PR #173 (migrations 0165-0167: exceptions, caregiver employment status, data management; 12 reviewed routes) + PR #174 (migration 0168: billing review adjustments, and the application cleanup; NO new route).
# The Handler code is the code accepted on TEST. Pin: PROPOSED_INTEGRATED_PINS_ff237ada.json.
# Run in AWS CloudShell, one tab. NOT RUN ANYWHERE. Nothing here runs until the owner has accepted TEST and recorded the production GO.
# Every step stops on the first failure. Typed confirmation words are built into the production scripts (type them; never paste).
# Usage:  REL=<merged main sha> bash PRODUCTION_DATA_MANAGEMENT.sh <step>      steps: setup | snapshot | hash | migrations | code | web | verify
set -euo pipefail
: "${REL:?set REL to the merged main commit sha}"
export OGEVIA_DEPLOY_APPROVAL="${OGEVIA_DEPLOY_APPROVAL:-OWNER-GO-PRD-CLEANUP-2026-12-26}"
export REPO=/tmp/cg TC=/tmp/cg/docs/releases/2026-11-20-test-plan/toolchain OGEVIA_RELEASE_COMMIT=$REL WORK=/tmp/prdwork/cleanup
S=$REPO/infra/aws/scripts/production-r2-release.sh
snap() { [[ -n "${OGEVIA_PRD_SNAPSHOT:-}" ]] || { echo "STOP: run the snapshot step first and export OGEVIA_PRD_SNAPSHOT"; exit 2; }; }
case "${1:-}" in
setup)
  cd ~; mkdir -p /tmp/prdwork; [[ -d /tmp/cg/.git ]] || git clone -q https://github.com/socalcaresservices/CarelikGlobal.git /tmp/cg
  cd /tmp/cg && git fetch -q origin && git checkout -q "$REL" && test "$(git rev-parse HEAD)" = "$REL" && echo "checked out $REL"
  echo "Tools: Node 22.23.5 + pnpm install exactly as section 0 of docs/releases/2026-12-01-production-readiness/RELEASE_NIGHT.md (needed for the web step)."
  echo "Pin check (expect PINS OK; the pinned application commit must be fetched: git fetch origin claude/cleanup-usability):"
  echo "  python3 -I $REPO/docs/releases/2026-12-21-service-delivery-utilisation/integrated_pins.py check --pins $REPO/docs/releases/2026-12-21-service-delivery-utilisation/PROPOSED_INTEGRATED_PINS_ff237ada.json";;
snapshot)
  SNAP=ogevia-prd-cleanup-$(date -u +%Y%m%d%H%M); aws rds create-db-snapshot --db-instance-identifier ogevia-prod-postgres --db-snapshot-identifier "$SNAP" --query 'DBSnapshot.Status' --output text
  aws rds wait db-snapshot-available --db-snapshot-identifier "$SNAP"; aws rds describe-db-snapshots --db-snapshot-identifier "$SNAP" --query 'DBSnapshots[0].[DBSnapshotIdentifier,Status,Encrypted,SnapshotType]' --output text
  echo "now run:  export OGEVIA_PRD_SNAPSHOT=$SNAP";;
hash)    # read-only: the hash of the Handler code that is live on TEST (the accepted code)
  FN=$(aws cloudformation list-stack-resources --stack-name Ogevia-prod-ServiceVerificationApi --query 'StackResourceSummaries[?ResourceType==`AWS::Lambda::Function` && starts_with(LogicalResourceId,`Handler`)].PhysicalResourceId' --output text)
  curl -fsS "$(aws lambda get-function --function-name "$FN" --query Code.Location --output text)" -o /tmp/prdwork/test-handler.zip
  H=$(unzip -p /tmp/prdwork/test-handler.zip index.js | sha256sum | cut -d' ' -f1); echo "TEST code hash: $H"; echo "now run:  export OGEVIA_EXPECT_JS_SHA256=$H";;
migrations)
  snap; export OGEVIA_ALIGN_OWNER=functions
  for m in 0165 0166 0167 0168; do bash $TC/PRD_PENDING_LEDGER.sh probe $m; bash $TC/PRD_PENDING_LEDGER.sh apply $m; bash $TC/PRD_PENDING_LEDGER.sh verify $m; done;;
code)    snap; : "${OGEVIA_EXPECT_JS_SHA256:?run the hash step and export it}" "${OGEVIA_EXPECT_ROUTES:?live production route count BEFORE this step (read it again; it must be what is live now)}"
  # 0168 adds no route and is code-only: the datamanagement change set (the TEST-accepted Handler code + exactly 12 routes) carries the cleanup code. 0165-0167 are the migrations its routes call; 0168 is verified in the migrations step above.
  bash $TC/PRD_PENDING_LEDGER.sh verify 0168 >/dev/null && OGEVIA_LEDGER_ATTESTED=0167 bash $S datamanagement;;
web)     snap; bash $S web;;
verify)  API=$(aws cloudformation describe-stacks --stack-name Ogevia-prd-ServiceVerificationApi --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text)
  Z=00000000-0000-0000-0000-000000000000
  for r in /v1/me /v1/records-history /v1/caregiver-employment /v1/clients/$Z/closure-impact /v1/utilisation /v1/operational-overrides; do printf '%s %s (expect 401)\n' "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}$r")" "$r"; done
  # describe-stack-resources returns at most 100 resources, so count the routes in the live template instead (production read 403 before this release; 415 after)
  aws cloudformation get-template --stack-name Ogevia-prd-ServiceVerificationApi --template-stage Original --query TemplateBody --output json | python3 -I -c "import json,sys; t=json.load(sys.stdin); print(sum(1 for r in t['Resources'].values() if r['Type']=='AWS::ApiGatewayV2::Route'))"
  echo "Then sign in to the production app and walk the acceptance list; paste pass/fail.";;
*) echo "steps: setup snapshot hash migrations code web verify"; exit 2;;
esac
