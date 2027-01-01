#!/usr/bin/env bash
# RELEASE 2, TEST STAGE 8 - ONE switch per run: homeLabels (NFC/QR visit verification, migration 0124, 29 routes) OR authorizationWorklist (migration 0125, 1 route) OR signatureEmail (1 route) OR serviceAddresses (migration 0126, 4 routes) OR caregiverSignIn (migration 0127, 9 routes + two Cognito actions on the identity function) OR coverageReadiness (migration 0128, 4 routes; the 5-minute run starts recording what blocks an open-shift alert) OR seriesDecisions (migration 0131, 2 routes: an explicit decision for each repeating date outside approved availability) OR availabilityAttention (migration 0130; CODE ONLY, no route: the dashboard's Availability requests count and the reviewer notifications) OR emailRecipient (adds ONE more approved recipient to the TEST email function: allow-list + SES send permission, no routes), plus the web build.
# TEST ONLY (stacks Ogevia-prod-*, database ogevia_sv_test). Never touches Ogevia-prd-* or ogevia_prd. The DATABASE IS NOT CHANGED by this script: migrations 0124 and 0125 must already be applied and verified (TEST_PENDING_LEDGER.sh).
# Starting point = TEST after stage 7 (migrations 0113-0126 applied; the email function live). One script, stopping at the first failure.
#   1 guards (commit, clean tree, application files identical to the audited commit, account, approval reference, the extra recipient) and tools
#   2 read-only capture of the live TEST API, Handler code and web files (the rollback reference); read-only checks that 0123, 0124 and 0125 are applied; the switch's routes do not exist yet (404)
#   3 TWO assemblies are synthesized and gated BEFORE anything changes ("off": only the code assets differ from live; "on": exactly this switch's routes). Every switch that is ON on TEST today, and the email configuration, stay as they are.
#   4 typed confirmation; cdk deploy of the ONE API stack and post-deploy checks (the routes answer 401 without a token; the earlier routes, the Handler variables and the email function are untouched)
#   5 web: build for TEST stamped with the commit, upload (no delete), invalidate CloudFront, verify what the site serves
#   OGEVIA_SWITCH=<homeLabels|authorizationWorklist|signatureEmail|serviceAddresses|caregiverSignIn|coverageReadiness|availabilityAttention|dashboardOffice|shiftLength|familyPortal|closeRequest|careDecisions|familyAccess|familySigning|language|parentPortalOffice|serviceDelivery|seriesDecisions|staffDuplicates|importRollback|operationsReadiness|emailBounce|emailRecipient> [OGEVIA_TARGET=off (serviceDelivery only: deploy the new code with the switch staying OFF)] [OGEVIA_SWITCHES_ON=<comma list of the Release 2 switches already ON in TEST>] OGEVIA_EXTRA_RECIPIENT=<the caregiver test address>
#   REPO=<checkout at the release commit> OGEVIA_RELEASE_COMMIT=<full sha> OGEVIA_APP_BASE=<the same sha> WORK=<work dir> OGEVIA_DEPLOY_APPROVAL=<owner TEST authorization reference> bash TEST_R2_N8_SWITCH.sh [deploy]
#   OGEVIA_NO_CONFIRM=1 skips the typed confirmation (automated test only).
# January cleanup (after 0169; TEST only). januaryCode = CODE ONLY: the release's Handler code and web, every January switch OFF (deploy it BEFORE migrations 0170-0177).
#   OGEVIA_SWITCH=<januaryCode|cprTbReceived (0170, 1 route)|officeAccess (0171+0175, 4 routes)|officeProfile (0172, 6 routes)|shiftExceptions (0173+0174+0176, 6 routes)|assignmentRequests (0183, 3 routes)|shiftSwap (0186, 1 route)>, one per run, serviceDelivery in OGEVIA_SWITCHES_ON.
# Rollback modes (typed confirmation each; run in this order):  rollback-web | rollback-routes | rollback-api   (the database is rolled back separately with TEST_PENDING_LEDGER.sh rollback 0125 / 0124)
set -euo pipefail
set +x +H
umask 077
export AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER="" CDK_DISABLE_CLI_TELEMETRY=true PYTHONDONTWRITEBYTECODE=1
stop() { echo "STOP: $*" >&2; exit 2; }
MODE="${1:-deploy}"
case "$MODE" in deploy|rollback-web|rollback-routes|rollback-api) ;; *) stop "usage: deploy | rollback-web | rollback-routes | rollback-api";; esac
: "${REPO:?set REPO to the checkout at the release commit}"
: "${OGEVIA_RELEASE_COMMIT:?set OGEVIA_RELEASE_COMMIT to the full release commit}"
: "${WORK:?set WORK to a private work directory with free space}"
: "${OGEVIA_DEPLOY_APPROVAL:?set OGEVIA_DEPLOY_APPROVAL to the owner TEST authorization reference}"
[[ "$OGEVIA_DEPLOY_APPROVAL" =~ ^[A-Za-z0-9._-]{6,64}$ ]] || stop "OGEVIA_DEPLOY_APPROVAL must be 6 to 64 characters of A-Za-z0-9._-"
export OGEVIA_DEPLOY_APPROVAL
COMMIT="$OGEVIA_RELEASE_COMMIT"
[[ "$(git -C "$REPO" rev-parse HEAD)" == "$COMMIT" ]] || stop "the checkout is not at the release commit"
[[ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ]] || stop "tracked files in the checkout are modified"
# the release commit may add only tooling, tests and documents on top of the audited commit: the application and infrastructure code must be byte-identical to it
APP_BASE="${OGEVIA_APP_BASE:-d9cc1aff882569bbd7b084a1c2c2763c98b36c26}"
git -C "$REPO" cat-file -e "$APP_BASE^{commit}" 2>/dev/null || stop "the audited commit $APP_BASE is not in this checkout (git fetch --depth 1 origin $APP_BASE)"
git -C "$REPO" diff --quiet "$APP_BASE" "$COMMIT" -- apps packages infra/aws/lib infra/aws/bin infra/aws/package.json pnpm-lock.yaml infra/aws/db/pending/migrations ':(exclude,glob)**/*.test.ts' ':(exclude,glob)**/*.test.tsx' || stop "application, infrastructure or migration files differ from the audited commit $APP_BASE"
A() { timeout --foreground -k 5 "${OGEVIA_AWS_TIMEOUT:-300}" aws --cli-connect-timeout 5 --cli-read-timeout 120 "$@"; }
[[ "$(A sts get-caller-identity --query Account --output text)" == 300094796789 ]] || stop "wrong AWS account (expected 300094796789 in us-west-2)"
export XDG_CACHE_HOME="$WORK/cache" XDG_DATA_HOME="$WORK/data" XDG_STATE_HOME="$WORK/state" COREPACK_HOME="$WORK/corepack"
mkdir -p "$WORK/bin" "$XDG_CACHE_HOME" "$XDG_DATA_HOME" "$XDG_STATE_HOME"
for d in "$WORK"/node-v22.*-linux-*/bin; do [[ -d "$d" ]] && export PATH="$d:$PATH"; done
[[ -d "$WORK/bin" ]] && export PATH="$WORK/bin:$PATH"
TC="$REPO/docs/releases/2026-11-20-test-plan/toolchain"
STACK=Ogevia-prod-ServiceVerificationApi
ZERO=00000000-0000-0000-0000-000000000000
SW="${OGEVIA_SWITCH:?set OGEVIA_SWITCH to homeLabels, authorizationWorklist, signatureEmail, serviceAddresses, caregiverSignIn, coverageReadiness, availabilityAttention, dashboardOffice, shiftLength, familyPortal, closeRequest, careDecisions, familyAccess, familySigning, language, serviceDelivery, seriesDecisions, staffDuplicates, importRollback, operationsReadiness, emailBounce or emailRecipient}"
case "$SW" in
  homeLabels)            STAGE=stage8a; NEW_ROUTES=29; MIGS="0124"
    OFFICE_ROUTES_GET="/v1/home-labels /v1/verification-settings /v1/visit-exceptions"
    OFFICE_ROUTES_POST="/v1/label-punch/preview /v1/label-punch /v1/visits/$ZERO/signature-session";;
  authorizationWorklist) STAGE=stage8b; NEW_ROUTES=1;  MIGS="0125"
    OFFICE_ROUTES_GET="/v1/authorization-worklist"; OFFICE_ROUTES_POST="";;
  signatureEmail)        STAGE=stage8c; NEW_ROUTES=1;  MIGS="0124"
    OFFICE_ROUTES_GET=""; OFFICE_ROUTES_POST="/v1/visits/$ZERO/signature-link-email";;
  serviceAddresses)      STAGE=stage8d; NEW_ROUTES=4;  MIGS="0124 0126"
    OFFICE_ROUTES_GET="/v1/clients/$ZERO/service-addresses /v1/clients/$ZERO/service-addresses/history"; OFFICE_ROUTES_POST="/v1/service-locations/$ZERO/state /v1/service-locations/$ZERO/delete";;
  caregiverSignIn)       STAGE=stage8e; NEW_ROUTES=9;  MIGS="0126 0127"
    TOK64="$(printf 'a%.0s' {1..64})"
    OFFICE_ROUTES_GET="/v1/caregivers/$ZERO/signin-summary /v1/me/signin-email/$TOK64"
    OFFICE_ROUTES_POST="/v1/caregivers/$ZERO/contact/clear /v1/caregivers/$ZERO/invitation/change /v1/caregivers/$ZERO/invitation/cancel /v1/caregivers/$ZERO/signin-email/request /v1/caregivers/$ZERO/signin-email/cancel /v1/caregivers/$ZERO/app-access/remove /v1/me/signin-email/$TOK64/confirm";;
  coverageReadiness)     STAGE=stage8g; NEW_ROUTES=4;  MIGS="0128"
    OFFICE_ROUTES_GET="/v1/coverage-readiness /v1/coverage-readiness/reports"
    OFFICE_ROUTES_POST="/v1/coverage-readiness/scan /v1/coverage-readiness/settings";;
  seriesDecisions)       STAGE=stage8i; NEW_ROUTES=2;  MIGS="0131"
    OFFICE_ROUTES_GET="/v1/shift-series/decisions"; OFFICE_ROUTES_POST="/v1/shift-series/$ZERO/decisions";;
  careDecisions)         STAGE=stage8q; NEW_ROUTES=1;  MIGS="0137 0138"   # started-shift edits (0137, database only) and Approve/Reject a care request: one route (POST /v1/care-requests/{requestId}/decision), new Handler code, the web buttons
    OFFICE_ROUTES_GET=""; OFFICE_ROUTES_POST="/v1/care-requests/$ZERO/decision";;
  familyAccess)          STAGE=stage8r; NEW_ROUTES=16; MIGS="0139 0140"  # individual family sign-ins (0140) and the retry/overlap fixes (0139): 16 signed-in routes, new Handler code, the family screens and the agency Family access card; no schedule, variable or resource
    OFFICE_ROUTES_GET="/v1/family/me /v1/family/clients/$ZERO/home /v1/family/clients/$ZERO/schedule /v1/family/clients/$ZERO/requests /v1/family/clients/$ZERO/visits /v1/family/clients/$ZERO/notifications /v1/clients/$ZERO/family-access"; OFFICE_ROUTES_POST="/v1/family/sticker /v1/family/clients/$ZERO/requests/check /v1/family/clients/$ZERO/requests /v1/family/clients/$ZERO/requests/$ZERO/cancel /v1/family/clients/$ZERO/notifications/read /v1/clients/$ZERO/family-access /v1/family-access/$ZERO/resend /v1/family-access/entitlements/$ZERO/hours /v1/family-access/entitlements/$ZERO/revoke";;
  familySigning)         STAGE=stage8s; NEW_ROUTES=7;  MIGS="0141 0142 0143"  # relationship and signing authority (0141), Review & Sign (0142), missing-signature reminders (0143): 7 signed-in routes, new Handler code, the notify sweep step, the web screens; no schedule, variable or resource
    OFFICE_ROUTES_GET="/v1/family-signing/settings /v1/family-signing/unsigned"; OFFICE_ROUTES_POST="/v1/family-access/entitlements/$ZERO/details";;
  language)              STAGE=stage8t; NEW_ROUTES=2;  MIGS="0144"  # per-user English/Spanish preference (0144): GET and POST /v1/me/language, new Handler code, the web language framework; no schedule, variable or resource
    OFFICE_ROUTES_GET="/v1/me/language"; OFFICE_ROUTES_POST="/v1/me/language";;
  concurrentCare)        STAGE=stage8x; NEW_ROUTES=3;  MIGS="0161"   # INCREMENT on a TEST where serviceDelivery is ALREADY ON (10 routes live): the three Concurrent Care routes, new Handler code, the web, and SERVICE_DELIVERY_ACCESS set to OGEVIA_SD_ACCESS (owner, management or all). Needs serviceDelivery in OGEVIA_SWITCHES_ON. No switch-OFF assembly: the routes share serviceDelivery's switch, so the stage-8x gate checks the exact delta against the live template instead.
    OFFICE_ROUTES_GET="/v1/concurrent-care /v1/concurrent-care/hours"; OFFICE_ROUTES_POST="/v1/concurrent-care/commands";;
  operationalOverrides)  STAGE=stage8y; NEW_ROUTES=4;  MIGS="0162 0163 0164"   # INCREMENT on a TEST where serviceDelivery is ALREADY ON: operational overrides and care continuity, 4 signed-in routes, new Handler code and the web; SERVICE_DELIVERY_ACCESS follows OGEVIA_SD_ACCESS. Needs serviceDelivery in OGEVIA_SWITCHES_ON.
    OFFICE_ROUTES_GET="/v1/operational-overrides /v1/care-reports"; OFFICE_ROUTES_POST="/v1/operational-overrides/commands /v1/care-reports/commands";;
  dataManagement)        STAGE=stage8z; NEW_ROUTES=12; MIGS="0165 0166 0167"   # INCREMENT on a TEST where serviceDelivery is ALREADY ON: exception management, caregiver employment status and permanent data management, 12 signed-in routes, new Handler code and the web; SERVICE_DELIVERY_ACCESS follows OGEVIA_SD_ACCESS (kept as it is). Needs serviceDelivery in OGEVIA_SWITCHES_ON.
    OFFICE_ROUTES_GET="/v1/records-history /v1/caregiver-employment /v1/clients/$ZERO/closure-impact /v1/caregivers/$ZERO/employment-status"
    OFFICE_ROUTES_POST="/v1/visit-exceptions/bulk-resolve /v1/shift-actions/bulk-cancel /v1/shift-actions/archive /v1/shift-actions/restore /v1/authorizations/$ZERO/void /v1/authorizations/$ZERO/restore /v1/clients/$ZERO/close-service /v1/caregivers/$ZERO/employment-status";;
  billingReview)         STAGE=stage8za; NEW_ROUTES=0; MIGS="0168"   # INCREMENT on a TEST where serviceDelivery and dataManagement are ALREADY ON: billing review adjustments (0168) and the application cleanup. CODE ONLY: no new route (POST /v1/visits/{visitId}/billing-approval and GET /v1/billing-review take optional fields), new Handler code and the web; SERVICE_DELIVERY_ACCESS keeps its value (OGEVIA_SD_ACCESS). Needs serviceDelivery in OGEVIA_SWITCHES_ON.
    OFFICE_ROUTES_GET=""; OFFICE_ROUTES_POST="";;
  parentPortalOffice)    STAGE=stage8v; NEW_ROUTES=3;  MIGS="0157"  # Owner/Management Parent Portal section (0157): 3 signed-in read-only routes (/v1/family-office/*), new Handler code, the web section and the read-only preview; no schedule, variable or resource
    OFFICE_ROUTES_GET="/v1/family-office/parents /v1/family-office/responses /v1/family-office/activity"; OFFICE_ROUTES_POST="";;
  serviceDelivery)       STAGE=stage8u; NEW_ROUTES=17; MIGS="0145 0146 0147 0148 0149 0150 0151 0152 0153 0154 0155 0161 0162 0163 0164"   # utilisation / Planned usage, Service delivery, concurrent care, same-day time change, my pickup decisions, unscheduled punch: 10 signed-in routes, new Handler code, the web screens; no schedule, variable or resource
    OFFICE_ROUTES_GET="/v1/utilisation /v1/service-delivery /v1/service-concurrent-care /v1/my-pickup-decisions /v1/operational-overrides /v1/care-reports /v1/visits/$ZERO/time-changes"
    OFFICE_ROUTES_POST="/v1/operational-overrides/commands /v1/care-reports/commands /v1/visit-punch/unscheduled /v1/services/$ZERO/concurrent-care /v1/visits/$ZERO/time-change /v1/utilisation/settings /v1/utilisation/plans";;
  availabilityAttention) STAGE=stage8h; NEW_ROUTES=0;  MIGS="0130"
    OFFICE_ROUTES_GET=""; OFFICE_ROUTES_POST="";;
  closeRequest)          STAGE=stage8w; NEW_ROUTES=0;  MIGS="0138 0159"   # code only (0159): the existing route POST /v1/care-requests/{requestId}/decision accepts decision "close"; the web shows Close request. The careDecisions switch is ALREADY ON and stays on; list it in OGEVIA_SWITCHES_ON
    OFFICE_ROUTES_GET=""; OFFICE_ROUTES_POST="";;
  shiftLength)           STAGE=stage8k; NEW_ROUTES=0;  MIGS="0133"   # code only: five routes accept confirmLongShift (0133 refuses a shift longer than 12 hours without it); the web sends it
    OFFICE_ROUTES_GET=""; OFFICE_ROUTES_POST="";;
  familyPortal)          STAGE=stage8p; NEW_ROUTES=0;  MIGS="0135"   # code only: the public family page returns the client first name and the 7-day schedule, one permanent link per client, the 8-hour request limit; the web shows them; no route
    OFFICE_ROUTES_GET=""; OFFICE_ROUTES_POST="";;
  dashboardOffice)       STAGE=stage8j; NEW_ROUTES=0;  MIGS="0132"   # code only: the utilisation route takes an optional location; the web Dashboard gets its Location choice
    OFFICE_ROUTES_GET=""; OFFICE_ROUTES_POST="";;
  staffDuplicates)       STAGE=stage8l; NEW_ROUTES=5;  MIGS="0116"
    OFFICE_ROUTES_GET="/v1/staff/duplicates /v1/staff/merge-preview /v1/staff-merges"; OFFICE_ROUTES_POST="/v1/staff-merges/$ZERO/undo /v1/staff/$ZERO/merge";;
  importRollback)        STAGE=stage8m; NEW_ROUTES=2;  MIGS="0115"
    OFFICE_ROUTES_GET="/v1/imports"; OFFICE_ROUTES_POST="/v1/imports/$ZERO/rollback";;
  operationsReadiness)   STAGE=stage8n; NEW_ROUTES=1;  MIGS=""      # no migration: the route composes existing functions
    OFFICE_ROUTES_GET="/v1/operations-readiness"; OFFICE_ROUTES_POST="";;
  emailBounce)           STAGE=stage8o; NEW_ROUTES=0;  MIGS="0134"   # bounce and complaint handling: new Handler code, the SES configuration set + encrypted SNS topic + subscription + alarms; the web shows the bounced notice; no route
    OFFICE_ROUTES_GET=""; OFFICE_ROUTES_POST="";;
  januaryCode)           STAGE=stage9a; NEW_ROUTES=0; MIGS="0169"   # CODE ONLY, before 0170 is applied (0170 needs packages/shared deployed first): no route, every January switch stays OFF
    OFFICE_ROUTES_GET=""; OFFICE_ROUTES_POST="";;
  cprTbReceived)         STAGE=stage9b; NEW_ROUTES=1; MIGS="0170"
    OFFICE_ROUTES_GET=""; OFFICE_ROUTES_POST="/v1/caregivers/$ZERO/cpr-tb/received";;
  officeAccess)          STAGE=stage9c; NEW_ROUTES=4; MIGS="0171 0175"
    OFFICE_ROUTES_GET="/v1/office-access /v1/office-access/history"; OFFICE_ROUTES_POST="/v1/office-access/grants /v1/office-access/enforcement";;
  officeProfile)         STAGE=stage9d; NEW_ROUTES=6; MIGS="0172"
    OFFICE_ROUTES_GET="/v1/office-profile /v1/caregivers/$ZERO/travel-preference /v1/caregivers/$ZERO/cpr-tb/receipts"; OFFICE_ROUTES_POST="/v1/office-profile /v1/services/$ZERO/offices /v1/caregivers/$ZERO/travel-preference";;
  shiftExceptions)       STAGE=stage9e; NEW_ROUTES=6; MIGS="0173 0174 0176"
    OFFICE_ROUTES_GET="/v1/caregivers/$ZERO/shift-exceptions /v1/shift-override"; OFFICE_ROUTES_POST="/v1/caregivers/$ZERO/shift-exceptions /v1/shift-exceptions/$ZERO/revoke /v1/shift-override/preview /v1/shift-override";;
  assignmentRequests)    STAGE=stage9f; NEW_ROUTES=3; MIGS="0183"   # caregiver change requests (Owner, 2026-12-31): 0183 needs 0181 and 0182 applied first (the ledger tool refuses otherwise)
    OFFICE_ROUTES_GET="/v1/assignment-change-requests"; OFFICE_ROUTES_POST="/v1/assignment-change-requests /v1/assignment-change-requests/$ZERO/decision";;
  shiftSwap)             STAGE=stage9g; NEW_ROUTES=1; MIGS="0186"   # swap caregivers between shifts (Owner, 2026-12-31): 0186 needs 0184 and 0185 applied first (the ledger tool refuses otherwise)
    OFFICE_ROUTES_GET=""; OFFICE_ROUTES_POST="/v1/shift-swaps";;
  emailRecipient)        STAGE=stage8f; NEW_ROUTES=0;  MIGS="0127"
    OFFICE_ROUTES_GET=""; OFFICE_ROUTES_POST=""
    : "${OGEVIA_NEW_RECIPIENT:?set OGEVIA_NEW_RECIPIENT to the ONE address being added (it is not stored in Git)}";;
  *) stop "OGEVIA_SWITCH must be homeLabels, authorizationWorklist, signatureEmail, serviceAddresses, caregiverSignIn or emailRecipient";;
