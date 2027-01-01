#!/usr/bin/env bash
# READ-ONLY check of the TEST deployment of the integrated release (no write call of any kind: aws describe/get/list, curl GET/POST with an empty body and NO token, psql select).
#   bash TEST_POST_DEPLOY_CHECK.sh <release-commit-sha> [off|on]        (default: off = the serviceDelivery switch is OFF)
# The January switches (cprTbReceived, officeAccess, officeProfile, shiftExceptions, assignmentRequests, shiftSwap) must answer 404 unless named in OGEVIA_SWITCHES_ON (comma list; other names are ignored here).
# Prints PASS/FAIL per check and ends with  POST-DEPLOY CHECK OK  or  POST-DEPLOY CHECK FAILED (n).
set -uo pipefail
set +x +H
export AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER=""
COMMIT="${1:?usage: TEST_POST_DEPLOY_CHECK.sh <release-commit-sha> [off|on]}"; STATE="${2:-off}"
[[ "$COMMIT" =~ ^[0-9a-f]{40}$ ]] || { echo "STOP: give the full 40-character release commit" >&2; exit 2; }
[[ "$STATE" == off || "$STATE" == on ]] || { echo "STOP: the second argument is off or on" >&2; exit 2; }
TC="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../2026-11-20-test-plan/toolchain" && pwd)"
STACK=Ogevia-prod-ServiceVerificationApi; ZERO=00000000-0000-0000-0000-000000000000
bad=0; ok() { echo "PASS $*"; }; no() { echo "FAIL $*"; bad=$((bad+1)); }
A() { timeout --foreground -k 5 120 aws --cli-connect-timeout 5 --cli-read-timeout 60 "$@"; }
out() { A cloudformation describe-stacks --stack-name "$1" --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text; }
[[ "$(A sts get-caller-identity --query Account --output text)" == 300094796789 ]] && ok "AWS account 300094796789, us-west-2" || { no "wrong AWS account"; echo "POST-DEPLOY CHECK FAILED ($bad)"; exit 1; }

