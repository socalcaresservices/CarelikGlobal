// TEST_R2_N8_SWITCH.sh (Release 2, TEST stage 8: ONE of homeLabels / authorizationWorklist / signatureEmail per run; the database is NOT changed) with stand-in `aws`, `curl`, `pnpm` and database tools, in a throwaway git repository.
// The stand-in `cdk synth` reads the (temporarily edited) config.ts, so the test proves the script turns on exactly the chosen switch, keeps the earlier switches and the email configuration, gates both assemblies with the real diff_gate_rt2.py,
// deploys only after both gates pass, never changes the database, and restores the config.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const TCREL = "docs/releases/2026-11-20-test-plan/toolchain";
const script = join(root, TCREL, "TEST_R2_N8_SWITCH.sh");
const STACK = "Ogevia-prod-ServiceVerificationApi";
const OLDSHA = createHash("sha256").update("zip").digest("base64");
const FEATURES = "    features: { staffManagement: true, signInOverride: true, bulkImport: true, staffDuplicates: false },\n";

function setup(on: string[] = []) {
  const dir = mkdtempSync(join(tmpdir(), "rt2n7-"));
  const repo = join(dir, "repo"); const work = join(dir, "work"); const bin = join(dir, "bin"); const calls = join(dir, "calls"); const st = join(dir, "state");
  const tc = join(repo, TCREL);
  for (const d of [tc, work, bin, st, join(repo, "infra/aws/lib"), join(repo, "infra/aws/node_modules/.bin"), join(repo, "infra/aws/scripts")]) mkdirSync(d, { recursive: true });
  writeFileSync(calls, ""); writeFileSync(join(repo, "infra/aws/lib/config.ts"), `const PROD = {\n${FEATURES}};\n`); writeFileSync(join(repo, "infra/aws/node_modules/.bin/cdk"), ""); chmodSync(join(repo, "infra/aws/node_modules/.bin/cdk"), 0o755);
  copyFileSync(join(root, TCREL, "diff_gate_rt2.py"), join(tc, "diff_gate_rt2.py"));
  writeFileSync(join(tc, "VERIFY_PENDING.sql"), "select 1;\n");
  writeFileSync(join(tc, "TEST_DB_SESSION.sh"), `#!/usr/bin/env bash\n"$@"\n`);
  // like the real tool: 0118 needs 0117 recorded (so it cannot be probed before 0117 is applied), and apply/rollback keep that state
  writeFileSync(join(tc, "TEST_PENDING_LEDGER.sh"), `#!/usr/bin/env bash\necho "ledger $1 $2" >> ${JSON.stringify(calls)}\nif [[ -f ${JSON.stringify(join(st, "fail-ledger"))} ]]; then exit 2; fi\n`);
  writeFileSync(join(repo, "infra/aws/scripts/deploy-test-slice.sh"), `#!/usr/bin/env bash\necho "web version=\${VITE_APP_VERSION:-none}" >> ${JSON.stringify(calls)}\nmkdir -p "$(dirname "$0")/../../../apps/web/dist-aws"; cp ${JSON.stringify(join(dir, "built-index.html"))} "$(dirname "$0")/../../../apps/web/dist-aws/index.html"\n`);
  for (const f of ["TEST_PENDING_LEDGER.sh", "TEST_DB_SESSION.sh"]) chmodSync(join(tc, f), 0o755);
  chmodSync(join(repo, "infra/aws/scripts/deploy-test-slice.sh"), 0o755);
  const git = (...a: string[]) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf8" });
  git("init", "-q"); git("-c", "user.email=t@t", "-c", "user.name=t", "add", "-A"); git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "x");
  const head = git("rev-parse", "HEAD").stdout.trim();
  writeFileSync(join(dir, "built-index.html"), `<html><script src="/assets/index-abc.js"></script></html>`);
  writeFileSync(join(dir, "main.js"), `x={VITE_APP_VERSION:"${head}",VITE_APP_ENV:"test"}`);
  writeFileSync(join(dir, "web.json"), '{"c":1}');
  writeFileSync(join(dir, "mk.py"), `import json, sys, os
S1 = ["GET /v1/cover-notification-history", "GET /v1/cover-notification-settings", "GET /v1/cover-office-audiences", "GET /v1/notification-center", "GET /v1/notification-preferences",
      "POST /v1/cover-notification-settings", "POST /v1/notification-center/mark", "POST /v1/notification-preferences", "POST /v1/offices/{officeId}/cover-audience", "POST /v1/shifts/{shiftId}/notify-cover"]
S7 = ["GET /v1/readiness-overrides", "POST /v1/caregivers/{caregiverRecordId}/readiness-override", "POST /v1/readiness-overrides/{overrideId}/revoke"]
S2 = ["GET /v1/sms-settings", "POST /v1/sms-settings", "GET /v1/my-sms", "POST /v1/my-sms", "GET /v1/sms-oncall", "POST /v1/sms-oncall", "GET /v1/sms-history",
      "GET /v1/clients/{clientId}/service-location", "POST /v1/clients/{clientId}/service-location"]
SW = {"parentPortalOffice": ["GET /v1/family-office/parents", "GET /v1/family-office/responses", "GET /v1/family-office/activity"], "serviceDelivery": ["POST /v1/visit-punch/unscheduled", "GET /v1/utilisation", "GET /v1/service-delivery", "GET /v1/service-concurrent-care", "POST /v1/services/{serviceId}/concurrent-care", "GET /v1/my-pickup-decisions", "POST /v1/visits/{visitId}/time-change", "GET /v1/visits/{visitId}/time-changes", "POST /v1/utilisation/settings", "POST /v1/utilisation/plans", "GET /v1/concurrent-care", "GET /v1/concurrent-care/hours", "POST /v1/concurrent-care/commands", "GET /v1/operational-overrides", "POST /v1/operational-overrides/commands", "GET /v1/care-reports", "POST /v1/care-reports/commands"], "familySigning": ["POST /v1/family-access/entitlements/{entitlementId}/details", "GET /v1/family/clients/{clientId}/visits/{visitId}/signing", "POST /v1/family/clients/{clientId}/visits/{visitId}/sign", "GET /v1/family/clients/{clientId}/signature-summary", "GET /v1/family-signing/settings", "POST /v1/family-signing/settings", "GET /v1/family-signing/unsigned"], "language": ["GET /v1/me/language", "POST /v1/me/language"], "familyAccess": ["GET /v1/family/me", "POST /v1/family/sticker", "GET /v1/family/clients/{clientId}/home", "GET /v1/family/clients/{clientId}/schedule", "GET /v1/family/clients/{clientId}/requests", "POST /v1/family/clients/{clientId}/requests/check", "POST /v1/family/clients/{clientId}/requests", "POST /v1/family/clients/{clientId}/requests/{requestId}/cancel", "GET /v1/family/clients/{clientId}/visits", "GET /v1/family/clients/{clientId}/notifications", "POST /v1/family/clients/{clientId}/notifications/read", "GET /v1/clients/{clientId}/family-access", "POST /v1/clients/{clientId}/family-access", "POST /v1/family-access/{representativeId}/resend", "POST /v1/family-access/entitlements/{entitlementId}/hours", "POST /v1/family-access/entitlements/{entitlementId}/revoke"], "careDecisions": ["POST /v1/care-requests/{requestId}/decision"], "seriesDecisions": ["GET /v1/shift-series/decisions", "POST /v1/shift-series/{seriesId}/decisions"], "coverageReadiness": ["GET /v1/coverage-readiness", "POST /v1/coverage-readiness/scan", "POST /v1/coverage-readiness/settings", "GET /v1/coverage-readiness/reports"], "caregiverSignIn": ["GET /v1/caregivers/{caregiverRecordId}/signin-summary", "POST /v1/caregivers/{caregiverRecordId}/contact/clear", "POST /v1/caregivers/{caregiverRecordId}/invitation/change", "POST /v1/caregivers/{caregiverRecordId}/invitation/cancel", "POST /v1/caregivers/{caregiverRecordId}/signin-email/request", "POST /v1/caregivers/{caregiverRecordId}/signin-email/cancel", "POST /v1/caregivers/{caregiverRecordId}/app-access/remove", "GET /v1/me/signin-email/{token}", "POST /v1/me/signin-email/{token}/confirm"], "homeLabels": ["GET /v1/clients/{clientId}/service-locations", "POST /v1/clients/{clientId}/service-locations", "POST /v1/services/{serviceId}/location-rule", "POST /v1/shifts/{shiftId}/location-override", "GET /v1/shifts/{shiftId}/expected-locations", "GET /v1/verification-settings", "POST /v1/verification-settings", "GET /v1/home-labels", "POST /v1/home-labels", "POST /v1/home-labels/assign", "POST /v1/home-labels/resolve", "POST /v1/home-labels/{labelId}/deactivate", "POST /v1/home-labels/{labelId}/replace", "POST /v1/home-labels/{labelId}/link", "GET /v1/home-labels/{labelId}/history", "POST /v1/label-punch/preview", "POST /v1/label-punch", "POST /v1/visit-punch", "POST /v1/visits/{visitId}/signature-session", "POST /v1/visits/{visitId}/sign", "POST /v1/visits/{visitId}/sign-later", "POST /v1/visits/{visitId}/signature-followup/owner", "POST /v1/visits/{visitId}/signature-followup/delivery", "GET /v1/visit-exceptions", "POST /v1/visit-exceptions/{exceptionId}/resolve", "GET /v1/visit-exceptions/{exceptionId}/history", "POST /v1/visits/{visitId}/punch-corrections", "POST /v1/punch-corrections/{requestId}/decide", "GET /v1/verification-reports/{report}"], "authorizationWorklist": ["GET /v1/authorization-worklist"], "signatureEmail": ["POST /v1/visits/{visitId}/signature-link-email"], "serviceAddresses": ["GET /v1/clients/{clientId}/service-addresses", "GET /v1/clients/{clientId}/service-addresses/history", "POST /v1/service-locations/{serviceLocationId}/state", "POST /v1/service-locations/{serviceLocationId}/delete"]}
SW["dataManagement"] = ["POST /v1/visit-exceptions/bulk-resolve", "GET /v1/caregiver-employment", "GET /v1/caregivers/{caregiverRecordId}/employment-status", "POST /v1/caregivers/{caregiverRecordId}/employment-status", "POST /v1/shift-actions/bulk-cancel", "POST /v1/shift-actions/archive", "POST /v1/shift-actions/restore", "POST /v1/authorizations/{authorizationId}/void", "POST /v1/authorizations/{authorizationId}/restore", "GET /v1/clients/{clientId}/closure-impact", "POST /v1/clients/{clientId}/close-service", "GET /v1/records-history"]
SW["serviceDelivery17"] = SW["serviceDelivery"]   # TEST after the operational overrides increment: seventeen routes live before the data management increment
SW["serviceDelivery29"] = SW["serviceDelivery"] + SW["dataManagement"]   # TEST after the data management increment: twenty-nine routes live before the billing review (code-only) stage
SW["serviceDelivery13"] = SW["serviceDelivery"][:13]   # TEST today after the Concurrent Care increment: thirteen routes live before the operational overrides increment
SW["serviceDelivery10"] = SW["serviceDelivery"][:10]   # TEST as it is today: the ten routes live before the Concurrent Care increment
SW["cprTbReceived"] = ["POST /v1/caregivers/{caregiverRecordId}/cpr-tb/received"]
SW["officeAccess"] = ["GET /v1/office-access", "POST /v1/office-access/grants", "POST /v1/office-access/enforcement", "GET /v1/office-access/history"]
SW["shiftExceptions"] = ["GET /v1/caregivers/{caregiverRecordId}/shift-exceptions", "POST /v1/caregivers/{caregiverRecordId}/shift-exceptions", "POST /v1/shift-exceptions/{exceptionId}/revoke", "GET /v1/shift-override", "POST /v1/shift-override/preview", "POST /v1/shift-override"]
SW["assignmentRequests"] = ["GET /v1/assignment-change-requests", "POST /v1/assignment-change-requests", "POST /v1/assignment-change-requests/{requestId}/decision"]
SW["shiftSwap"] = ["POST /v1/shift-swaps"]
def build(switches, key, extra=False):
    env = {"DB_NAME": "ogevia_sv_test", "COVER_ALERT_ADDRESS_RULES": "on", "SMS_MODE": "mock", "SERVICE_LOCATION": "on", "EMAIL_FUNCTION_NAME": "Ogevia-prod-NotificationEmail"}
    if "serviceDelivery" in switches or "serviceDelivery10" in switches or "serviceDelivery13" in switches or "serviceDelivery17" in switches or "serviceDelivery29" in switches: env["SERVICE_DELIVERY_ACCESS"] = (os.environ.get("SD_ACC") or "owner")   # the owner pilot: the CDK stack sets this together with the ten routes
    r = {"Handler886CB40B": {"Type": "AWS::Lambda::Function", "Properties": {"Code": {"S3Bucket": "cdk-hnb659fds-assets-300094796789-us-west-2", "S3Key": key}, "Environment": {"Variables": env}}, "Metadata": {"aws:asset:path": "asset." + key}},
         "IdentityHandlerAB": {"Type": "AWS::Lambda::Function", "Properties": {"Code": {"S3Bucket": "cdk-hnb659fds-assets-300094796789-us-west-2", "S3Key": "id-" + key}}, "Metadata": {"aws:asset:path": "asset.id-" + key}}}
    keys = ["GET /v1/r%d" % i for i in range(270)] + S1 + S2 + S7 + [k for s in switches for k in SW[s]] + (SW["dataManagement"] if os.environ.get("DM_ON") and "serviceDelivery" in switches else [])
    for i, k in enumerate(keys): r["R%d" % i] = {"Type": "AWS::ApiGatewayV2::Route", "Properties": {"RouteKey": k}}
    stmts = [{"Sid": "WriteOwnLogGroup", "Effect": "Allow", "Action": ["logs:PutLogEvents"], "Resource": "arn:log"}, {"Sid": "SwitchSignInsOnOff", "Effect": "Allow", "Action": ["cognito-idp:AdminDisableUser", "cognito-idp:AdminEnableUser"], "Resource": "arn:pool"}]
    if "caregiverSignIn" in switches: stmts.append({"Sid": "ReplaceUnusedInvitationsAndVerifiedEmails", "Effect": "Allow", "Action": ["cognito-idp:AdminDeleteUser", "cognito-idp:AdminUpdateUserAttributes"], "Resource": "arn:pool"})
    r["IdentityPolicy1"] = {"Type": "AWS::IAM::ManagedPolicy", "Properties": {"PolicyDocument": {"Statement": stmts, "Version": "2012-10-17"}}}
    r["NotifySweepRule"] = {"Type": "AWS::Events::Rule", "Properties": {"ScheduleExpression": "rate(5 minutes)"}}
    r["NotifySweepAllowEventRuleOgeviaprodX"] = {"Type": "AWS::Lambda::Permission", "Properties": {}}
    if extra: r["Extra"] = {"Type": "AWS::SQS::Queue", "Properties": {}}
    return {"Parameters": {"ClientQrEncryptionKey": {"Type": "String", "NoEcho": True, "Default": ""}}, "Resources": r}
if __name__ == "__main__":
    sw = [x for x in sys.argv[1].split(",") if x and x != "-"]
    json.dump(build(sw, sys.argv[2], sys.argv[3] == "1"), open(sys.argv[4], "w"))
`);
  spawnSync("python3", [join(dir, "mk.py"), on.length ? on.join(",") : "-", "old.zip", "0", join(st, "live.json")]);
  writeFileSync(join(st, "sha"), OLDSHA);
  writeFileSync(join(bin, "aws"), `#!/usr/bin/env python3
import json, sys, os
a = sys.argv[1:]
while a[:2] in (["--cli-connect-timeout", "5"], ["--cli-read-timeout", "120"]): a = a[2:]
line = " ".join(a)
open(${JSON.stringify(calls)}, "a").write("aws " + line + "\\n")
st = ${JSON.stringify(st)}
def out(x): print(x if isinstance(x, str) else json.dumps(x))
sha = open(st + "/sha").read()
if "sts get-caller-identity" in line: out("300094796789")
elif "list-stack-resources" in line: out({"StackResourceSummaries": [{"ResourceType": "AWS::Lambda::Function", "LogicalResourceId": "Handler886CB40B", "PhysicalResourceId": "fn"}]})
elif "get-template" in line: out(open(st + "/live.json").read())
elif "rds describe-db-instances" in line: out("arn:aws:secretsmanager:us-west-2:300094796789:secret:rds!db-x")
elif "lambda get-function-configuration" in line and "--query CodeSha256" in line: out(sha)
elif "lambda get-function-configuration" in line and "--query Environment.Variables " not in line: out({"FunctionName": "fn", "CodeSha256": sha, "Database": {"host": "ogevia-postgres.c50cageec7mv.us-west-2.rds.amazonaws.com", "name": "ogevia_sv_test", "secretArn": "arn:x"}})
elif "lambda get-function " in line and "NotificationEmail" not in line: out("https://zip.example/code")
elif "lambda wait" in line: pass
elif "events list-rules" in line: out("Ogevia-prod-NotifySweep")
elif "rds create-db-snapshot" in line:
    if os.path.exists(st + "/fail-snapshot"): sys.exit(1)
    out("creating")
elif "rds describe-db-snapshots" in line:
    if os.path.exists(st + "/snapshot-creating"): sys.exit(0) if False else out("creating")
    elif "DBInstanceIdentifier" in line: out("ogevia-prod" if os.path.exists(st + "/wrong-instance") else "ogevia-postgres")
    else: out("available")
elif "lambda get-function-configuration" in line and "--query Environment.Variables " in line: out({"DB_NAME": "ogevia_sv_test", "COVER_ALERT_ADDRESS_RULES": "on", "SMS_MODE": "mock", "SERVICE_LOCATION": "on", "EMAIL_FUNCTION_NAME": "Ogevia-prod-NotificationEmail"})
elif "lambda get-function --function-name Ogevia-prod-NotificationEmail" in line: out("{}")
elif "s3 sync s3://" in line:
    d = a[3]; os.makedirs(d, exist_ok=True); open(d + "/index.html", "w").write("old"); open(d + "/config.json", "w").write(open(${JSON.stringify(join(dir, "web.json"))}).read())
elif "s3 sync" in line or "s3 cp" in line or "cloudfront create-invalidation" in line: pass
elif "update-function-code" in line: open(st + "/sha", "w").write(${JSON.stringify(OLDSHA)}); out("Successful")
elif "describe-stacks" in line and "StackStatus" in line: out("UPDATE_COMPLETE")
elif "describe-stacks" in line and "ApiUrl" in line: out("https://api.example")
elif "describe-stacks" in line and "WebOrigin" in line: out("https://site.example")
elif "describe-stacks" in line and "SiteBucketName" in line: out("prd-bucket" if "Ogevia-prd" in line else "test-bucket")
elif "describe-stacks" in line and "DistributionId" in line: out("PRDDIST" if "Ogevia-prd" in line else "DISTTEST")
else: sys.stderr.write("UNEXPECTED AWS CALL: " + line + "\\n"); sys.exit(9)
`);
  writeFileSync(join(bin, "curl"), `#!/usr/bin/env bash
args="$*"; out=""; prev=""; for x in "$@"; do [[ "$prev" == "-o" ]] && out="$x"; prev="$x"; done
url=""; for x in "$@"; do [[ "$x" == http* ]] && url="$x"; done
has() { grep -q "$1" ${JSON.stringify(join(st, "live.json"))}; }
case "$url" in
  https://zip.example/code) [[ -n "$out" ]] && printf zip > "$out";;
  */v1/me) echo -n 401;;
  */v1/home-labels|*/v1/verification-settings|*/v1/visit-exceptions|*/label-punch/preview|*/v1/label-punch|*/signature-session) if has "/v1/home-labels"; then echo -n 401; else echo -n 404; fi;;
  */v1/authorization-worklist) if has "/v1/authorization-worklist"; then echo -n 401; else echo -n 404; fi;;
  */signature-link-email) if has "signature-link-email"; then echo -n 401; else echo -n 404; fi;;
  */service-addresses|*/service-addresses/history|*/service-locations/*/state|*/service-locations/*/delete) if has "service-addresses"; then echo -n 401; else echo -n 404; fi;;
  */shift-series/decisions|*/shift-series/*/decisions) if has "shift-series/decisions"; then echo -n 401; else echo -n 404; fi;;
  */care-requests/*/decision) if has "care-requests/{requestId}/decision"; then echo -n 401; else echo -n 404; fi;;
  */v1/family-signing/*|*/v1/family/clients/*/visits/*/signing|*/v1/family/clients/*/visits/*/sign|*/v1/family/clients/*/signature-summary|*/v1/family-access/entitlements/*/details) if has "/v1/family-signing/settings"; then echo -n 401; else echo -n 404; fi;;
  */v1/family-office/*) if has "/v1/family-office/parents"; then echo -n 401; else echo -n 404; fi;;
  */cpr-tb/received) if has "cpr-tb/received"; then echo -n 401; else echo -n 404; fi;;
  */v1/office-access|*/v1/office-access/*) if has "/v1/office-access"; then echo -n 401; else echo -n 404; fi;;
  */v1/assignment-change-requests|*/v1/assignment-change-requests/*) if has "/v1/assignment-change-requests"; then echo -n 401; else echo -n 404; fi;;
  */v1/shift-swaps) if has "/v1/shift-swaps"; then echo -n 401; else echo -n 404; fi;;
  */v1/me/language) if has "/v1/me/language"; then echo -n 401; else echo -n 404; fi;;
  */v1/concurrent-care|*/v1/concurrent-care/hours|*/v1/concurrent-care/commands) if has "/v1/concurrent-care"; then echo -n 401; else echo -n 404; fi;;
  */v1/records-history|*/v1/caregiver-employment|*/caregivers/*/employment-status|*/v1/visit-exceptions/bulk-resolve|*/v1/shift-actions/*|*/authorizations/*/void|*/authorizations/*/restore|*/clients/*/closure-impact|*/clients/*/close-service) if has "/v1/records-history"; then echo -n 401; else echo -n 404; fi;;
  */v1/operational-overrides|*/v1/operational-overrides/commands|*/v1/care-reports|*/v1/care-reports/commands) if has "/v1/operational-overrides"; then echo -n 401; else echo -n 404; fi;;
  */v1/utilisation|*/v1/service-delivery|*/v1/service-concurrent-care|*/v1/my-pickup-decisions|*/time-changes|*/v1/visit-punch/unscheduled|*/services/*/concurrent-care|*/time-change|*/v1/utilisation/*) if has "/v1/service-delivery"; then echo -n 401; else echo -n 404; fi;;
  */v1/family/*|*/v1/family-access/*|*/clients/*/family-access) if has "/v1/family/me"; then echo -n 401; else echo -n 404; fi;;
  */coverage-readiness|*/coverage-readiness/*) if has "coverage-readiness"; then echo -n 401; else echo -n 404; fi;;
  */signin-summary|*/contact/clear|*/invitation/change|*/invitation/cancel|*/signin-email/request|*/signin-email/cancel|*/app-access/remove|*/v1/me/signin-email/*) if has "signin-summary"; then echo -n 401; else echo -n 404; fi;;
  */index.html) if [[ -n "$out" ]]; then cp ${JSON.stringify(join(dir, "built-index.html"))} "$out"; fi;;
  */assets/index-abc.js) cat ${JSON.stringify(join(dir, "main.js"))};;
  */config.json) cat ${JSON.stringify(join(dir, "web.json"))};;
  *) echo "UNEXPECTED CURL: $args" >&2; exit 9;;
esac
`);
  writeFileSync(join(bin, "corepack"), "#!/usr/bin/env bash\nexit 0\n");
  writeFileSync(join(bin, "pnpm"), `#!/usr/bin/env bash
[[ "$1" == "--version" ]] && { echo 9.15.4; exit 0; }
if [[ "$*" == *"cdk synth"* ]]; then out=""; prev=""; for x in "$@"; do [[ "$prev" == "--output" ]] && out="$x"; prev="$x"; done
  cfg="$(cat "$PWD/infra/aws/lib/config.ts")"; extra=0; sws=""
  for x in homeLabels authorizationWorklist signatureEmail serviceAddresses caregiverSignIn coverageReadiness seriesDecisions careDecisions familyAccess familySigning language parentPortalOffice serviceDelivery cprTbReceived officeAccess shiftExceptions assignmentRequests shiftSwap; do [[ "$cfg" == *"$x: true"* ]] && sws="$sws,$x"; done
  [[ "$cfg" == *"assignmentHistory: true"* && "$cfg" == *"notifications: true"* && "$cfg" == *"openShiftSms: true"* && "$cfg" == *"serviceLocation: true"* && "$cfg" == *"readinessOverrides: true"* ]] || { echo "the earlier switches were not kept ON" >&2; exit 7; }
  [[ "$cfg" == *"notificationEmail:"* && "$cfg" == *"allowedRecipients: ["* ]] || { echo "the email configuration was not kept" >&2; exit 7; }
  [[ -f ${JSON.stringify(join(st, "extra"))} && -n "$sws" ]] && extra=1
  SD_ACC="$(grep -o 'serviceDeliveryAccess: "[a-z]*"' <<<"$cfg" | cut -d'"' -f2)"; export SD_ACC; mkdir -p "$out"; python3 ${JSON.stringify(join(dir, "mk.py"))} "\${sws:-,}" new.zip $extra "$out/${STACK}.template.json"; echo "synth sw=\${sws#,}" >> ${JSON.stringify(calls)}; exit 0; fi
if [[ "$*" == *"cdk deploy"* ]]; then app=""; prev=""; for x in "$@"; do [[ "$prev" == "--app" ]] && app="$x"; prev="$x"; done
  echo "deploy $app" >> ${JSON.stringify(calls)}; cp "$app/${STACK}.template.json" ${JSON.stringify(join(st, "live.json"))}; printf NEWSHA > ${JSON.stringify(join(st, "sha"))}; exit 0; fi
exit 9
`);
  for (const f of ["aws", "curl", "pnpm", "corepack"]) chmodSync(join(bin, f), 0o755);
  return { dir, repo, work, bin, calls, head, st };
}
type S = ReturnType<typeof setup>;
function run(s: S, env: Record<string, string> = {}, mode?: string) {
  return spawnSync("bash", [script, ...(mode ? [mode] : [])], { encoding: "utf8", env: { ...process.env, PATH: `${s.bin}:${process.env.PATH}`, REPO: s.repo, WORK: s.work, OGEVIA_RELEASE_COMMIT: s.head, OGEVIA_SWITCH: "homeLabels", OGEVIA_DEPLOY_APPROVAL: "RT2-TEST-20261123", OGEVIA_APP_BASE: s.head, OGEVIA_EXTRA_RECIPIENT: "caregiver.test@example.invalid", OGEVIA_SNAPSHOT_SLEEP: "0", OGEVIA_SNAPSHOT_POLLS: "3", OGEVIA_NO_CONFIRM: "1", OGEVIA_CF_WAIT: "0", ...env } });
}
const done = (s: { dir: string }) => rmSync(s.dir, { recursive: true, force: true });
const calls = (s: S) => readFileSync(s.calls, "utf8");
const changes = (s: S) => calls(s).split("\n").filter((l) => /^(deploy|web |ledger apply|ledger rollback)/.test(l) || /aws (rds create-db-snapshot)/.test(l) || /aws (s3 sync [^s]|s3 cp|cloudfront|lambda update)/.test(l));
const gitClean = (s: S) => spawnSync("git", ["-C", s.repo, "status", "--porcelain", "--untracked-files=no"], { encoding: "utf8" }).stdout.trim() === "";


