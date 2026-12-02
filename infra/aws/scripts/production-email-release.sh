#!/usr/bin/env bash
# PRODUCTION email stage (Release Train 2, section 2.4). NOT RUN ANYWHERE. Nothing here may run until the owner gives the explicit GO for THIS stage and every database/prerequisite below is verified.
# Each mode that changes something is separately confirmed by a TYPED word and separately reversible. Production email is limited by a recipient ALLOW-LIST until a later, separate step.
#   OGEVIA_RELEASE_COMMIT=<merged commit> OGEVIA_DEPLOY_APPROVAL=<owner GO reference> REPO=<clean checkout at that commit> WORK=<work dir under /tmp>
#   OGEVIA_EMAIL_FROM='Ogevia <scheduling@ogevia.com>' OGEVIA_EMAIL_REPLY_TO=<address> OGEVIA_EMAIL_SES_IDENTITY_ARN=<arn:aws:ses:us-west-2:300094796789:identity/...> OGEVIA_EMAIL_ALLOWLIST=<a@x,b@y (1 to 10)>
#   OGEVIA_PRD_SNAPSHOT=<manual snapshot id of ogevia-prod-postgres, < 24 h>  OGEVIA_LEDGER_ATTESTED=0134  OGEVIA_EXPECT_ROUTES=<live production route count>  OGEVIA_EXPECT_JS_SHA256=<Handler index.js sha256 from the TEST capture>
#     bash production-email-release.sh preflight          read-only: account, stacks settled, SES state, nothing already created. Changes nothing.
#     bash production-email-release.sh egress             step 1: the shared Lambda VPC endpoint policy admits Ogevia-prd-NotificationEmail (TEST-owned stack Ogevia-prod-NetworkEgress; in-place policy change only)
#     bash production-email-release.sh email              step 2: the Handler code accepted on TEST, the email function, the bounce path and three Handler variables (Ogevia-prd-ServiceVerificationApi)
#     bash production-email-release.sh open               step 3 (later, after AWS production access AND the domain is verified): remove the recipient allow-list so any address can receive mail
#     bash production-email-release.sh rollback-open      put the allow-list back (template captured just before `open`)
#     bash production-email-release.sh rollback-email     put the API template captured just before step 2 back
#     bash production-email-release.sh rollback-egress    put the egress template captured just before step 1 back
#     bash production-email-release.sh alarms             step 4 (optional, after open): the two SES reputation alarms notify OGEVIA_ALARM_EMAIL through one small SNS topic (the recipient must confirm the subscription email)
#     bash production-email-release.sh rollback-alarms    take the alarm topic and actions out again (template captured just before `alarms`)
# Order: database 0134 on production first (PRD_PENDING_LEDGER.sh, with a snapshot), THEN preflight, egress, email. `egress` and `email` need node 22 and the installed dependencies in REPO (they synthesize from the release commit).
set -euo pipefail
set +x +H
umask 077
export AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER='' AWS_CLI_AUTO_PROMPT=off
A() { aws --cli-connect-timeout 5 --cli-read-timeout 60 "$@"; }
stop() { echo "STOP: $*" >&2; exit 2; }
MODE="${1:-}"; case "$MODE" in preflight|egress|email|open|alarms|rollback-open|rollback-alarms|rollback-email|rollback-egress) ;; *) stop "usage: preflight | egress | email | open | alarms | rollback-open | rollback-alarms | rollback-email | rollback-egress";; esac
: "${REPO:?}" "${WORK:?}" "${OGEVIA_RELEASE_COMMIT:?}" "${OGEVIA_DEPLOY_APPROVAL:?}"
[[ "$OGEVIA_DEPLOY_APPROVAL" =~ ^[A-Za-z0-9._-]{6,64}$ ]] || stop "OGEVIA_DEPLOY_APPROVAL must be 6 to 64 characters of A-Za-z0-9._-"
[[ "$WORK" == /tmp/* ]] || stop "WORK must be under /tmp (the CloudShell home disk is small)"
mkdir -p "$WORK"; chmod 700 "$WORK"
[[ "$(A sts get-caller-identity --query Account --output text)" == 300094796789 ]] || stop "wrong account"
[[ "$(git -C "$REPO" rev-parse HEAD)" == "$OGEVIA_RELEASE_COMMIT" && -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ]] || stop "the checkout is not clean at the release commit"
export OGEVIA_UX_SOURCE_ROOT="$REPO"
PLAN="$REPO/infra/aws/scripts/production-email-release.py"; [[ -f "$PLAN" ]] || stop "missing $PLAN"
ASSETS=cdk-hnb659fds-assets-300094796789-us-west-2
STACK=Ogevia-prd-ServiceVerificationApi; EGRESS=Ogevia-prod-NetworkEgress; TESTSTACK=Ogevia-prod-ServiceVerificationApi
FNAME=Ogevia-prd-NotificationEmail; SETNAME=Ogevia-prd-Email
PRD_FN_ARN="arn:aws:lambda:us-west-2:300094796789:function:$FNAME"
PREFIX="s3://$ASSETS/ogevia-production-release/$(basename "$WORK")"; PUBURL="https://$ASSETS.s3.us-west-2.amazonaws.com/ogevia-production-release/$(basename "$WORK")"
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
check_inputs() {
  : "${OGEVIA_EMAIL_FROM:?}" "${OGEVIA_EMAIL_REPLY_TO:?}" "${OGEVIA_EMAIL_SES_IDENTITY_ARN:?}" "${OGEVIA_EMAIL_ALLOWLIST:?}"
  [[ "$OGEVIA_EMAIL_FROM" =~ ^[^\<\>\"\\\`\$]{1,80}\ \<[^[:space:]\<\>@\"\\\`\$]+@[^[:space:]\<\>@\"\\\`\$]+\.[^[:space:]\<\>@\"\\\`\$]+\>$ ]] || stop "OGEVIA_EMAIL_FROM must look like: Ogevia <scheduling@ogevia.com>"
  [[ "$OGEVIA_EMAIL_REPLY_TO" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || stop "OGEVIA_EMAIL_REPLY_TO must be an email address"
  [[ "$OGEVIA_EMAIL_SES_IDENTITY_ARN" =~ ^arn:aws:ses:us-west-2:300094796789:identity/[A-Za-z0-9._@+-]+$ ]] || stop "OGEVIA_EMAIL_SES_IDENTITY_ARN must be an SES identity ARN in this account and region"
  [[ "$OGEVIA_EMAIL_ALLOWLIST" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}(,[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}){0,9}$ ]] || stop "OGEVIA_EMAIL_ALLOWLIST must be 1 to 10 comma-separated addresses with no spaces"
}
ses_report() {   # read-only SES facts, printed for the owner; the allow-list recipients must be verified identities while the account is in the SES sandbox
  local prod; prod="$(A sesv2 get-account --query 'ProductionAccessEnabled' --output text)"; echo "SES production access enabled: $prod"
  local id="${OGEVIA_EMAIL_SES_IDENTITY_ARN##*/}"
  echo "sender identity ${id}: verified for sending = $(A sesv2 get-email-identity --email-identity "$id" --query 'VerifiedForSendingStatus' --output text 2>/dev/null || echo NOT-FOUND)"
  IFS=, read -ra R <<<"$OGEVIA_EMAIL_ALLOWLIST"
  for a in "${R[@]}"; do echo "recipient identity $a: verified = $(A sesv2 get-email-identity --email-identity "$a" --query 'VerifiedForSendingStatus' --output text 2>/dev/null || echo NOT-FOUND)"; done
  [[ "$prod" == True ]] || echo "NOTE: the account is in the SES sandbox; only verified recipient identities can receive mail"
}
none_exist() {   # nothing from this stage may exist yet
  ! A lambda get-function --function-name "$FNAME" >/dev/null 2>&1 || stop "the production email function already exists"
  ! A sesv2 get-configuration-set --configuration-set-name "$SETNAME" >/dev/null 2>&1 || stop "the SES configuration set $SETNAME already exists (inspect before retrying)"
}
# Synthesis (from the release commit): the production features exactly as live (every Release 2 switch ON), with or without the email block.
CONFIG="$REPO/infra/aws/lib/config.ts"
edit_config() { python3 -I - "$CONFIG" "$1" "$OGEVIA_EMAIL_FROM" "$OGEVIA_EMAIL_REPLY_TO" "$OGEVIA_EMAIL_SES_IDENTITY_ARN" "$OGEVIA_EMAIL_ALLOWLIST" "${OGEVIA_ALARM_EMAIL:-}" <<'PY'
import re, sys
p, on, sender, reply, arn, allow, alarm = sys.argv[1:]
assert on in ("on", "off", "open", "alarms"), "the second argument must be on, off, open or alarms"
s = open(p).read()
m = re.search(r'(envName: "prd",\n  features: \{[^}]*)\}', s); assert m, 'the production features line was not found exactly once'
add = ", notifications: true, openShiftSms: true, serviceLocation: true, readinessOverrides: true, homeLabels: true, authorizationWorklist: true, signatureEmail: true, serviceAddresses: true, caregiverSignIn: true, coverageReadiness: true, seriesDecisions: true, importRollback: true, operationsReadiness: true"
assert s.count(m.group(0)) == 1
head = m.group(1).replace("bulkImport: false", "bulkImport: true").replace("staffDuplicates: false", "staffDuplicates: true")
assert "bulkImport: true" in head and "staffDuplicates: true" in head
s = s.replace(m.group(0), head + add + " }")
if on in ("on", "open", "alarms"):
    anchor = '  egress: { ...PROD.egress, sharedWith: "prod" },\n'
    assert s.count(anchor) == 1, 'the production egress line was not found exactly once'
    addrs = allow.split(",")
    q = lambda x: '"' + x + '"'
    block = '  notificationEmail: { from: %s, replyTo: %s, sesIdentityArn: %s, allowedRecipients: [%s], recipientIdentityArns: [%s], bounceHandling: true },\n' % (
        q(sender), q(reply), q(arn), ", ".join(q(a) for a in addrs), ", ".join(q("arn:aws:ses:us-west-2:300094796789:identity/" + a) for a in addrs))
    if on in ("open", "alarms"):   # production access granted: no recipient allow-list and no recipient identity ARNs (only the sender identity and the configuration set stay in the send permission)
        block = '  notificationEmail: { from: %s, replyTo: %s, sesIdentityArn: %s, bounceHandling: true%s },\n' % (q(sender), q(reply), q(arn), (", alarmEmail: " + q(alarm)) if on == "alarms" else "")
        assert on != "alarms" or re.fullmatch(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', alarm), "OGEVIA_ALARM_EMAIL must be an email address"
    s = s.replace(anchor, anchor + block)
open(p, "w").write(s)
PY
}
restore_config() { git -C "$REPO" checkout -- infra/aws/lib/config.ts 2>/dev/null || true; }
# synth <outdir> <on|off> <stack> <env>
synth_to() {
  rm -rf "$1"; export OGEVIA_DEPLOY_APPROVAL; trap restore_config EXIT; edit_config "$2"
  (cd "$REPO" && pnpm --dir infra/aws exec cdk synth "$3" --quiet --lookups=false -c "env=$4" -c mode=deploy --output "$1" >/dev/null) || { restore_config; stop "synthesis failed; nothing was changed"; }
  restore_config; trap - EXIT
  [[ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ]] || stop "the checkout was not restored to the release commit"
}
capture_stack() {   # <stack> <dir>
  mkdir -p "$2"
  A cloudformation describe-stacks --stack-name "$1" --query 'Stacks[0].{Status:StackStatus,Outputs:Outputs,Parameters:Parameters[].{ParameterKey:ParameterKey,UsePreviousValue:`true`}}' --output json > "$2/stack.json"
  jq '.Parameters' "$2/stack.json" > "$2/previous-parameters.json"
  A cloudformation get-template --stack-name "$1" --template-stage Original --query TemplateBody --output json > "$2/live.template.json"
}
backup() {   # <dir> <name> <candidate-name>
  cp "$REPO/infra/aws/scripts/production-email-release.sh" "$PLAN" "$1/"
  (cd "$WORK" && tar -czf "$2-before.tgz" "$(basename "$1")/live.template.json" "$(basename "$1")/previous-parameters.json" "$(basename "$1")/stack.json") && A s3 cp "$WORK/$2-before.tgz" "$PREFIX/$2-before.tgz" --only-show-errors
  A s3 cp "$1/candidate.template.json" "$PREFIX/$2-candidate.template.json" --only-show-errors; A s3 cp "$1/live.template.json" "$PREFIX/$2-rollback.template.json" --only-show-errors
  A s3api head-object --bucket "$ASSETS" --key "ogevia-production-release/$(basename "$WORK")/$2-before.tgz" --query ContentLength --output text | grep -Eq '^[1-9][0-9]*$'
  echo "PRIVATE BACKUP SAVED: $PREFIX/$2-before.tgz"
}
change_set() {   # <stack> <dir> <name> <candidate-url-name> <check-command>
  local CHANGE="ogevia-$3-$(date -u +%Y%m%dT%H%M%SZ)"
  A cloudformation create-change-set --stack-name "$1" --change-set-name "$CHANGE" --change-set-type UPDATE --template-url "$PUBURL/$4" --parameters "file://$2/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM > "$2/change-set-created.json"
  A cloudformation wait change-set-create-complete --stack-name "$1" --change-set-name "$CHANGE"
  A cloudformation describe-change-set --stack-name "$1" --change-set-name "$CHANGE" --output json > "$2/change-set.json"
  python3 -I "$PLAN" "$5" "$2/change-set.json" || { A cloudformation delete-change-set --stack-name "$1" --change-set-name "$CHANGE"; stop "the change set is outside the reviewed shape; it was deleted and nothing changed"; }
  A cloudformation execute-change-set --stack-name "$1" --change-set-name "$CHANGE"
  A cloudformation wait stack-update-complete --stack-name "$1"
}
EG="$WORK/egress"; EM="$WORK/email"; OP="$WORK/open"; AL="$WORK/alarms"
case "$MODE" in
preflight)
  check_inputs; settled "$STACK"; settled "$EGRESS"; settled "$TESTSTACK"; snapshot_gate; priv_check; none_exist; ses_report
  [[ "${OGEVIA_LEDGER_ATTESTED:-}" == 0134 ]] && echo "ledger attestation: 0134 (owner-attested after PRD_PENDING_LEDGER.sh verify 0134)" || echo "NOT READY: OGEVIA_LEDGER_ATTESTED=0134 is not set; apply and verify migration 0134 on production first"
  echo "PREFLIGHT DONE. Nothing was changed." ;;
