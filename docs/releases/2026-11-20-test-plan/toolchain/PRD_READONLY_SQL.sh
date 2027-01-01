#!/usr/bin/env bash
# PRODUCTION, READ-ONLY database access window: runs ONE reviewed read-only SQL file (default PRD_PREFLIGHT.sql) against ogevia_prd and prints the result. Nothing else.
# Owner authorization (2026-12-01): "approve the production access window to read the ledger". Scope: this read only. No data row, secret value, or client record is printed or saved.
# Same mechanics as the 2026-11-21 production release: temporarily attach the application security group to the admin host, tunnel, read, then ALWAYS restore the admin host to its one group.
#   bash PRD_READONLY_SQL.sh [PRD_PREFLIGHT.sql]     (asks you to type the confirmation word; do not paste it)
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
SQLFILE="$HERE/$(basename "${1:-PRD_PREFLIGHT.sql}")"
# January release (2027-01): four more reviewed read-only files. PRD_G1_OFFICE_GAIN_LOSS.sql and PRD_G10_CLIENT_OFFICES.sql print staff names and Ogevia client codes for the Owner (never a client's name): keep that output private.
case "$(basename "$SQLFILE")" in PRD_PREFLIGHT.sql|PRD_OWNERSHIP_AUDIT.sql|PRD_EMAIL_BACKLOG.sql|PRD_JANUARY_PREFLIGHT.sql|PRD_JANUARY_COUNTS.sql|PRD_G1_OFFICE_GAIN_LOSS.sql|PRD_G10_CLIENT_OFFICES.sql) ;; *) echo "STOP: only the reviewed PRD_PREFLIGHT.sql, PRD_OWNERSHIP_AUDIT.sql, PRD_EMAIL_BACKLOG.sql, PRD_JANUARY_PREFLIGHT.sql, PRD_JANUARY_COUNTS.sql, PRD_G1_OFFICE_GAIN_LOSS.sql or PRD_G10_CLIENT_OFFICES.sql may be run" >&2; exit 2;; esac
[[ -f "$SQLFILE" ]] || { echo "STOP: missing $SQLFILE" >&2; exit 2; }
grep -Eiq "^[[:space:]]*begin read only;" "$SQLFILE" && tail -n 1 "$SQLFILE" | grep -Eiq "^rollback;" || { echo "STOP: the SQL file must run inside begin read only ... rollback" >&2; exit 2; }
if grep -Eiv "^[[:space:]]*--" "$SQLFILE" | grep -Eiq "\\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|copy)\\b"; then echo "STOP: the SQL file contains a write keyword" >&2; exit 2; fi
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
echo; echo "PRODUCTION ACCESS WINDOW (read-only): temporarily attach the application security group to the admin host $IID, open a tunnel to ogevia-prod-postgres, run ONLY the reviewed read-only SQL file in a read-only transaction, then restore the admin host to $ADMIN. No data is changed."
printf 'Type exactly  READ-PRODUCTION-LEDGER  to continue: ' > /dev/tty; read -r got < /dev/tty; [[ "$got" == READ-PRODUCTION-LEDGER ]] || stop 'confirmation not given'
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
case "$(basename "$SQLFILE")" in PRD_G1_OFFICE_GAIN_LOSS.sql|PRD_G10_CLIENT_OFFICES.sql) echo "== result for the Owner (staff names and client codes: keep private, do not paste into tickets, chats or logs)";; *) echo "== pre-flight result (counts and masked values only)";; esac
psql -X -A --no-password -v ON_ERROR_STOP=1 -F ' | ' -f "$SQLFILE"
echo "== done; the admin host is restored by the exit handler"
