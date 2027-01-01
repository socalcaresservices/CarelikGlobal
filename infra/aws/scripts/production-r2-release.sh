#!/usr/bin/env bash
# PRODUCTION Release 2, code and web steps. NOT RUN ANYWHERE. Nothing here may run until the owner records the release GO (CLAUDE.md section 0, docs/TESTING_AND_RELEASE_PROCESS.md,
# completed release checklist) AND the database migrations 0113 to 0133 are applied and verified in production (docs/releases/2026-12-01-production-readiness/PRODUCTION_ROLLOUT_PLAN_DRAFT.md).
# Every step is one mode, separately confirmed by a TYPED word, separately reversible. EVERY Release 2 feature switch stays OFF: no route is added, no setting changes.
#   OGEVIA_RELEASE_COMMIT=<merged release sha> OGEVIA_EXPECT_JS_SHA256=<index.js sha256 recorded from the TEST capture> OGEVIA_DEPLOY_APPROVAL=<owner GO reference>
#   OGEVIA_PRD_SNAPSHOT=<manual snapshot id of ogevia-prod-postgres, < 24 h> OGEVIA_EXPECT_ROUTES=<live production route count, 276 today> REPO=<checkout at the release commit> WORK=<work dir under /tmp>
#     bash production-r2-release.sh code            patch the production Handler code only (reviewed change set), verify, keep every route as is
#     bash production-r2-release.sh switches        turn on ALL Release 2 switches in one reviewed change set (81 routes, the 5-minute rule, one identity-policy statement, three Handler variables); needs `code` done first
#     bash production-r2-release.sh decisions       turn on the careDecisions switch ONLY (Approve/Reject: exactly ONE API route, nothing else); needs migration 0138 verified on production and `code` + `switches` done first
#     bash production-r2-release.sh rollback-decisions  put the template captured just before `decisions` back
#     bash production-r2-release.sh family         Parent Portal: turn on familyAccess + familySigning + language + parentPortalOffice (EXACTLY the 28 reviewed API routes, nothing else); needs migrations 0139-0160 verified on production (OGEVIA_LEDGER_ATTESTED=0160) and `code` (with 0160 attested) done first
#     bash production-r2-release.sh datamanagement   migrations 0165-0167 (exceptions, caregiver employment status, data management): ONE reviewed change set = the TEST-accepted Handler code + EXACTLY 12 reviewed API routes; needs 0167 attested and `servicedelivery` done
#     bash production-r2-release.sh rollback-datamanagement   put the template captured just before `datamanagement` back (the 12 routes and the new code go; database rows and additive migrations stay)
#     bash production-r2-release.sh january   January release (migrations 0170-0185, 0187, 0188; 0186 held): ONE reviewed change set = the TEST-accepted Handler code + EXACTLY 20 reviewed API routes (cprTbReceived, officeAccess, officeProfile, shiftExceptions, assignmentRequests); needs 0188 attested. Office limits stay OFF
#     bash production-r2-release.sh rollback-january   put the template captured just before `january` back (the 20 routes and the new code go; database rows and migrations stay)
#     bash production-r2-release.sh servicedelivery   serviceDelivery in the OWNER-ONLY pilot mode: EXACTLY 17 reviewed API routes + the Handler variable SERVICE_DELIVERY_ACCESS=owner; needs 0160 attested, `code` and `family` done (386 routes live)
#     bash production-r2-release.sh rollback-servicedelivery   put the template captured just before `servicedelivery` back
#     bash production-r2-release.sh rollback-family    put the template captured just before `family` back (removes the 28 routes; the Handler code stays)
#     bash production-r2-release.sh web             publish the production web (capture first; existing deploy-production.sh web mode)
#     bash production-r2-release.sh rollback-code   put the captured previous template/code back (CloudFormation update from the saved template)
#     bash production-r2-release.sh rollback-switches  put the template captured just before `switches` back
#     bash production-r2-release.sh rollback-web    put the captured previous web files back
# Order: DATABASE first (PRD_PENDING_LEDGER.sh, 0113 to 0133), then `code`, then `switches`, then `web` (the new screens appear only once their routes exist). `switches` needs node 22 and the installed dependencies in REPO, because it synthesizes the stack from the release commit.
# `web` needs the web dependencies installed in REPO (pnpm install --frozen-lockfile --store-dir under WORK) and Node 22.
set -euo pipefail
set +x +H
umask 077
export AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER='' AWS_CLI_AUTO_PROMPT=off
A() { aws --cli-connect-timeout 5 --cli-read-timeout 60 "$@"; }
stop() { echo "STOP: $*" >&2; exit 2; }
MODE="${1:-}"; case "$MODE" in code|datamanagement|rollback-datamanagement|january|rollback-january|switches|decisions|family|servicedelivery|sdaccess|web|rollback-code|rollback-switches|rollback-decisions|rollback-family|rollback-servicedelivery|rollback-sdaccess|rollback-web) ;; *) stop "usage: code | switches | decisions | family | servicedelivery | web | rollback-code | rollback-switches | rollback-decisions | rollback-family | rollback-servicedelivery | rollback-web";; esac
: "${REPO:?}" "${WORK:?}" "${OGEVIA_RELEASE_COMMIT:?}" "${OGEVIA_DEPLOY_APPROVAL:?}"
[[ "$OGEVIA_DEPLOY_APPROVAL" =~ ^[A-Za-z0-9._-]{6,64}$ ]] || stop "OGEVIA_DEPLOY_APPROVAL must be 6 to 64 characters of A-Za-z0-9._-"
[[ "$WORK" == /tmp/* ]] || stop "WORK must be under /tmp (the CloudShell home disk is small)"
mkdir -p "$WORK"; chmod 700 "$WORK"
[[ "$(A sts get-caller-identity --query Account --output text)" == 300094796789 ]] || stop "wrong account"
[[ "$(git -C "$REPO" rev-parse HEAD)" == "$OGEVIA_RELEASE_COMMIT" && -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ]] || stop "the checkout is not clean at the release commit"
export OGEVIA_UX_SOURCE_ROOT="$REPO"
PLAN="$REPO/infra/aws/scripts/production-r2-release.py"; [[ -f "$PLAN" ]] || stop "missing $PLAN"
ASSETS=cdk-hnb659fds-assets-300094796789-us-west-2
STACK=Ogevia-prd-ServiceVerificationApi; TESTSTACK=Ogevia-prod-ServiceVerificationApi
PREFIX="s3://$ASSETS/ogevia-production-release/$(basename "$WORK")"
exec 9>/tmp/ogevia-production-release.lock; flock -n 9 || stop "another production release is running"
typed() { local got; echo; echo "$2"; printf 'Type exactly  %s  to continue: ' "$1" > /dev/tty; read -r got < /dev/tty; [[ "$got" == "$1" ]] || stop "confirmation not given"; }
fn_of() { A cloudformation list-stack-resources --stack-name "$1" --output json | jq -er '[.StackResourceSummaries[]|select(.ResourceType=="AWS::Lambda::Function" and (.LogicalResourceId|startswith("Handler")))]|if length==1 then .[0].PhysicalResourceId else error("expected one Handler") end'; }
settled() { A cloudformation describe-stacks --stack-name "$1" --query 'Stacks[0].StackStatus' --output text | grep -Eq '^(UPDATE_COMPLETE|CREATE_COMPLETE|UPDATE_ROLLBACK_COMPLETE)$' || stop "stack not settled: $1"; }
snapshot_gate() {
  local S="${OGEVIA_PRD_SNAPSHOT:?set OGEVIA_PRD_SNAPSHOT to a manual snapshot of ogevia-prod-postgres}" I AGE
  [[ "$S" =~ ^[A-Za-z][A-Za-z0-9-]{0,254}$ && "$S" != rds:* ]] || stop "use a MANUAL snapshot id"
  I="$(A rds describe-db-snapshots --db-snapshot-identifier "$S" --query 'DBSnapshots[0].{status:Status,instance:DBInstanceIdentifier,created:SnapshotCreateTime,type:SnapshotType}' --output json)"
  [[ "$(jq -r .instance <<<"$I")" == ogevia-prod-postgres && "$(jq -r .type <<<"$I")" == manual && "$(jq -r .status <<<"$I")" == available ]] || stop "not an available manual snapshot of ogevia-prod-postgres"
  AGE=$(( $(date +%s) - $(date -d "$(jq -r .created <<<"$I")" +%s 2>/dev/null || echo 0) )); [[ "$AGE" -ge -300 && "$AGE" -le 86400 ]] || stop "snapshot older than 24 hours"
  echo "backup gate: manual snapshot $S, $((AGE/60)) min old"
}
priv_check() {
  A s3api get-public-access-block --bucket "$ASSETS" --query PublicAccessBlockConfiguration --output json | jq -e '.BlockPublicAcls and .IgnorePublicAcls and .BlockPublicPolicy and .RestrictPublicBuckets' >/dev/null || stop "backup bucket must be private"
  A s3api get-bucket-encryption --bucket "$ASSETS" --query 'ServerSideEncryptionConfiguration.Rules' --output json | jq -e 'length>0' >/dev/null || stop "backup bucket must be encrypted"
}
CAP="$WORK/capture"
case "$MODE" in
code)
  : "${OGEVIA_EXPECT_JS_SHA256:?}" "${OGEVIA_EXPECT_ROUTES:?}"
  [[ "$OGEVIA_EXPECT_JS_SHA256" =~ ^[0-9a-f]{64}$ ]] || stop "OGEVIA_EXPECT_JS_SHA256 must be 64 hex characters"
  [[ "${OGEVIA_LEDGER_ATTESTED:-}" == 0133 || "${OGEVIA_LEDGER_ATTESTED:-}" == 0144 || "${OGEVIA_LEDGER_ATTESTED:-}" == 0160 || "${OGEVIA_LEDGER_ATTESTED:-}" == 0164 || "${OGEVIA_LEDGER_ATTESTED:-}" == 0168 || "${OGEVIA_LEDGER_ATTESTED:-}" == 0169 ]] || stop "set OGEVIA_LEDGER_ATTESTED=0133 (Release 2), 0144 (Parent Portal pilot code), 0160 (full release), 0164 (operational overrides; Parent Portal already ON) 0168 (billing review adjustments and the application cleanup; code only, no route, after datamanagement) or 0169 (Records history archived-by; web only) only after PRD_PENDING_LEDGER.sh verify of that migration passed on production"
  snapshot_gate; priv_check; settled "$STACK"; settled "$TESTSTACK"; mkdir -p "$CAP"
  A cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].{Status:StackStatus,Outputs:Outputs,Parameters:Parameters[].{ParameterKey:ParameterKey,UsePreviousValue:`true`}}' --output json > "$CAP/stack.json"
  jq '.Parameters' "$CAP/stack.json" > "$CAP/previous-parameters.json"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$CAP/live.template.json"
  A cloudformation get-template --stack-name "$TESTSTACK" --template-stage Original --query TemplateBody --output json > "$CAP/test.template.json"
  FN="$(fn_of "$STACK")"
  A lambda get-function-configuration --function-name "$FN" --query '{Function:FunctionName,CodeSha256:CodeSha256,Runtime:Runtime,Database:Environment.Variables.DB_NAME,Host:Environment.Variables.DB_HOST,Pool:Environment.Variables.COGNITO_USER_POOL_ID}' --output json > "$CAP/handler.before.json"
  jq -e '.Database=="ogevia_prd" and .Runtime=="nodejs24.x" and .Pool=="us-west-2_FHJoX71ca"' "$CAP/handler.before.json" >/dev/null || stop "the live Handler is not the production Handler"
  U="$(A lambda get-function --function-name "$FN" --query Code.Location --output text)"; curl -fsS --connect-timeout 10 --max-time 120 "$U" -o "$CAP/handler.before.zip"; unset U
  python3 -I "$PLAN" patch "$CAP/live.template.json" "$CAP/test.template.json" "$CAP/candidate.template.json" "$OGEVIA_EXPECT_ROUTES"
  KEY="$(jq -r '.Resources|to_entries[]|select(.key|startswith("Handler"))|select(.value.Type=="AWS::Lambda::Function")|.value.Properties.Code.S3Key' "$CAP/candidate.template.json")"
  A s3 cp "s3://$ASSETS/$KEY" "$CAP/handler.release.zip" --only-show-errors
  python3 -I "$PLAN" assets "$CAP" "$OGEVIA_EXPECT_JS_SHA256"
  cp "$REPO/infra/aws/scripts/production-r2-release.sh" "$PLAN" "$CAP/"
  (cd "$WORK" && tar -czf before-update.tgz capture) && A s3 cp "$WORK/before-update.tgz" "$PREFIX/before-update.tgz" --only-show-errors
  A s3 cp "$CAP/candidate.template.json" "$PREFIX/candidate.template.json" --only-show-errors
  A s3 cp "$CAP/live.template.json" "$PREFIX/rollback.template.json" --only-show-errors
  A s3api head-object --bucket "$ASSETS" --key "ogevia-production-release/$(basename "$WORK")/before-update.tgz" --query ContentLength --output text | grep -Eq '^[1-9][0-9]*$'
  echo "PRIVATE BACKUP SAVED: $PREFIX/before-update.tgz"
  typed "DEPLOY-PRODUCTION-CODE" "PRODUCTION CHANGE (owner GO $OGEVIA_DEPLOY_APPROVAL): replace ONLY the Handler code of $STACK with the code accepted on TEST, through a reviewed change set. No route, setting, IAM or database change. Every switch keeps its current state (the Parent Portal switches stay OFF)."
  python3 -I "$PLAN" equal "$CAP/live.template.json" <(A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json) || stop "the live template changed since the capture"
  CHANGE="ogevia-r2code-$(date -u +%Y%m%dT%H%M%SZ)"
  A cloudformation create-change-set --stack-name "$STACK" --change-set-name "$CHANGE" --change-set-type UPDATE --template-url "https://$ASSETS.s3.us-west-2.amazonaws.com/ogevia-production-release/$(basename "$WORK")/candidate.template.json" --parameters "file://$CAP/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM > "$CAP/change-set-created.json"
  A cloudformation wait change-set-create-complete --stack-name "$STACK" --change-set-name "$CHANGE"
  A cloudformation describe-change-set --stack-name "$STACK" --change-set-name "$CHANGE" --output json > "$CAP/change-set.json"
  python3 -I "$PLAN" changes "$CAP/change-set.json" || { A cloudformation delete-change-set --stack-name "$STACK" --change-set-name "$CHANGE"; stop "the change set is not code-only; it was deleted and nothing changed"; }
  A cloudformation execute-change-set --stack-name "$STACK" --change-set-name "$CHANGE"
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  U="$(A lambda get-function --function-name "$FN" --query Code.Location --output text)"; curl -fsS --connect-timeout 10 --max-time 120 "$U" -o "$CAP/handler.after.zip"; unset U
  python3 -I "$PLAN" deployed "$CAP/handler.after.zip" "$OGEVIA_EXPECT_JS_SHA256"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$CAP/after.template.json"
  python3 -I "$PLAN" equal "$CAP/candidate.template.json" "$CAP/after.template.json"
  python3 -I "$PLAN" routes "$CAP/after.template.json" "$OGEVIA_EXPECT_ROUTES"
  API="$(jq -er '.Outputs[]|select(.OutputKey=="ApiUrl")|.OutputValue' "$CAP/stack.json")"
  [[ "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}/v1/me")" == 401 ]] || stop "anonymous check failed (expected 401)"
  if [[ "$OGEVIA_LEDGER_ATTESTED" == 0164 ]]; then
    # After the Parent Portal release: the family routes are LIVE (a sign-in is required, 401); the serviceDelivery routes stay absent (404) because that switch is OFF until the servicedelivery step.
    for r in /v1/family/me /v1/me/language /v1/family-signing/settings /v1/family-office/parents; do
      [[ "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}$r")" == 401 ]] || stop "the Parent Portal route $r must require a sign-in (401): the family switches are ON"; done
    for r in /v1/utilisation /v1/operational-overrides /v1/care-reports; do
      [[ "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}$r")" == 404 ]] || stop "the serviceDelivery route $r must stay absent (404): the switch is OFF"; done
  elif [[ "$OGEVIA_LEDGER_ATTESTED" == 0144 || "$OGEVIA_LEDGER_ATTESTED" == 0160 ]]; then
    # Parent Portal pilot: Release 2 is already live in production (its routes exist); the NEW family routes must still be absent because their switches are OFF.
    for r in /v1/family/me /v1/me/language /v1/family-signing/settings /v1/family-office/parents; do
      [[ "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}$r")" == 404 ]] || stop "the Parent Portal route $r must stay absent (404): the family switches are OFF"; done
  else
    for r in /v1/home-labels /v1/authorization-worklist /v1/coverage-readiness /v1/shift-series/decisions; do
      [[ "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}$r")" == 404 ]] || stop "the Release 2 route $r must stay absent (404): switches are OFF"; done
  fi
  python3 -I "$PLAN" equal "$CAP/test.template.json" <(A cloudformation get-template --stack-name "$TESTSTACK" --template-stage Original --query TemplateBody --output json) || stop "the TEST stack changed during the production step"
  echo "PRODUCTION CODE DEPLOYED: Handler code is the code accepted on TEST; $OGEVIA_EXPECT_ROUTES routes unchanged; Release 2 routes absent; TEST unchanged. Rollback: rollback-code (WORK=$WORK)." ;;
switches)
  : "${OGEVIA_EXPECT_ROUTES:?set OGEVIA_EXPECT_ROUTES to the live production route count BEFORE this step}"
  [[ -x "$REPO/infra/aws/node_modules/.bin/cdk" ]] || stop "install the dependencies in REPO first (pnpm install --frozen-lockfile --store-dir under WORK)"
  [[ "${OGEVIA_LEDGER_ATTESTED:-}" == 0133 ]] || stop "set OGEVIA_LEDGER_ATTESTED=0133 only after PRD_PENDING_LEDGER.sh verify 0133 passed on production"
  snapshot_gate; priv_check; settled "$STACK"; SW="$WORK/switches"; mkdir -p "$SW"
  CONFIG="$REPO/infra/aws/lib/config.ts"
  edit_config() { python3 -I - "$CONFIG" <<'PY'
import re, sys
p = sys.argv[1]; s = open(p).read()
m = re.search(r'(envName: "prd",\n  features: \{[^}]*)\}', s); assert m, 'the production features line was not found exactly once'
add = ", notifications: true, openShiftSms: true, serviceLocation: true, readinessOverrides: true, homeLabels: true, authorizationWorklist: true, signatureEmail: true, serviceAddresses: true, caregiverSignIn: true, coverageReadiness: true, seriesDecisions: true, importRollback: true, operationsReadiness: true"
assert s.count(m.group(0)) == 1
head = m.group(1).replace("bulkImport: false", "bulkImport: true").replace("staffDuplicates: false", "staffDuplicates: true")   # owner decision 2026-12-02: the four #124 switches go on too (invitationBranding stays off)
assert "bulkImport: true" in head and "staffDuplicates: true" in head, "bulkImport/staffDuplicates were not found as false in the production features line"
open(p, "w").write(s.replace(m.group(0), head + add + " }"))
PY
  }
  restore_config() { git -C "$REPO" checkout -- infra/aws/lib/config.ts 2>/dev/null || true; }
  synth_to() { (cd "$REPO" && pnpm --dir infra/aws exec cdk synth "$STACK" --quiet --lookups=false -c env=prd -c mode=deploy --output "$1" >/dev/null) || { restore_config; stop "synthesis failed; nothing was changed"; }; }
  export OGEVIA_DEPLOY_APPROVAL
  trap restore_config EXIT
  synth_to "$SW/base"; edit_config; synth_to "$SW/all"; restore_config; trap - EXIT
  [[ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ]] || stop "the checkout was not restored to the release commit"
  A cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].{Status:StackStatus,Outputs:Outputs,Parameters:Parameters[].{ParameterKey:ParameterKey,UsePreviousValue:`true`}}' --output json > "$SW/stack.json"
  jq '.Parameters' "$SW/stack.json" > "$SW/previous-parameters.json"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$SW/live.template.json"
  BASE="$SW/base/$STACK.template.json"; ALL="$SW/all/$STACK.template.json"
  python3 -I "$PLAN" switches "$SW/live.template.json" "$BASE" "$ALL" "$SW/candidate.template.json" "$OGEVIA_EXPECT_ROUTES"
  python3 -I "$PLAN" routes "$SW/candidate.template.json" "$((OGEVIA_EXPECT_ROUTES + 81))"
  cp "$REPO/infra/aws/scripts/production-r2-release.sh" "$PLAN" "$SW/"
  (cd "$WORK" && tar -czf switches-before.tgz switches/live.template.json switches/previous-parameters.json switches/stack.json) && A s3 cp "$WORK/switches-before.tgz" "$PREFIX/switches-before.tgz" --only-show-errors
  A s3 cp "$SW/candidate.template.json" "$PREFIX/switches-candidate.template.json" --only-show-errors
  A s3 cp "$SW/live.template.json" "$PREFIX/switches-rollback.template.json" --only-show-errors
  A s3api head-object --bucket "$ASSETS" --key "ogevia-production-release/$(basename "$WORK")/switches-before.tgz" --query ContentLength --output text | grep -Eq '^[1-9][0-9]*$'
  typed "ENABLE-PRODUCTION-RELEASE-2" "PRODUCTION CHANGE (owner GO $OGEVIA_DEPLOY_APPROVAL): turn on ALL Release 2 switches in $STACK: +81 API routes; one 5-minute scheduled run (in-app cover notifications only: no email function exists in production and texting is the mock sender, so nothing is sent externally); Handler variables COVER_ALERT_ADDRESS_RULES, SERVICE_LOCATION, SMS_MODE=mock; AND one NEW IAM PERMISSION on the identity function: cognito-idp:AdminDeleteUser and cognito-idp:AdminUpdateUserAttributes on the production user pool (caregiver sign-in administration). Readiness enforcement stays off. Database unchanged by this step."
  python3 -I "$PLAN" equal "$SW/live.template.json" <(A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json) || stop "the live template changed since the capture"
  CHANGE="ogevia-r2sw-$(date -u +%Y%m%dT%H%M%SZ)"
  A cloudformation create-change-set --stack-name "$STACK" --change-set-name "$CHANGE" --change-set-type UPDATE --template-url "https://$ASSETS.s3.us-west-2.amazonaws.com/ogevia-production-release/$(basename "$WORK")/switches-candidate.template.json" --parameters "file://$SW/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM > "$SW/change-set-created.json"
  A cloudformation wait change-set-create-complete --stack-name "$STACK" --change-set-name "$CHANGE"
  A cloudformation describe-change-set --stack-name "$STACK" --change-set-name "$CHANGE" --output json > "$SW/change-set.json"
  python3 -I "$PLAN" switch-changes "$SW/change-set.json" || { A cloudformation delete-change-set --stack-name "$STACK" --change-set-name "$CHANGE"; stop "the change set is outside the reviewed shape; it was deleted and nothing changed"; }
  A cloudformation execute-change-set --stack-name "$STACK" --change-set-name "$CHANGE"
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$SW/after.template.json"
  python3 -I "$PLAN" equal "$SW/candidate.template.json" "$SW/after.template.json"
  API="$(jq -er '.Outputs[]|select(.OutputKey=="ApiUrl")|.OutputValue' "$SW/stack.json")"
  [[ "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}/v1/me")" == 401 ]] || stop "anonymous check failed (expected 401)"
  for r in /v1/home-labels /v1/authorization-worklist /v1/coverage-readiness /v1/shift-series/decisions; do
    c=""; for n in 1 2 3 4 5 6 7 8 9 10 11 12; do c="$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}$r")"; [[ "$c" == 401 ]] && break; sleep 5; done
    echo "GET $r without a token: $c"; [[ "$c" == 401 ]] || stop "expected 401: the route must exist and require a sign-in"; done
  echo "PRODUCTION RELEASE 2 SWITCHES ON: $((OGEVIA_EXPECT_ROUTES + 81)) routes; the 5-minute run exists; all earlier routes unchanged. Rollback: rollback-switches (WORK=$WORK). Next: the web publish, then the acceptance checks." ;;
decisions)
  : "${OGEVIA_EXPECT_ROUTES:?set OGEVIA_EXPECT_ROUTES to the live production route count BEFORE this step}"
  [[ -x "$REPO/infra/aws/node_modules/.bin/cdk" ]] || stop "install the dependencies in REPO first (pnpm install --frozen-lockfile --store-dir under WORK)"
  [[ "${OGEVIA_LEDGER_ATTESTED:-}" == 0138 ]] || stop "set OGEVIA_LEDGER_ATTESTED=0138 only after PRD_PENDING_LEDGER.sh verify 0138 passed on production (the route calls ogevia_api.decide_care_request)"
  snapshot_gate; priv_check; settled "$STACK"; DC="$WORK/decisions"; mkdir -p "$DC"
  CONFIG="$REPO/infra/aws/lib/config.ts"
  edit_config() { python3 -I - "$CONFIG" <<'PY'
import re, sys
p = sys.argv[1]; s = open(p).read()
m = re.search(r'(envName: "prd",\n  features: \{[^}]*)\}', s); assert m, 'the production features line was not found exactly once'
assert s.count(m.group(0)) == 1 and 'careDecisions' not in m.group(1), 'careDecisions is already present in the production features line'
open(p, "w").write(s.replace(m.group(0), m.group(1) + ", careDecisions: true }"))
PY
  }
  restore_config() { git -C "$REPO" checkout -- infra/aws/lib/config.ts 2>/dev/null || true; }
  synth_to() { (cd "$REPO" && pnpm --dir infra/aws exec cdk synth "$STACK" --quiet --lookups=false -c env=prd -c mode=deploy --output "$1" >/dev/null) || { restore_config; stop "synthesis failed; nothing was changed"; }; }
  export OGEVIA_DEPLOY_APPROVAL
  trap restore_config EXIT
  synth_to "$DC/base"; edit_config; synth_to "$DC/on"; restore_config; trap - EXIT
  [[ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ]] || stop "the checkout was not restored to the release commit"
  A cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].{Status:StackStatus,Outputs:Outputs,Parameters:Parameters[].{ParameterKey:ParameterKey,UsePreviousValue:`true`}}' --output json > "$DC/stack.json"
  jq '.Parameters' "$DC/stack.json" > "$DC/previous-parameters.json"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$DC/live.template.json"
  python3 -I "$PLAN" route-switch "$DC/live.template.json" "$DC/base/$STACK.template.json" "$DC/on/$STACK.template.json" "$DC/candidate.template.json" "$OGEVIA_EXPECT_ROUTES"
  python3 -I "$PLAN" routes "$DC/candidate.template.json" "$((OGEVIA_EXPECT_ROUTES + 1))"
  cp "$REPO/infra/aws/scripts/production-r2-release.sh" "$PLAN" "$DC/"
  (cd "$WORK" && tar -czf decisions-before.tgz decisions/live.template.json decisions/previous-parameters.json decisions/stack.json) && A s3 cp "$WORK/decisions-before.tgz" "$PREFIX/decisions-before.tgz" --only-show-errors
  A s3 cp "$DC/candidate.template.json" "$PREFIX/decisions-candidate.template.json" --only-show-errors
  A s3 cp "$DC/live.template.json" "$PREFIX/decisions-rollback.template.json" --only-show-errors
  A s3api head-object --bucket "$ASSETS" --key "ogevia-production-release/$(basename "$WORK")/decisions-before.tgz" --query ContentLength --output text | grep -Eq '^[1-9][0-9]*$'
  typed "ENABLE-PRODUCTION-CARE-DECISIONS" "PRODUCTION CHANGE (owner GO $OGEVIA_DEPLOY_APPROVAL): turn on the careDecisions switch in $STACK: ONE new API route, POST /v1/care-requests/{requestId}/decision (staff sign-in required). No Handler, IAM, schedule or setting change."
  python3 -I "$PLAN" equal "$DC/live.template.json" <(A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json) || stop "the live template changed since the capture"
  CHANGE="ogevia-r2dec-$(date -u +%Y%m%dT%H%M%SZ)"
  A cloudformation create-change-set --stack-name "$STACK" --change-set-name "$CHANGE" --change-set-type UPDATE --template-url "https://$ASSETS.s3.us-west-2.amazonaws.com/ogevia-production-release/$(basename "$WORK")/decisions-candidate.template.json" --parameters "file://$DC/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM >/dev/null
  A cloudformation wait change-set-create-complete --stack-name "$STACK" --change-set-name "$CHANGE"
  A cloudformation describe-change-set --stack-name "$STACK" --change-set-name "$CHANGE" --output json > "$DC/change-set.json"
  python3 -I "$PLAN" route-switch-changes "$DC/change-set.json" || { A cloudformation delete-change-set --stack-name "$STACK" --change-set-name "$CHANGE"; stop "the change set is outside the reviewed shape; it was deleted and nothing changed"; }
  A cloudformation execute-change-set --stack-name "$STACK" --change-set-name "$CHANGE"
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$DC/after.template.json"
  python3 -I "$PLAN" equal "$DC/candidate.template.json" "$DC/after.template.json"
  API="$(jq -er '.Outputs[]|select(.OutputKey=="ApiUrl")|.OutputValue' "$DC/stack.json")"
  [[ "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}/v1/me")" == 401 ]] || stop "anonymous check failed (expected 401)"
  c=""; for n in 1 2 3 4 5 6 7 8 9 10 11 12; do c="$(curl -sS --max-time 30 -X POST -H 'content-type: application/json' -d '{}' -o /dev/null -w '%{http_code}' "${API%/}/v1/care-requests/00000000-0000-0000-0000-000000000000/decision")"; [[ "$c" == 401 ]] && break; sleep 5; done
  echo "POST decision without a token: $c"; [[ "$c" == 401 ]] || stop "expected 401: the route must exist and require a sign-in"
  echo "PRODUCTION careDecisions ON: $((OGEVIA_EXPECT_ROUTES + 1)) routes; Handler and every other route unchanged. Rollback: rollback-decisions (WORK=$WORK)." ;;
rollback-decisions)
  DC="$WORK/decisions"; [[ -f "$DC/live.template.json" && -f "$DC/previous-parameters.json" ]] || stop "no decisions capture in $WORK"
  typed "ROLLBACK-PRODUCTION-CARE-DECISIONS" "Restores the production API template captured just before the decisions step: removes the one decision route. The Handler code stays. Decisions already recorded stay in the database."
  A cloudformation update-stack --stack-name "$STACK" --template-url "https://$ASSETS.s3.us-west-2.amazonaws.com/ogevia-production-release/$(basename "$WORK")/decisions-rollback.template.json" --parameters "file://$DC/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$DC/rollback-after.template.json"
  python3 -I "$PLAN" equal "$DC/live.template.json" "$DC/rollback-after.template.json"; echo "ROLLBACK-DECISIONS OK: the template from before the decisions step is live again." ;;
family)
  # Parent Portal pilot (familyAccess + familySigning + language + parentPortalOffice): ONE reviewed change set that adds exactly the 28 reviewed API routes. The Handler code must already be the release code (step `code`).
  : "${OGEVIA_EXPECT_ROUTES:?set OGEVIA_EXPECT_ROUTES to the live production route count BEFORE this step (358 on 2026-12-20; re-read it, it must be what is live now)}"
  [[ -x "$REPO/infra/aws/node_modules/.bin/cdk" ]] || stop "install the dependencies in REPO first (pnpm install --frozen-lockfile --store-dir under WORK)"
  [[ "${OGEVIA_LEDGER_ATTESTED:-}" == 0160 ]] || stop "set OGEVIA_LEDGER_ATTESTED=0160 only after PRD_PENDING_LEDGER.sh verify 0160 (and every migration 0139-0159) passed on production (the routes call functions from migrations 0139-0157)"
  snapshot_gate; priv_check; settled "$STACK"; FM="$WORK/family"; mkdir -p "$FM"
  CONFIG="$REPO/infra/aws/lib/config.ts"
  edit_config() { python3 -I - "$CONFIG" <<'PY'
import re, sys
p = sys.argv[1]; s = open(p).read()
m = re.search(r'(envName: "prd",\n  features: \{[^}]*)\}', s); assert m, 'the production features line was not found exactly once'
assert s.count(m.group(0)) == 1, 'the production features line is not unique'
for sw in ('familyAccess', 'familySigning', 'language', 'parentPortalOffice'):
    assert sw not in m.group(1), sw + ' is already present in the production features line'
open(p, "w").write(s.replace(m.group(0), m.group(1) + ", familyAccess: true, familySigning: true, language: true, parentPortalOffice: true }"))
PY
  }
  restore_config() { git -C "$REPO" checkout -- infra/aws/lib/config.ts 2>/dev/null || true; }
  synth_to() { (cd "$REPO" && pnpm --dir infra/aws exec cdk synth "$STACK" --quiet --lookups=false -c env=prd -c mode=deploy --output "$1" >/dev/null) || { restore_config; stop "synthesis failed; nothing was changed"; }; }
  export OGEVIA_DEPLOY_APPROVAL
  trap restore_config EXIT
  synth_to "$FM/base"; edit_config; synth_to "$FM/on"; restore_config; trap - EXIT
  [[ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ]] || stop "the checkout was not restored to the release commit"
  A cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].{Status:StackStatus,Outputs:Outputs,Parameters:Parameters[].{ParameterKey:ParameterKey,UsePreviousValue:`true`}}' --output json > "$FM/stack.json"
  jq '.Parameters' "$FM/stack.json" > "$FM/previous-parameters.json"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$FM/live.template.json"
  python3 -I "$PLAN" family-switch "$FM/live.template.json" "$FM/base/$STACK.template.json" "$FM/on/$STACK.template.json" "$FM/candidate.template.json" "$OGEVIA_EXPECT_ROUTES"
  python3 -I "$PLAN" routes "$FM/candidate.template.json" "$((OGEVIA_EXPECT_ROUTES + 28))"
  cp "$REPO/infra/aws/scripts/production-r2-release.sh" "$PLAN" "$FM/"
  (cd "$WORK" && tar -czf family-before.tgz family/live.template.json family/previous-parameters.json family/stack.json) && A s3 cp "$WORK/family-before.tgz" "$PREFIX/family-before.tgz" --only-show-errors
  A s3 cp "$FM/candidate.template.json" "$PREFIX/family-candidate.template.json" --only-show-errors
  A s3 cp "$FM/live.template.json" "$PREFIX/family-rollback.template.json" --only-show-errors
  A s3api head-object --bucket "$ASSETS" --key "ogevia-production-release/$(basename "$WORK")/family-before.tgz" --query ContentLength --output text | grep -Eq '^[1-9][0-9]*$'
  typed "ENABLE-PRODUCTION-PARENT-PORTAL" "PRODUCTION CHANGE (owner GO $OGEVIA_DEPLOY_APPROVAL): turn on the familyAccess, familySigning, language and parentPortalOffice switches in $STACK: exactly 28 new API routes (Parent Portal, family signing, language preference, Owner/Management Parent Portal section), each requiring a sign-in. No Handler, IAM, schedule or setting change."
  python3 -I "$PLAN" equal "$FM/live.template.json" <(A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json) || stop "the live template changed since the capture"
  CHANGE="ogevia-family-$(date -u +%Y%m%dT%H%M%SZ)"
  A cloudformation create-change-set --stack-name "$STACK" --change-set-name "$CHANGE" --change-set-type UPDATE --template-url "https://$ASSETS.s3.us-west-2.amazonaws.com/ogevia-production-release/$(basename "$WORK")/family-candidate.template.json" --parameters "file://$FM/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM >/dev/null
  A cloudformation wait change-set-create-complete --stack-name "$STACK" --change-set-name "$CHANGE"
  A cloudformation describe-change-set --stack-name "$STACK" --change-set-name "$CHANGE" --output json > "$FM/change-set.json"
  python3 -I "$PLAN" family-switch-changes "$FM/change-set.json" || { A cloudformation delete-change-set --stack-name "$STACK" --change-set-name "$CHANGE"; stop "the change set is outside the reviewed shape; it was deleted and nothing changed"; }
  A cloudformation execute-change-set --stack-name "$STACK" --change-set-name "$CHANGE"
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$FM/after.template.json"
  python3 -I "$PLAN" equal "$FM/candidate.template.json" "$FM/after.template.json"
  API="$(jq -er '.Outputs[]|select(.OutputKey=="ApiUrl")|.OutputValue' "$FM/stack.json")"
  [[ "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}/v1/me")" == 401 ]] || stop "anonymous check failed (expected 401)"
  for r in /v1/family/me /v1/me/language /v1/family-signing/settings /v1/family-office/parents; do
    c=""; for n in 1 2 3 4 5 6 7 8 9 10 11 12; do c="$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}$r")"; [[ "$c" == 401 ]] && break; sleep 5; done
    echo "GET $r without a token: $c"; [[ "$c" == 401 ]] || stop "expected 401: the route must exist and require a sign-in"; done
  echo "PRODUCTION PARENT PORTAL SWITCHES ON: $((OGEVIA_EXPECT_ROUTES + 28)) routes; Handler and every other route unchanged. Rollback: rollback-family (WORK=$WORK). Next: the web publish, then the pilot acceptance checks." ;;
rollback-family)
  FM="$WORK/family"; [[ -f "$FM/live.template.json" && -f "$FM/previous-parameters.json" ]] || stop "no family capture in $WORK"
  typed "ROLLBACK-PRODUCTION-PARENT-PORTAL" "Restores the production API template captured just before the family step: removes the 28 Parent Portal routes at once. The Handler code and the database stay; family access records, signatures and audit history are kept."
  A cloudformation update-stack --stack-name "$STACK" --template-url "https://$ASSETS.s3.us-west-2.amazonaws.com/ogevia-production-release/$(basename "$WORK")/family-rollback.template.json" --parameters "file://$FM/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$FM/rollback-after.template.json"
  python3 -I "$PLAN" equal "$FM/live.template.json" "$FM/rollback-after.template.json"; echo "ROLLBACK-FAMILY OK: the template from before the family step is live again (the 28 routes are gone)." ;;
datamanagement)
  : "${OGEVIA_EXPECT_JS_SHA256:?hash of the TEST Handler index.js}" "${OGEVIA_EXPECT_ROUTES:?set OGEVIA_EXPECT_ROUTES to the live production route count BEFORE this step (it must be what is live now)}"
  [[ "$OGEVIA_EXPECT_JS_SHA256" =~ ^[0-9a-f]{64}$ ]] || stop "OGEVIA_EXPECT_JS_SHA256 must be 64 hex characters"
  [[ "${OGEVIA_LEDGER_ATTESTED:-}" == 0167 ]] || stop "set OGEVIA_LEDGER_ATTESTED=0167 only after PRD_PENDING_LEDGER.sh verify 0167 (and 0165, 0166) passed on production (the routes and the sweep call functions from migrations 0165-0167)"
  snapshot_gate; priv_check; settled "$STACK"; settled "$TESTSTACK"; DM="$WORK/datamanagement"; mkdir -p "$DM"; ZERO=00000000-0000-0000-0000-000000000000
  A cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].{Status:StackStatus,Outputs:Outputs,Parameters:Parameters[].{ParameterKey:ParameterKey,UsePreviousValue:`true`}}' --output json > "$DM/stack.json"
  jq '.Parameters' "$DM/stack.json" > "$DM/previous-parameters.json"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$DM/live.template.json"
  A cloudformation get-template --stack-name "$TESTSTACK" --template-stage Original --query TemplateBody --output json > "$DM/test.template.json"
  FN="$(fn_of "$STACK")"
  A lambda get-function-configuration --function-name "$FN" --query '{Function:FunctionName,CodeSha256:CodeSha256,Runtime:Runtime,Database:Environment.Variables.DB_NAME,Host:Environment.Variables.DB_HOST,Pool:Environment.Variables.COGNITO_USER_POOL_ID}' --output json > "$DM/handler.before.json"
  jq -e '.Database=="ogevia_prd" and .Runtime=="nodejs24.x" and .Pool=="us-west-2_FHJoX71ca"' "$DM/handler.before.json" >/dev/null || stop "the live Handler is not the production Handler"
  U="$(A lambda get-function --function-name "$FN" --query Code.Location --output text)"; curl -fsS --connect-timeout 10 --max-time 120 "$U" -o "$DM/handler.before.zip"; unset U
  python3 -I "$PLAN" dm-deploy "$DM/live.template.json" "$DM/test.template.json" "$DM/candidate.template.json" "$OGEVIA_EXPECT_ROUTES"
  KEY="$(jq -r '.Resources|to_entries[]|select(.key|startswith("Handler"))|select(.value.Type=="AWS::Lambda::Function")|.value.Properties.Code.S3Key' "$DM/candidate.template.json")"
  A s3 cp "s3://$ASSETS/$KEY" "$DM/handler.release.zip" --only-show-errors
  python3 -I "$PLAN" assets "$DM" "$OGEVIA_EXPECT_JS_SHA256"
  cp "$REPO/infra/aws/scripts/production-r2-release.sh" "$PLAN" "$DM/"
  (cd "$WORK" && tar -czf datamanagement-before.tgz datamanagement) && A s3 cp "$WORK/datamanagement-before.tgz" "$PREFIX/datamanagement-before.tgz" --only-show-errors
  A s3 cp "$DM/candidate.template.json" "$PREFIX/datamanagement-candidate.template.json" --only-show-errors
  A s3 cp "$DM/live.template.json" "$PREFIX/datamanagement-rollback.template.json" --only-show-errors
  A s3api head-object --bucket "$ASSETS" --key "ogevia-production-release/$(basename "$WORK")/datamanagement-before.tgz" --query ContentLength --output text | grep -Eq '^[1-9][0-9]*$'
  echo "PRIVATE BACKUP SAVED: $PREFIX/datamanagement-before.tgz"
  typed "DEPLOY-PRODUCTION-DATA-MANAGEMENT" "PRODUCTION CHANGE (owner GO $OGEVIA_DEPLOY_APPROVAL): replace the Handler code of $STACK with the code accepted on TEST and add EXACTLY 12 reviewed API routes (exception bulk-resolve, caregiver employment status, shift cancel/archive/restore, authorization void/restore, client closure, records history) through one reviewed change set. No switch, setting, IAM or database change."
  python3 -I "$PLAN" equal "$DM/live.template.json" <(A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json) || stop "the live template changed since the capture"
  CHANGE="ogevia-datamanagement-$(date -u +%Y%m%dT%H%M%SZ)"
  A cloudformation create-change-set --stack-name "$STACK" --change-set-name "$CHANGE" --change-set-type UPDATE --template-url "https://$ASSETS.s3.us-west-2.amazonaws.com/ogevia-production-release/$(basename "$WORK")/datamanagement-candidate.template.json" --parameters "file://$DM/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM >/dev/null
  A cloudformation wait change-set-create-complete --stack-name "$STACK" --change-set-name "$CHANGE"
  A cloudformation describe-change-set --stack-name "$STACK" --change-set-name "$CHANGE" --output json > "$DM/change-set.json"
  python3 -I "$PLAN" dm-changes "$DM/change-set.json" || { A cloudformation delete-change-set --stack-name "$STACK" --change-set-name "$CHANGE"; stop "the change set is outside the reviewed shape; it was deleted and nothing changed"; }
  A cloudformation execute-change-set --stack-name "$STACK" --change-set-name "$CHANGE"
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  U="$(A lambda get-function --function-name "$FN" --query Code.Location --output text)"; curl -fsS --connect-timeout 10 --max-time 120 "$U" -o "$DM/handler.after.zip"; unset U
  python3 -I "$PLAN" deployed "$DM/handler.after.zip" "$OGEVIA_EXPECT_JS_SHA256"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$DM/after.template.json"
  python3 -I "$PLAN" equal "$DM/candidate.template.json" "$DM/after.template.json"
  python3 -I "$PLAN" routes "$DM/after.template.json" "$((OGEVIA_EXPECT_ROUTES + 12))"
  API="$(jq -er '.Outputs[]|select(.OutputKey=="ApiUrl")|.OutputValue' "$DM/stack.json")"
  [[ "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}/v1/me")" == 401 ]] || stop "anonymous check failed (expected 401)"
  for r in /v1/records-history /v1/caregiver-employment /v1/clients/$ZERO/closure-impact /v1/caregivers/$ZERO/employment-status /v1/utilisation /v1/operational-overrides; do
    c=""; for n in 1 2 3 4 5 6 7 8 9 10 11 12; do c="$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}$r")"; [[ "$c" == 401 ]] && break; sleep 5; done
    echo "GET $r without a token: $c"; [[ "$c" == 401 ]] || stop "expected 401: the route must exist and require a sign-in"; done
  python3 -I "$PLAN" equal "$DM/test.template.json" <(A cloudformation get-template --stack-name "$TESTSTACK" --template-stage Original --query TemplateBody --output json) || stop "the TEST stack changed during the production step"
  echo "PRODUCTION DATA MANAGEMENT DEPLOYED: $((OGEVIA_EXPECT_ROUTES + 12)) routes; Handler code is the code accepted on TEST; TEST unchanged. Rollback: rollback-datamanagement (WORK=$WORK). Next: the web publish, then the Owner acceptance checks." ;;
rollback-datamanagement)
  DM="$WORK/datamanagement"; [[ -f "$DM/live.template.json" && -f "$DM/previous-parameters.json" ]] || stop "no datamanagement capture in $WORK"
  typed "ROLLBACK-PRODUCTION-DATA-MANAGEMENT" "Restores the production API template captured just before the datamanagement step: removes the 12 routes and puts the previous Handler code back. Database rows and the additive migrations 0165-0167 are retained (archived shifts and voided authorizations stay restorable by the database functions)."
  A cloudformation update-stack --stack-name "$STACK" --template-url "https://$ASSETS.s3.us-west-2.amazonaws.com/ogevia-production-release/$(basename "$WORK")/datamanagement-rollback.template.json" --parameters "file://$DM/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$DM/rollback-after.template.json"
  python3 -I "$PLAN" equal "$DM/live.template.json" "$DM/rollback-after.template.json"; echo "ROLLBACK-DATAMANAGEMENT OK: the template from before the datamanagement step is live again (the 12 routes are gone)." ;;
january)
  : "${OGEVIA_EXPECT_JS_SHA256:?hash of the TEST Handler index.js}" "${OGEVIA_EXPECT_ROUTES:?set OGEVIA_EXPECT_ROUTES to the live production route count BEFORE this step (it must be what is live now)}"
  [[ "$OGEVIA_EXPECT_JS_SHA256" =~ ^[0-9a-f]{64}$ ]] || stop "OGEVIA_EXPECT_JS_SHA256 must be 64 hex characters"
  [[ "${OGEVIA_LEDGER_ATTESTED:-}" == 0188 ]] || stop "set OGEVIA_LEDGER_ATTESTED=0188 only after PRD_PENDING_LEDGER.sh verify passed on production for every one of 0170-0185, 0187 and 0188 (the new code and routes call functions from those migrations; 0186 is held and must NOT be applied)"
  snapshot_gate; priv_check; settled "$STACK"; settled "$TESTSTACK"; DM="$WORK/january"; mkdir -p "$DM"; ZERO=00000000-0000-0000-0000-000000000000
  A cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].{Status:StackStatus,Outputs:Outputs,Parameters:Parameters[].{ParameterKey:ParameterKey,UsePreviousValue:`true`}}' --output json > "$DM/stack.json"
  jq '.Parameters' "$DM/stack.json" > "$DM/previous-parameters.json"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$DM/live.template.json"
  A cloudformation get-template --stack-name "$TESTSTACK" --template-stage Original --query TemplateBody --output json > "$DM/test.template.json"
  FN="$(fn_of "$STACK")"
  A lambda get-function-configuration --function-name "$FN" --query '{Function:FunctionName,CodeSha256:CodeSha256,Runtime:Runtime,Database:Environment.Variables.DB_NAME,Host:Environment.Variables.DB_HOST,Pool:Environment.Variables.COGNITO_USER_POOL_ID}' --output json > "$DM/handler.before.json"
  jq -e '.Database=="ogevia_prd" and .Runtime=="nodejs24.x" and .Pool=="us-west-2_FHJoX71ca"' "$DM/handler.before.json" >/dev/null || stop "the live Handler is not the production Handler"
  U="$(A lambda get-function --function-name "$FN" --query Code.Location --output text)"; curl -fsS --connect-timeout 10 --max-time 120 "$U" -o "$DM/handler.before.zip"; unset U
  python3 -I "$PLAN" jan-deploy "$DM/live.template.json" "$DM/test.template.json" "$DM/candidate.template.json" "$OGEVIA_EXPECT_ROUTES"
  KEY="$(jq -r '.Resources|to_entries[]|select(.key|startswith("Handler"))|select(.value.Type=="AWS::Lambda::Function")|.value.Properties.Code.S3Key' "$DM/candidate.template.json")"
  A s3 cp "s3://$ASSETS/$KEY" "$DM/handler.release.zip" --only-show-errors
  python3 -I "$PLAN" assets "$DM" "$OGEVIA_EXPECT_JS_SHA256"
  cp "$REPO/infra/aws/scripts/production-r2-release.sh" "$PLAN" "$DM/"
  (cd "$WORK" && tar -czf january-before.tgz january) && A s3 cp "$WORK/january-before.tgz" "$PREFIX/january-before.tgz" --only-show-errors
  A s3 cp "$DM/candidate.template.json" "$PREFIX/january-candidate.template.json" --only-show-errors
  A s3 cp "$DM/live.template.json" "$PREFIX/january-rollback.template.json" --only-show-errors
  A s3api head-object --bucket "$ASSETS" --key "ogevia-production-release/$(basename "$WORK")/january-before.tgz" --query ContentLength --output text | grep -Eq '^[1-9][0-9]*$'
  echo "PRIVATE BACKUP SAVED: $PREFIX/january-before.tgz"
  typed "DEPLOY-PRODUCTION-JANUARY" "PRODUCTION CHANGE (owner GO $OGEVIA_DEPLOY_APPROVAL): replace the Handler code of $STACK with the code accepted on TEST and add EXACTLY 20 reviewed API routes (CPR/TB received 1, office access 4, office profile 6, one-shift exceptions and the Owner override 6, caregiver assignment change requests 3) through one reviewed change set. No setting, IAM or database change. The shift-swap route is NOT included. Office limits stay OFF: they are a per-agency setting that only the Owner turns on, in the app, after approving the G1 list."
  python3 -I "$PLAN" equal "$DM/live.template.json" <(A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json) || stop "the live template changed since the capture"
  CHANGE="ogevia-january-$(date -u +%Y%m%dT%H%M%SZ)"
  A cloudformation create-change-set --stack-name "$STACK" --change-set-name "$CHANGE" --change-set-type UPDATE --template-url "https://$ASSETS.s3.us-west-2.amazonaws.com/ogevia-production-release/$(basename "$WORK")/january-candidate.template.json" --parameters "file://$DM/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM >/dev/null
  A cloudformation wait change-set-create-complete --stack-name "$STACK" --change-set-name "$CHANGE"
  A cloudformation describe-change-set --stack-name "$STACK" --change-set-name "$CHANGE" --output json > "$DM/change-set.json"
  python3 -I "$PLAN" jan-changes "$DM/change-set.json" || { A cloudformation delete-change-set --stack-name "$STACK" --change-set-name "$CHANGE"; stop "the change set is outside the reviewed shape; it was deleted and nothing changed"; }
  A cloudformation execute-change-set --stack-name "$STACK" --change-set-name "$CHANGE"
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  U="$(A lambda get-function --function-name "$FN" --query Code.Location --output text)"; curl -fsS --connect-timeout 10 --max-time 120 "$U" -o "$DM/handler.after.zip"; unset U
  python3 -I "$PLAN" deployed "$DM/handler.after.zip" "$OGEVIA_EXPECT_JS_SHA256"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$DM/after.template.json"
  python3 -I "$PLAN" equal "$DM/candidate.template.json" "$DM/after.template.json"
  python3 -I "$PLAN" routes "$DM/after.template.json" "$((OGEVIA_EXPECT_ROUTES + 20))"
  API="$(jq -er '.Outputs[]|select(.OutputKey=="ApiUrl")|.OutputValue' "$DM/stack.json")"
  [[ "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}/v1/me")" == 401 ]] || stop "anonymous check failed (expected 401)"
  for r in /v1/office-access /v1/office-access/history /v1/office-profile /v1/caregivers/$ZERO/travel-preference /v1/caregivers/$ZERO/cpr-tb/receipts /v1/caregivers/$ZERO/shift-exceptions /v1/shift-override /v1/assignment-change-requests /v1/records-history; do
    c=""; for n in 1 2 3 4 5 6 7 8 9 10 11 12; do c="$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}$r")"; [[ "$c" == 401 ]] && break; sleep 5; done
    echo "GET $r without a token: $c"; [[ "$c" == 401 ]] || stop "expected 401: the route must exist and require a sign-in"; done
  [[ "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' -X POST "${API%/}/v1/shift-swaps")" == 404 ]] || stop "the held shift-swap route answers on production; it must not exist"
  python3 -I "$PLAN" equal "$DM/test.template.json" <(A cloudformation get-template --stack-name "$TESTSTACK" --template-stage Original --query TemplateBody --output json) || stop "the TEST stack changed during the production step"
  echo "PRODUCTION JANUARY RELEASE DEPLOYED: $((OGEVIA_EXPECT_ROUTES + 20)) routes; Handler code is the code accepted on TEST; TEST unchanged; office limits untouched (OFF unless the Owner turns them on). Rollback: rollback-january (WORK=$WORK). Next: the web publish, then the Owner acceptance checks." ;;
rollback-january)
  DM="$WORK/january"; [[ -f "$DM/live.template.json" && -f "$DM/previous-parameters.json" ]] || stop "no january capture in $WORK"
  typed "ROLLBACK-PRODUCTION-JANUARY" "Restores the production API template captured just before the january step: removes the 20 routes and puts the previous Handler code back. Database rows and the migrations 0170-0188 are retained; roll the web back too (rollback-web), because the new screens call the removed routes. If an agency has office limits ON, turn them OFF in the app BEFORE this rollback: the previous code does not apply them."
  A cloudformation update-stack --stack-name "$STACK" --template-url "https://$ASSETS.s3.us-west-2.amazonaws.com/ogevia-production-release/$(basename "$WORK")/january-rollback.template.json" --parameters "file://$DM/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$DM/rollback-after.template.json"
  python3 -I "$PLAN" equal "$DM/live.template.json" "$DM/rollback-after.template.json"; echo "ROLLBACK-JANUARY OK: the template from before the january step is live again (the 20 routes are gone)." ;;
servicedelivery)
  # serviceDelivery in the OWNER-ONLY pilot mode: ONE reviewed change set that adds exactly the 17 reviewed API routes and the one Handler variable SERVICE_DELIVERY_ACCESS=owner (fail-closed: only the Owner role may use the 8 administrative routes; the 2 caregiver routes stay closed to everyone). The Handler code must already be the release code (step `code`), and the Parent Portal step done (386 routes live).
  : "${OGEVIA_EXPECT_ROUTES:?set OGEVIA_EXPECT_ROUTES to the live production route count BEFORE this step (358 on 2026-12-20; re-read it, it must be what is live now)}"
  [[ -x "$REPO/infra/aws/node_modules/.bin/cdk" ]] || stop "install the dependencies in REPO first (pnpm install --frozen-lockfile --store-dir under WORK)"
  [[ "${OGEVIA_LEDGER_ATTESTED:-}" == 0164 ]] || stop "set OGEVIA_LEDGER_ATTESTED=0164 only after PRD_PENDING_LEDGER.sh verify 0164 (and every migration 0161-0163) passed on production (the routes call functions from migrations 0145-0164)"
  snapshot_gate; priv_check; settled "$STACK"; FM="$WORK/servicedelivery"; mkdir -p "$FM"
  CONFIG="$REPO/infra/aws/lib/config.ts"
  edit_config() { python3 -I - "$CONFIG" <<'PY'
import re, sys
p = sys.argv[1]; s = open(p).read()
m = re.search(r'(envName: "prd",\n  features: \{[^}]*)\}', s); assert m, 'the production features line was not found exactly once'
assert s.count(m.group(0)) == 1, 'the production features line is not unique'
assert 'serviceDelivery' not in m.group(1), 'serviceDelivery is already present in the production features line'
open(p, "w").write(s.replace(m.group(0), m.group(1) + ", serviceDelivery: true }"))
PY
  }
  restore_config() { git -C "$REPO" checkout -- infra/aws/lib/config.ts 2>/dev/null || true; }
  synth_to() { (cd "$REPO" && pnpm --dir infra/aws exec cdk synth "$STACK" --quiet --lookups=false -c env=prd -c mode=deploy --output "$1" >/dev/null) || { restore_config; stop "synthesis failed; nothing was changed"; }; }
  export OGEVIA_DEPLOY_APPROVAL
  trap restore_config EXIT
  synth_to "$FM/base"; edit_config; synth_to "$FM/on"; restore_config; trap - EXIT
  [[ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ]] || stop "the checkout was not restored to the release commit"
  A cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].{Status:StackStatus,Outputs:Outputs,Parameters:Parameters[].{ParameterKey:ParameterKey,UsePreviousValue:`true`}}' --output json > "$FM/stack.json"
  jq '.Parameters' "$FM/stack.json" > "$FM/previous-parameters.json"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$FM/live.template.json"
  python3 -I "$PLAN" sd-switch "$FM/live.template.json" "$FM/base/$STACK.template.json" "$FM/on/$STACK.template.json" "$FM/candidate.template.json" "$OGEVIA_EXPECT_ROUTES"
  python3 -I "$PLAN" routes "$FM/candidate.template.json" "$((OGEVIA_EXPECT_ROUTES + 17))"
  cp "$REPO/infra/aws/scripts/production-r2-release.sh" "$PLAN" "$FM/"
  (cd "$WORK" && tar -czf servicedelivery-before.tgz servicedelivery/live.template.json servicedelivery/previous-parameters.json servicedelivery/stack.json) && A s3 cp "$WORK/servicedelivery-before.tgz" "$PREFIX/servicedelivery-before.tgz" --only-show-errors
  A s3 cp "$FM/candidate.template.json" "$PREFIX/servicedelivery-candidate.template.json" --only-show-errors
  A s3 cp "$FM/live.template.json" "$PREFIX/servicedelivery-rollback.template.json" --only-show-errors
  A s3api head-object --bucket "$ASSETS" --key "ogevia-production-release/$(basename "$WORK")/servicedelivery-before.tgz" --query ContentLength --output text | grep -Eq '^[1-9][0-9]*$'
  typed "ENABLE-PRODUCTION-SERVICE-DELIVERY-OWNER-ONLY" "PRODUCTION CHANGE (owner GO $OGEVIA_DEPLOY_APPROVAL): turn on the serviceDelivery switch in $STACK in the OWNER-ONLY mode: exactly 17 new API routes (Planned usage, Service delivery, concurrent care, same-day time-change notes, my pickup decisions, unscheduled manual punch, operational overrides, care reports) and one Handler setting SERVICE_DELIVERY_ACCESS=owner. Only the Owner role can use the 8 administrative routes; the 2 caregiver routes stay closed to everyone, so no caregiver Start/End behaviour changes. No code, IAM, schedule or database change."
  python3 -I "$PLAN" equal "$FM/live.template.json" <(A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json) || stop "the live template changed since the capture"
  CHANGE="ogevia-servicedelivery-$(date -u +%Y%m%dT%H%M%SZ)"
  A cloudformation create-change-set --stack-name "$STACK" --change-set-name "$CHANGE" --change-set-type UPDATE --template-url "https://$ASSETS.s3.us-west-2.amazonaws.com/ogevia-production-release/$(basename "$WORK")/servicedelivery-candidate.template.json" --parameters "file://$FM/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM >/dev/null
  A cloudformation wait change-set-create-complete --stack-name "$STACK" --change-set-name "$CHANGE"
  A cloudformation describe-change-set --stack-name "$STACK" --change-set-name "$CHANGE" --output json > "$FM/change-set.json"
  python3 -I "$PLAN" sd-switch-changes "$FM/change-set.json" || { A cloudformation delete-change-set --stack-name "$STACK" --change-set-name "$CHANGE"; stop "the change set is outside the reviewed shape; it was deleted and nothing changed"; }
  A cloudformation execute-change-set --stack-name "$STACK" --change-set-name "$CHANGE"
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$FM/after.template.json"
  python3 -I "$PLAN" equal "$FM/candidate.template.json" "$FM/after.template.json"
  API="$(jq -er '.Outputs[]|select(.OutputKey=="ApiUrl")|.OutputValue' "$FM/stack.json")"
  [[ "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}/v1/me")" == 401 ]] || stop "anonymous check failed (expected 401)"
  for r in /v1/utilisation /v1/service-delivery /v1/service-concurrent-care /v1/my-pickup-decisions /v1/operational-overrides /v1/care-reports; do
    c=""; for n in 1 2 3 4 5 6 7 8 9 10 11 12; do c="$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}$r")"; [[ "$c" == 401 ]] && break; sleep 5; done
    echo "GET $r without a token: $c"; [[ "$c" == 401 ]] || stop "expected 401: the route must exist and require a sign-in"; done
  echo "PRODUCTION SERVICE DELIVERY ON (Owner-only): $((OGEVIA_EXPECT_ROUTES + 17)) routes; Handler code and every other route unchanged. Rollback: rollback-servicedelivery (WORK=$WORK). Next: the Owner acceptance checks." ;;
sdaccess)
  # Owner-accepted access mode (TEST was accepted with `all`): ONE reviewed change set that changes ONLY the Handler variable SERVICE_DELIVERY_ACCESS from owner to OGEVIA_SD_ACCESS_MODE (management or all). No route, code, IAM, schedule or other setting changes. Needs the servicedelivery step done.
  : "${OGEVIA_EXPECT_ROUTES:?set OGEVIA_EXPECT_ROUTES to the live production route count BEFORE this step (it must be what is live now)}" "${OGEVIA_SD_ACCESS_MODE:?set OGEVIA_SD_ACCESS_MODE to management or all}"
  [[ "$OGEVIA_SD_ACCESS_MODE" == management || "$OGEVIA_SD_ACCESS_MODE" == all ]] || stop "OGEVIA_SD_ACCESS_MODE must be management or all"
  [[ "${OGEVIA_LEDGER_ATTESTED:-}" == 0164 ]] || stop "set OGEVIA_LEDGER_ATTESTED=0164 only after PRD_PENDING_LEDGER.sh verify 0164 passed on production"
  snapshot_gate; priv_check; settled "$STACK"; FM="$WORK/sdaccess"; mkdir -p "$FM"
  A cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].{Status:StackStatus,Outputs:Outputs,Parameters:Parameters[].{ParameterKey:ParameterKey,UsePreviousValue:`true`}}' --output json > "$FM/stack.json"
  jq '.Parameters' "$FM/stack.json" > "$FM/previous-parameters.json"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$FM/live.template.json"
  python3 -I "$PLAN" sd-access "$FM/live.template.json" "$OGEVIA_SD_ACCESS_MODE" "$FM/candidate.template.json" "$OGEVIA_EXPECT_ROUTES"
  cp "$REPO/infra/aws/scripts/production-r2-release.sh" "$PLAN" "$FM/"
  (cd "$WORK" && tar -czf sdaccess-before.tgz sdaccess/live.template.json sdaccess/previous-parameters.json sdaccess/stack.json) && A s3 cp "$WORK/sdaccess-before.tgz" "$PREFIX/sdaccess-before.tgz" --only-show-errors
  A s3 cp "$FM/candidate.template.json" "$PREFIX/sdaccess-candidate.template.json" --only-show-errors
  A s3 cp "$FM/live.template.json" "$PREFIX/sdaccess-rollback.template.json" --only-show-errors
  A s3api head-object --bucket "$ASSETS" --key "ogevia-production-release/$(basename "$WORK")/sdaccess-before.tgz" --query ContentLength --output text | grep -Eq '^[1-9][0-9]*$'
  typed "SET-PRODUCTION-SERVICE-DELIVERY-ACCESS" "PRODUCTION CHANGE (owner GO $OGEVIA_DEPLOY_APPROVAL): change ONLY the Handler setting SERVICE_DELIVERY_ACCESS in $STACK from owner to $OGEVIA_SD_ACCESS_MODE. No route, code, IAM or other setting changes. With all, authorized office roles use the Service Delivery functions by their own database permissions and caregivers can use the pickup decisions, care reports and unscheduled visits."
  python3 -I "$PLAN" equal "$FM/live.template.json" <(A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json) || stop "the live template changed since the capture"
  CHANGE="ogevia-sdaccess-$(date -u +%Y%m%dT%H%M%SZ)"
  A cloudformation create-change-set --stack-name "$STACK" --change-set-name "$CHANGE" --change-set-type UPDATE --template-url "https://$ASSETS.s3.us-west-2.amazonaws.com/ogevia-production-release/$(basename "$WORK")/sdaccess-candidate.template.json" --parameters "file://$FM/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM >/dev/null
  A cloudformation wait change-set-create-complete --stack-name "$STACK" --change-set-name "$CHANGE"
  A cloudformation describe-change-set --stack-name "$STACK" --change-set-name "$CHANGE" --output json > "$FM/change-set.json"
  python3 -I "$PLAN" sd-access-changes "$FM/change-set.json" || { A cloudformation delete-change-set --stack-name "$STACK" --change-set-name "$CHANGE"; stop "the change set is outside the reviewed shape; it was deleted and nothing changed"; }
  A cloudformation execute-change-set --stack-name "$STACK" --change-set-name "$CHANGE"
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$FM/after.template.json"
  python3 -I "$PLAN" equal "$FM/candidate.template.json" "$FM/after.template.json"
  python3 -I "$PLAN" routes "$FM/after.template.json" "$OGEVIA_EXPECT_ROUTES"
  echo "PRODUCTION SERVICE DELIVERY ACCESS = $OGEVIA_SD_ACCESS_MODE: $OGEVIA_EXPECT_ROUTES routes unchanged; only the Handler setting changed. Rollback: rollback-sdaccess (WORK=$WORK)." ;;
rollback-sdaccess)
  FM="$WORK/sdaccess"; [[ -f "$FM/live.template.json" && -f "$FM/previous-parameters.json" ]] || stop "no sdaccess capture in $WORK"
  typed "ROLLBACK-PRODUCTION-SERVICE-DELIVERY-ACCESS" "Restores the production API template captured just before the sdaccess step: SERVICE_DELIVERY_ACCESS goes back to owner at once. Nothing else changes."
  A cloudformation update-stack --stack-name "$STACK" --template-url "https://$ASSETS.s3.us-west-2.amazonaws.com/ogevia-production-release/$(basename "$WORK")/sdaccess-rollback.template.json" --parameters "file://$FM/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$FM/rollback-after.template.json"
  python3 -I "$PLAN" equal "$FM/live.template.json" "$FM/rollback-after.template.json"; echo "ROLLBACK-SDACCESS OK: SERVICE_DELIVERY_ACCESS is owner again." ;;
rollback-servicedelivery)
  FM="$WORK/servicedelivery"; [[ -f "$FM/live.template.json" && -f "$FM/previous-parameters.json" ]] || stop "no servicedelivery capture in $WORK"
  typed "ROLLBACK-PRODUCTION-SERVICE-DELIVERY" "Restores the production API template captured just before the serviceDelivery step: removes the 17 routes and the SERVICE_DELIVERY_ACCESS setting at once. The Handler code and the database stay; any utilisation plans, concurrent-care settings and time-change notes already saved are kept."
  A cloudformation update-stack --stack-name "$STACK" --template-url "https://$ASSETS.s3.us-west-2.amazonaws.com/ogevia-production-release/$(basename "$WORK")/servicedelivery-rollback.template.json" --parameters "file://$FM/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$FM/rollback-after.template.json"
  python3 -I "$PLAN" equal "$FM/live.template.json" "$FM/rollback-after.template.json"; echo "ROLLBACK-SERVICEDELIVERY OK: the template from before the serviceDelivery step is live again (the 17 routes are gone)." ;;
rollback-switches)
  SW="$WORK/switches"; [[ -f "$SW/live.template.json" && -f "$SW/previous-parameters.json" ]] || stop "no switches capture in $WORK"
  typed "ROLLBACK-PRODUCTION-SWITCHES" "Restores the production API template captured just before the switches step: removes the 81 routes, the 5-minute run, the identity-policy statement and the three Handler variables. The Handler code stays as it is. Database rows and additive migrations are retained."
  A cloudformation update-stack --stack-name "$STACK" --template-url "https://$ASSETS.s3.us-west-2.amazonaws.com/ogevia-production-release/$(basename "$WORK")/switches-rollback.template.json" --parameters "file://$SW/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$SW/rollback-after.template.json"
  python3 -I "$PLAN" equal "$SW/live.template.json" "$SW/rollback-after.template.json"; echo "ROLLBACK-SWITCHES OK: the template from before the switches step is live again." ;;
rollback-code)
  [[ -f "$CAP/live.template.json" && -f "$CAP/previous-parameters.json" ]] || stop "no capture in $WORK"
  typed "ROLLBACK-PRODUCTION-CODE" "Restores the captured previous production API template (previous Handler code) from the private backup. Database rows and additive migrations are retained."
  A cloudformation update-stack --stack-name "$STACK" --template-url "https://$ASSETS.s3.us-west-2.amazonaws.com/ogevia-production-release/$(basename "$WORK")/rollback.template.json" --parameters "file://$CAP/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$CAP/rollback-after.template.json"
  python3 -I "$PLAN" equal "$CAP/live.template.json" "$CAP/rollback-after.template.json"; echo "ROLLBACK-CODE OK: the previous production template is live again." ;;
web)
  [[ -x "$REPO/apps/web/node_modules/.bin/vite" ]] || stop "install the web dependencies in REPO first"
  snapshot_gate >/dev/null; priv_check; settled Ogevia-prd-WebHosting; mkdir -p "$CAP"
  BUCKET="$(A cloudformation describe-stacks --stack-name Ogevia-prd-WebHosting --query 'Stacks[0].Outputs[?OutputKey==`SiteBucketName`].OutputValue' --output text)"; DIST="$(A cloudformation describe-stacks --stack-name Ogevia-prd-WebHosting --query 'Stacks[0].Outputs[?OutputKey==`DistributionId`].OutputValue' --output text)"
  [[ "$BUCKET" == ogevia-prd-* ]] || stop "not the production web bucket"
  A s3 sync "s3://$BUCKET" "$CAP/web-before" --only-show-errors; test -s "$CAP/web-before/index.html"
  printf '%s\n%s\n' "$BUCKET" "$DIST" > "$CAP/web-targets.txt"
  (cd "$WORK" && tar -czf web-before.tgz capture/web-before capture/web-targets.txt) && A s3 cp "$WORK/web-before.tgz" "$PREFIX/web-before.tgz" --only-show-errors
  echo "PRIVATE WEB BACKUP SAVED: $PREFIX/web-before.tgz"
  typed "PUBLISH-PRODUCTION-WEB" "PRODUCTION CHANGE (owner GO $OGEVIA_DEPLOY_APPROVAL): build the website from $OGEVIA_RELEASE_COMMIT and upload it to the production site bucket, then invalidate CloudFront. Web files only. A screen is reachable only when its API routes are live in production; this step turns no route on or off."
  VITE_APP_VERSION="$OGEVIA_RELEASE_COMMIT" OGEVIA_DEPLOY_APPROVAL=owner-production-web-go bash "$REPO/infra/aws/scripts/deploy-production.sh" web
  API="$(A cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].Outputs[?OutputKey==`ApiUrl`].OutputValue' --output text)"; WEB="$(A cloudformation describe-stacks --stack-name Ogevia-prd-WebHosting --query 'Stacks[0].Outputs[?OutputKey==`WebOrigin`].OutputValue' --output text)"
  [[ "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}/v1/me")" == 401 ]] || stop "anonymous API check failed"
  for n in $(seq 1 30); do curl -fsS --max-time 30 -D "$WORK/web.headers" "$WEB/?release=$OGEVIA_RELEASE_COMMIT" -o "$WORK/web.live.html"; cmp -s "$WORK/web.live.html" "$REPO/apps/web/dist-aws-prd/index.html" && break; sleep 5; done
  cmp -s "$WORK/web.live.html" "$REPO/apps/web/dist-aws-prd/index.html" || stop "the new website has not reached CloudFront yet; do not republish, wait and recheck"
  grep -qi '^content-security-policy:' "$WORK/web.headers" || stop "web CSP missing"
  echo "PRODUCTION WEB PUBLISHED: $WEB serves commit $OGEVIA_RELEASE_COMMIT. Rollback: rollback-web (WORK=$WORK)." ;;
rollback-web)
  [[ -s "$CAP/web-before/index.html" && -s "$CAP/web-targets.txt" ]] || stop "no web capture in $WORK"
  typed "ROLLBACK-PRODUCTION-WEB" "Restores the captured production web files (nothing is deleted)."
  mapfile -t T < "$CAP/web-targets.txt"
  A s3 sync "$CAP/web-before" "s3://${T[0]}" --exclude index.html --only-show-errors; A s3 cp "$CAP/web-before/index.html" "s3://${T[0]}/index.html" --cache-control no-cache --only-show-errors
  A cloudfront create-invalidation --distribution-id "${T[1]}" --paths / /index.html >/dev/null; echo "ROLLBACK-WEB OK (allow a minute for CloudFront)." ;;
esac
