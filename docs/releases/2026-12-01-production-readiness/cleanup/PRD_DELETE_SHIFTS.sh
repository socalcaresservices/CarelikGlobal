#!/usr/bin/env bash
# ONE-TIME production test-data purge: hard delete ALL shifts, then every INACTIVE caregiver, with everything that depends on them, in ONE database transaction.
# Owner GO 2026-12-01, approval reference OWNER-GO-PRD-SHIFT-PURGE-2026-12-01 (set it exactly as OGEVIA_DEPLOY_APPROVAL). NOT RUN ANYWHERE yet.
# Runs through the same temporary admin-host access window as PRD_READONLY_SQL.sh. It NEVER disables a trigger, RLS, an append-only guard or audit logging: a guard that refuses a delete is reported as a BLOCKER
# (table and message), the transaction rolls back, and nothing changes. Audit rows stay as history.
#
#   bash PRD_DELETE_SHIFTS.sh dry-run    does everything inside the transaction, prints counts and every blocker, then ROLLS BACK. Changes nothing. You type PRODUCTION-DRYRUN-DELETE.
#   bash PRD_DELETE_SHIFTS.sh run        needs OGEVIA_PRD_SNAPSHOT=<manual snapshot id of ogevia-prod-postgres, available, under 2 hours old>. Prints the report, the caregiver list (masked), the Cognito and file lists,
#                                        THEN you type PRODUCTION-DELETE-SHIFTS. After the commit it deletes the matching Cognito users and files and prints the after-report.
# Optional (off unless you set them): OGEVIA_PURGE_SCOPE=each (delete shifts and series one at a time; any that have protected records are KEPT and counted by reason; the default 'all' is one all-or-nothing step),
#                                     OGEVIA_PURGE_SKIP_BLOCKED=1 (a caregiver whose delete is blocked is kept and listed; the shift purge stays all-or-nothing),
#                                     OGEVIA_PURGE_KEEP_USER_ROWS=1 (a sign-in row referenced by audit history is kept, disabled and without access; the Cognito user is still deleted).
set -euo pipefail
set +x +H
umask 077
export AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER='' AWS_CLI_AUTO_PROMPT=off
A() { aws --cli-connect-timeout 5 --cli-read-timeout 60 "$@"; }
stop() { echo "STOP: $*" >&2; exit 2; }
MODE="${1:-}"; case "$MODE" in dry-run|run) ;; *) stop "usage: dry-run | run";; esac
[[ "${OGEVIA_DEPLOY_APPROVAL:-}" == OWNER-GO-PRD-SHIFT-PURGE-2026-12-01 ]] || stop "set OGEVIA_DEPLOY_APPROVAL=OWNER-GO-PRD-SHIFT-PURGE-2026-12-01 exactly"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SQL="$HERE/PRD_PURGE.sql"; REPORT="$HERE/PRD_PURGE_REPORT.sql"; [[ -f "$SQL" && -f "$REPORT" ]] || stop "missing PRD_PURGE.sql or PRD_PURGE_REPORT.sql beside this script"
SKIP="${OGEVIA_PURGE_SKIP_BLOCKED:-0}"; KEEP="${OGEVIA_PURGE_KEEP_USER_ROWS:-0}"; SCOPE="${OGEVIA_PURGE_SCOPE:-all}"; [[ "$SKIP" =~ ^[01]$ && "$KEEP" =~ ^[01]$ && "$SCOPE" =~ ^(all|each)$ ]] || stop "OGEVIA_PURGE_SKIP_BLOCKED and OGEVIA_PURGE_KEEP_USER_ROWS must be 0 or 1; OGEVIA_PURGE_SCOPE must be all or each"
[[ "$(A sts get-caller-identity --query Account --output text)" == 300094796789 ]] || stop "wrong account"
POOL=us-west-2_FHJoX71ca
[[ "$(A cloudformation describe-stacks --stack-name Ogevia-prd-Auth --query 'Stacks[0].Outputs[?OutputKey==`UserPoolId`].OutputValue' --output text)" == "$POOL" ]] || stop "the production user pool differs from the reviewed one"
SQLSUM="$(sha256sum "$SQL" | cut -d' ' -f1)"; REPSUM="$(sha256sum "$REPORT" | cut -d' ' -f1)"
echo "script checksums (record these): PRD_PURGE.sql sha256 $SQLSUM"; echo "                                 PRD_PURGE_REPORT.sql sha256 $REPSUM"

