#!/usr/bin/env bash
# PRODUCTION DATA CHANGE, NOT RUN ANYWHERE. Holds (or restores) the existing email backlog so the production email function never sends or fails it. Part of the production email stage
# (docs/releases/2026-12-01-production-readiness/PRODUCTION_EMAIL_STAGE.md). Owner GO reference required; manual snapshot < 24 h required; you TYPE the confirmation word.
#   OGEVIA_DEPLOY_APPROVAL=<GO reference> OGEVIA_PRD_SNAPSHOT=<manual snapshot id> bash PRD_EMAIL_HOLD.sh hold      (type HOLD-PRODUCTION-EMAIL-BACKLOG)
#   OGEVIA_DEPLOY_APPROVAL=<GO reference> OGEVIA_PRD_SNAPSHOT=<manual snapshot id> bash PRD_EMAIL_HOLD.sh restore   (type RESTORE-PRODUCTION-EMAIL-BACKLOG; only held rows go back to queued)
# Same mechanics as PRD_READONLY_SQL.sh: temporarily attach the application security group to the admin host, tunnel, run the ONE reviewed SQL file, ALWAYS restore the admin host to its one group.
set -euo pipefail
set +x +H
umask 077
export AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER='' AWS_CLI_AUTO_PROMPT=off
A() { aws --cli-connect-timeout 5 --cli-read-timeout 60 "$@"; }
stop() { echo "STOP: $*" >&2; exit 1; }
[[ "$(A sts get-caller-identity --query Account --output text)" == 300094796789 ]] || stop 'wrong account'
HOST=ogevia-prod-postgres.c50cageec7mv.us-west-2.rds.amazonaws.com
IID=i-0ce8db2d7e5839dd5; ADMIN=sg-00e01e2ca80442c1f; APP=sg-064ffce3bcbe8eb3b
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ACT="${1:-}"; case "$ACT" in hold) SQLFILE="$HERE/PRD_EMAIL_HOLD.sql"; WORD=HOLD-PRODUCTION-EMAIL-BACKLOG;; restore) SQLFILE="$HERE/PRD_EMAIL_RESTORE.sql"; WORD=RESTORE-PRODUCTION-EMAIL-BACKLOG;; *) echo "usage: PRD_EMAIL_HOLD.sh hold | restore" >&2; exit 2;; esac
[[ -f "$SQLFILE" ]] || { echo "STOP: missing $SQLFILE" >&2; exit 2; }
: "${OGEVIA_DEPLOY_APPROVAL:?set OGEVIA_DEPLOY_APPROVAL to the owner GO reference}" "${OGEVIA_PRD_SNAPSHOT:?set OGEVIA_PRD_SNAPSHOT to a manual snapshot of ogevia-prod-postgres}"
[[ "$OGEVIA_DEPLOY_APPROVAL" =~ ^[A-Za-z0-9._-]{6,64}$ ]] || stop "OGEVIA_DEPLOY_APPROVAL must be 6 to 64 characters of A-Za-z0-9._-"
[[ "$OGEVIA_PRD_SNAPSHOT" =~ ^[A-Za-z][A-Za-z0-9-]{0,254}$ && "$OGEVIA_PRD_SNAPSHOT" != rds:* ]] || stop "use a MANUAL snapshot id"
SNAP="$(A rds describe-db-snapshots --db-snapshot-identifier "$OGEVIA_PRD_SNAPSHOT" --query 'DBSnapshots[0].{status:Status,instance:DBInstanceIdentifier,created:SnapshotCreateTime,type:SnapshotType}' --output json)"
[[ "$(jq -r .instance <<<"$SNAP")" == ogevia-prod-postgres && "$(jq -r .type <<<"$SNAP")" == manual && "$(jq -r .status <<<"$SNAP")" == available ]] || stop "not an available manual snapshot of ogevia-prod-postgres"
AGE=$(( $(date +%s) - $(date -d "$(jq -r .created <<<"$SNAP")" +%s 2>/dev/null || echo 0) )); [[ "$AGE" -ge -300 && "$AGE" -le 86400 ]] || stop "snapshot older than 24 hours"
WORK="$(mktemp -d /tmp/ogevia-prd-sql.XXXXXX)"
ATTACHED=0; TUNNEL=''
cleanup() {
  rc=$?; trap - EXIT; unset PGPASSWORD MASTER
  if [[ -n "$TUNNEL" ]]; then pkill -P "$TUNNEL" 2>/dev/null || true; kill "$TUNNEL" 2>/dev/null || true; wait "$TUNNEL" 2>/dev/null || true; fi
  if [[ "$ATTACHED" == 1 ]]; then
    groups=$(A ec2 describe-instances --instance-ids "$IID" --query 'Reservations[0].Instances[0].SecurityGroups[].GroupId' --output text | tr '\t' '\n' | sort | xargs) || groups=''
    both=$(printf '%s\n%s\n' "$ADMIN" "$APP" | sort | xargs)
    if [[ "$groups" == "$ADMIN" ]]; then echo 'ADMIN HOST RESTORED';
    elif [[ "$groups" == "$both" ]] && A ec2 modify-instance-attribute --instance-id "$IID" --groups "$ADMIN" && [[ "$(A ec2 describe-instances --instance-ids "$IID" --query 'Reservations[0].Instances[0].SecurityGroups[].GroupId' --output text)" == "$ADMIN" ]]; then echo 'ADMIN HOST RESTORED';
    else echo "RESTORE FAILED: restore $ADMIN only on $IID"; rc=1; fi
  fi
  rm -rf "$WORK"
  [[ "$rc" == 0 ]] || echo "STOPPED. If it says RESTORE FAILED, run: aws ec2 modify-instance-attribute --instance-id $IID --groups $ADMIN"
  exit "$rc"
}
trap cleanup EXIT; trap 'exit 130' INT; trap 'exit 143' TERM
echo; echo "PRODUCTION DATA CHANGE ($ACT, owner GO $OGEVIA_DEPLOY_APPROVAL): this WRITES to ogevia_prd in ONE transaction (see $(basename "$SQLFILE")); counts only are printed. Temporarily attach the application security group to the admin host $IID, open a tunnel to ogevia-prod-postgres, run ONLY the reviewed SQL file named above, then restore the admin host to $ADMIN."
printf 'Type exactly  %s  to continue: ' "$WORD" > /dev/tty; read -r got < /dev/tty; [[ "$got" == "$WORD" ]] || stop 'confirmation not given'
A rds describe-db-instances --db-instance-identifier ogevia-prod-postgres --query 'DBInstances[0].{host:Endpoint.Address,public:PubliclyAccessible,status:DBInstanceStatus,master:MasterUserSecret.SecretArn}' --output json > "$WORK/rds.json"
jq -e --arg host "$HOST" '.host==$host and .public==false and .status=="available"' "$WORK/rds.json" >/dev/null || stop 'production RDS differs from the reviewed one'
[[ "$(A ec2 describe-instances --instance-ids "$IID" --query 'Reservations[0].Instances[0].SecurityGroups[].GroupId' --output text)" == "$ADMIN" ]] || stop 'admin host groups differ from the expected single group'
curl -fsS --connect-timeout 10 --max-time 60 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem -o "$WORK/ca.pem"
PORT=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
ATTACHED=1; A ec2 modify-instance-attribute --instance-id "$IID" --groups "$ADMIN" "$APP"
sleep 5
A ssm start-session --target "$IID" --document-name AWS-StartPortForwardingSessionToRemoteHost --parameters "{\"host\":[\"$HOST\"],\"portNumber\":[\"5432\"],\"localPortNumber\":[\"$PORT\"]}" > "$WORK/tunnel.log" 2>&1 &
TUNNEL=$!; UP=0
for _ in $(seq 1 30); do if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then UP=1; break; fi; kill -0 "$TUNNEL" 2>/dev/null || break; sleep 1; done
[[ "$UP" == 1 ]] || stop 'production tunnel did not start'
MASTER=$(A secretsmanager get-secret-value --secret-id "$(jq -er .master "$WORK/rds.json")" --query SecretString --output text)
export PGUSER; PGUSER=$(jq -er .username <<<"$MASTER")
export PGPASSWORD; PGPASSWORD=$(jq -er .password <<<"$MASTER"); unset MASTER
unset PGSERVICE PGSERVICEFILE PGPASSFILE
export PGHOST="$HOST" PGHOSTADDR=127.0.0.1 PGPORT="$PORT" PGSSLMODE=verify-full PGSSLROOTCERT="$WORK/ca.pem" PGCONNECT_TIMEOUT=15 PGDATABASE=ogevia_prd PGOPTIONS='-c search_path=pg_catalog -c statement_timeout=60000'
echo "== pre-flight result (counts and masked values only)"
psql -X -A --no-password -v ON_ERROR_STOP=1 -F ' | ' -f "$SQLFILE"
echo "== done; the admin host is restored by the exit handler"