esac
SWITCHES_ON="${OGEVIA_SWITCHES_ON:-}"
for x in ${SWITCHES_ON//,/ }; do [[ "$x" =~ ^(homeLabels|authorizationWorklist|signatureEmail|serviceAddresses|caregiverSignIn|coverageReadiness|seriesDecisions|careDecisions|familyAccess|familySigning|language|parentPortalOffice|serviceDelivery|staffDuplicates|importRollback|operationsReadiness|emailBounce|cprTbReceived|officeAccess|officeProfile|shiftExceptions|assignmentRequests|shiftSwap)$ && "$x" != "$SW" ]] || stop "OGEVIA_SWITCHES_ON may list only the OTHER Release 2 switches that are already ON"; done
JANUARY_SWITCH=0; [[ "$SW" =~ ^(cprTbReceived|officeAccess|officeProfile|shiftExceptions|assignmentRequests|shiftSwap)$ ]] && JANUARY_SWITCH=1
CODE_INCREMENT=0; [[ "$SW" =~ ^(concurrentCare|operationalOverrides|dataManagement|billingReview|januaryCode)$ ]] && CODE_INCREMENT=1   # no switch-OFF assembly
SD_ACCESS="${OGEVIA_SD_ACCESS:-owner}"
# 0170-0174 replace the functions the 0123 object checks look at, so a January switch (run after them) verifies only its own migrations
BASE_MIG=0123; [[ "$JANUARY_SWITCH" == 1 ]] && BASE_MIG=""
# A later code release (januaryCode again) on a TEST that already has 0170-0177 and a January switch ON: 0123's and 0169's state is past; verify the newest January migration instead.
if [[ "$SW" == januaryCode && ",$SWITCHES_ON," =~ ,(cprTbReceived|officeAccess|officeProfile|shiftExceptions|assignmentRequests|shiftSwap), ]]; then BASE_MIG=""; MIGS="0177"; fi
[[ "$SD_ACCESS" =~ ^(owner|management|all)$ ]] || stop "OGEVIA_SD_ACCESS must be owner, management or all"
[[ "$CODE_INCREMENT" == 1 || "$JANUARY_SWITCH" == 1 || -z "${OGEVIA_SD_ACCESS:-}" ]] || stop "OGEVIA_SD_ACCESS is only for OGEVIA_SWITCH=concurrentCare, operationalOverrides or dataManagement"
if [[ "$CODE_INCREMENT" == 1 || "$JANUARY_SWITCH" == 1 ]]; then [[ ",$SWITCHES_ON," == *",serviceDelivery,"* ]] || stop "$SW is an increment: OGEVIA_SWITCHES_ON must include serviceDelivery (it is already ON in TEST)"; fi
# OGEVIA_TARGET=off (serviceDelivery only): deploy the release's new Handler code and web with the switch staying OFF. No route is added; the thirteen routes must still answer 404 afterwards.
TARGET="${OGEVIA_TARGET:-on}"
[[ "$TARGET" == on || "$TARGET" == off ]] || stop "OGEVIA_TARGET must be on or off"
[[ "$TARGET" == on || "$SW" == serviceDelivery ]] || stop "OGEVIA_TARGET=off is only for OGEVIA_SWITCH=serviceDelivery"
IDENTITY=ogevia.com
RECIPIENT=admin.ogevia@gmail.com
: "${OGEVIA_EXTRA_RECIPIENT:?set OGEVIA_EXTRA_RECIPIENT to the caregiver test address (it is not stored in Git; the live TEST email function already allows it)}"
# OGEVIA_EXTRA_RECIPIENT: the approved extra address(es) the live TEST email function already has, comma separated (one or more). OGEVIA_NEW_RECIPIENT (emailRecipient only): the ONE address being added.
EXTRA="$(printf '%s' "$OGEVIA_EXTRA_RECIPIENT" | tr 'A-Z' 'a-z' | tr -d ' ')"
NEWR="$(printf '%s' "${OGEVIA_NEW_RECIPIENT:-}" | tr 'A-Z' 'a-z' | tr -d ' ')"
ADDR_RE='^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$'
seen_addr=",$RECIPIENT,"
for a in ${EXTRA//,/ } ${NEWR:+$NEWR}; do
  [[ "$a" =~ $ADDR_RE ]] || stop "not a valid email address in OGEVIA_EXTRA_RECIPIENT / OGEVIA_NEW_RECIPIENT"
  [[ "$seen_addr" != *",$a,"* ]] || stop "an address is listed twice or equals $RECIPIENT"
  seen_addr="$seen_addr$a,"
done
[[ -n "$EXTRA" ]] || stop "OGEVIA_EXTRA_RECIPIENT must list at least one address"
[[ -z "$NEWR" || "$SW" == emailRecipient ]] || stop "OGEVIA_NEW_RECIPIENT is only for OGEVIA_SWITCH=emailRecipient"
IDENTITY_ARN="arn:aws:ses:us-west-2:300094796789:identity/$IDENTITY"
RECIPIENT_ARN="arn:aws:ses:us-west-2:300094796789:identity/$RECIPIENT"
confirm() { local got; echo; echo "$2"; if [[ "${OGEVIA_NO_CONFIRM:-}" == 1 ]]; then return 0; fi
  printf 'Type exactly  %s  to continue: ' "$1" > /dev/tty; read -r got < /dev/tty; [[ "$got" == "$1" ]] || stop "confirmation not given"; }
out() { A cloudformation describe-stacks --stack-name "$1" --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text; }
handler_fn() { A cloudformation list-stack-resources --stack-name "$STACK" --output json | jq -er '[.StackResourceSummaries[] | select(.ResourceType=="AWS::Lambda::Function" and (.LogicalResourceId|startswith("Handler")))] | if length==1 then .[0].PhysicalResourceId else error("expected exactly one API Handler") end'; }
route_count() { python3 -c 'import json,sys; t=json.load(open(sys.argv[1])); t=t.get("TemplateBody",t); print(sum(1 for r in t["Resources"].values() if r.get("Type")=="AWS::ApiGatewayV2::Route"))' "$1"; }
code_get() { curl -s -o /dev/null -w '%{http_code}' --max-time 30 "$API_URL$1"; }
code_post() { curl -s -o /dev/null -w '%{http_code}' --max-time 30 -X POST -H 'content-type: application/json' -d '{}' "$API_URL$1"; }
# API Gateway can take a few seconds to serve a route that was just created: retry for up to a minute before calling it wrong
wait_code() { local want="$1" fn="$2" path="$3" c="" n; for n in 1 2 3 4 5 6 7 8 9 10 11 12; do c="$($fn "$path")"; [[ "$c" == "$want" ]] && break; sleep 5; done; echo "$c"; }
CONFIG="$REPO/infra/aws/lib/config.ts"
F_OLD='features: { staffManagement: true, signInOverride: true, bulkImport: true, staffDuplicates: false },'
# edit_config <true|false>: the isolated-TEST features line only (exactly one match), synthesis only; the file is restored right after; the extra address is injected here and never committed.
# Every switch that is ON on TEST today stays ON (stages 1 and 2), the email configuration is the stage 6 state (two approved recipients), and ONLY the chosen Release 2 switch changes.
edit_config() { python3 - "$CONFIG" "$1" "$F_OLD" "$IDENTITY_ARN" "$RECIPIENT" "$RECIPIENT_ARN" "$EXTRA" "$NEWR" "$SW" "$SWITCHES_ON" "$SD_ACCESS" <<'PY'
import sys
p, on, old, arn, rcpt, rarn, extras, newr, sw, earlier, sd_access = sys.argv[1:]
addrs = [rcpt] + [x for x in extras.split(",") if x] + ([newr] if (newr and sw == "emailRecipient" and on == "true") else [])
arns = [rarn] + ["arn:aws:ses:us-west-2:300094796789:identity/" + x for x in addrs[1:]]
s = open(p).read()
assert s.count(old) == 1, "the TEST features line was not found exactly once"
names = earlier.replace(",", " ").split() + ([sw] if (on == "true" and sw not in ("emailRecipient", "emailBounce", "availabilityAttention", "dashboardOffice", "shiftLength", "familyPortal", "closeRequest", "concurrentCare", "operationalOverrides", "dataManagement", "billingReview", "januaryCode")) else [])
bounce = (sw == "emailBounce" and on == "true") or "emailBounce" in names   # bounce handling stays ON once deployed; it is a notificationEmail setting, not a release switch
names = [x for x in names if x != "emailBounce"]
flip = "staffDuplicates" in names                      # an EXISTING key on TEST (false): flip it, never add a duplicate key
add = ", requestCleanup: true, offices: true, officeAssignments: true, assignmentHistory: true, notifications: true, openShiftSms: true, serviceLocation: true, readinessOverrides: true" + "".join(", %s: true" % x for x in names if x != "staffDuplicates")
january = sw in ("cprTbReceived", "officeAccess", "officeProfile", "shiftExceptions", "assignmentRequests", "shiftSwap")   # both assemblies keep the live access value
if january or (sw in ("concurrentCare", "operationalOverrides", "dataManagement", "billingReview", "januaryCode") and on == "true"): add += ', serviceDeliveryAccess: "%s"' % sd_access   # the increment: serviceDelivery is already in names (earlier switches)
new = old[:-3] + add + " },"
if flip:
    assert new.count("staffDuplicates: false") == 1, "expected the TEST staffDuplicates flag exactly once"
    new = new.replace("staffDuplicates: false", "staffDuplicates: true")
new += ' notificationEmail: { from: "Ogevia <scheduling@ogevia.com>", replyTo: "' + rcpt + '", sesIdentityArn: "' + arn + '", allowedRecipients: [' + ", ".join('"' + x + '"' for x in addrs) + '], recipientIdentityArns: [' + ", ".join('"' + x + '"' for x in arns) + ']' + (', bounceHandling: true' if bounce else '') + ' },'
open(p, "w").write(s.replace(old, new))
PY
}
restore_config() { git -C "$REPO" checkout -- infra/aws/lib/config.ts 2>/dev/null || true; }
# synth <outdir> <the chosen switch on|off>
synth() {
  local o="$1" on="$2" r=0
  rm -rf "$o"; trap restore_config EXIT
  edit_config "$on"
  (cd "$REPO" && pnpm --dir infra/aws exec cdk synth '*' --quiet --lookups=false -c env=prod -c mode=deploy -c liveTestBaseline=0102 \
    -c "liveQrParameterSpec=$QR_SPEC" -c "liveTestHandlerTags=$TAGS" -c testDatabase=isolated -c "testMasterSecretArn=$MASTER_ARN" --output "$o") || r=$?
  restore_config; trap - EXIT
  [[ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ]] || stop "the checkout was not restored to the release commit"
  [[ "$r" == 0 && -f "$o/$STACK.template.json" ]] || stop "synthesis failed. Nothing was changed."
}

# ---- rollback modes use the latest capture ----
CAP="${RT2N8_DIR:-$( { ls -d "$WORK"/rt2n8-2* 2>/dev/null | sort | tail -1; } || true)}"
if [[ "$MODE" != deploy ]]; then
  [[ -n "$CAP" && -d "$CAP" && "$(cat "$CAP/release-commit.txt" 2>/dev/null)" == "$COMMIT" ]] || stop "no stage-8 capture for this commit in $WORK"
  (cd "$CAP" && sha256sum --check --quiet SHA256SUMS) || stop "the stage-8 capture was modified or is incomplete"
  SITE_BUCKET="$(sed -n 1p "$CAP/web-targets.txt")"; DIST_ID="$(sed -n 2p "$CAP/web-targets.txt")"; FN="$(handler_fn)"
  case "$MODE" in
  rollback-web)
    confirm "ROLLBACK-TEST-WEB" "Restores the captured pre-release web files to the TEST bucket (nothing is deleted; config.json is not touched)."
    (cd "$CAP/web-before" && for a in $(grep -o 'assets/[A-Za-z0-9._-]*' index.html | sort -u); do [[ -f "$a" ]] || { echo "STOP: $a is referenced by the captured index.html but is missing" >&2; exit 2; }; done)
    A s3 sync "$CAP/web-before/assets" "s3://$SITE_BUCKET/assets" --cache-control "public,max-age=31536000,immutable" --only-show-errors
    A s3 sync "$CAP/web-before" "s3://$SITE_BUCKET" --exclude "assets/*" --exclude index.html --exclude config.json --only-show-errors
    A s3 cp "$CAP/web-before/index.html" "s3://$SITE_BUCKET/index.html" --cache-control no-cache --only-show-errors
    A cloudfront create-invalidation --distribution-id "$DIST_ID" --paths "/index.html" "/" >/dev/null
    echo "ROLLBACK-WEB done: the captured index.html is back (allow a minute for CloudFront)";;
  rollback-routes)
    if [[ "$CODE_INCREMENT" == 1 ]]; then echo "ROLLBACK-ROUTES: not applicable to the $SW increment (it has no switch-OFF assembly). Run rollback-web, then rollback-api: the old Handler code answers the three Concurrent Care routes with 404 and nothing else changes. The three route resources stay until a later release removes them."; exit 0; fi
    if [[ "$(cat "$CAP/target.txt" 2>/dev/null || echo on)" == off ]]; then echo "ROLLBACK-ROUTES: nothing to do. The $SW run in this capture added no routes (target off); the route count is unchanged ($(cat "$CAP/routes-before.txt")). Continue with rollback-api."; exit 0; fi
    confirm "ROLLBACK-TEST-ROUTES" "Redeploys the saved switch-OFF assembly to TEST: removes this switch's routes (everything else, including every earlier stage and the email function, stays as it was). The new Handler code stays until rollback-api."
    [[ -f "$CAP/deploy-off/$STACK.template.json" ]] || stop "the saved switch-OFF assembly is missing"
    (cd "$REPO" && pnpm --dir infra/aws exec cdk deploy --app "$CAP/deploy-off" --exclusively "$STACK" --require-approval broadening --no-notices) || stop "cdk deploy failed"
    A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$CAP/rollback-routes-live.json"
    python3 "$TC/diff_gate_rt2.py" --stage "$STAGE" --live "$CAP/rollback-routes-live.json" --new "$CAP/deploy-off/$STACK.template.json" --expect post || stop "the rolled-back stack differs from the saved assembly"
    [[ "$(route_count "$CAP/rollback-routes-live.json")" == "$(cat "$CAP/routes-before.txt")" ]] || stop "the route count is not the pre-release count"
    API_URL="$(out "$STACK" ApiUrl)"
    for r in $OFFICE_ROUTES_GET; do c="$(code_get "$r")"; echo "GET $r: $c"; [[ "$c" == 404 ]] || stop "expected 404 after the routes rollback"; done
    for r in $OFFICE_ROUTES_POST; do c="$(code_post "$r")"; echo "POST $r: $c"; [[ "$c" == 404 ]] || stop "expected 404 after the routes rollback"; done
    echo "ROLLBACK-ROUTES OK: the $SW routes are gone (404); the route count is back to $(cat "$CAP/routes-before.txt")";;
  rollback-api)
    confirm "ROLLBACK-TEST-API" "Puts the captured previous Handler code back on TEST (code only; the stack template differs from the live function until the next deploy). Run rollback-web and rollback-routes first."
    jq -e '.Database.name=="ogevia_sv_test"' "$CAP/test-lambda.json" >/dev/null || stop "the capture is not the TEST Handler"
    A lambda update-function-code --function-name "$FN" --zip-file "fileb://$CAP/test-lambda.zip" --query '[LastUpdateStatus,CodeSha256]' --output text
    A lambda wait function-updated --function-name "$FN"
    now="$(A lambda get-function-configuration --function-name "$FN" --query CodeSha256 --output text)"; want="$(jq -r .CodeSha256 "$CAP/test-lambda.json")"
    [[ "$now" == "$want" ]] && echo "ROLLBACK-API OK: the Handler code is the captured baseline again" || stop "the Handler code is not the baseline ($now)";;
  esac
  exit 0