egress)
  check_inputs; [[ "${OGEVIA_LEDGER_ATTESTED:-}" == 0134 ]] || stop "set OGEVIA_LEDGER_ATTESTED=0134 only after PRD_PENDING_LEDGER.sh verify 0134 passed on production"
  [[ -x "$REPO/infra/aws/node_modules/.bin/cdk" ]] || stop "install the dependencies in REPO first (pnpm install --frozen-lockfile --store-dir under WORK)"
  snapshot_gate; priv_check; settled "$EGRESS"; settled "$STACK"; none_exist; mkdir -p "$EG"
  synth_to "$EG/base" off "$EGRESS" prod; synth_to "$EG/all" on "$EGRESS" prod
  capture_stack "$EGRESS" "$EG"
  python3 -I "$PLAN" egress-delta "$EG/live.template.json" "$EG/base/$EGRESS.template.json" "$EG/all/$EGRESS.template.json" "$EG/candidate.template.json" "$PRD_FN_ARN"
  backup "$EG" egress
  typed "ENABLE-PRODUCTION-EMAIL-ROUTE" "PRODUCTION-SHARED CHANGE (owner GO $OGEVIA_DEPLOY_APPROVAL): in the TEST-owned stack $EGRESS, add ONE function, $FNAME, to the Lambda VPC endpoint policy (in-place policy change; no endpoint replacement, no new resource, no cost). The function does not exist yet, so nothing can be invoked. TEST is affected only by this one policy entry."
  python3 -I "$PLAN" equal "$EG/live.template.json" <(A cloudformation get-template --stack-name "$EGRESS" --template-stage Original --query TemplateBody --output json) || stop "the live egress template changed since the capture"
  change_set "$EGRESS" "$EG" egress egress-candidate.template.json egress-changes
  A cloudformation get-template --stack-name "$EGRESS" --template-stage Original --query TemplateBody --output json > "$EG/after.template.json"
  python3 -I "$PLAN" equal "$EG/candidate.template.json" "$EG/after.template.json"
  echo "EGRESS DONE: the endpoint policy admits $FNAME. Rollback: rollback-egress (WORK=$WORK). Next: email." ;;
