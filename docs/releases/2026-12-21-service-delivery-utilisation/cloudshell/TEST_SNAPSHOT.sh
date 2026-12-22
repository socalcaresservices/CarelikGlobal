#!/usr/bin/env bash
# TEST ONLY. Snapshot of the TEST instance ogevia-postgres before 0145-0149.
#   bash TEST_SNAPSHOT.sh verify <snapshot-id>   READ-ONLY: describes the snapshot and checks it.
#   bash TEST_SNAPSHOT.sh create                 ONE write call (rds create-db-snapshot; the snapshot costs storage). Run only after the owner approves the apply window.
# Verified: the id looks like ogevia-test-pre-0145-YYYYMMDDHHMM; status available; belongs to ogevia-postgres (never ogevia-prod-postgres); type manual; encrypted; created within the last 24 hours.
set -uo pipefail
MODE="${1:-}"; export AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER=""
A() { timeout --foreground -k 5 "${OGEVIA_AWS_TIMEOUT:-60}" aws "$@"; }
stop() { echo "STOP: $*"; exit 1; }
[[ "$(A sts get-caller-identity --query Account --output text 2>/dev/null)" == 300094796789 ]] || stop "wrong account or no access"
TEST_ID=ogevia-postgres
if [[ "$MODE" == create ]]; then
  SNAP="ogevia-test-pre-0145-$(date -u +%Y%m%d%H%M)"
  A rds describe-db-instances --db-instance-identifier "$TEST_ID" --query 'DBInstances[0].DBInstanceStatus' --output text | grep -qx available || stop "instance $TEST_ID is not available"
  echo "creating $SNAP of $TEST_ID"
  A rds create-db-snapshot --db-instance-identifier "$TEST_ID" --db-snapshot-identifier "$SNAP" --query 'DBSnapshot.Status' --output text || stop "create-db-snapshot failed"
  timeout --foreground -k 5 2400 aws rds wait db-snapshot-available --db-snapshot-identifier "$SNAP" || stop "the snapshot did not become available"
  echo "created $SNAP"
elif [[ "$MODE" == verify ]]; then SNAP="${2:-}"
else stop "usage: TEST_SNAPSHOT.sh verify <id> | create"; fi
[[ "$SNAP" =~ ^ogevia-test-pre-0145-[0-9]{12}$ ]] || stop "snapshot id '$SNAP' does not match ogevia-test-pre-0145-YYYYMMDDHHMM"
ROW="$(A rds describe-db-snapshots --db-snapshot-identifier "$SNAP" --query 'DBSnapshots[0].[Status,DBInstanceIdentifier,SnapshotType,SnapshotCreateTime,Encrypted]' --output text 2>/dev/null)" || stop "cannot read snapshot $SNAP"
IFS=$'\t' read -r ST INST TYPE CREATED ENC <<<"$ROW"
echo "snapshot $SNAP: status=$ST instance=$INST type=$TYPE created=$CREATED encrypted=$ENC"
[[ "$ST" == available ]] || stop "status is '${ST:-unknown}', not available"
[[ "$INST" == "$TEST_ID" ]] || stop "snapshot belongs to '${INST:-unknown}', not $TEST_ID"
[[ "$TYPE" == manual ]] || stop "type is '${TYPE:-unknown}', not manual"
[[ "$ENC" == True || "$ENC" == true ]] || stop "snapshot is not encrypted"
C="$(date -u -d "${CREATED:-}" +%s 2>/dev/null)" || stop "no readable creation time"
AGE=$(( $(date -u +%s) - C )); (( AGE >= -300 && AGE <= 86400 )) || stop "snapshot is not from the last 24 hours (age ${AGE}s)"
echo "SNAPSHOT VERIFIED: $SNAP (available, manual, $TEST_ID, encrypted, $((AGE/60)) min old). Use: export OGEVIA_TEST_SNAPSHOT=$SNAP"
