#!/usr/bin/env bash
# PRODUCTION database (ogevia_prd): Release 2 migrations 0113-0138, ONE migration per run, each in ONE transaction with its ledger row.
# Counterpart of TEST_PENDING_LEDGER.sh with production guards. NOT YET RUN ANYWHERE. Nothing here is authorised to execute until the owner records the release GO
# (CLAUDE.md section 0; docs/TESTING_AND_RELEASE_PROCESS.md; completed release checklist). Each run opens a temporary production access window (admin host gets the
# application security group, restored on exit), opens a tunnel, and runs ONE mode:
#
#   PRD_PENDING_LEDGER.sh probe    <0113..0138>   read-only: ledger, prerequisites, strict numeric order, target absent
#   PRD_PENDING_LEDGER.sh apply    <migration>    needs OGEVIA_DEPLOY_APPROVAL=<owner GO reference> + OGEVIA_PRD_SNAPSHOT=<manual snapshot id of ogevia-prod-postgres, available, < 24 h>
#                                                 + you TYPE  PRODUCTION-APPLY-<migration>
#   PRD_PENDING_LEDGER.sh verify   <migration>    read-only: ledger row with this checkout's checksum + VERIFY_PENDING.sql all true
#   PRD_PENDING_LEDGER.sh rollback <migration>    needs OGEVIA_DEPLOY_APPROVAL; only the NEWEST applied of 0113-0138; you TYPE  PRODUCTION-ROLLBACK-<migration>
#
# Guards: account 300094796789; instance ogevia-prod-postgres at the reviewed host, private, deletion-protected; admin host has exactly its one group before the window;
# database must be ogevia_prd; apply requires every lower migration 0113..N-1 already recorded (no gaps, no skipping); the migration file and its rollback must exist.
# No secret value is printed or saved; the checkout must be the merged release commit (OGEVIA_RELEASE_COMMIT is printed with the HEAD for the record).
set -euo pipefail
set +x +H
umask 077
export AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER='' AWS_CLI_AUTO_PROMPT=off
A() { aws --cli-connect-timeout 5 --cli-read-timeout 60 "$@"; }
stop() { echo "STOP: $*" >&2; exit 2; }
MODE="${1:-}"; MIG=OWNER-FIX
case "$MODE" in check|apply|rollback) ;; *) stop "usage: PRD_START_VISIT_OWNER_FIX.sh check|apply|rollback";; esac
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="${REPO:-$(cd "$HERE/../../../.." && pwd)}"
APPLY_SQL="$HERE/START_VISIT_OWNER_APPLY.sql"; ROLLBACK_SQL="$HERE/START_VISIT_OWNER_ROLLBACK.sql"; LOCK=4317299
for f in "$APPLY_SQL" "$ROLLBACK_SQL"; do [[ -f "$f" ]] || stop "missing file: $f"; done
echo "checkout: $(git -C "$REPO" rev-parse HEAD 2>/dev/null || echo unknown)  fix: start_service_visit owner alignment"
[[ "$(A sts get-caller-identity --query Account --output text)" == 300094796789 ]] || stop 'wrong account'
HOST=ogevia-prod-postgres.c50cageec7mv.us-west-2.rds.amazonaws.com
IID=i-0ce8db2d7e5839dd5; ADMIN=sg-00e01e2ca80442c1f; APP=sg-064ffce3bcbe8eb3b
WORK="$(mktemp -d /tmp/ogevia-prd-ledger.XXXXXX)"; ATTACHED=0; TUNNEL=''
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
  rm -rf "$WORK"; exit "$rc"
}
trap cleanup EXIT; trap 'exit 130' INT; trap 'exit 143' TERM
typed() { local got; printf 'Type exactly  %s  to continue: ' "$1" > /dev/tty; read -r got < /dev/tty; [[ "$got" == "$1" ]] || stop "confirmation not given"; }
case "$MODE" in apply|rollback) [[ -n "${OGEVIA_DEPLOY_APPROVAL:-}" ]] || stop "no owner GO reference (set OGEVIA_DEPLOY_APPROVAL)";; esac
SNAPINFO=''
if [[ "$MODE" == apply ]]; then
  SNAP="${OGEVIA_PRD_SNAPSHOT:-}"; [[ "$SNAP" =~ ^[A-Za-z][A-Za-z0-9-]{0,254}$ ]] || stop "set OGEVIA_PRD_SNAPSHOT to a manual snapshot id of ogevia-prod-postgres"
  [[ "$SNAP" != rds:* ]] || stop "use a MANUAL snapshot taken for this release, not an automated one"
  INFO="$(A rds describe-db-snapshots --db-snapshot-identifier "$SNAP" --query 'DBSnapshots[0].{status:Status,instance:DBInstanceIdentifier,created:SnapshotCreateTime,type:SnapshotType}' --output json)" || stop "cannot read snapshot $SNAP"
  [[ "$(jq -r .instance <<<"$INFO")" == ogevia-prod-postgres && "$(jq -r .type <<<"$INFO")" == manual && "$(jq -r .status <<<"$INFO")" == available ]] || stop "snapshot is not an available manual snapshot of ogevia-prod-postgres"
  AGE=$(( $(date +%s) - $(date -d "$(jq -r .created <<<"$INFO")" +%s 2>/dev/null || echo 0) )); [[ "$AGE" -ge -300 && "$AGE" -le 86400 ]] || stop "snapshot older than 24 hours"
  SNAPINFO="backup gate: manual snapshot $SNAP of ogevia-prod-postgres, available, $((AGE/60)) min old"; echo "$SNAPINFO"