email)
  check_inputs; : "${OGEVIA_EXPECT_ROUTES:?}" "${OGEVIA_EXPECT_JS_SHA256:?}"
  [[ "$OGEVIA_EXPECT_JS_SHA256" =~ ^[0-9a-f]{64}$ ]] || stop "OGEVIA_EXPECT_JS_SHA256 must be 64 hex characters"
  [[ "${OGEVIA_LEDGER_ATTESTED:-}" == 0134 ]] || stop "set OGEVIA_LEDGER_ATTESTED=0134 only after PRD_PENDING_LEDGER.sh verify 0134 passed on production"
  [[ -x "$REPO/infra/aws/node_modules/.bin/cdk" ]] || stop "install the dependencies in REPO first"
  [[ -f "$EG/candidate.template.json" ]] || stop "run the egress step first (same WORK)"
  A ec2 describe-vpc-endpoints --filters Name=service-name,Values=com.amazonaws.us-west-2.lambda --query 'VpcEndpoints[].PolicyDocument' --output text | grep -q "$FNAME" || stop "the Lambda VPC endpoint policy does not admit $FNAME yet"
  snapshot_gate; priv_check; settled "$STACK"; settled "$TESTSTACK"; none_exist; mkdir -p "$EM"
  synth_to "$EM/base" off "$STACK" prd; synth_to "$EM/all" on "$STACK" prd
  capture_stack "$STACK" "$EM"
  A cloudformation get-template --stack-name "$TESTSTACK" --template-stage Original --query TemplateBody --output json > "$EM/test.template.json"
  FN="$(fn_of "$STACK")"
  A lambda get-function-configuration --function-name "$FN" --query '{Function:FunctionName,CodeSha256:CodeSha256,Runtime:Runtime,Database:Environment.Variables.DB_NAME}' --output json > "$EM/handler.before.json"
  jq -e '.Database=="ogevia_prd" and .Runtime=="nodejs24.x"' "$EM/handler.before.json" >/dev/null || stop "the live Handler is not the production Handler"
  U="$(A lambda get-function --function-name "$FN" --query Code.Location --output text)"; curl -fsS --connect-timeout 10 --max-time 120 "$U" -o "$EM/handler.before.zip"; unset U
  python3 -I "$PLAN" delta "$EM/live.template.json" "$EM/base/$STACK.template.json" "$EM/all/$STACK.template.json" "$EM/test.template.json" "$EM/candidate.template.json" "$OGEVIA_EMAIL_ALLOWLIST" "$OGEVIA_EXPECT_ROUTES"
  KEY="$(jq -r '.Resources|to_entries[]|select(.key|startswith("Handler"))|select(.value.Type=="AWS::Lambda::Function")|.value.Properties.Code.S3Key' "$EM/candidate.template.json")"
  A s3 cp "s3://$ASSETS/$KEY" "$EM/handler.release.zip" --only-show-errors
  python3 -I "$PLAN" assets "$EM" "$OGEVIA_EXPECT_JS_SHA256"
  backup "$EM" email
  typed "DEPLOY-PRODUCTION-EMAIL" "PRODUCTION CHANGE (owner GO $OGEVIA_DEPLOY_APPROVAL): in $STACK (1) replace the Handler code with the code accepted on TEST; (2) create the notification email function $FNAME (SES send from one identity; ONLY to: $OGEVIA_EMAIL_ALLOWLIST), its role, policy and log group; (3) create the bounce and complaint path (encrypted topic, SES configuration set $SETNAME, event destination, subscription, two alarms without actions); (4) set three Handler variables. From: $OGEVIA_EMAIL_FROM. Once this applies, the 5-minute sweep starts sending queued cover emails: addresses NOT on the allow-list are refused and those deliveries are recorded as permanently failed (in-app notifications are unaffected). No route is added. Database unchanged by this step."
  python3 -I "$PLAN" equal "$EM/live.template.json" <(A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json) || stop "the live template changed since the capture"
  change_set "$STACK" "$EM" email email-candidate.template.json changes
  U="$(A lambda get-function --function-name "$FN" --query Code.Location --output text)"; curl -fsS --connect-timeout 10 --max-time 120 "$U" -o "$EM/handler.after.zip"; unset U
  python3 -I "$PLAN" deployed "$EM/handler.after.zip" "$OGEVIA_EXPECT_JS_SHA256"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$EM/after.template.json"
  python3 -I "$PLAN" equal "$EM/candidate.template.json" "$EM/after.template.json"; python3 -I "$PLAN" routes "$EM/after.template.json" "$OGEVIA_EXPECT_ROUTES"
  API="$(jq -er '.Outputs[]|select(.OutputKey=="ApiUrl")|.OutputValue' "$EM/stack.json")"
  [[ "$(curl -sS --max-time 30 -o /dev/null -w '%{http_code}' "${API%/}/v1/me")" == 401 ]] || stop "anonymous check failed (expected 401)"
  [[ "$(A lambda get-function-configuration --function-name "$FNAME" --query 'Environment.Variables.SES_ALLOWED_RECIPIENTS' --output text)" == "$OGEVIA_EMAIL_ALLOWLIST" ]] || stop "the email function allow-list is not the approved list"
  A sesv2 get-configuration-set-event-destinations --configuration-set-name "$SETNAME" --query 'EventDestinations[0].{enabled:Enabled,types:MatchingEventTypes}' --output json | jq -e '.enabled and ((.types|sort)==["BOUNCE","COMPLAINT","REJECT"])' >/dev/null || stop "the bounce event destination is not as reviewed"
  python3 -I "$PLAN" equal "$EM/test.template.json" <(A cloudformation get-template --stack-name "$TESTSTACK" --template-stage Original --query TemplateBody --output json) || stop "the TEST stack changed during the production step"
  echo "PRODUCTION EMAIL STAGE DONE (allow-listed): $FNAME exists and sends only to the allow-list; bounce handling is live. Rollback: rollback-email (WORK=$WORK). Next: the owner's smoke test, then the later open-recipients step after AWS approves production access." ;;