SNAPINFO="not required for a dry run"
if [[ "$MODE" == run ]]; then
  S="${OGEVIA_PRD_SNAPSHOT:?set OGEVIA_PRD_SNAPSHOT to a manual snapshot of ogevia-prod-postgres}"
  [[ "$S" =~ ^[A-Za-z][A-Za-z0-9-]{0,254}$ && "$S" != rds:* ]] || stop "use a MANUAL snapshot id"
  I="$(A rds describe-db-snapshots --db-snapshot-identifier "$S" --query 'DBSnapshots[0].{status:Status,instance:DBInstanceIdentifier,created:SnapshotCreateTime,type:SnapshotType}' --output json)" || stop "cannot read snapshot $S"
  [[ "$(jq -r .instance <<<"$I")" == ogevia-prod-postgres && "$(jq -r .type <<<"$I")" == manual && "$(jq -r .status <<<"$I")" == available ]] || stop "not an AVAILABLE manual snapshot of ogevia-prod-postgres (status: $(jq -r .status <<<"$I"))"
  AGE=$(( $(date +%s) - $(date -d "$(jq -r .created <<<"$I")" +%s 2>/dev/null || echo 0) )); [[ "$AGE" -ge -300 && "$AGE" -le 7200 ]] || stop "the snapshot is older than 2 hours: take a fresh one"
  SNAPINFO="manual snapshot $S, available, $((AGE/60)) min old"; echo "backup gate: $SNAPINFO"
fi
FN="$(A cloudformation list-stack-resources --stack-name Ogevia-prd-ServiceVerificationApi --output json | jq -er '[.StackResourceSummaries[]|select(.ResourceType=="AWS::Lambda::Function" and (.LogicalResourceId|startswith("Handler")))]|if length==1 then .[0].PhysicalResourceId else error("expected one Handler") end')"
BUCKET="$(A lambda get-function-configuration --function-name "$FN" --query 'Environment.Variables.EVIDENCE_BUCKET' --output text)"; [[ "$BUCKET" == ogevia-prd-* || "$BUCKET" == *prd* ]] || stop "the evidence bucket '$BUCKET' does not look like the production bucket"

HOST=ogevia-prod-postgres.c50cageec7mv.us-west-2.rds.amazonaws.com
IID=i-0ce8db2d7e5839dd5; ADMIN=sg-00e01e2ca80442c1f; APP=sg-064ffce3bcbe8eb3b
WORK="$(mktemp -d /tmp/ogevia-prd-purge.XXXXXX)"; ATTACHED=0; TUNNEL=''
cleanup() {
  rc=$?; trap - EXIT; unset PGPASSWORD MASTER
  if [[ -n "$TUNNEL" ]]; then pkill -P "$TUNNEL" 2>/dev/null || true; kill "$TUNNEL" 2>/dev/null || true; wait "$TUNNEL" 2>/dev/null || true; fi
  if [[ "$ATTACHED" == 1 ]]; then
    groups=$(A ec2 describe-instances --instance-ids "$IID" --query 'Reservations[0].Instances[0].SecurityGroups[].GroupId' --output text | tr '\t' '\n' | sort | xargs) || groups=''
    both=$(printf '%s\n%s\n' "$ADMIN" "$APP" | sort | xargs)
    if [[ "$groups" == "$ADMIN" ]]; then echo 'ADMIN HOST RESTORED';
    elif [[ "$groups" == "$both" ]] && A ec2 modify-instance-attribute --instance-id "$IID" --groups "$ADMIN" && [[ "$(A ec2 describe-instances --instance-ids "$IID" --query 'Reservations[0].Instances[0].SecurityGroups[].GroupId' --output text)" == "$ADMIN" ]]; then echo 'ADMIN HOST RESTORED';
    else echo "RESTORE FAILED: run: aws ec2 modify-instance-attribute --instance-id $IID --groups $ADMIN"; rc=1; fi
  fi
  [[ "$rc" == 0 ]] || echo "STOPPED (exit $rc). Work files, including the full output, are in $WORK (kept; contains no secrets)."
  [[ "$rc" == 0 ]] && rm -rf "$WORK"
  exit "$rc"
}
trap cleanup EXIT; trap 'exit 130' INT; trap 'exit 143' TERM
typed() { local got; echo; echo "$2"; printf 'Type exactly  %s  to continue: ' "$1" > /dev/tty; read -r got < /dev/tty; [[ "$got" == "$1" ]] || stop "confirmation not given"; }

