#!/usr/bin/env bash
# Updates ONE thing in Production: the code of the account and invitation function (Ogevia-prd-IdentityAdmin), from the 2026-11-01 build to the build TEST runs.
# It takes the LIVE template, changes one S3 key, shows CloudFormation's change list, stops unless only that function changes, and changes nothing until you type the phrase.
#   OGEVIA_DEPLOY_APPROVAL=<your GO reference> bash UPDATE_IDENTITY.sh update      (or: rollback)
# Before the phrase it writes only two harmless things: a copy of the template in the CDK asset bucket, and an unexecuted change set (deleted if you do not proceed).
set -euo pipefail
export AWS_REGION=us-west-2 AWS_PAGER=""
ACCOUNT=300094796789
STACK=Ogevia-prd-ServiceVerificationApi
FN=Ogevia-prd-IdentityAdmin
ID=IdentityHandler6F0A3417
BUCKET=cdk-hnb659fds-assets-$ACCOUNT-$AWS_REGION
OLD_KEY=7c5f8eb676c93261fd7a80f34d40ba70379c040d94bb2e9bd80f2d007ebc9759.zip
NEW_KEY=21c17976c94662b53ef05329cf1b431c40c7ae56658012aa48d591046d3c4772.zip
OLD_SHA='v7tsah2t7sdq1aR+lHeHicYY47sLIkHHrJNoSrDKJD4='
NEW_SHA='aE9c60XELbKW0+g+edf62uU/0hTATmZHNSPg7nB5oUQ='
stop() { echo "STOP: $*" >&2; exit 1; }

case "${1:-}" in
  update)   FROM=$OLD_KEY TO=$NEW_KEY FROM_SHA=$OLD_SHA TO_SHA=$NEW_SHA PHRASE=UPDATE-PRODUCTION-IDENTITY ;;
  rollback) FROM=$NEW_KEY TO=$OLD_KEY FROM_SHA=$NEW_SHA TO_SHA=$OLD_SHA PHRASE=ROLLBACK-PRODUCTION-IDENTITY ;;
  *) stop "usage: UPDATE_IDENTITY.sh update|rollback" ;;
esac
[[ -n "${OGEVIA_DEPLOY_APPROVAL:-}" ]] || stop "set OGEVIA_DEPLOY_APPROVAL to your GO reference"
[[ "$(aws sts get-caller-identity --query Account --output text)" == "$ACCOUNT" ]] || stop "wrong AWS account"

sha() { aws lambda get-function-configuration --function-name "$1" --query CodeSha256 --output text; }
status="$(aws cloudformation describe-stacks --stack-name $STACK --query 'Stacks[0].StackStatus' --output text)"
case "$status" in UPDATE_COMPLETE|UPDATE_ROLLBACK_COMPLETE) ;; *) stop "stack is $status" ;; esac
[[ "$(sha $FN)" == "$FROM_SHA" ]] || stop "$FN is not running the expected build; nothing to do"
aws s3api head-object --bucket $BUCKET --key $TO >/dev/null || stop "target code file is missing"
aws s3api head-object --bucket $BUCKET --key $FROM >/dev/null || stop "current code file is missing, so rollback would not be possible"
MAIN_FN="$(aws cloudformation describe-stack-resource --stack-name $STACK --logical-resource-id Handler886CB40B --query StackResourceDetail.PhysicalResourceId --output text)"
MAIN_BEFORE="$(sha "$MAIN_FN")"

