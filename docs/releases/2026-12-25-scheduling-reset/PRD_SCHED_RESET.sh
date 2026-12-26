#!/usr/bin/env bash
# ONE-TIME production SCHEDULING RESET for SoCal Care Services only (owner GO 2026-12-25, approval reference OWNER-GO-PRD-SCHED-RESET-2026-12-25). Set it exactly as OGEVIA_DEPLOY_APPROVAL.
# Deletes obsolete shifts, recurring series and their scheduling-only dependents in ONE database transaction; KEEPS and reports any shift with a genuine dependency (a service visit, care report, reconciliation); ENDS a series that owns a kept shift.
# Clients, caregivers, parent accounts, authorizations, documents, settings and audit rows are never touched. It never disables a trigger, RLS, an append-only guard or audit logging.
#   bash PRD_SCHED_RESET.sh dry-run   everything inside a transaction, then ROLLS BACK. Changes nothing. You type PRODUCTION-DRYRUN-SCHED-RESET.
#   bash PRD_SCHED_RESET.sh list      READ ONLY: shows what is left on the calendar and why (dates, statuses, counts; no names). You type PRODUCTION-LIST-SCHEDULE.
#   bash PRD_SCHED_RESET.sh exceptions-diag   READ ONLY: counts of visit exceptions, what they point at, and what feeds the Needs-action number (no names). You type PRODUCTION-DIAG-EXCEPTIONS.
#   bash PRD_SCHED_RESET.sh run       needs OGEVIA_PRD_SNAPSHOT=<manual snapshot of ogevia-prod-postgres, available, under 2 hours old>. Always dry-runs first, then you type PRODUCTION-RESET-SCHEDULE.
# Optional: OGEVIA_RESET_ORG (default "SoCal Care Services"; the database refuses unless exactly one organization has that exact name).
set -euo pipefail
set +x +H
umask 077
export AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER='' AWS_CLI_AUTO_PROMPT=off
A() { aws --cli-connect-timeout 5 --cli-read-timeout 60 "$@"; }
stop() { echo "STOP: $*" >&2; exit 2; }
MODE="${1:-}"; case "$MODE" in dry-run|run|list|exceptions-diag) ;; *) stop "usage: dry-run | run | list | exceptions-diag";; esac
[[ "${OGEVIA_DEPLOY_APPROVAL:-}" == OWNER-GO-PRD-SCHED-RESET-2026-12-25 ]] || stop "set OGEVIA_DEPLOY_APPROVAL=OWNER-GO-PRD-SCHED-RESET-2026-12-25 exactly"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; SQL="$HERE/SCHED_RESET.sql"; [[ -f "$SQL" ]] || stop "missing SCHED_RESET.sql beside this script"
ORG="${OGEVIA_RESET_ORG:-SoCal Care Services}"
[[ "$(A sts get-caller-identity --query Account --output text)" == 300094796789 ]] || stop "wrong account"
POOL=us-west-2_FHJoX71ca
SQLSUM="$(sha256sum "$SQL" | cut -d' ' -f1)"; echo "script checksum (record this): SCHED_RESET.sql sha256 $SQLSUM"
SNAPINFO="not required for a dry run"
if [[ "$MODE" == run ]]; then
  S="${OGEVIA_PRD_SNAPSHOT:?set OGEVIA_PRD_SNAPSHOT to a manual snapshot of ogevia-prod-postgres}"
  [[ "$S" =~ ^[A-Za-z][A-Za-z0-9-]{0,254}$ && "$S" != rds:* ]] || stop "use a MANUAL snapshot id"
  I="$(A rds describe-db-snapshots --db-snapshot-identifier "$S" --query 'DBSnapshots[0].{status:Status,instance:DBInstanceIdentifier,created:SnapshotCreateTime,type:SnapshotType}' --output json)" || stop "cannot read snapshot $S"
  [[ "$(jq -r .instance <<<"$I")" == ogevia-prod-postgres && "$(jq -r .type <<<"$I")" == manual && "$(jq -r .status <<<"$I")" == available ]] || stop "not an AVAILABLE manual snapshot of ogevia-prod-postgres (status: $(jq -r .status <<<"$I"))"
  AGE=$(( $(date +%s) - $(date -d "$(jq -r .created <<<"$I")" +%s 2>/dev/null || echo 0) )); [[ "$AGE" -ge -300 && "$AGE" -le 7200 ]] || stop "the snapshot is older than 2 hours: take a fresh one"
  SNAPINFO="manual snapshot $S, available, $((AGE/60)) min old"; echo "backup gate: $SNAPINFO"