A rds describe-db-instances --db-instance-identifier ogevia-prod-postgres --query 'DBInstances[0].{host:Endpoint.Address,public:PubliclyAccessible,status:DBInstanceStatus,master:MasterUserSecret.SecretArn}' --output json > "$WORK/rds.json"
jq -e --arg host "$HOST" '.host==$host and .public==false and .status=="available"' "$WORK/rds.json" >/dev/null || stop "production RDS differs from the reviewed one"
[[ "$(A ec2 describe-instances --instance-ids "$IID" --query 'Reservations[0].Instances[0].SecurityGroups[].GroupId' --output text)" == "$ADMIN" ]] || stop "admin host groups differ from the expected single group"
if [[ "$MODE" == dry-run ]]; then typed "PRODUCTION-DRYRUN-DELETE" "PRODUCTION ACCESS WINDOW (dry run): runs the whole purge inside a transaction and ROLLS IT BACK. Nothing is changed. It shows every blocker."; fi
curl -fsS --connect-timeout 10 --max-time 60 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem -o "$WORK/ca.pem"
PORT=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
ATTACHED=1; A ec2 modify-instance-attribute --instance-id "$IID" --groups "$ADMIN" "$APP"; sleep 5
A ssm start-session --target "$IID" --document-name AWS-StartPortForwardingSessionToRemoteHost --parameters "{\"host\":[\"$HOST\"],\"portNumber\":[\"5432\"],\"localPortNumber\":[\"$PORT\"]}" > "$WORK/tunnel.log" 2>&1 &
TUNNEL=$!; UP=0
for _ in $(seq 1 30); do if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then UP=1; break; fi; kill -0 "$TUNNEL" 2>/dev/null || break; sleep 1; done
[[ "$UP" == 1 ]] || stop "production tunnel did not start"
MASTER=$(A secretsmanager get-secret-value --secret-id "$(jq -er .master "$WORK/rds.json")" --query SecretString --output text)
export PGUSER; PGUSER=$(jq -er .username <<<"$MASTER"); export PGPASSWORD; PGPASSWORD=$(jq -er .password <<<"$MASTER"); unset MASTER
unset PGSERVICE PGSERVICEFILE PGPASSFILE
export PGHOST="$HOST" PGHOSTADDR=127.0.0.1 PGPORT="$PORT" PGSSLMODE=verify-full PGSSLROOTCERT="$WORK/ca.pem" PGCONNECT_TIMEOUT=15 PGDATABASE=ogevia_prd PGOPTIONS='-c statement_timeout=900000'
[[ "$(psql -X -At --no-password -c 'select current_database()')" == ogevia_prd ]] || stop "not connected to ogevia_prd"

echo; echo "######## REPORT BEFORE ########"
psql -X -A --no-password -F ' | ' -v ON_ERROR_STOP=1 -f "$REPORT" | tee "$WORK/report.before.txt"
sec() { awk -v h="$2" '$0 ~ "^== " {on = (index($0, h) == 4); next} on && NF {print}' "$1"; }   # lines of a report section (without its header row)
mapfile -t SIGNINS < <(sec "$WORK/report.before.txt" "SIGN-IN IDS" | tail -n +2)
mapfile -t FILES < <(sec "$WORK/report.before.txt" "FILES of inactive" | tail -n +2)
echo; echo "######## COGNITO USERS THAT WOULD BE DELETED (masked) ########"
for row in "${SIGNINS[@]:-}"; do [[ -n "$row" ]] || continue; sub="${row##* | }"
  em="$(A cognito-idp admin-get-user --user-pool-id "$POOL" --username "$sub" --query "UserAttributes[?Name=='email'].Value | [0]" --output text 2>/dev/null || echo NOT-FOUND)"
  [[ "$em" == NOT-FOUND || "$em" == None ]] && echo "  ${sub:0:8}...  (no Cognito user found)" || echo "  ${sub:0:8}...  ${em:0:1}***@${em#*@}"
done
echo "  total sign-ins listed: ${#SIGNINS[@]}"
echo; echo "######## FILES (S3) THAT WOULD BE DELETED ########"; echo "  bucket $BUCKET; document files of inactive caregivers listed: ${#FILES[@]} (they are removed only for caregivers that are actually deleted)"

echo; echo "######## DRY RUN OF THE PURGE (always first; rolled back) ########"
set +e
psql -X -A --no-password -F ' | ' -v ON_ERROR_STOP=1 -v mode=dryrun -v scope="$SCOPE" -v skip_blocked="$SKIP" -v keep_user_rows="$KEEP" -v allow_local=0 -f "$SQL" 2>&1 | tee "$WORK/purge.dryrun.txt"
DRC=${PIPESTATUS[0]}; set -e
# The dry run only counts as done if psql exited 0, printed no ERROR, and reached the rollback line. A failure here is NEVER read as "no blockers".
if [[ "$DRC" != 0 ]] || grep -q "ERROR" "$WORK/purge.dryrun.txt" || ! grep -q "DRY RUN: everything above was rolled back" "$WORK/purge.dryrun.txt"; then
  echo; stop "the dry run did NOT complete (psql exit $DRC; see the ERROR above). Nothing was changed. This is not 'no blockers': do not continue."
