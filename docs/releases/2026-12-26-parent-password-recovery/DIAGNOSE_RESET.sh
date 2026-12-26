#!/usr/bin/env bash
# READ-ONLY diagnosis of one person's password reset. Run in AWS CloudShell (account 300094796789, us-west-2).
# Only list/describe/get/lookup calls: nothing is changed and no email is sent. The address is typed at a prompt and never printed.
set -euo pipefail
export AWS_REGION=us-west-2
read -r -p "Parent's sign-in email: " EMAIL
read -r -p "Days of log history to read [3]: " DAYS; DAYS=${DAYS:-3}
export SINCE=$(date -u -d "-${DAYS} days" +%Y-%m-%dT%H:%M:%SZ)
TEST_POOL=us-west-2_849AYz5J7   # demo.ogevia.com
PRD_POOL=$(aws cognito-idp list-user-pools --max-results 60 --query "UserPools[?Name=='ogevia-prd'].Id | [0]" --output text)
SUBS=""
for POOL in "$PRD_POOL" "$TEST_POOL"; do
  [ "$POOL" = "$PRD_POOL" ] && echo "=== PRODUCTION (app.ogevia.com) $POOL" || echo "=== TEST (demo.ogevia.com) $POOL"
  aws cognito-idp describe-user-pool --user-pool-id "$POOL" --query 'UserPool.{mfa:MfaConfiguration,recovery:AccountRecoverySetting,email:EmailConfiguration,triggers:LambdaConfig}' --output json
  for CLIENT in $(aws cognito-idp list-user-pool-clients --user-pool-id "$POOL" --max-results 20 --query 'UserPoolClients[].ClientId' --output text); do
    aws cognito-idp describe-user-pool-client --user-pool-id "$POOL" --client-id "$CLIENT" \
      --query 'UserPoolClient.{client:ClientName,sessionMinutes:AuthSessionValidity,callbacks:CallbackURLs}' --output json
  done
  if USER_JSON=$(aws cognito-idp admin-get-user --user-pool-id "$POOL" --username "$EMAIL" --output json 2>/dev/null); then
    python3 -c 'import json,sys
u=json.load(sys.stdin); a={x["Name"]:x["Value"] for x in u["UserAttributes"]}
print("ACCOUNT FOUND", {"status":u["UserStatus"],"enabled":u["Enabled"],"emailVerified":a.get("email_verified"),"authenticator":u.get("UserMFASettingList",[]),"lastChanged":str(u.get("UserLastModifiedDate"))})' <<<"$USER_JSON"
    SUBS="$SUBS $(python3 -c 'import json,sys; print(next(x["Value"] for x in json.load(sys.stdin)["UserAttributes"] if x["Name"]=="sub"))' <<<"$USER_JSON")"
  else echo "NO ACCOUNT with this email (or no permission to read it)"; fi
done
echo "=== Sign-in service log since $SINCE (UTC). '*' marks this person."
export SUBS
aws cloudtrail lookup-events --lookup-attributes AttributeKey=EventSource,AttributeValue=cognito-idp.amazonaws.com --start-time "$SINCE" --output json |
python3 -c 'import json,os,sys,re
subs=os.environ["SUBS"].split(); want=re.compile("Password|MFA|Mfa|Token|Auth|Login|Authorize|SoftwareToken|Confirm",re.I); n=0
for e in sorted(json.load(sys.stdin)["Events"], key=lambda e: str(e["EventTime"])):
    raw=e["CloudTrailEvent"]; d=json.loads(raw); name=d.get("eventName","")
    if not want.search(name): continue
    mine=any(s in raw for s in subs); err=d.get("errorCode") or (d.get("additionalEventData") or {}).get("errorCode") or ""
    msg=re.sub(r"[^\s@]+@[^\s@]+","<email>",d.get("errorMessage") or "")[:160]
    if not (mine or err or "Password" in name): continue
    pool=(d.get("additionalEventData") or {}).get("userPoolId") or (d.get("requestParameters") or {}).get("userPoolId") or ""
    print("*" if mine else " ", d.get("eventTime"), name, pool, err, msg); n+=1
print(n,"events")'