W="$(mktemp -d)"; NAME="identity-$1-$(date -u +%Y%m%d%H%M%S)"
aws cloudformation get-template --stack-name $STACK --template-stage Original --query TemplateBody --output json > "$W/live.json"
python3 -I - "$W/live.json" "$W/new.json" $ID $FROM $TO <<'PY'
import copy, json, sys
src, dst, rid, old, new = sys.argv[1:]
live = json.load(open(src))
code = live["Resources"][rid]["Properties"]["Code"]
if code["S3Key"] != old: sys.exit("STOP: the live template does not name the expected code file")
out = copy.deepcopy(live)
out["Resources"][rid]["Properties"]["Code"]["S3Key"] = new
check = copy.deepcopy(out)
check["Resources"][rid]["Properties"]["Code"]["S3Key"] = old
assert check == live, "more than one value changed"
json.dump(out, open(dst, "w"), separators=(",", ":"))
PY
aws s3 cp --quiet "$W/new.json" "s3://$BUCKET/manual-updates/$NAME.json"
PARAMS=(); for p in $(aws cloudformation describe-stacks --stack-name $STACK --query 'Stacks[0].Parameters[].ParameterKey' --output text); do PARAMS+=("ParameterKey=$p,UsePreviousValue=true"); done
aws cloudformation create-change-set --stack-name $STACK --change-set-name "$NAME" --change-set-type UPDATE \
  --template-url "https://$BUCKET.s3.$AWS_REGION.amazonaws.com/manual-updates/$NAME.json" \
  --parameters "${PARAMS[@]}" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM >/dev/null
drop() { aws cloudformation delete-change-set --stack-name $STACK --change-set-name "$NAME" >/dev/null 2>&1 || true; }
trap drop EXIT
aws cloudformation wait change-set-create-complete --stack-name $STACK --change-set-name "$NAME" || {
  aws cloudformation describe-change-set --stack-name $STACK --change-set-name "$NAME" --query StatusReason --output text; stop "no change set"; }
aws cloudformation describe-change-set --stack-name $STACK --change-set-name "$NAME" --output json > "$W/changes.json"
python3 -I - "$W/changes.json" $ID <<'PY'
import json, sys
doc = json.load(open(sys.argv[1])); target = sys.argv[2]
if doc.get("NextToken"): sys.exit("STOP: the change list is too long to check")
changes = [c["ResourceChange"] for c in doc["Changes"]]
print("CloudFormation would change:")
for c in changes: print("  %s %s (%s) replacement=%s" % (c["Action"], c["LogicalResourceId"], c["ResourceType"], c.get("Replacement")))
main = [c for c in changes if c["LogicalResourceId"] == target]
if len(main) != 1 or main[0]["Action"] != "Modify" or main[0].get("Replacement") != "False": sys.exit("STOP: the function is not a simple in-place change")
if sorted({d["Target"].get("Name") for d in main[0]["Details"]}) != ["Code"]: sys.exit("STOP: something other than the function's code would change")
# Resources that only re-read the function's unchanged name or ARN are listed as "Dynamic"; anything else is a real change.
for c in changes:
    if c["LogicalResourceId"] == target: continue
    ok = c["Action"] == "Modify" and c.get("Replacement") == "False" and c["Details"] and all(
        d.get("Evaluation") == "Dynamic" and d.get("ChangeSource") == "ResourceAttribute" and str(d.get("CausingEntity", "")).startswith(target + ".") for d in c["Details"])
    if not ok: sys.exit("STOP: %s would also change" % c["LogicalResourceId"])
PY
echo; read -r -p "Approval $OGEVIA_DEPLOY_APPROVAL. Type $PHRASE to apply, anything else to cancel: " typed
[[ "$typed" == "$PHRASE" ]] || { echo "Cancelled. Nothing in Production changed."; exit 0; }
trap - EXIT
aws cloudformation execute-change-set --stack-name $STACK --change-set-name "$NAME"
aws cloudformation wait stack-update-complete --stack-name $STACK || stop "the update did not complete; CloudFormation rolls it back. Check the stack events."
[[ "$(sha $FN)" == "$TO_SHA" ]] || stop "the function does not show the expected build"
[[ "$(sha "$MAIN_FN")" == "$MAIN_BEFORE" ]] || stop "the main function changed, which was not expected"
echo "RESULT: PASS ($1). $FN now runs code sha $TO_SHA; the main function is unchanged. $(date -u +%FT%TZ)"