describe("TEST_R2_N8_SWITCH.sh", () => {
  it("refuses a different commit, a bad approval reference, an unknown switch, a bad earlier-switch list, modified tracked files and application files that differ from the audited commit, before anything else", () => {
    const s = setup();
    try {
      let r = run(s, { OGEVIA_RELEASE_COMMIT: "0".repeat(40) }); expect(r.status).toBe(2); expect(r.stderr).toContain("not at the release commit");
      r = run(s, { OGEVIA_DEPLOY_APPROVAL: "x y" }); expect(r.status).toBe(2); expect(r.stderr).toContain("OGEVIA_DEPLOY_APPROVAL must be");
      r = run(s, { OGEVIA_SWITCH: "everything" }); expect(r.status).toBe(2); expect(r.stderr).toContain("OGEVIA_SWITCH must be");
      r = run(s, { OGEVIA_SWITCHES_ON: "homeLabels" }); expect(r.status).toBe(2); expect(r.stderr).toContain("may list only the OTHER");
      r = run(s, { OGEVIA_SWITCHES_ON: "bogus" }); expect(r.status).toBe(2);
      mkdirSync(join(s.repo, "apps/web"), { recursive: true }); writeFileSync(join(s.repo, "apps/web/x.ts"), "export const x = 1;\n");
      const git = (...a: string[]) => spawnSync("git", ["-C", s.repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" });
      git("add", "-A"); git("commit", "-q", "-m", "app change"); const appHead = git("rev-parse", "HEAD").stdout.trim();
      r = run(s, { OGEVIA_RELEASE_COMMIT: appHead }); expect(r.status).toBe(2); expect(r.stderr).toContain("differ from the audited commit");
      writeFileSync(join(s.repo, TCREL, "diff_gate_rt2.py"), "# changed\n");
      r = run(s, { OGEVIA_RELEASE_COMMIT: appHead }); expect(r.status).toBe(2); expect(r.stderr).toContain("tracked files in the checkout are modified");
      expect(changes(s)).toEqual([]);
    } finally { done(s); }
  });

  it("stops before any change when a migration is not applied and verified, when the switch's routes already exist, or when a gate is violated", () => {
    let s = setup();
    try { writeFileSync(join(s.st, "fail-ledger"), ""); const r = run(s); expect(r.status).toBe(2); expect(r.stderr).toContain("is not applied and verified in TEST"); expect(changes(s)).toEqual([]); expect(gitClean(s)).toBe(true); } finally { done(s); }
    s = setup(["homeLabels"]);
    try { const r = run(s); expect(r.status).toBe(2); expect(r.stderr).toContain("the homeLabels routes must not exist yet"); expect(changes(s)).toEqual([]); } finally { done(s); }
    s = setup();
    try { writeFileSync(join(s.st, "extra"), ""); const r = run(s); expect(r.status).toBe(2); expect(r.stdout).toContain("EXPECTED-ONLY: NO"); expect(r.stderr).toContain("not exactly this stage"); expect(changes(s)).toEqual([]); expect(gitClean(s)).toBe(true); } finally { done(s); }
  }, 90000);

  const CASES: Array<{ sw: string; stage: string; routes: number; before: string[]; migs: string[] }> = [
    { sw: "homeLabels", stage: "stage8a", routes: 29, before: [], migs: ["0123", "0124"] },
    { sw: "authorizationWorklist", stage: "stage8b", routes: 1, before: ["homeLabels"], migs: ["0123", "0125"] },
    { sw: "signatureEmail", stage: "stage8c", routes: 1, before: ["homeLabels", "authorizationWorklist"], migs: ["0123", "0124"] },
    { sw: "serviceAddresses", stage: "stage8d", routes: 4, before: ["homeLabels", "authorizationWorklist", "signatureEmail"], migs: ["0123", "0124", "0126"] },
    { sw: "caregiverSignIn", stage: "stage8e", routes: 9, before: ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses"], migs: ["0123", "0126", "0127"] },
    { sw: "seriesDecisions", stage: "stage8i", routes: 2, before: ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"], migs: ["0123", "0131"] },
    { sw: "careDecisions", stage: "stage8q", routes: 1, before: ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"], migs: ["0123", "0137", "0138"] },
    { sw: "familyAccess", stage: "stage8r", routes: 16, before: ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"], migs: ["0123", "0139", "0140"] },
    { sw: "familySigning", stage: "stage8s", routes: 7, before: ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"], migs: ["0123", "0141", "0142", "0143"] },
    { sw: "language", stage: "stage8t", routes: 2, before: ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"], migs: ["0123", "0144"] },
    { sw: "parentPortalOffice", stage: "stage8v", routes: 3, before: ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"], migs: ["0123", "0157"] },
    { sw: "serviceDelivery", stage: "stage8u", routes: 17, before: ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"], migs: ["0123", "0145", "0146", "0147", "0148", "0149", "0150", "0151", "0152", "0153", "0154", "0155", "0161", "0162", "0163", "0164"] },
    { sw: "closeRequest", stage: "stage8w", routes: 0, before: ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"], migs: ["0123", "0138", "0159"] },
    { sw: "shiftLength", stage: "stage8k", routes: 0, before: ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"], migs: ["0123", "0133"] },
    { sw: "familyPortal", stage: "stage8p", routes: 0, before: ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"], migs: ["0123", "0135"] },
    { sw: "dashboardOffice", stage: "stage8j", routes: 0, before: ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"], migs: ["0123", "0132"] },
    { sw: "availabilityAttention", stage: "stage8h", routes: 0, before: ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"], migs: ["0123", "0130"] },
    { sw: "coverageReadiness", stage: "stage8g", routes: 4, before: ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn"], migs: ["0123", "0128"] },
  ];
  for (const c of CASES) {
    it(`happy path for ${c.sw}: only its ${c.routes} route(s) are added, the database is read but never changed, the earlier switches and the email function stay, deploy then web, config restored`, () => {
      const s = setup(c.before);
      try {
        const r = run(s, { OGEVIA_SWITCH: c.sw, OGEVIA_SWITCHES_ON: c.before.join(",") });
        expect(r.status, r.stderr + r.stdout).toBe(0);
        expect(r.stdout).toContain(`EXPECTED-ONLY: YES (${c.stage}, off)`); expect(r.stdout).toContain(`EXPECTED-ONLY: YES (${c.stage}, on)`);
        const total = 270 + 10 + 9 + 3 + c.before.reduce((n, x) => n + (x === "homeLabels" ? 29 : x === "serviceAddresses" ? 4 : x === "caregiverSignIn" ? 9 : x === "coverageReadiness" ? 4 : x === "seriesDecisions" ? 2 : 1), 0) + c.routes;
        expect(r.stdout).toContain(`PASS ${total} routes live`);
        expect(r.stdout).toContain("PASS Handler still has SMS_MODE=mock and SERVICE_LOCATION=on"); expect(r.stdout).toContain("PASS the NotificationEmail function is still there");
        expect(r.stdout).toContain("PASS the bundle carries commit " + s.head); expect(r.stdout).toContain("RELEASE 2 STAGE 8 COMPLETE (TEST)"); expect(r.stdout).toContain("The database was not changed by this script");
        const cl = calls(s).split("\n");
        for (const m of c.migs) expect(cl, m).toContain(`ledger verify ${m}`);
        expect(cl.some((l) => /^ledger (apply|rollback)/.test(l))).toBe(false);
        expect(cl.some((l) => /rds create-db-snapshot/.test(l))).toBe(false);
        const idx = (re: RegExp) => cl.findIndex((l) => re.test(l));
        const order = [idx(/^ledger verify 0123/), idx(/^synth sw=/), idx(/^deploy .*deploy-on/), idx(/^web version=/)];
        expect(order.every((i) => i >= 0), JSON.stringify(order)).toBe(true); expect([...order].sort((a, b) => a - b)).toEqual(order);
        expect(calls(s)).toMatch(new RegExp(`synth sw=${(c.sw === "availabilityAttention" || c.sw === "dashboardOffice" || c.sw === "shiftLength" || c.sw === "familyPortal" || c.sw === "closeRequest" ? c.before : [...c.before, c.sw]).filter(Boolean).join(",")}`));   // a code-only stage adds no switch to the configuration
        expect(calls(s)).not.toMatch(/Ogevia-prd-Service|get-secret-value|delete-db/);
        expect(gitClean(s)).toBe(true); expect(readFileSync(join(s.repo, "infra/aws/lib/config.ts"), "utf8")).not.toContain(c.sw);
      } finally { done(s); }
    }, 120000);
  }

  it("rollbacks: web restores the captured files, routes redeploys the switch-OFF assembly (404 again), api restores the ZIP; there is no database rollback in this stage", () => {
    const s = setup();
    try {
      let r = run(s); expect(r.status, r.stderr + r.stdout).toBe(0);
      r = run(s, { OGEVIA_NO_CONFIRM: "0" }, "rollback-api"); expect(r.status).not.toBe(0);
      r = run(s, {}, "rollback-web"); expect(r.status, r.stderr).toBe(0); expect(calls(s)).toMatch(/s3 sync .*web-before\/assets s3:\/\/test-bucket\/assets/);
      r = run(s, {}, "rollback-routes"); expect(r.status, r.stderr + r.stdout).toBe(0); expect(r.stdout).toContain("ROLLBACK-ROUTES OK"); expect(calls(s)).toMatch(/deploy .*deploy-off/);
      r = run(s, {}, "rollback-api"); expect(r.status, r.stderr).toBe(0); expect(r.stdout).toContain("ROLLBACK-API OK");
      r = run(s, {}, "rollback-db"); expect(r.status).toBe(2); expect(r.stderr).toContain("usage");
      expect(calls(s).split("\n").some((l) => /^ledger (apply|rollback)/.test(l))).toBe(false);
    } finally { done(s); }
  }, 150000);

  it("concurrentCare increment is superseded: the repository now defines seventeen serviceDelivery routes, so the three-route delta is refused by the gate (use operationalOverrides)", () => {
    const before = ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"];
    const s = setup([...before, "serviceDelivery10"]);
    try {
      const r = run(s, { OGEVIA_SWITCH: "concurrentCare", OGEVIA_SWITCHES_ON: [...before, "serviceDelivery"].join(","), OGEVIA_SD_ACCESS: "all" });
      expect(r.status).toBe(2); expect(r.stderr).toContain("not exactly this stage's additions");
      expect(gitClean(s)).toBe(true);
    } finally { done(s); }
  }, 150000);

  it("operationalOverrides increment: serviceDelivery is already ON with thirteen routes; only the four override and care-report routes are added, the access value is set, no switch-OFF assembly, three migrations verified, config restored", () => {
    const before = ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"];
    const s = setup([...before, "serviceDelivery13"]);
    try {
      const env = { OGEVIA_SWITCH: "operationalOverrides", OGEVIA_SWITCHES_ON: [...before, "serviceDelivery"].join(","), OGEVIA_SD_ACCESS: "all" };
      let r = run(s, { ...env, OGEVIA_SWITCHES_ON: before.join(",") }); expect(r.status).toBe(2); expect(r.stderr).toContain("must include serviceDelivery");
      r = run(s, env);
      expect(r.status, r.stderr + r.stdout).toBe(0);
      expect(r.stdout).toContain("EXPECTED-ONLY: YES (stage8y, on)"); expect(r.stdout).not.toContain("(stage8y, off)");
      expect(r.stdout).toContain("PASS 357 routes live");
      expect(r.stdout).toContain("GET /v1/operational-overrides (before): 404");
      const cl = calls(s);
      expect(cl).toMatch(/deploy .*deploy-on/); expect(cl).not.toMatch(/deploy .*deploy-off/);
      expect(cl.split("\n").some((l) => /^ledger (apply|rollback)/.test(l))).toBe(false);
      for (const m of ["0162", "0163", "0164"]) expect(cl.split("\n")).toContain("ledger verify " + m);
      expect(gitClean(s)).toBe(true);
      const rr = run(s, env, "rollback-routes"); expect(rr.status, rr.stderr + rr.stdout).toBe(0); expect(rr.stdout).toContain("not applicable to the operationalOverrides increment");
    } finally { done(s); }
  }, 150000);

  it("dataManagement increment: serviceDelivery already ON with seventeen routes; only the twelve data management routes are added, no switch-OFF assembly, 0165-0167 verified never applied, config restored", () => {
    const before = ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"];
    const s = setup([...before, "serviceDelivery17"]);
    try {
      const env = { DM_ON: "1", OGEVIA_SWITCH: "dataManagement", OGEVIA_SWITCHES_ON: [...before, "serviceDelivery"].join(","), OGEVIA_SD_ACCESS: "all" };
      let r = run(s, { ...env, OGEVIA_SWITCHES_ON: before.join(",") }); expect(r.status).toBe(2); expect(r.stderr).toContain("must include serviceDelivery");
      r = run(s, env);
      expect(r.status, r.stderr + r.stdout).toBe(0);
      expect(r.stdout).toContain("EXPECTED-ONLY: YES (stage8z, on)"); expect(r.stdout).not.toContain("(stage8z, off)");
      const cl = calls(s);
      expect(cl).toMatch(/deploy .*deploy-on/); expect(cl).not.toMatch(/deploy .*deploy-off/);
      expect(cl.split("\n").some((l) => /^ledger (apply|rollback)/.test(l))).toBe(false);
      for (const m of ["0165", "0166", "0167"]) expect(cl.split("\n")).toContain("ledger verify " + m);
      expect(gitClean(s)).toBe(true);
      const rr = run(s, env, "rollback-routes"); expect(rr.status, rr.stderr + rr.stdout).toBe(0); expect(rr.stdout).toContain("not applicable to the dataManagement increment");
    } finally { done(s); }
  }, 150000);

  it("billingReview increment: serviceDelivery and dataManagement already ON; CODE ONLY, no route is added, 0168 verified never applied, config restored", () => {
    const before = ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"];
    const s = setup([...before, "serviceDelivery29"]);
    try {
      const env = { DM_ON: "1", OGEVIA_SWITCH: "billingReview", OGEVIA_SWITCHES_ON: [...before, "serviceDelivery"].join(","), OGEVIA_SD_ACCESS: "all" };
      let r = run(s, { ...env, OGEVIA_SWITCHES_ON: before.join(",") }); expect(r.status).toBe(2); expect(r.stderr).toContain("must include serviceDelivery");
      r = run(s, env);
      expect(r.status, r.stderr + r.stdout).toBe(0);
      expect(r.stdout).toContain("EXPECTED-ONLY: YES (stage8za, on)"); expect(r.stdout).not.toContain("(stage8za, off)");
      const cl = calls(s);
      expect(cl).toMatch(/deploy .*deploy-on/); expect(cl).not.toMatch(/deploy .*deploy-off/);
      expect(cl.split("\n").some((l) => /^ledger (apply|rollback)/.test(l))).toBe(false);
      expect(cl.split("\n")).toContain("ledger verify 0168");
      expect(gitClean(s)).toBe(true);
      const rr = run(s, env, "rollback-routes"); expect(rr.status, rr.stderr + rr.stdout).toBe(0); expect(rr.stdout).toContain("not applicable to the billingReview increment");
    } finally { done(s); }
  }, 150000);

  it("January switches: januaryCode deploys code only; a switch adds only its routes, keeps the access value and earlier switches, and verifies its migrations without applying them", () => {
    const before = ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"];
    for (const c of [{ sw: "januaryCode", stage: "stage9a", live: [] as string[], mig: "0169", off: false }, { sw: "januaryCode", stage: "stage9a", live: ["shiftExceptions"], mig: "0177", off: false }, { sw: "officeAccess", stage: "stage9c", live: ["cprTbReceived"], mig: "0175", off: true },
      { sw: "assignmentRequests", stage: "stage9f", live: ["cprTbReceived", "officeAccess", "shiftExceptions"], mig: "0183", off: true },
      { sw: "shiftSwap", stage: "stage9g", live: ["cprTbReceived", "officeAccess", "shiftExceptions", "assignmentRequests"], mig: "0186", off: true }]) {   // caregiver change requests: three routes, verifies 0183, earlier switches kept
      const s = setup([...before, "serviceDelivery", ...c.live]);
      try {
        const env = { SD_ACC: "all", OGEVIA_SWITCH: c.sw, OGEVIA_SWITCHES_ON: [...before, ...c.live, "serviceDelivery"].join(","), OGEVIA_SD_ACCESS: "all" };
        const live = join(s.dir, "state", "live.json");
        writeFileSync(live, readFileSync(live, "utf8").replace('"SERVICE_DELIVERY_ACCESS": "owner"', '"SERVICE_DELIVERY_ACCESS": "all"'));
        let r = run(s, { ...env, OGEVIA_SWITCHES_ON: before.join(",") }); expect(r.status).toBe(2); expect(r.stderr).toContain("must include serviceDelivery");
        r = run(s, env);
        expect(r.status, r.stderr + r.stdout).toBe(0);
        expect(r.stdout).toContain(`EXPECTED-ONLY: YES (${c.stage}, on)`);
        if (c.off) expect(r.stdout).toContain(`EXPECTED-ONLY: YES (${c.stage}, off)`); else expect(r.stdout).not.toContain(`(${c.stage}, off)`);
        const cl = calls(s).split("\n");
        expect(cl).toContain(`ledger verify ${c.mig}`);
        expect(cl.includes("ledger verify 0123")).toBe(!c.off && !c.live.includes("shiftExceptions"));   // 0123's checks no longer hold once 0170-0174 are applied
        expect(cl.some((l) => /^ledger (apply|rollback)/.test(l))).toBe(false);
        expect(gitClean(s)).toBe(true);
      } finally { done(s); }
    }
  }, 150000);

  it("serviceDelivery with OGEVIA_TARGET=off: new Handler code and web, NO route added, the ten routes still answer 404, the switch-ON assembly is never built, and rollback-routes has nothing to undo", () => {
    const before = ["homeLabels", "authorizationWorklist", "signatureEmail", "serviceAddresses", "caregiverSignIn", "coverageReadiness"];
    const s = setup(before);
    try {
      const r = run(s, { OGEVIA_SWITCH: "serviceDelivery", OGEVIA_TARGET: "off", OGEVIA_SWITCHES_ON: before.join(",") });
      expect(r.status, r.stderr + r.stdout).toBe(0);
      expect(r.stdout).toContain("EXPECTED-ONLY: YES (stage8u, off)"); expect(r.stdout).not.toContain("EXPECTED-ONLY: YES (stage8u, on)");
      const total = 270 + 10 + 9 + 3 + 29 + 1 + 1 + 4 + 9 + 4;
      expect(r.stdout).toContain(`PASS ${total} routes live`);
      expect(r.stdout).toContain("GET /v1/utilisation without a token: 404"); expect(r.stdout).toContain("POST /v1/visit-punch/unscheduled without a token: 404");
      expect(r.stdout).toContain("serviceDelivery OFF (no new route)"); expect(r.stdout).toContain("PASS the bundle carries commit " + s.head);
      const cl = calls(s);
      expect(cl).toMatch(/deploy .*deploy-off/); expect(cl).not.toMatch(/deploy .*deploy-on/);
      expect(cl).not.toMatch(/synth sw=.*serviceDelivery/);
      expect(cl.split("\n").some((l) => /^ledger (apply|rollback)/.test(l))).toBe(false);
      expect(gitClean(s)).toBe(true);
      const rr = run(s, { OGEVIA_SWITCH: "serviceDelivery", OGEVIA_TARGET: "off", OGEVIA_SWITCHES_ON: before.join(",") }, "rollback-routes");
      expect(rr.status, rr.stderr + rr.stdout).toBe(0); expect(rr.stdout).toContain("nothing to do"); expect(rr.stdout).toContain("added no routes");
      const ra = run(s, { OGEVIA_SWITCH: "serviceDelivery", OGEVIA_TARGET: "off", OGEVIA_SWITCHES_ON: before.join(",") }, "rollback-api");
      expect(ra.status, ra.stderr).toBe(0); expect(ra.stdout).toContain("ROLLBACK-API OK");
    } finally { done(s); }
  }, 150000);

  it("OGEVIA_TARGET is on or off, and off is only for serviceDelivery", () => {
    const s = setup();
    try {
      let r = run(s, { OGEVIA_TARGET: "maybe" }); expect(r.status).toBe(2); expect(r.stderr).toContain("OGEVIA_TARGET must be on or off");
      r = run(s, { OGEVIA_SWITCH: "language", OGEVIA_TARGET: "off" }); expect(r.status).toBe(2); expect(r.stderr).toContain("only for OGEVIA_SWITCH=serviceDelivery");
      expect(changes(s)).toEqual([]);
    } finally { done(s); }
  });

  it("serviceDelivery cannot be listed as already ON for its own run, and homeLabels alone never creates its routes (the stand-in synthesis shows the ten routes only with the switch)", () => {
    const s = setup(["homeLabels"]);
    try {
      let r = run(s, { OGEVIA_SWITCH: "serviceDelivery", OGEVIA_SWITCHES_ON: "homeLabels,serviceDelivery" }); expect(r.status).toBe(2); expect(r.stderr).toContain("may list only the OTHER");
      r = run(s, { OGEVIA_SWITCH: "serviceDelivery", OGEVIA_TARGET: "off", OGEVIA_SWITCHES_ON: "homeLabels" }); expect(r.status, r.stderr + r.stdout).toBe(0);
      expect(r.stdout).toContain("GET /v1/utilisation without a token: 404");
    } finally { done(s); }
  }, 150000);
});