open)
  check_inputs; [[ "${OGEVIA_LEDGER_ATTESTED:-}" == 0134 ]] || stop "set OGEVIA_LEDGER_ATTESTED=0134"
  [[ -x "$REPO/infra/aws/node_modules/.bin/cdk" ]] || stop "install the dependencies in REPO first"
  [[ "$(A sesv2 get-account --query ProductionAccessEnabled --output text)" == True ]] || stop "SES production access is not enabled; recipients cannot be opened"
  DOM="${OGEVIA_EMAIL_SES_IDENTITY_ARN##*/}"; DOM="${DOM#*@}"
  [[ "$(A sesv2 get-email-identity --email-identity "$DOM" --query VerifiedForSendingStatus --output text 2>/dev/null || echo False)" == True || "${OGEVIA_ACCEPT_UNVERIFIED_DOMAIN:-}" == yes ]] || stop "the domain $DOM is not verified in SES yet (mail would show as unverified). Wait for DKIM SUCCESS, or set OGEVIA_ACCEPT_UNVERIFIED_DOMAIN=yes to accept that"
  A lambda get-function-configuration --function-name "$FNAME" --query 'Environment.Variables.SES_ALLOWED_RECIPIENTS' --output text | grep -qx "$OGEVIA_EMAIL_ALLOWLIST" || stop "the live email function allow-list is not the expected list (already opened?)"
  snapshot_gate; priv_check; settled "$STACK"; mkdir -p "$OP"
  synth_to "$OP/base" on "$STACK" prd; synth_to "$OP/all" open "$STACK" prd
  capture_stack "$STACK" "$OP"
  python3 -I "$PLAN" open-delta "$OP/live.template.json" "$OP/base/$STACK.template.json" "$OP/all/$STACK.template.json" "$OP/candidate.template.json" "$OGEVIA_EMAIL_ALLOWLIST"
  backup "$OP" open
  typed "OPEN-PRODUCTION-EMAIL" "PRODUCTION CHANGE (owner GO $OGEVIA_DEPLOY_APPROVAL): in $STACK remove the recipient allow-list from $FNAME. From now on production email can reach ANY address the system holds: staff, caregivers and the other recipients of cover alerts, from $OGEVIA_EMAIL_FROM. Addresses that hard-bounce or complain are suppressed automatically. Only the email function environment and its send permission change; no code, route or database change. Emails to real people cannot be recalled once sent."
  python3 -I "$PLAN" equal "$OP/live.template.json" <(A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json) || stop "the live template changed since the capture"
  change_set "$STACK" "$OP" open open-candidate.template.json open-changes
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$OP/after.template.json"
  python3 -I "$PLAN" equal "$OP/candidate.template.json" "$OP/after.template.json"
  [[ "$(A lambda get-function-configuration --function-name "$FNAME" --query 'Environment.Variables.SES_ALLOWED_RECIPIENTS' --output text)" == None ]] || stop "the allow-list variable is still on the email function"
  echo "PRODUCTION EMAIL OPEN: $FNAME has no recipient allow-list. Rollback: rollback-open (WORK=$WORK)." ;;
