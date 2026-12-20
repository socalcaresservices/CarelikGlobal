#!/usr/bin/env bash
# PRODUCTION, READ-ONLY (Ogevia-prd-*): what API code, routes, switches and web build production runs today, for the Parent Portal pilot assessment (P0-5).
# Calls only AWS describe-/get-/list- APIs and ONE public GET of the production site's own static files. NO database access, NO security-group change, NO secret read,
# NO table row, log line or client record. Changes nothing. Run in the owner's AWS CloudShell (account 300094796789, us-west-2).
#   bash PRD_PARENT_PORTAL_READ.sh
# Exits at once if the account is not 300094796789 or a stack is not an Ogevia-prd-* stack.
set -uo pipefail
set +x +H
umask 077
export AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER='' AWS_CLI_AUTO_PROMPT=off
A() { aws --cli-connect-timeout 5 --cli-read-timeout 60 "$@"; }
stop() { echo "STOP: $*" >&2; exit 1; }
[[ "$(A sts get-caller-identity --query Account --output text)" == 300094796789 ]] || stop 'wrong account'
API_STACK=Ogevia-prd-ServiceVerificationApi; WEB_STACK=Ogevia-prd-WebHosting
case "$API_STACK $WEB_STACK" in "Ogevia-prd-"*" Ogevia-prd-"*) ;; *) stop 'not production stacks';; esac

echo "== API handler (production)"
RES="$(A cloudformation list-stack-resources --stack-name "$API_STACK" --output json)" || stop "cannot read $API_STACK"
FN="$(jq -r '[.StackResourceSummaries[]|select(.ResourceType=="AWS::Lambda::Function" and (.LogicalResourceId|startswith("Handler")))][0].PhysicalResourceId // empty' <<<"$RES")"
API="$(jq -r '[.StackResourceSummaries[]|select(.ResourceType=="AWS::ApiGatewayV2::Api")][0].PhysicalResourceId // empty' <<<"$RES")"
[[ -n "$FN" && -n "$API" ]] || stop "handler or API not found in $API_STACK"
A lambda get-function-configuration --function-name "$FN" --query '{function:FunctionName,codeSha256:CodeSha256,lastModified:LastModified,runtime:Runtime,dbName:Environment.Variables.DB_NAME,envName:Environment.Variables.OGEVIA_ENV}' --output json
FNARN="$(A lambda get-function-configuration --function-name "$FN" --query FunctionArn --output text)"

echo "== routes"
ROUTES="$(A apigatewayv2 get-routes --api-id "$API" --query 'Items[].RouteKey' --output json)" || stop "cannot read routes"
echo "production route count: $(jq length <<<"$ROUTES")"
has() { jq -e --arg r "$1" 'index($r) != null' <<<"$ROUTES" >/dev/null && echo ON || echo off; }
echo "== switches, inferred from one signature route each (ON = the route exists in the production API)"
printf '%-16s %s\n' familyAccess   "$(has 'GET /v1/family/me')"
printf '%-16s %s\n' familySigning  "$(has 'POST /v1/family-access/entitlements/{entitlementId}/details')"
printf '%-16s %s\n' language       "$(has 'GET /v1/me/language')"
printf '%-16s %s\n' careDecisions  "$(has 'POST /v1/care-requests/{requestId}/decision')"
printf '%-16s %s\n' homeLabels     "$(has 'GET /v1/clients/{clientId}/service-locations')"
printf '%-16s %s\n' notifications  "$(has 'GET /v1/notification-center')"

echo "== scheduled runs that invoke the handler (notification sweep, compliance sweep)"
A events list-rule-names-by-target --target-arn "$FNARN" --query 'RuleNames' --output json
for r in $(A events list-rule-names-by-target --target-arn "$FNARN" --query 'RuleNames[]' --output text); do
  A events describe-rule --name "$r" --query '{rule:Name,schedule:ScheduleExpression,state:State}' --output json
done

echo "== web build (public static files of the production site only)"
SITE="$(A cloudformation describe-stacks --stack-name "$WEB_STACK" --query "Stacks[0].Outputs[?OutputKey=='WebOrigin'].OutputValue" --output text)"
echo "production site: ${SITE:-not found}"
if [[ "$SITE" == https://* ]]; then
  IDX="$(curl -fsS --max-time 60 "$SITE/index.html" || true)"
  ASSET="$(grep -o 'assets/index-[A-Za-z0-9_-]*\.js' <<<"$IDX" | head -1)"
  if [[ -n "$ASSET" ]]; then
    JS="$(curl -fsS --max-time 60 "$SITE/$ASSET" || true)"
    echo "web build version: $(grep -o 'VITE_APP_VERSION:"[^"]*"' <<<"$JS" | head -1 || true)"
    echo "web build env:     $(grep -o 'VITE_APP_ENV:"[^"]*"' <<<"$JS" | head -1 || true)"
  else echo "index.html references no main script"; fi
fi
echo "== done: nothing was changed"