fi
HOST=ogevia-prod-postgres.c50cageec7mv.us-west-2.rds.amazonaws.com
IID=i-0ce8db2d7e5839dd5; ADMIN=sg-00e01e2ca80442c1f; APP=sg-064ffce3bcbe8eb3b
WORK="$(mktemp -d /tmp/ogevia-prd-sched-reset.XXXXXX)"; ATTACHED=0; TUNNEL=''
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
if [[ "$MODE" == exceptions-diag ]]; then typed "PRODUCTION-DIAG-EXCEPTIONS" "PRODUCTION ACCESS WINDOW (read only): counts the visit exceptions of \"$ORG\". Nothing is changed."; fi
if [[ "$MODE" == list ]]; then typed "PRODUCTION-LIST-SCHEDULE" "PRODUCTION ACCESS WINDOW (read only): lists what is left on the scheduling calendar of \"$ORG\". Nothing is changed."; fi
if [[ "$MODE" == dry-run ]]; then typed "PRODUCTION-DRYRUN-SCHED-RESET" "PRODUCTION ACCESS WINDOW (dry run): runs the whole scheduling reset for \"$ORG\" inside a transaction and ROLLS IT BACK. Nothing is changed."; fi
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


PS=(psql -X -A --no-password -F ' | ' -v ON_ERROR_STOP=1 -v org_name="$ORG" -v allow_local=0)
if [[ "$MODE" == exceptions-diag ]]; then
  [[ -f "$HERE/EXCEPTIONS_DIAG.sql" ]] || stop "missing EXCEPTIONS_DIAG.sql beside this script"
  "${PS[@]}" -f "$HERE/EXCEPTIONS_DIAG.sql" 2>&1 | tee "$WORK/diag.txt"; [[ "${PIPESTATUS[0]}" == 0 ]] && grep -q "DIAGNOSTIC COMPLETE" "$WORK/diag.txt" || stop "the diagnostic did not complete"
  exit 0
fi
if [[ "$MODE" == list ]]; then
  [[ -f "$HERE/SCHED_LIST.sql" ]] || stop "missing SCHED_LIST.sql beside this script"
  "${PS[@]}" -f "$HERE/SCHED_LIST.sql" 2>&1 | tee "$WORK/list.txt"; [[ "${PIPESTATUS[0]}" == 0 ]] && grep -q "LIST COMPLETE" "$WORK/list.txt" || stop "the listing did not complete"
  exit 0
fi
echo; echo "######## DRY RUN OF THE RESET (always first; rolled back) ########"
set +e
"${PS[@]}" -v mode=dryrun -f "$SQL" 2>&1 | tee "$WORK/reset.dryrun.txt"
DRC=${PIPESTATUS[0]}; set -e
if [[ "$DRC" != 0 ]] || grep -q "ERROR" "$WORK/reset.dryrun.txt" || ! grep -q "DRY RUN: everything above was rolled back" "$WORK/reset.dryrun.txt"; then
  echo; stop "the dry run did NOT complete (psql exit $DRC; see the ERROR above). Nothing was changed. This is not 'no blockers': do not continue."
fi
if [[ "$MODE" == dry-run ]]; then echo; echo "DRY RUN COMPLETE: nothing was changed. Read the BEFORE and AFTER tables and the 'shifts kept' line above."; exit 0; fi
echo; echo "Snapshot: $SNAPINFO. Approval: $OGEVIA_DEPLOY_APPROVAL. Script checksum: $SQLSUM."
typed "PRODUCTION-RESET-SCHEDULE" "PRODUCTION DELETE (owner GO): delete the obsolete shifts, recurring series, reservations, alerts and their scheduling-only dependents for \"$ORG\" in ONE transaction. Shifts with a genuine visit, care report or reconciliation are KEPT. Clients, caregivers, parent accounts, authorizations, documents and settings are not touched."
echo; echo "######## THE RESET (committing) ########"
"${PS[@]}" -v mode=run -f "$SQL" 2>&1 | tee "$WORK/reset.run.txt"
grep -q "^COMMITTED" "$WORK/reset.run.txt" || stop "the reset did not commit: nothing was changed (see above)"
echo; echo "RECORD: snapshot $SNAPINFO; approval $OGEVIA_DEPLOY_APPROVAL; SCHED_RESET.sql sha256 $SQLSUM"
echo "SCHEDULING RESET COMPLETE for $ORG. Paste the BEFORE and AFTER tables above."