fi

# ================= deploy =================
ensure_tools() {   # Node 22, pnpm 9.15.4 and the installed dependencies, all under $WORK
  if ! command -v node >/dev/null || [[ "$(node -p 'process.versions.node.split(".")[0]')" != 22 ]]; then
    case "$(uname -m)" in x86_64) arch=x64;; aarch64) arch=arm64;; *) stop "unsupported CPU";; esac
    archive="node-v22.23.5-linux-$arch.tar.xz"
    curl -fsS --connect-timeout 10 --max-time 180 "https://nodejs.org/dist/v22.23.5/$archive" -o "$WORK/$archive"
    curl -fsS --connect-timeout 10 --max-time 60 https://nodejs.org/dist/v22.23.5/SHASUMS256.txt -o "$WORK/node-sums"
    awk -v f="$archive" '$2==f' "$WORK/node-sums" > "$WORK/node-check"; [[ -s "$WORK/node-check" ]] || stop "no checksum for $archive"
    (cd "$WORK" && sha256sum --check node-check) || stop "the Node download does not match its published checksum"
    tar -xJf "$WORK/$archive" -C "$WORK"; export PATH="$WORK/${archive%.tar.xz}/bin:$PATH"
  fi
  corepack enable --install-directory "$WORK/bin"; export PATH="$WORK/bin:$PATH"
  [[ "$(cd "$REPO" && pnpm --version)" == 9.15.4 ]] || stop "pnpm 9.15.4 is required"
  if [[ ! -x "$REPO/infra/aws/node_modules/.bin/cdk" ]]; then
    echo "--- installing dependencies under $WORK (a few minutes)"
    (cd "$REPO" && pnpm install --frozen-lockfile --store-dir "$WORK/store" --prefer-offline) || stop "pnpm install failed"
  fi
  [[ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ]] || stop "the install modified tracked files"
}
ensure_tools
for f in TEST_PENDING_LEDGER.sh VERIFY_PENDING.sql diff_gate_rt2.py TEST_DB_SESSION.sh; do [[ -f "$TC/$f" ]] || stop "the toolchain is missing $f"; done