alarms)
  check_inputs; : "${OGEVIA_ALARM_EMAIL:?set OGEVIA_ALARM_EMAIL to the address that should receive the SES alarms}"
  [[ "$OGEVIA_ALARM_EMAIL" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || stop "OGEVIA_ALARM_EMAIL must be an email address"
  [[ "${OGEVIA_LEDGER_ATTESTED:-}" == 0134 ]] || stop "set OGEVIA_LEDGER_ATTESTED=0134"
  [[ -x "$REPO/infra/aws/node_modules/.bin/cdk" ]] || stop "install the dependencies in REPO first"
  A cloudformation describe-stack-resources --stack-name "$STACK" --query "StackResources[?starts_with(LogicalResourceId,'SesAlarmTopic')].LogicalResourceId" --output text | grep -q . && stop "the alarm topic already exists"
  priv_check; settled "$STACK"; mkdir -p "$AL"
  synth_to "$AL/base" open "$STACK" prd; synth_to "$AL/all" alarms "$STACK" prd
  capture_stack "$STACK" "$AL"
  python3 -I "$PLAN" alarms-delta "$AL/live.template.json" "$AL/base/$STACK.template.json" "$AL/all/$STACK.template.json" "$AL/candidate.template.json" "$OGEVIA_ALARM_EMAIL"
  backup "$AL" alarms
  typed "APPLY-PRODUCTION-SES-ALARMS" "PRODUCTION CHANGE (owner GO $OGEVIA_DEPLOY_APPROVAL): in $STACK add one SNS topic Ogevia-prd-SesAlarms with ONE email subscription to $OGEVIA_ALARM_EMAIL, and make the two SES reputation alarms (bounce rate, complaint rate) notify it when they alarm and when they recover. Nothing is deleted, no email, code, route or database change. AWS emails $OGEVIA_ALARM_EMAIL a confirmation link that must be clicked before alarm emails arrive. Cost: about zero."
  python3 -I "$PLAN" equal "$AL/live.template.json" <(A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json) || stop "the live template changed since the capture"
  change_set "$STACK" "$AL" alarms alarms-candidate.template.json alarms-changes
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$AL/after.template.json"
  python3 -I "$PLAN" equal "$AL/candidate.template.json" "$AL/after.template.json"
  A cloudwatch describe-alarms --alarm-names Ogevia-prd-Ses-BounceRate Ogevia-prd-Ses-ComplaintRate --query 'MetricAlarms[].[AlarmName,length(AlarmActions),length(OKActions)]' --output text | awk '$2!=1||$3!=1{bad=1} END{exit bad||NR!=2}' || stop "the two SES alarms do not both have one alarm action and one OK action"
  echo "SES ALARMS WIRED. Now open the confirmation email sent to $OGEVIA_ALARM_EMAIL (from AWS Notifications) and click Confirm subscription. Rollback: rollback-alarms (WORK=$WORK)." ;;
rollback-alarms)
  [[ -f "$AL/live.template.json" && -f "$AL/previous-parameters.json" ]] || stop "no alarms capture in $WORK"
  typed "ROLLBACK-PRODUCTION-SES-ALARMS" "Restores the production API template captured just before the alarms step: the alarm topic, its subscription and the alarm actions go away. Nothing else changes."
  A cloudformation update-stack --stack-name "$STACK" --template-url "$PUBURL/alarms-rollback.template.json" --parameters "file://$AL/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$AL/rollback-after.template.json"
  python3 -I "$PLAN" equal "$AL/live.template.json" "$AL/rollback-after.template.json"; echo "ROLLBACK-ALARMS OK: the template from before the alarms step is live again." ;;
rollback-open)
  [[ -f "$OP/live.template.json" && -f "$OP/previous-parameters.json" ]] || stop "no open capture in $WORK"
  typed "ROLLBACK-PRODUCTION-OPEN" "Restores the production API template captured just before the open step: the recipient allow-list returns. Messages already sent cannot be recalled."
  A cloudformation update-stack --stack-name "$STACK" --template-url "$PUBURL/open-rollback.template.json" --parameters "file://$OP/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$OP/rollback-after.template.json"
  python3 -I "$PLAN" equal "$OP/live.template.json" "$OP/rollback-after.template.json"; echo "ROLLBACK-OPEN OK: the allow-list is back." ;;