fi
if grep -q "BLOCKED\|BLOCKERS" "$WORK/purge.dryrun.txt"; then BLOCKED=1; else BLOCKED=0; fi
if [[ "$MODE" == dry-run ]]; then echo; echo "DRY RUN COMPLETE: nothing was changed. Blockers found: $([[ $BLOCKED == 1 ]] && echo YES, listed above || echo none)"; exit 0; fi
if [[ "$BLOCKED" == 1 && "$SKIP" != 1 ]]; then echo; stop "the dry run found BLOCKERS (above). Nothing was changed. Decide with the owner; do not rerun with skip/keep flags without that decision."; fi
echo; echo "Snapshot: $SNAPINFO. Approval: $OGEVIA_DEPLOY_APPROVAL. Script checksum: $SQLSUM."
typed "PRODUCTION-DELETE-SHIFTS" "PRODUCTION DELETE (owner GO): hard delete ALL shifts and their dependents, and every INACTIVE caregiver listed above with their dependents, in ONE transaction. Then delete the listed Cognito users and document files of the caregivers actually deleted. Audit rows stay. Active caregivers are not touched. This cannot be undone except from the snapshot."
echo; echo "######## THE PURGE (committing) ########"
psql -X -A --no-password -F ' | ' -v ON_ERROR_STOP=1 -v mode=run -v scope="$SCOPE" -v skip_blocked="$SKIP" -v keep_user_rows="$KEEP" -v allow_local=0 -f "$SQL" 2>&1 | tee "$WORK/purge.run.txt"
grep -q "^COMMITTED" "$WORK/purge.run.txt" || stop "the purge did not commit: nothing was changed (see above)"

echo; echo "######## COGNITO USERS: deleting those whose caregiver record is gone ########"
FAILED_EXT=0
for row in "${SIGNINS[@]:-}"; do [[ -n "$row" ]] || continue; uid="${row%% | *}"; sub="${row##* | }"
  [[ "$uid" =~ ^[0-9a-f-]{36}$ && "$sub" =~ ^[A-Za-z0-9._@+-]{6,128}$ ]] || { echo "  skipped an unexpected id format"; continue; }
  left="$(psql -X -At --no-password -c "select count(*) from ogevia.caregiver_records where linked_user_id = '$uid'")"
  if [[ "$left" != 0 ]]; then echo "  ${sub:0:8}...  caregiver kept (blocked): Cognito user kept"; continue; fi
  if out="$(A cognito-idp admin-delete-user --user-pool-id "$POOL" --username "$sub" 2>&1)"; then echo "  ${sub:0:8}...  deleted"; else
    if grep -q UserNotFoundException <<<"$out"; then echo "  ${sub:0:8}...  already gone"; else echo "  ${sub:0:8}...  FAILED: $out"; FAILED_EXT=1; fi; fi
done
echo; echo "######## FILES (S3): deleting objects of document rows that no longer exist ########"
for row in "${FILES[@]:-}"; do [[ -n "$row" ]] || continue; key="${row%% | *}"
  [[ "$key" =~ ^[0-9a-f-]{36}/documents/[0-9a-f-]{36}/[0-9a-f-]{36}$ ]] || { echo "  skipped an unexpected key format"; continue; }
  still="$(psql -X -At --no-password -c "select count(*) from ogevia.document_versions where object_key = '$key'")"
  if [[ "$still" != 0 ]]; then echo "  kept (its document row remains): $key"; continue; fi
  vers="$(A s3api list-object-versions --bucket "$BUCKET" --prefix "$key" --query '[Versions[?Key==`'"$key"'`].VersionId, DeleteMarkers[?Key==`'"$key"'`].VersionId][]' --output text | tr '\t' '\n' | grep -v '^None$' | grep -v '^$' || true)"
  n=0; while read -r v; do [[ -n "$v" ]] || continue; A s3api delete-object --bucket "$BUCKET" --key "$key" --version-id "$v" >/dev/null && n=$((n+1)) || FAILED_EXT=1; done <<<"$vers"
  echo "  deleted $n version(s) of an object"
done
echo; echo "######## REPORT AFTER ########"
psql -X -A --no-password -F ' | ' -v ON_ERROR_STOP=1 -f "$REPORT" | tee "$WORK/report.after.txt"
echo; echo "RECORD: snapshot $SNAPINFO; approval $OGEVIA_DEPLOY_APPROVAL; PRD_PURGE.sql sha256 $SQLSUM; PRD_PURGE_REPORT.sql sha256 $REPSUM"
[[ "$FAILED_EXT" == 0 ]] || { echo "SOME Cognito/S3 deletions FAILED (listed above). The database purge is committed; retry those items by hand and tell me."; exit 3; }
echo "PURGE COMPLETE. Next: the B3 pre-flight (shifts and open shifts must be 0)."