B="${RT2N8_DIR:-$WORK/rt2n8-$(date -u +%Y%m%dT%H%M%SZ)}"
[[ "$B" == /* && ! -L "$B" ]] || stop "the capture directory must be an absolute path"
mkdir -p "$B"; [[ -z "$(find "$B" -mindepth 1 -maxdepth 1 -print -quit)" ]] || stop "use a new empty capture directory"
chmod 700 "$B"; echo "CAPTURE: $B"; echo "$COMMIT" > "$B/release-commit.txt"; echo "$TARGET" > "$B/target.txt"

echo "=== 1. read-only capture of the live TEST state ==="
SITE_BUCKET="$(out Ogevia-prod-WebHosting SiteBucketName)"; DIST_ID="$(out Ogevia-prod-WebHosting DistributionId)"
[[ -n "$SITE_BUCKET" && "$SITE_BUCKET" != None && -n "$DIST_ID" && "$DIST_ID" != None ]] || stop "missing TEST web targets"
[[ "$SITE_BUCKET" != "$(out Ogevia-prd-WebHosting SiteBucketName)" && "$DIST_ID" != "$(out Ogevia-prd-WebHosting DistributionId)" ]] || stop "the TEST web targets are shared with production"
printf '%s\n%s\n' "$SITE_BUCKET" "$DIST_ID" > "$B/web-targets.txt"
MASTER_ARN="$(A rds describe-db-instances --db-instance-identifier ogevia-postgres --query 'DBInstances[0].MasterUserSecret.SecretArn' --output text)"
[[ "$MASTER_ARN" == arn:aws:secretsmanager:us-west-2:300094796789:secret:rds!db-* ]] || stop "the managed master-secret ARN was not found"
printf '%s\n' "$MASTER_ARN" > "$B/candidate-master-arn.txt"
A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$B/live-api.template.json"
FN="$(handler_fn)"
A lambda get-function-configuration --function-name "$FN" --query '{FunctionName:FunctionName,CodeSha256:CodeSha256,LastModified:LastModified,Database:{host:Environment.Variables.DB_HOST,name:Environment.Variables.DB_NAME,secretArn:Environment.Variables.DB_SECRET_ARN}}' --output json > "$B/test-lambda.json"
jq -e '.Database.name=="ogevia_sv_test" and .Database.host=="ogevia-postgres.c50cageec7mv.us-west-2.rds.amazonaws.com"' "$B/test-lambda.json" >/dev/null || stop "the live TEST Handler does not target the isolated TEST database"
LOCATION="$(A lambda get-function --function-name "$FN" --query 'Code.Location' --output text)"
curl -fsS --connect-timeout 5 --max-time 120 "$LOCATION" -o "$B/test-lambda.zip"; unset LOCATION
python3 - "$B" <<'PY'
import base64, hashlib, json, pathlib, sys
b = pathlib.Path(sys.argv[1])
assert base64.b64encode(hashlib.sha256((b / 'test-lambda.zip').read_bytes()).digest()).decode() == json.loads((b / 'test-lambda.json').read_text())['CodeSha256'], 'STOP: the rollback ZIP does not match the live Handler'
t = json.loads((b / 'live-api.template.json').read_text())
qr = t['Parameters']['ClientQrEncryptionKey']
assert qr.get('Type') == 'String' and qr.get('NoEcho') is True and qr.get('Default', '') == '', 'STOP: the QR parameter metadata is not safe to preserve'
(b / 'qr-parameter-spec.json').write_text(json.dumps(qr))
(b / 'handler-tags.json').write_text(json.dumps(t['Resources']['Handler886CB40B']['Properties'].get('Tags', [])))
PY
A s3 sync "s3://$SITE_BUCKET" "$B/web-before" --only-show-errors
echo "web files captured: $(find "$B/web-before" -type f | wc -l)"
QR_SPEC="$(cat "$B/qr-parameter-spec.json")"; TAGS="$(cat "$B/handler-tags.json")"
ROUTES_BEFORE="$(route_count "$B/live-api.template.json")"; echo "$ROUTES_BEFORE" > "$B/routes-before.txt"
[[ "$TARGET" == off ]] && NEW_ROUTES=0 && NEW_ROUTE_NOTE="target OFF: no route is added"
echo "live TEST API: $ROUTES_BEFORE routes (the earlier switches stay as they are). After this stage: $((ROUTES_BEFORE + NEW_ROUTES))${NEW_ROUTE_NOTE:+ ($NEW_ROUTE_NOTE)}."
API_URL="$(out "$STACK" ApiUrl)"; [[ "$API_URL" == https://* ]] || stop "no API URL"
for r in $OFFICE_ROUTES_GET; do c="$(code_get "$r")"; echo "GET $r (before): $c"; [[ "$c" == 404 ]] || stop "expected 404: the $SW routes must not exist yet"; done
for r in $OFFICE_ROUTES_POST; do c="$(code_post "$r")"; echo "POST $r (before): $c"; [[ "$c" == 404 ]] || stop "expected 404: the $SW routes must not exist yet"; done
echo "--- database (read-only): ${BASE_MIG:+$BASE_MIG and }the migration this switch needs ($MIGS) are applied and verified"
for m in $BASE_MIG $MIGS; do bash "$TC/TEST_DB_SESSION.sh" bash "$TC/TEST_PENDING_LEDGER.sh" verify "$m" || stop "migration $m is not applied and verified in TEST. Apply it first with TEST_PENDING_LEDGER.sh. Nothing was changed."; done

if [[ "$SW" == emailRecipient ]]; then
  echo "--- SES (read-only): the new address must be a verified identity (the SES account is in the sandbox)"
  v="$(A sesv2 get-email-identity --email-identity "$NEWR" --query VerifiedForSendingStatus --output text 2>/dev/null || echo missing)"
  [[ "$v" == True ]] || stop "the new address is not a verified SES identity yet (status: $v). Verify it in SES first (open the link SES emails to it). Nothing was changed."
  echo "PASS the new address is a verified SES identity"
fi
if [[ "$SW" == emailBounce ]]; then
  echo "--- SES (read-only): the configuration set Ogevia-prod-Email must not exist yet, and the email function must exist"
  if A sesv2 get-configuration-set --configuration-set-name Ogevia-prod-Email >/dev/null 2>&1; then stop "the SES configuration set Ogevia-prod-Email already exists. Nothing was changed."; fi
  A lambda get-function --function-name Ogevia-prod-NotificationEmail >/dev/null 2>&1 || stop "the email function does not exist: stage 4 must be deployed first. Nothing was changed."
  echo "PASS the configuration set is absent and the email function exists"
fi
echo; echo "=== 2. two assemblies, checked before anything is changed ==="
if [[ "$CODE_INCREMENT" == 1 ]]; then
  echo "increment stage: no switch-OFF assembly (the routes share serviceDelivery's switch, already ON); the exact delta is gated below" | tee "$B/gate-off.txt"
else
  synth "$B/deploy-off" false
  python3 "$TC/diff_gate_rt2.py" --stage "$STAGE" --live "$B/live-api.template.json" --new "$B/deploy-off/$STACK.template.json" --expect off | tee "$B/gate-off.txt" || stop "the switch-OFF assembly differs from the live TEST API in more than the Handler code. Nothing was changed."
fi
if [[ "$TARGET" == off ]]; then
  DEPLOY_DIR="$B/deploy-off"; : > "$B/gate-on.txt"; echo "target OFF: the switch-ON assembly is not built and not deployed" | tee "$B/gate-on.txt"
else
  synth "$B/deploy-on" true
  python3 "$TC/diff_gate_rt2.py" --stage "$STAGE" --live "$B/live-api.template.json" --new "$B/deploy-on/$STACK.template.json" --expect on --sd-access "$SD_ACCESS" | tee "$B/gate-on.txt" || stop "the switch-ON assembly is not exactly this stage's additions plus the new function code. Nothing was changed."
  DEPLOY_DIR="$B/deploy-on"
fi
CAND="$DEPLOY_DIR/$STACK.template.json"
[[ "$(route_count "$CAND")" == "$((ROUTES_BEFORE + NEW_ROUTES))" ]] || stop "the assembly has the wrong route count"
find "$B" -type f -not -name SHA256SUMS -exec sha256sum {} + > "$B/SHA256SUMS"

if [[ "$TARGET" == off ]]; then SWSTATE="OFF (no new route)"; CW="DEPLOY-TEST-$SW-OFF"; else SWSTATE="ON ($NEW_ROUTES routes)"; CW="DEPLOY-TEST-$SW"; fi
confirm "$CW" "ABOUT TO CHANGE TEST ONLY (owner authorization $OGEVIA_DEPLOY_APPROVAL): deploy the code of $COMMIT to $STACK with $SW $SWSTATE, then publish the web to the TEST site. The database is NOT changed. Email and texting settings stay as they are. Production is not touched."

echo; echo "=== 3. API deploy ($SW $SWSTATE) ==="
(cd "$REPO" && pnpm --dir infra/aws exec cdk deploy --app "$DEPLOY_DIR" --exclusively "$STACK" --require-approval broadening --no-notices) || stop "cdk deploy failed or was declined. The database is unchanged by this script. Send the output; decide on rollback with me."
st="$(A cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].StackStatus' --output text)"; echo "$STACK: $st"; [[ "$st" == UPDATE_COMPLETE ]] || stop "stack status is $st"
A lambda wait function-updated --function-name "$FN"
A lambda get-function-configuration --function-name "$FN" --query '{CodeSha256:CodeSha256,Database:{host:Environment.Variables.DB_HOST,name:Environment.Variables.DB_NAME,secretArn:Environment.Variables.DB_SECRET_ARN}}' --output json > "$B/lambda-after.json"
[[ "$(jq -S .Database "$B/lambda-after.json")" == "$(jq -S .Database "$B/test-lambda.json")" ]] && echo "PASS Handler still targets ogevia_sv_test, same host and secret" || stop "the Handler database settings changed"
if [[ "$(jq -r .CodeSha256 "$B/lambda-after.json")" != "$(jq -r .CodeSha256 "$B/test-lambda.json")" ]]; then echo "PASS the Handler code changed"
elif grep -q "function code assets changed: no" "$B/gate-on.txt"; then echo "PASS the Handler code is the release code (an earlier switch of this release already deployed it)"
else stop "the Handler code did not change"; fi
A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$B/after-live.json"
python3 "$TC/diff_gate_rt2.py" --stage "$STAGE" --live "$B/after-live.json" --new "$CAND" --expect post || stop "the deployed stack differs from the assembly"
[[ "$(route_count "$B/after-live.json")" == "$((ROUTES_BEFORE + NEW_ROUTES))" ]] && echo "PASS $((ROUTES_BEFORE + NEW_ROUTES)) routes live" || stop "unexpected live route count"
c="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 "$API_URL/v1/me")"; echo "GET /v1/me without a token: $c"; [[ "$c" == 401 ]] || stop "expected 401"
WANT=401; [[ "$TARGET" == off ]] && WANT=404   # target OFF: the routes must still not exist
for r in $OFFICE_ROUTES_GET; do c="$(wait_code $WANT code_get "$r")"; echo "GET $r without a token: $c"; [[ "$c" == "$WANT" ]] || stop "expected $WANT: ${WANT/401/the route must exist and require a sign-in}${WANT/404/the route must still not exist (switch OFF)}"; done
for r in $OFFICE_ROUTES_POST; do c="$(wait_code $WANT code_post "$r")"; echo "POST $r without a token: $c"; [[ "$c" == "$WANT" ]] || stop "expected $WANT: ${WANT/401/the route must exist and require a sign-in}${WANT/404/the route must still not exist (switch OFF)}"; done
for m in $BASE_MIG $MIGS; do bash "$TC/TEST_DB_SESSION.sh" bash "$TC/TEST_PENDING_LEDGER.sh" verify "$m" || stop "the database check after the deploy failed ($m)"; done
rule="$(A events list-rules --name-prefix Ogevia-prod --query "Rules[?ScheduleExpression=='rate(5 minutes)'].Name" --output text)"; [[ -n "$rule" ]] && echo "PASS the 5-minute run still exists" || stop "the 5-minute run was not found"
envs="$(A lambda get-function-configuration --function-name "$FN" --query 'Environment.Variables' --output json)"
[[ "$(jq -r .SMS_MODE <<<"$envs")" == mock && "$(jq -r .SERVICE_LOCATION <<<"$envs")" == on ]] && echo "PASS Handler still has SMS_MODE=mock and SERVICE_LOCATION=on" || stop "the Handler environment is not as expected"
[[ -n "$(jq -r '.EMAIL_FUNCTION_NAME // empty' <<<"$envs")" ]] && echo "PASS the Handler still points at the email function" || stop "the Handler lost its email function setting"
if A lambda get-function --function-name Ogevia-prod-NotificationEmail >/dev/null 2>&1; then echo "PASS the NotificationEmail function is still there"; else stop "the email function is gone: this stage must not remove it"; fi
if [[ "$SW" == emailBounce ]]; then
  echo "--- bounce handling (read-only checks of what was just created)"
  CS="$(A sesv2 get-configuration-set-event-destinations --configuration-set-name Ogevia-prod-Email --output json)" || stop "the SES configuration set was not created"
  jq -e '.EventDestinations | length == 1 and (.[0].Enabled == true) and ((.[0].MatchingEventTypes | sort) == ["BOUNCE","COMPLAINT","REJECT"]) and (.[0].SnsDestination.TopicArn | test(":Ogevia-prod-EmailEvents$"))' <<<"$CS" >/dev/null && echo "PASS the configuration set sends BOUNCE, COMPLAINT and REJECT to the encrypted events topic" || stop "the event destination is not as approved"
  TARN="$(jq -r '.EventDestinations[0].SnsDestination.TopicArn' <<<"$CS")"
  [[ -n "$(A sns get-topic-attributes --topic-arn "$TARN" --query 'Attributes.KmsMasterKeyId' --output text | grep -v '^None$')" ]] && echo "PASS the topic is encrypted with a customer-managed key" || stop "the topic is not encrypted"
  [[ "$(jq -r .EMAIL_EVENTS_TOPIC_ARN <<<"$envs")" == "$TARN" ]] && echo "PASS the API Handler accepts events from exactly this topic" || stop "the Handler topic setting does not match"
  [[ "$(A lambda get-function-configuration --function-name Ogevia-prod-NotificationEmail --query 'Environment.Variables.SES_CONFIGURATION_SET' --output text)" == Ogevia-prod-Email ]] && echo "PASS the email function sends through the configuration set" || stop "the email function has no configuration set"
  n="$(A sns list-subscriptions-by-topic --topic-arn "$TARN" --query 'length(Subscriptions[?Protocol==`lambda`])' --output text)"; [[ "$n" == 1 ]] && echo "PASS one Lambda subscription on the topic" || stop "expected one Lambda subscription, found $n"
  [[ "$(A cloudwatch describe-alarms --alarm-name-prefix Ogevia-prod-Ses- --query 'length(MetricAlarms)' --output text)" == 2 ]] && echo "PASS the two SES reputation alarms exist" || stop "the SES alarms are missing"
fi
echo "API OK: new Handler code live, $((ROUTES_BEFORE + NEW_ROUTES)) routes, $SW $SWSTATE"

echo; echo "=== 4. web ==="
(cd "$REPO" && VITE_APP_VERSION="$COMMIT" bash infra/aws/scripts/deploy-test-slice.sh web) || stop "the web publish failed. The API is deployed; run rollback-web, then send the output."
echo "waiting 60 s for CloudFront..."; sleep "${OGEVIA_CF_WAIT:-60}"
SITE="$(out Ogevia-prod-WebHosting WebOrigin)"
DIST="$REPO/apps/web/dist-aws"; [[ -f "$DIST/index.html" ]] || stop "no local web build"
bad=0; ok() { echo "PASS $*"; }; nope() { echo "FAIL $*"; bad=1; }
IDXF="$(mktemp)"; curl -fsS --max-time 60 -o "$IDXF" "$SITE/index.html" || stop "cannot fetch $SITE/index.html"
[[ "$(sha256sum "$IDXF" | cut -d' ' -f1)" == "$(sha256sum "$DIST/index.html" | cut -d' ' -f1)" ]] && ok "the served index.html is the one just built" || nope "the served index.html differs (CloudFront lag: wait a minute and recheck)"
ASSET="$(grep -o 'assets/index-[A-Za-z0-9_-]*\.js' "$IDXF" | head -1)"; rm -f "$IDXF"; [[ -n "$ASSET" ]] || stop "index.html references no main script"
JS="$(curl -fsS --max-time 60 "$SITE/$ASSET")" || stop "cannot fetch the main script"
[[ "$(grep -o 'VITE_APP_VERSION:"[^"]*"' <<<"$JS" | head -1)" == "VITE_APP_VERSION:\"$COMMIT\"" ]] && ok "the bundle carries commit $COMMIT" || nope "the bundle version is not $COMMIT"
grep -q 'VITE_APP_ENV:"test"' <<<"$JS" && ok 'built for TEST' || nope "the bundle is not built for TEST"
if [[ -f "$B/web-before/config.json" ]]; then
  [[ "$(curl -fsS --max-time 60 "$SITE/config.json" | sha256sum | cut -d' ' -f1)" == "$(sha256sum "$B/web-before/config.json" | cut -d' ' -f1)" ]] && ok "config.json unchanged" || nope "config.json differs from the capture"
fi
[[ "$bad" == 0 ]] || stop "a web check failed (see rollback-web)"
echo
echo "RELEASE 2 STAGE 8 COMPLETE (TEST): $SW $SWSTATE ($((ROUTES_BEFORE + NEW_ROUTES)) routes), web serves $COMMIT. The database was not changed by this script. Email and live texting unchanged. Production was not touched."
echo "Rollback reference kept in $B. Next: the acceptance table in docs/releases/2026-11-28-release-2-test/RUNBOOK.md (section 3); then the next switch."
