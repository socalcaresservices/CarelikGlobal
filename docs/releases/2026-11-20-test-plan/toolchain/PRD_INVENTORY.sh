#!/usr/bin/env bash
# READ-ONLY inventory of PRODUCTION (Ogevia-prd-*). Run in the operator's AWS CloudShell (us-west-2).
# Calls only describe-*, get-*, list-* APIs. Never reads a secret value, table row, log line, or client record. Changes nothing.
#   OUT=$HOME/ogevia-prd-inventory-$(date -u +%Y%m%dT%H%M%SZ) bash PRD_INVENTORY.sh
set -uo pipefail
set +x +H
umask 077
export AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER='' AWS_CLI_AUTO_PROMPT=off
OUT="${OUT:-$HOME/ogevia-prd-inventory-$(date -u +%Y%m%dT%H%M%SZ)}"
A() { aws --cli-connect-timeout 5 --cli-read-timeout 60 "$@"; }
mkdir -p "$OUT"
echo "== identity"; A sts get-caller-identity --query '{account:Account}' --output json | tee "$OUT/identity.json"

echo "== CloudFormation stacks named Ogevia-*"
A cloudformation list-stacks --stack-status-filter CREATE_COMPLETE UPDATE_COMPLETE UPDATE_ROLLBACK_COMPLETE ROLLBACK_COMPLETE UPDATE_IN_PROGRESS UPDATE_FAILED \
  --query 'StackSummaries[?starts_with(StackName,`Ogevia-`)].{stack:StackName,status:StackStatus,updated:LastUpdatedTime}' --output table | tee "$OUT/stacks.txt"

echo "== production API stack, handler and routes"
A cloudformation list-stack-resources --stack-name Ogevia-prd-ServiceVerificationApi --output json > "$OUT/api-resources.json" 2>"$OUT/api-err.txt" || { echo "NOT FOUND or no access: Ogevia-prd-ServiceVerificationApi"; cat "$OUT/api-err.txt"; }
if [[ -s "$OUT/api-resources.json" ]]; then
  FN="$(jq -r '[.StackResourceSummaries[]|select(.ResourceType=="AWS::Lambda::Function" and (.LogicalResourceId|startswith("Handler")))][0].PhysicalResourceId // empty' "$OUT/api-resources.json")"
  API="$(jq -r '[.StackResourceSummaries[]|select(.ResourceType=="AWS::ApiGatewayV2::Api")][0].PhysicalResourceId // empty' "$OUT/api-resources.json")"
  [[ -n "$FN" ]] && A lambda get-function-configuration --function-name "$FN" \
    --query '{function:FunctionName,codeSha256:CodeSha256,runtime:Runtime,lastModified:LastModified,dbName:Environment.Variables.DB_NAME,envName:Environment.Variables.OGEVIA_ENV}' --output json | tee "$OUT/handler.json"
  if [[ -n "$API" ]]; then
    A apigatewayv2 get-routes --api-id "$API" --query 'Items[].RouteKey' --output json > "$OUT/routes.json"
    echo "production route count: $(jq length "$OUT/routes.json")"
  fi
fi

echo "== production web hosting stack"
A cloudformation describe-stacks --stack-name Ogevia-prd-WebHosting --query 'Stacks[0].{status:StackStatus,updated:LastUpdatedTime}' --output json 2>&1 | tee "$OUT/web-stack.json"

echo "== RDS instances (names, public flag, backups, status only)"
A rds describe-db-instances --query 'DBInstances[].{instance:DBInstanceIdentifier,public:PubliclyAccessible,backupDays:BackupRetentionPeriod,engine:EngineVersion,status:DBInstanceStatus,encrypted:StorageEncrypted}' --output table | tee "$OUT/rds.txt"

echo "== newest RDS snapshots (age matters: pre-condition needs < 24h)"
A rds describe-db-snapshots --query 'reverse(sort_by(DBSnapshots,&SnapshotCreateTime))[:8].{db:DBInstanceIdentifier,snap:DBSnapshotIdentifier,type:SnapshotType,status:Status,created:SnapshotCreateTime}' --output table | tee "$OUT/snapshots.txt"

echo "== SES (sandbox or production access)"
A sesv2 get-account --query '{productionAccess:ProductionAccessEnabled,sendingEnabled:SendingEnabled,sent24h:SendQuota.SentLast24Hours,max24h:SendQuota.Max24HourSend}' --output json 2>&1 | tee "$OUT/ses.json"
A sesv2 list-email-identities --query 'EmailIdentities[].{identity:IdentityName,verified:SendingEnabled}' --output table 2>&1 | tee "$OUT/ses-identities.txt"

echo "== AWS Backup / BAA artifact is NOT readable by API: confirm in AWS Artifact console (owner action)"
echo; echo "Saved in $OUT. Paste everything printed above (no secrets were read)."
