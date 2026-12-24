#!/usr/bin/env bash
# PRODUCTION go-live: migrations 0161-0164, code, serviceDelivery routes, access mode, web. Run in AWS CloudShell, one tab.
# Every step stops on the first failure. Typed confirmation words are built into the production scripts (type them; never paste).
# Usage:  REL=<merged main sha> bash PRODUCTION_GO_LIVE.sh <step>     steps: setup | snapshot | migrations | code | routes | access | web | verify
set -euo pipefail
: "${REL:?set REL to the merged main commit sha}"
export OGEVIA_DEPLOY_APPROVAL="${OGEVIA_DEPLOY_APPROVAL:-OWNER-GO-PRD-GOLIVE-2026-12-24}"
export REPO=/tmp/cg TC=/tmp/cg/docs/releases/2026-11-20-test-plan/toolchain OGEVIA_RELEASE_COMMIT=$REL WORK=/tmp/prdwork/golive
S=$REPO/infra/aws/scripts/production-r2-release.sh
snap() { [[ -n "${OGEVIA_PRD_SNAPSHOT:-}" ]] || { echo "STOP: run the snapshot step first and export OGEVIA_PRD_SNAPSHOT"; exit 2; }; }
case "${1:-}" in
setup)
  rm -rf /tmp/cg; mkdir -p /tmp/prdwork; git clone -q https://github.com/socalcaresservices/CarelikGlobal.git /tmp/cg; cd /tmp/cg; git checkout -q "$REL"; test "$(git rev-parse HEAD)" = "$REL" && echo "checked out $REL"
  echo "Then install tools exactly as section 0 of docs/releases/2026-12-01-production-readiness/RELEASE_NIGHT.md (Node 22.23.5 + pnpm install), and run: python3 -I $REPO/docs/releases/2026-12-21-service-delivery-utilisation/integrated_pins.py check --pins $REPO/docs/releases/2026-12-21-service-delivery-utilisation/PROPOSED_INTEGRATED_PINS_c3fbe901.json  (expect PINS OK)";;
snapshot)
  SNAP=ogevia-prd-golive-$(date -u +%Y%m%d%H%M); aws rds create-db-snapshot --db-instance-identifier ogevia-prod-postgres --db-snapshot-identifier "$SNAP" --query 'DBSnapshot.Status' --output text
  aws rds wait db-snapshot-available --db-snapshot-identifier "$SNAP"; aws rds describe-db-snapshots --db-snapshot-identifier "$SNAP" --query 'DBSnapshots[0].[DBSnapshotIdentifier,Status,Encrypted,SnapshotType]' --output text
  echo "now run:  export OGEVIA_PRD_SNAPSHOT=$SNAP";;
migrations)
  snap; export OGEVIA_ALIGN_OWNER=functions
  for m in 0161 0162 0163 0164; do bash $TC/PRD_PENDING_LEDGER.sh probe $m; bash $TC/PRD_PENDING_LEDGER.sh apply $m; bash $TC/PRD_PENDING_LEDGER.sh verify $m; done;;
code)    snap; : "${OGEVIA_EXPECT_JS_SHA256:?hash of the TEST Handler index.js (see RELEASE_NIGHT.md section 6)}" "${OGEVIA_EXPECT_ROUTES:?live route count (expect 386)}"; OGEVIA_LEDGER_ATTESTED=0164 bash $S code;;
routes)  snap; : "${OGEVIA_EXPECT_ROUTES:?live route count (expect 386)}"; OGEVIA_LEDGER_ATTESTED=0164 bash $S servicedelivery;;
access)  snap; OGEVIA_EXPECT_ROUTES=403 OGEVIA_SD_ACCESS_MODE=all OGEVIA_LEDGER_ATTESTED=0164 bash $S sdaccess;;
web)     snap; bash $S web;;
verify)  API=$(aws cloudformation describe-stacks --stack-name Ogevia-prd-ServiceVerificationApi --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text)
  for r in /v1/me /v1/utilisation /v1/service-delivery /v1/operational-overrides /v1/care-reports /v1/family/me; do printf '%s %s (expect 401)\n' "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}$r")" "$r"; done
  aws cloudformation describe-stack-resources --stack-name Ogevia-prd-ServiceVerificationApi --query "length(StackResources[?ResourceType=='AWS::ApiGatewayV2::Route'])" --output text
  echo "Then sign in to the production app and walk the smoke list in the reply; paste pass/fail.";;
*) echo "steps: setup snapshot migrations code routes access web verify"; exit 2;;
esac