rollback-email)
  [[ -f "$EM/live.template.json" && -f "$EM/previous-parameters.json" ]] || stop "no email capture in $WORK"
  typed "ROLLBACK-PRODUCTION-EMAIL" "Restores the production API template captured just before the email step: removes the email function, the bounce path and the three Handler variables, and puts the previous Handler code back. Database rows and migration 0134 are retained (harmless without the Handler variable). Messages already sent cannot be recalled."
  A cloudformation update-stack --stack-name "$STACK" --template-url "$PUBURL/email-rollback.template.json" --parameters "file://$EM/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM
  A cloudformation wait stack-update-complete --stack-name "$STACK"
  A cloudformation get-template --stack-name "$STACK" --template-stage Original --query TemplateBody --output json > "$EM/rollback-after.template.json"
  python3 -I "$PLAN" equal "$EM/live.template.json" "$EM/rollback-after.template.json"; echo "ROLLBACK-EMAIL OK: the template from before the email step is live again." ;;
rollback-egress)
  [[ -f "$EG/live.template.json" && -f "$EG/previous-parameters.json" ]] || stop "no egress capture in $WORK"
  typed "ROLLBACK-PRODUCTION-EGRESS" "Restores the egress template captured just before the egress step (removes $FNAME from the Lambda VPC endpoint policy). Run rollback-email first if the email step was applied."
  A cloudformation update-stack --stack-name "$EGRESS" --template-url "$PUBURL/egress-rollback.template.json" --parameters "file://$EG/previous-parameters.json" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM
  A cloudformation wait stack-update-complete --stack-name "$EGRESS"
  A cloudformation get-template --stack-name "$EGRESS" --template-stage Original --query TemplateBody --output json > "$EG/rollback-after.template.json"
  python3 -I "$PLAN" equal "$EG/live.template.json" "$EG/rollback-after.template.json"; echo "ROLLBACK-EGRESS OK: the egress template from before the egress step is live again." ;;
esac