echo "--- 1. API: health, the Handler targets TEST only, the switch state"
API_URL="$(out "$STACK" ApiUrl)"; [[ "$API_URL" == https://* ]] || { no "no API URL"; echo "POST-DEPLOY CHECK FAILED ($bad)"; exit 1; }
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 30 -X "$1" -H 'content-type: application/json' -d '{}' "$API_URL$2"; }
c="$(code GET /v1/me)"; [[ "$c" == 401 ]] && ok "GET /v1/me without a token: 401 (API up, sign-in required)" || no "GET /v1/me: $c (expected 401)"
FN="$(A cloudformation list-stack-resources --stack-name "$STACK" --output json | jq -er '[.StackResourceSummaries[] | select(.ResourceType=="AWS::Lambda::Function" and (.LogicalResourceId|startswith("Handler")))] | if length==1 then .[0].PhysicalResourceId else empty end')" || FN=""
if [[ -n "$FN" ]]; then
  E="$(A lambda get-function-configuration --function-name "$FN" --query 'Environment.Variables' --output json)"
  [[ "$(jq -r .DB_NAME <<<"$E")" == ogevia_sv_test ]] && ok "the Handler targets ogevia_sv_test" || no "the Handler database is not ogevia_sv_test"
  [[ "$(jq -r .SMS_MODE <<<"$E")" == mock ]] && ok "SMS_MODE=mock" || no "SMS_MODE is not mock"
else no "the Handler function was not found"; fi
echo "--- 2. routes that existed before must still require a sign-in (401)"
for r in GET:/v1/home-labels GET:/v1/verification-settings POST:/v1/visit-punch GET:/v1/me/language GET:/v1/family/me GET:/v1/visits/active GET:/v1/clients/assigned GET:/v1/reports/utilisation; do
  m="${r%%:*}"; p="${r#*:}"; c="$(code "$m" "$p")"; [[ "$c" == 401 ]] && ok "$m $p: 401" || no "$m $p: $c (expected 401)"; done
echo "--- 3. the ten serviceDelivery routes (switch must be $STATE)"
WANT=404; [[ "$STATE" == on ]] && WANT=401
for r in GET:/v1/utilisation GET:/v1/service-delivery GET:/v1/service-concurrent-care GET:/v1/my-pickup-decisions GET:/v1/visits/$ZERO/time-changes POST:/v1/visit-punch/unscheduled POST:/v1/services/$ZERO/concurrent-care POST:/v1/visits/$ZERO/time-change POST:/v1/utilisation/settings POST:/v1/utilisation/plans; do
  m="${r%%:*}"; p="${r#*:}"; c="$(code "$m" "$p")"; [[ "$c" == "$WANT" ]] && ok "$m $p: $c" || no "$m $p: $c (expected $WANT)"; done
echo "--- 3a. the three Concurrent Care routes (they follow the serviceDelivery switch: $STATE)"
for r in GET:/v1/concurrent-care GET:/v1/concurrent-care/hours POST:/v1/concurrent-care/commands; do
  m="${r%%:*}"; p="${r#*:}"; c="$(code "$m" "$p")"; [[ "$c" == "$WANT" ]] && ok "$m $p: $c" || no "$m $p: $c (expected $WANT)"; done
echo "--- 3a2. the four operational-override and care-report routes (they follow the serviceDelivery switch: $STATE)"
for r in GET:/v1/operational-overrides POST:/v1/operational-overrides/commands GET:/v1/care-reports POST:/v1/care-reports/commands; do
  m="${r%%:*}"; p="${r#*:}"; c="$(code "$m" "$p")"; [[ "$c" == "$WANT" ]] && ok "$m $p: $c" || no "$m $p: $c (expected $WANT)"; done
echo "--- 3b. the three Parent Portal office routes (switch parentPortalOffice ON in TEST for this release: a sign-in is required, so 401)"
for r in GET:/v1/family-office/parents GET:/v1/family-office/responses GET:/v1/family-office/activity; do
  m="${r%%:*}"; p="${r#*:}"; c="$(code "$m" "$p")"; [[ "$c" == 401 ]] && ok "$m $p: 401" || no "$m $p: $c (expected 401)"; done
echo "--- 3c. the January release switches (404 while OFF, 401 when named in OGEVIA_SWITCHES_ON)"
while read -r sw r; do
  want=404; [[ ",${OGEVIA_SWITCHES_ON:-}," == *",$sw,"* ]] && want=401
  m="${r%%:*}"; p="${r#*:}"; c="$(code "$m" "$p")"; [[ "$c" == "$want" ]] && ok "$sw $m $p: $c" || no "$sw $m $p: $c (expected $want)"
done <<ROUTES
cprTbReceived POST:/v1/caregivers/$ZERO/cpr-tb/received
officeAccess GET:/v1/office-access
officeAccess POST:/v1/office-access/grants
officeAccess POST:/v1/office-access/enforcement
officeAccess GET:/v1/office-access/history
officeProfile GET:/v1/office-profile
officeProfile POST:/v1/office-profile
officeProfile POST:/v1/services/$ZERO/offices
officeProfile GET:/v1/caregivers/$ZERO/travel-preference
officeProfile POST:/v1/caregivers/$ZERO/travel-preference
officeProfile GET:/v1/caregivers/$ZERO/cpr-tb/receipts
shiftExceptions GET:/v1/caregivers/$ZERO/shift-exceptions
shiftExceptions POST:/v1/caregivers/$ZERO/shift-exceptions
shiftExceptions POST:/v1/shift-exceptions/$ZERO/revoke
shiftExceptions GET:/v1/shift-override
shiftExceptions POST:/v1/shift-override/preview
shiftExceptions POST:/v1/shift-override
assignmentRequests GET:/v1/assignment-change-requests
assignmentRequests POST:/v1/assignment-change-requests
assignmentRequests POST:/v1/assignment-change-requests/$ZERO/decision
shiftSwap POST:/v1/shift-swaps
ROUTES
echo "--- 4. web: the served build is this release and built for TEST"
SITE="$(out Ogevia-prod-WebHosting WebOrigin)"
IDX="$(curl -fsS --max-time 60 "$SITE/index.html")" || IDX=""
ASSET="$(grep -o 'assets/index-[A-Za-z0-9_-]*\.js' <<<"$IDX" | head -1)"
if [[ -n "$ASSET" ]]; then JS="$(curl -fsS --max-time 60 "$SITE/$ASSET")" || JS=""
  [[ "$(grep -o 'VITE_APP_VERSION:"[^"]*"' <<<"$JS" | head -1)" == "VITE_APP_VERSION:\"$COMMIT\"" ]] && ok "the served bundle carries commit $COMMIT" || no "the served bundle is not commit $COMMIT"
  grep -q 'VITE_APP_ENV:"test"' <<<"$JS" && ok "built for TEST" || no "the bundle is not built for TEST"
else no "the served index.html has no main script"; fi
curl -fsS --max-time 30 -o /dev/null "$SITE/config.json" && ok "config.json is served" || no "config.json is not served"
echo "--- 5. database (read-only): ledger and target"
L="$(bash "$TC/TEST_DB_SESSION.sh" psql -X -At -c "select current_database(), count(*), max(version), count(*) filter (where version between '0145' and '0164') from ogevia_meta.schema_migrations" 2>&1)" || L=""
[[ "$L" == ogevia_sv_test\|*\|0164\|20 || "$L" == ogevia_sv_test\|*\|0167\|20 || "$L" == ogevia_sv_test\|*\|0168\|20 || "$L" == ogevia_sv_test\|*\|0169\|20 || "$L" == ogevia_sv_test\|*\|017[0-9]\|20 || "$L" == ogevia_sv_test\|*\|0180\|20 || "$L" == ogevia_sv_test\|*\|0181\|20 || "$L" == ogevia_sv_test\|*\|0182\|20 || "$L" == ogevia_sv_test\|*\|0183\|20 || "$L" == ogevia_sv_test\|*\|0184\|20 || "$L" == ogevia_sv_test\|*\|0185\|20 || "$L" == ogevia_sv_test\|*\|0186\|20 || "$L" == ogevia_sv_test\|*\|0187\|20 || "$L" == ogevia_sv_test\|*\|0188\|20 ]] && ok "ogevia_sv_test, ledger last 0164, 0167, 0168 or 0169 (with 0165-0169 applied), or 0170 to 0188, twenty rows for 0145-0164 ($L)" || no "unexpected ledger result: $L"
echo
if [[ "$bad" == 0 ]]; then echo "POST-DEPLOY CHECK OK (release $COMMIT, serviceDelivery $STATE)"; else echo "POST-DEPLOY CHECK FAILED ($bad)"; exit 1; fi
