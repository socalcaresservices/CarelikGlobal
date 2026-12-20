#!/usr/bin/env bash
# PRODUCTION, READ-ONLY (Ogevia-prd-*): is notification email configured in production, and can it reach real parents? (pilot gate G7)
# Calls only AWS describe-/get-/list- APIs. NO email is sent, NO Lambda is invoked, NO database, secret, security group or log line is read. Changes nothing.
# Prints the sender address (agency sender, not a person) and counts/status only: NO recipient address is printed.
# Run in the owner's AWS CloudShell (account 300094796789, us-west-2):   bash PRD_EMAIL_CONFIG_READ.sh
set -uo pipefail
set +x +H
umask 077
export AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER='' AWS_CLI_AUTO_PROMPT=off
A() { aws --cli-connect-timeout 5 --cli-read-timeout 60 "$@"; }
stop() { echo "STOP: $*" >&2; exit 1; }
[[ "$(A sts get-caller-identity --query Account --output text)" == 300094796789 ]] || stop 'wrong account'
API_STACK=Ogevia-prd-ServiceVerificationApi
case "$API_STACK" in "Ogevia-prd-"*) ;; *) stop 'not a production stack';; esac

echo "== 1. API handler: is it wired to an email function? (names of two settings only)"
RES="$(A cloudformation list-stack-resources --stack-name "$API_STACK" --output json)" || stop "cannot read $API_STACK"
FN="$(jq -r '[.StackResourceSummaries[]|select(.ResourceType=="AWS::Lambda::Function" and (.LogicalResourceId|startswith("Handler")))][0].PhysicalResourceId // empty' <<<"$RES")"
[[ -n "$FN" ]] || stop "handler not found"
A lambda get-function-configuration --function-name "$FN" --query 'Environment.Variables' --output json | jq '{EMAIL_FUNCTION_NAME: (.EMAIL_FUNCTION_NAME // "NOT SET"), APP_ORIGIN_set: ((.APP_ORIGIN // .APP_BASE_URL // "") != "")}'
EFN="$(A lambda get-function-configuration --function-name "$FN" --query 'Environment.Variables.EMAIL_FUNCTION_NAME' --output text 2>/dev/null)"
if [[ -z "$EFN" || "$EFN" == None ]]; then
  echo "RESULT: the production API has NO email function configured. No notification or reminder email can be sent."
  echo "== done: nothing was changed"; exit 0
fi

echo "== 2. Email function (settings that decide who can receive mail)"
CFG="$(A lambda get-function-configuration --function-name "$EFN" --output json)" || stop "cannot read email function $EFN"
jq '{function:.FunctionName, state:.State, lastModified:.LastModified, runtime:.Runtime}' <<<"$CFG"
VARS="$(jq '.Environment.Variables // {}' <<<"$CFG")"
FROM="$(jq -r '.SES_FROM // empty' <<<"$VARS")"
echo "sender (SES_FROM):        ${FROM:-NOT SET}"
echo "reply-to set:             $(jq -r 'if (.SES_REPLY_TO // "") != "" then "yes" else "no" end' <<<"$VARS")"
echo "configuration set:        $(jq -r '.SES_CONFIGURATION_SET // "none"' <<<"$VARS")"
NALLOW="$(jq -r 'if (.SES_ALLOWED_RECIPIENTS // "") == "" then 0 else (.SES_ALLOWED_RECIPIENTS|split(",")|length) end' <<<"$VARS")"
echo "recipient allow-list:     $NALLOW address(es)   (0 = any address SES accepts; more than 0 = ONLY those addresses, so real parents would NOT receive mail)"

echo "== 3. SES account (this region)"
A sesv2 get-account --query '{sendingEnabled:SendingEnabled, productionAccess:ProductionAccessEnabled, enforcement:EnforcementStatus, max24h:SendQuota.Max24HourSend, sentLast24h:SendQuota.SentLast24Hours, maxPerSecond:SendQuota.MaxSendRate}' --output json

echo "== 4. Sender identity"
ADDR="$(sed -E 's/.*<([^>]+)>.*/\1/' <<<"$FROM")"
DOM="${ADDR#*@}"
for ID in "$ADDR" "$DOM"; do
  [[ -n "$ID" ]] || continue
  echo "-- identity: $ID"
  A sesv2 get-email-identity --email-identity "$ID" --query '{type:IdentityType, verifiedForSending:VerifiedForSendingStatus, dkim:DkimAttributes.Status, mailFrom:MailFromAttributes.MailFromDomainStatus}' --output json 2>&1 | head -8
done

echo "== 5. Bounce and complaint handling"
CS="$(jq -r '.SES_CONFIGURATION_SET // empty' <<<"$VARS")"
if [[ -n "$CS" ]]; then A sesv2 get-configuration-set --configuration-set-name "$CS" --query '{name:ConfigurationSetName, sending:SendingOptions.SendingEnabled, reputation:ReputationOptions.ReputationMetricsEnabled}' --output json; else echo "no configuration set: bounces and complaints are not recorded"; fi
A cloudwatch describe-alarms --alarm-name-prefix "Ogevia-prd-Ses" --query 'MetricAlarms[].{alarm:AlarmName,state:StateValue}' --output json

echo "== 6. Is the reminder sweep running? (it sends the signing reminder mail)"
FNARN="$(A lambda get-function-configuration --function-name "$FN" --query FunctionArn --output text)"
for r in $(A events list-rule-names-by-target --target-arn "$FNARN" --query 'RuleNames[]' --output text); do
  A events describe-rule --name "$r" --query '{rule:Name,schedule:ScheduleExpression,state:State}' --output json
done
echo "== done: nothing was changed, no email was sent"