fi
echo; echo "PRODUCTION ACCESS WINDOW: mode=$MODE (start_service_visit owner fix) on ogevia_prd. $( [[ $MODE == check ]] && echo 'Read-only.' || echo 'THIS CHANGES THE PRODUCTION DATABASE (one transaction).')"
typed "$( case $MODE in apply) echo PRODUCTION-APPLY-$MIG;; rollback) echo PRODUCTION-ROLLBACK-$MIG;; *) echo PRODUCTION-READ-$MIG;; esac )"
A rds describe-db-instances --db-instance-identifier ogevia-prod-postgres --query 'DBInstances[0].{host:Endpoint.Address,public:PubliclyAccessible,status:DBInstanceStatus,protected:DeletionProtection,master:MasterUserSecret.SecretArn}' --output json > "$WORK/rds.json"
jq -e --arg host "$HOST" '.host==$host and .public==false and .status=="available" and .protected' "$WORK/rds.json" >/dev/null || stop 'production RDS differs from the reviewed one'
[[ "$(A ec2 describe-instances --instance-ids "$IID" --query 'Reservations[0].Instances[0].SecurityGroups[].GroupId' --output text)" == "$ADMIN" ]] || stop 'admin host groups differ from the expected single group'
curl -fsS --connect-timeout 10 --max-time 60 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem -o "$WORK/ca.pem"
PORT=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
ATTACHED=1; A ec2 modify-instance-attribute --instance-id "$IID" --groups "$ADMIN" "$APP"; sleep 5
A ssm start-session --target "$IID" --document-name AWS-StartPortForwardingSessionToRemoteHost --parameters "{\"host\":[\"$HOST\"],\"portNumber\":[\"5432\"],\"localPortNumber\":[\"$PORT\"]}" > "$WORK/tunnel.log" 2>&1 &
TUNNEL=$!; UP_OK=0
for _ in $(seq 1 30); do if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then UP_OK=1; break; fi; kill -0 "$TUNNEL" 2>/dev/null || break; sleep 1; done
[[ "$UP_OK" == 1 ]] || stop 'production tunnel did not start'
MASTER=$(A secretsmanager get-secret-value --secret-id "$(jq -er .master "$WORK/rds.json")" --query SecretString --output text)
export PGUSER; PGUSER=$(jq -er .username <<<"$MASTER"); export PGPASSWORD; PGPASSWORD=$(jq -er .password <<<"$MASTER"); unset MASTER
unset PGSERVICE PGSERVICEFILE PGPASSFILE
export PGHOST="$HOST" PGHOSTADDR=127.0.0.1 PGPORT="$PORT" PGSSLMODE=verify-full PGSSLROOTCERT="$WORK/ca.pem" PGCONNECT_TIMEOUT=15 PGDATABASE=ogevia_prd PGOPTIONS='-c statement_timeout=120000'
Q() { psql -X -At --no-password -v ON_ERROR_STOP=1 -c "$1" 2>&1 | sed -E 's#postgres://[^ ]*#postgres://<redacted>#g'; return "${PIPESTATUS[0]}"; }
[[ "$(Q 'select current_database()')" == ogevia_prd ]] || stop "not connected to ogevia_prd"
show_state() { psql -X --no-password -v ON_ERROR_STOP=1 -P pager=off -c "select p.oid::regprocedure::text as function, pg_get_userbyid(p.proowner) as owner, p.prosecdef as security_definer, has_function_privilege('ogevia_owner', p.oid, 'execute') as owner_role_can_execute, coalesce(p.proacl::text,'default') as acl from pg_proc p where p.proname = 'start_service_visit' and p.pronamespace = 'ogevia'::regnamespace"; }
case "$MODE" in
  check)
    echo "READ-ONLY. State of the function, then every function/table in schemas ogevia and ogevia_api NOT owned by ogevia_owner (other hand-made objects would fail the same way)."
    show_state
    psql -X --no-password -v ON_ERROR_STOP=1 -P pager=off -c "select 'function' as kind, p.oid::regprocedure::text as object, pg_get_userbyid(p.proowner) as owner from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('ogevia','ogevia_api') and pg_get_userbyid(p.proowner) <> 'ogevia_owner' union all select 'relation', c.oid::regclass::text, pg_get_userbyid(c.relowner) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('ogevia','ogevia_api') and c.relkind in ('r','v','m','S','p') and pg_get_userbyid(c.relowner) <> 'ogevia_owner' order by 1, 2"
    echo "CHECK DONE. Nothing was changed." ;;
  apply)
    set +e
    psql -X --no-password -v ON_ERROR_STOP=1 -1 -c "select pg_advisory_xact_lock($LOCK)" -f "$APPLY_SQL" 2>&1 | sed -E 's#postgres://[^ ]*#postgres://<redacted>#g'
    rc=${PIPESTATUS[0]}; set -e; [[ "$rc" == 0 ]] || stop "apply failed; the transaction rolled back, nothing changed"
    echo "APPLIED in one transaction. Approval: $OGEVIA_DEPLOY_APPROVAL. $SNAPINFO"; show_state
    echo "NEXT: have one caregiver press Start visit on a real shift; if anything else fails, run rollback." ;;
  rollback)
    set +e
    psql -X --no-password -v ON_ERROR_STOP=1 -1 -c "select pg_advisory_xact_lock($LOCK)" -f "$ROLLBACK_SQL" 2>&1 | sed -E 's#postgres://[^ ]*#postgres://<redacted>#g'
    rc=${PIPESTATUS[0]}; set -e; [[ "$rc" == 0 ]] || stop "rollback failed; the transaction rolled back, nothing changed"
    echo "ROLLED BACK in one transaction."; show_state ;;
esac
