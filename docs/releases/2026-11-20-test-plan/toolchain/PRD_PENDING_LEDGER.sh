#!/usr/bin/env bash
# PRODUCTION database (ogevia_prd): Release 2, Parent Portal and Release 3 migrations 0113-0169 and the January release 0170-0188 (0186 held), ONE migration per run, each in ONE transaction with its ledger row.
# Counterpart of TEST_PENDING_LEDGER.sh with production guards. NOT YET RUN ANYWHERE. Nothing here is authorised to execute until the owner records the release GO
# (CLAUDE.md section 0; docs/TESTING_AND_RELEASE_PROCESS.md; completed release checklist). Each run opens a temporary production access window (admin host gets the
# application security group, restored on exit), opens a tunnel, and runs ONE mode:
#
#   PRD_PENDING_LEDGER.sh probe    <0113..0188>   read-only: ledger, prerequisites, strict numeric order, target absent
#   PRD_PENDING_LEDGER.sh apply    <migration>    needs OGEVIA_DEPLOY_APPROVAL=<owner GO reference> + OGEVIA_PRD_SNAPSHOT=<manual snapshot id of ogevia-prod-postgres, available, < 24 h>
#                                                 + you TYPE  PRODUCTION-APPLY-<migration>
#   PRD_PENDING_LEDGER.sh verify   <migration>    read-only: ledger row with this checkout's checksum + VERIFY_PENDING.sql all true
#   PRD_PENDING_LEDGER.sh rollback <migration>    needs OGEVIA_DEPLOY_APPROVAL; only the NEWEST applied of 0113-0188; you TYPE  PRODUCTION-ROLLBACK-<migration>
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
MODE="${1:-}"; MIG="${2:-}"
case "$MODE" in probe|apply|verify|rollback) ;; *) stop "usage: probe|apply|verify|rollback <0113..0188>";; esac
case "$MIG" in
  0113) STEM=0113_notifications; NEED="0091 0110 0111";;
  0114) STEM=0114_office_branding; NEED="0113";;
  0115) STEM=0115_import_history_rollback; NEED="0105 0114";;
  0116) STEM=0116_staff_merge_hardening; NEED="0106 0115";;
  0117) STEM=0117_open_shift_sms; NEED="0063 0104 0113";;
  0118) STEM=0118_client_service_location; NEED="0111 0113 0117";;
  0119) STEM=0119_cover_key_legacy_round0; NEED="0117";;
  0120) STEM=0120_alert_opens_exact_shift; NEED="0117 0119";;
  0121) STEM=0121_one_email_one_person; NEED="0113";;
  0122) STEM=0122_unset_cpr_tb_type_not_a_block; NEED="0103";;
  0123) STEM=0123_readiness_override; NEED="0103 0122";;
  0124) STEM=0124_nfc_qr_visit_verification; NEED="0110 0111";;
  0125) STEM=0125_authorization_worklist; NEED="0110 0111";;
  0126) STEM=0126_service_address_history; NEED="0110 0111 0124";;
  0127) STEM=0127_caregiver_signin_admin; NEED="0113";;
  0128) STEM=0128_coverage_readiness; NEED="0113 0117 0119";;
  0129) STEM=0129_signin_change_without_invitation; NEED="0127";;
  0130) STEM=0130_availability_requests_attention; NEED="0113 0117 0120";;
  0131) STEM=0131_series_date_decisions; NEED="0060 0061";;
  0132) STEM=0132_dashboard_hours_by_office; NEED="0110 0111";;
  0133) STEM=0133_shift_length_limit; NEED="0060 0061";;
  0134) STEM=0134_email_bounce_handling; NEED="0113 0117 0128";;
  0135) STEM=0135_family_portal; NEED="0060 0061";;
  0136) STEM=0136_care_alerts_by_role;       NEED="0135";;
  0137) STEM=0137_started_shift_time_edit;   NEED="0060 0061";;
  0138) STEM=0138_care_request_decision;     NEED="0135";;
  0139) STEM=0139_family_request_overlap_and_alert_dedupe; NEED="0135 0136 0138";;
  0140) STEM=0140_family_representatives;    NEED="0124 0135 0136 0138 0139";;
  0141) STEM=0141_family_relationship_and_signing_authority; NEED="0140";;
  0142) STEM=0142_family_visit_signing; NEED="0124 0140 0141";;
  0143) STEM=0143_family_signing_reminders; NEED="0113 0124 0134 0140 0141 0142";;
  0144) STEM=0144_user_language; NEED="0139 0143";;
  0145) STEM=0145_service_delivery_classification; NEED="0089 0124 0139 0140 0141 0142 0143 0144";;
  0146) STEM=0146_same_day_time_change;      NEED="0124 0145";;
  0147) STEM=0147_utilisation_projection;    NEED="0079 0146";;
  0148) STEM=0148_three_ways_in;             NEED="0124 0146 0147";;
  0149) STEM=0149_assigned_clients_next_shift; NEED="0104 0148";;
  0150) STEM=0150_unscheduled_manual_punch;  NEED="0124 0148";;
  0151) STEM=0151_my_pickup_decisions;       NEED="0063";;
  0152) STEM=0152_no_duplicate_shift;        NEED="0026";;
  0153) STEM=0153_service_checks_need_reviewed_approvals; NEED="0040 0042";;
  0154) STEM=0154_concurrent_care_rule;      NEED="0152";;
  0155) STEM=0155_chain_categories_and_rounding_reason; NEED="0154";;
  0156) STEM=0156_appearance_not_for_caregivers; NEED="0155";;
  0157) STEM=0157_parent_portal_office; NEED="0156";;
  0158) STEM=0158_care_offer_notification; NEED="0130";;
  0159) STEM=0159_close_care_request; NEED="0138";;
  0160) STEM=0160_close_request_shift_guard; NEED="0159";;
  0161) STEM=0161_concurrent_care_approvals; NEED="0160";;
  0162) STEM=0162_care_continuity; NEED="0161";;
  0163) STEM=0163_override_framework; NEED="0162";;
  0164) STEM=0164_scheduling_overrides; NEED="0163";;
  0165) STEM=0165_exception_management; NEED="0164";;
  0166) STEM=0166_caregiver_employment_status; NEED="0165";;
  0167) STEM=0167_data_management; NEED="0166";;
  0168) STEM=0168_billing_review_adjustments; NEED="0167";;
  0169) STEM=0169_records_history_archived_by; NEED="0168";;
  # January release (0170-0185, 0187, 0188). 0186 (shift swap) is HELD: not approved for production, so it has no entry here and the order check below steps over it.
  0170) STEM=0170_cpr_tb_background_blocks; NEED="0169";;
  0171) STEM=0171_office_access; NEED="0170";;
  0172) STEM=0172_office_profile; NEED="0171";;
  0173) STEM=0173_one_shift_exception; NEED="0172";;
  0174) STEM=0174_override_rules; NEED="0173";;
  0175) STEM=0175_office_gaps; NEED="0174";;
  0176) STEM=0176_shift_override_save; NEED="0175";;
  0177) STEM=0177_client_one_office; NEED="0176";;
  0178) STEM=0178_caregiver_visit_hours; NEED="0177";;
  0179) STEM=0179_eor_schedule_free; NEED="0178";;
  0180) STEM=0180_cpr_tb_extension_allows_work; NEED="0179";;
  0181) STEM=0181_caregiver_reinstatement; NEED="0180";;
  0182) STEM=0182_my_hire_type; NEED="0181";;
  0183) STEM=0183_assignment_change_requests; NEED="0182";;
  0184) STEM=0184_status_words; NEED="0183";;
  0185) STEM=0185_cover_eligibility; NEED="0184";;
  0187) STEM=0187_preview_shared_caregiver; NEED="0185";;
  0188) STEM=0188_office_scope_once; NEED="0185";;
  0186) stop "0186 (shift swap) is held: it is not approved for production and is not part of this release";;
  *) stop "migration must be one of 0113 to 0188 (0186 is held)";;
esac
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="${REPO:-$(cd "$HERE/../../../.." && pwd)}"
UP="$REPO/infra/aws/db/pending/migrations/$STEM.sql"; DOWN="$REPO/infra/aws/db/pending/rollback/$STEM.down.sql"; VERIFY="$HERE/VERIFY_PENDING.sql"
for f in "$UP" "$DOWN" "$VERIFY"; do [[ -f "$f" ]] || stop "missing file: $f"; done
UP_SHA="$(sha256sum -- "$UP" | cut -d' ' -f1)"; LOCK=$((4317200 + 10#${MIG:2}))
echo "checkout: $(git -C "$REPO" rev-parse HEAD 2>/dev/null || echo unknown)  migration: $STEM  sha256: $UP_SHA"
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
# The prompt. Two things learned on the January release night (01/01/2027):
# 1. When this tool's output is piped (a wrapper keeps a log with tee), a prompt written straight to the terminal overtook the lines printed before it, and the Owner
#    mistyped three words. So when stdout is a pipe the prompt goes down the same pipe, in order; otherwise it goes to the terminal as before.
# 2. ONE word for a reviewed batch (Owner's request): OGEVIA_BATCH_CONFIRMED=PRODUCTION-APPLY-<first>-TO-<last> stands in for the per-migration word, for APPLY only and
#    only for a migration inside that range. It is set by a wrapper after the Owner TYPES that word once. Nothing else changes: each migration still runs in its own
#    transaction, is verified after, and the run stops at the first one that fails. Rollback and read-only modes always ask per migration.
typed() {
  local got
  if [[ "$MODE" == apply && -n "${OGEVIA_BATCH_CONFIRMED:-}" ]]; then
    [[ "$OGEVIA_BATCH_CONFIRMED" =~ ^PRODUCTION-APPLY-([0-9]{4})-TO-([0-9]{4})$ && ! "$MIG" < "${BASH_REMATCH[1]}" && ! "$MIG" > "${BASH_REMATCH[2]}" ]] || stop "the batch word $OGEVIA_BATCH_CONFIRMED does not cover $MIG"
    echo "confirmed by the batch word $OGEVIA_BATCH_CONFIRMED (typed once by the Owner): $1"; return 0
  fi
  if [[ -p /dev/stdout ]]; then printf 'Type exactly  %s  to continue: ' "$1"; else printf 'Type exactly  %s  to continue: ' "$1" > /dev/tty; fi
  read -r got < /dev/tty; [[ "$got" == "$1" ]] || stop "confirmation not given"
}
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
echo; echo "PRODUCTION ACCESS WINDOW: mode=$MODE migration=$MIG on ogevia_prd. $( [[ $MODE == probe || $MODE == verify ]] && echo 'Read-only.' || echo 'THIS CHANGES THE PRODUCTION DATABASE (one transaction).')"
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
LEDGER="$(Q 'select count(*)||'"'"'/'"'"'||max(version) from ogevia_meta.schema_migrations')"
HAS_ROW="$(Q "select count(*) from ogevia_meta.schema_migrations where version = '$MIG'")"
MISSING=""; for v in $NEED; do n="$(Q "select count(*) from ogevia_meta.schema_migrations where version = '$v'")"; [[ "$n" == 1 ]] || MISSING="$MISSING $v"; done
HELD=" 0186 "   # held migrations are stepped over by the order check: they are not part of any approved production release
GAPS=""; for n in $(seq 113 $((10#${MIG:2} - 1))); do v="0$n"; [[ "$HELD" == *" $v "* ]] && continue; c="$(Q "select count(*) from ogevia_meta.schema_migrations where version = '$v'")"; [[ "$c" == 1 ]] || GAPS="$GAPS $v"; done
NEWER="$(Q "select count(*) from ogevia_meta.schema_migrations where version > '$MIG'")"
echo "database: ogevia_prd   ledger (rows/last): $LEDGER   $MIG rows: $HAS_ROW   prerequisites missing:${MISSING:- none}   lower migrations missing:${GAPS:- none}   newer applied: $NEWER"
verify_sql() { local out rows bad; out="$(psql -X -At --no-password -F '|' -v ON_ERROR_STOP=1 -v mig="$MIG" -v expect="$1" -f "$VERIFY" 2>&1)" || { echo "$out" | sed -E 's#postgres://[^ ]*#postgres://<redacted>#g'; return 1; }
  rows="$(echo "$out" | grep -c '|' || true)"; bad="$(echo "$out" | grep -c '|f|' || true)"; echo "VERIFY_PENDING $MIG ($1): $rows checks, $bad failing"; [[ "$rows" -ge 2 && "$bad" -eq 0 ]]; }
case "$MODE" in
  probe)
    [[ -z "$MISSING" ]] || stop "prerequisites not recorded:$MISSING"; [[ -z "$GAPS" ]] || stop "lower migrations not applied yet:$GAPS (apply in numeric order)"
    [[ "$HAS_ROW" == 0 ]] || stop "$MIG is already recorded"; verify_sql absent || stop "$MIG objects already exist or the check failed"
    echo "PROBE OK: $MIG can be applied next. Nothing was changed." ;;
  apply)
    [[ -z "$MISSING" && -z "$GAPS" && "$HAS_ROW" == 0 && "$NEWER" == 0 ]] || stop "order/prerequisite check failed; run probe"
    verify_sql absent || stop "pre-check failed"
    # Production-only difference (found 2026-12-02): ogevia.action_issue_rows was created by hand under the admin login, so ogevia_owner cannot rename/replace it ("must be owner of function").
    # With OGEVIA_ALIGN_OWNER=action_issue_rows (an explicit owner decision) migration 0123 first hands that ONE function to ogevia_owner, INSIDE the same transaction: if 0123 fails, the ownership change rolls back with it.
    PRE=()
    if [[ "$MIG" == 0123 && "${OGEVIA_ALIGN_OWNER:-}" == action_issue_rows ]]; then
      echo "OWNER ALIGNMENT (explicit owner decision): ogevia.action_issue_rows(...) -> owner ogevia_owner, in the same transaction as 0123"
      PRE=(-c "do \$\$ begin if (select p.proowner::regrole::text from pg_proc p where p.oid = 'ogevia.action_issue_rows(uuid,boolean,boolean,boolean,boolean,boolean,integer)'::regprocedure) <> 'ogevia_owner' then alter function ogevia.action_issue_rows(uuid,boolean,boolean,boolean,boolean,boolean,integer) owner to ogevia_owner; raise notice 'ownership of ogevia.action_issue_rows aligned to ogevia_owner'; end if; end \$\$")
    fi
    # Production-only difference (found 2026-12-24, migration 0145): functions that existed before the release were created under a login other than ogevia_owner, so ogevia_owner cannot replace
    # or drop them ("must be owner of function"). With OGEVIA_ALIGN_OWNER=functions (an explicit owner decision, same pattern as 0123 above) the migration first hands ONLY the functions
    # it replaces or drops (the list below, from the migration files) to ogevia_owner, INSIDE the same transaction: if the migration fails, the ownership change rolls back with it.
    # Each function handed over is printed as a NOTICE (name, previous owner). Without the variable nothing changes.
    case "$MIG" in
      0145) ALIGN_FN="ogevia_api.list_missing_scheduled_visits";;
      0146) ALIGN_FN="ogevia.start_service_visit ogevia_api.preview_home_label ogevia_api.record_missing_scheduled_visit ogevia_api.record_punch";;
      0148) ALIGN_FN="ogevia_api.preview_home_label ogevia_api.record_punch ogevia_api.client_qr_checkin";;
      0149) ALIGN_FN="ogevia_api.list_assigned_visit_clients";;
      0153) ALIGN_FN="ogevia_api.set_service_checks";;
      0155) ALIGN_FN="ogevia_api.approve_billing_rounding_adjustment ogevia_api.get_monthly_chain_report";;
      0156) ALIGN_FN="ogevia_api.set_my_appearance";;
      0157) ALIGN_FN="ogevia_api.family_me";;
      0158) ALIGN_FN="ogevia_api.list_user_notifications ogevia_api.send_care_offer";;
      0159|0160) ALIGN_FN="ogevia_api.decide_care_request";;
      0161) ALIGN_FN="ogevia.authorization_month_usage ogevia.hours_breakdown ogevia.rounding_units ogevia.shifts_no_exact_duplicate ogevia.visit_billing_state ogevia_api.get_utilisation_overview ogevia_api.list_monthly_service_summary";;
      0162) ALIGN_FN="ogevia.new_live_visit_readiness_guard ogevia.shifts_no_exact_duplicate ogevia.start_service_visit ogevia_api.list_concurrent_care_attention ogevia_api.record_punch ogevia_api.record_unscheduled_manual_start";;
      0163) ALIGN_FN="ogevia.effective_hour_limit ogevia.readiness_checks ogevia.work_hour_policy ogevia_api.verify_background_check";;
      0164) ALIGN_FN="ogevia.assert_shift_authorization_covered ogevia.check_shift_caregiver ogevia.client_gate_reservation ogevia.client_requirements_commit_guard ogevia.readiness_checks ogevia.shifts_no_exact_duplicate ogevia.shifts_work_hours_guard ogevia_api.assign_care_request ogevia_api.create_shift ogevia_api.reschedule_shift";;
      0165) ALIGN_FN="ogevia_api.flag_overdue_visits ogevia_api.list_visit_exceptions ogevia_api.resolve_visit_exception";;
      0167) ALIGN_FN="ogevia_api.list_shifts ogevia.client_authorizations_guard_update";;
      0168) ALIGN_FN="ogevia_api.void_billing_approval ogevia.billing_approvals_rounding_guard";;
      0169) ALIGN_FN="ogevia_api.list_records_history";;
      # 0170-0188: every function that existed before the migration and that it replaces, renames, drops or re-grants (0171, 0187 and 0188 do so from inside do-blocks, so the
      # lists are derived by applying each migration to a copy and comparing, and kept true by infra/aws/db/test/prd-january-objects.db.test.ts; the apply itself is rehearsed under
      # production-like ownership in prd-january-ownership.db.test.ts). Functions the January migrations themselves created are already owned by ogevia_owner and are skipped below.
      0170) ALIGN_FN="ogevia.assert_legal_ready_for_visit ogevia.can_override ogevia.caregiver_readiness ogevia.compliance_blockers ogevia.compliance_commit_guard ogevia.compliance_evaluate ogevia.readiness_checks ogevia.start_service_visit ogevia.visit_continuity_flag_writer ogevia_api.approve_readiness_override ogevia_api.approve_signin_override ogevia_api.create_assignment ogevia_api.extend_cpr_tb_due_date ogevia_api.get_readiness_status ogevia_api.set_override_delegation ogevia_api.set_worker_requirement_rule ogevia_api.verify_background_check";;
      0171) ALIGN_FN="ogevia.has_permission ogevia_api.approve_caregiver_for_work ogevia_api.assign_shift_caregiver ogevia_api.cancel_shift ogevia_api.clear_caregiver_contact_email ogevia_api.client_closure_impact ogevia_api.close_client_service ogevia_api.create_caregiver ogevia_api.create_client ogevia_api.create_client_authorization ogevia_api.create_shift ogevia_api.create_shift_series ogevia_api.ensure_client_document ogevia_api.get_caregiver_compliance ogevia_api.get_caregiver_email_status ogevia_api.get_caregiver_employment ogevia_api.get_caregiver_experience ogevia_api.get_caregiver_readiness ogevia_api.get_caregiver_signin_summary ogevia_api.get_client_experience_requirements ogevia_api.get_client_issue_history ogevia_api.get_client_readiness ogevia_api.get_client_service_location ogevia_api.get_expected_locations ogevia_api.get_matching_zip ogevia_api.get_my_context ogevia_api.get_onboarding ogevia_api.list_assignment_history ogevia_api.list_caregiver_employment ogevia_api.list_caregiver_service_approvals ogevia_api.list_caregivers ogevia_api.list_caregivers_on_hold ogevia_api.list_client_audit ogevia_api.list_client_authorizations ogevia_api.list_client_directory ogevia_api.list_client_documents ogevia_api.list_client_offices ogevia_api.list_client_service_addresses ogevia_api.list_clients ogevia_api.list_cover_office_audiences ogevia_api.list_coverage_reports ogevia_api.list_cpr_tb_extensions ogevia_api.list_family_access ogevia_api.list_office_branding ogevia_api.list_offices ogevia_api.list_onboarding_overview ogevia_api.list_people_facets ogevia_api.list_service_location_history ogevia_api.list_service_locations ogevia_api.list_shift_coverage ogevia_api.list_shifts ogevia_api.list_staff ogevia_api.notify_cover_shift ogevia_api.open_client_service_hold ogevia_api.record_onboarding_item ogevia_api.record_shift_callout ogevia_api.reschedule_shift ogevia_api.review_caregiver_experience ogevia_api.save_service_location ogevia_api.schedule_makeup_shift ogevia_api.set_caregiver_color ogevia_api.set_caregiver_contact ogevia_api.set_caregiver_employment ogevia_api.set_caregiver_employment_status ogevia_api.set_caregiver_hire_date ogevia_api.set_caregiver_service_counties ogevia_api.set_caregiver_status ogevia_api.set_caregiver_zip ogevia_api.set_client_experience_requirements ogevia_api.set_client_legal_name ogevia_api.set_client_office ogevia_api.set_client_preparation ogevia_api.set_client_service_county ogevia_api.set_client_service_location ogevia_api.set_client_service_zip ogevia_api.set_client_status ogevia_api.set_person_offices ogevia_api.set_shift_location_override ogevia_api.start_onboarding ogevia_api.update_caregiver ogevia_api.update_client";;
      0173) ALIGN_FN="ogevia.compliance_commit_guard ogevia.readiness_checks";;
      0174) ALIGN_FN="ogevia.client_requirements_commit_guard ogevia.override_active ogevia.readiness_checks_before_0173 ogevia.shifts_work_hours_guard ogevia_api.create_assignment ogevia_api.record_operational_override";;
      0175) ALIGN_FN="ogevia.availability_request_notify ogevia.cc_notify ogevia.cover_tell_office ogevia_api.system_coverage_digest_claim";;
      0176) ALIGN_FN="ogevia.readiness_checks ogevia.shifts_end_one_shift_exception";;
      0177) ALIGN_FN="ogevia.unscoped_list_offices ogevia_api.get_utilisation_overview ogevia_api.list_authorization_worklist";;
      0179) ALIGN_FN="ogevia.start_service_visit ogevia.visit_review_reasons ogevia_api.confirm_service_visit";;
      0180) ALIGN_FN="ogevia.caregiver_readiness ogevia.compliance_blockers ogevia.compliance_grace_for ogevia.readiness_checks_before_0173";;
      0184) ALIGN_FN="ogevia.readiness_message";;
      0185) ALIGN_FN="ogevia.cover_in_audience ogevia.cover_notify ogevia.coverage_check";;
      0187) ALIGN_FN="ogevia.caregiver_hour_load ogevia.hour_limit_detail ogevia.readiness_checks_before_0173 ogevia.series_evaluate ogevia_api.match_caregivers";;
      0188) ALIGN_FN="ogevia.scope_caregivers ogevia.scope_clients ogevia.scope_offices ogevia.scope_open_orgs ogevia_api.office_begin_read";;
      *) ALIGN_FN="";;
    esac
    if [[ -n "$ALIGN_FN" && "${OGEVIA_ALIGN_OWNER:-}" == functions ]]; then
      echo "OWNER ALIGNMENT (explicit owner decision): any of $ALIGN_FN not owned by ogevia_owner -> owner ogevia_owner, in the same transaction as $MIG"
      PRE+=(-c "do \$\$ declare r record; begin for r in select p.oid::regprocedure as sig, p.proowner::regrole::text as prev from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname || '.' || p.proname = any (string_to_array('$ALIGN_FN', ' ')) and p.proowner::regrole::text <> 'ogevia_owner' loop raise notice 'ownership of % aligned to ogevia_owner (was %)', r.sig, r.prev; execute format('alter function %s owner to ogevia_owner', r.sig); end loop; end \$\$")
    fi
    # Production-only difference (found 2027-01-01 by PRD_JANUARY_PREFLIGHT.sql): two tables 0171 changes were created by hand under the admin login, so ogevia_owner cannot add
    # its row rules to them ("must be owner of table"). With OGEVIA_ALIGN_TABLE_OWNER=tables (an explicit owner decision, same pattern as the functions above) the migration first
    # hands ONLY the listed tables that ogevia_owner does not own to ogevia_owner, INSIDE the same transaction: if the migration fails, the ownership change rolls back with it.
    # Guard: a table is handed over only if its present owner can act as ogevia_owner (superuser, BYPASSRLS, or a member of ogevia_owner), or owns no function that uses the table.
    # Otherwise the run stops and nothing changes: such a function would lose sight of the table once ogevia_owner owns it. The previous owner is then given every right on the
    # table back (by the new owner), so it can do on the table what it could before. Each table handed over is printed as a NOTICE (name, previous owner).
    case "$MIG" in
      0171) ALIGN_TBL="ogevia.client_qr_cards ogevia.missing_visit_reason_labels";;
      *) ALIGN_TBL="";;
    esac
    # TBL-HANDOVER-SQL-BEGIN
    TBL_HANDOVER_SQL='do $t$ declare r record; f text; begin
  for r in select c.oid::regclass::text as tbl, c.relname, c.relowner, c.relowner::regrole::text as prev,
                  (o.rolsuper or o.rolbypassrls or pg_has_role(c.relowner, $r$ogevia_owner$r$, $r$USAGE$r$)) as acts_as_owner
             from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_roles o on o.oid = c.relowner
            where c.relkind = $r$r$r$ and n.nspname || $r$.$r$ || c.relname = any (string_to_array($r$__TABLES__$r$, $r$ $r$)) and c.relowner <> $r$ogevia_owner$r$::regrole order by 1 loop
    if not r.acts_as_owner then
      select string_agg(p.oid::regprocedure::text, $r$, $r$ order by 1) into f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ($r$ogevia$r$, $r$ogevia_api$r$) and p.proowner = r.relowner and p.prosrc ~ ($r$\m$r$ || r.relname || $r$\M$r$);
      if f is not null then raise exception $r$table % is NOT handed over: its owner % cannot act as ogevia_owner and owns functions that use the table (%). Nothing was changed.$r$, r.tbl, r.prev, f; end if;
    end if;
    execute format($r$alter table %s owner to ogevia_owner$r$, r.tbl);
    perform set_config($r$ogevia.handed_tables$r$, concat_ws($r$ $r$, nullif(current_setting($r$ogevia.handed_tables$r$, true), $r$$r$), r.tbl || $r$=$r$ || r.prev), true);
    raise notice $r$ownership of table % aligned to ogevia_owner (was %)$r$, r.tbl, r.prev;
  end loop; end $t$'
    # TBL-HANDOVER-SQL-END
    # TBL-GRANT-SQL-BEGIN
    TBL_GRANT_SQL='do $t$ declare e text; begin
  foreach e in array string_to_array(coalesce(current_setting($r$ogevia.handed_tables$r$, true), $r$$r$), $r$ $r$) loop
    if e = $r$$r$ then continue; end if;
    execute format($r$grant all on table %s to %I$r$, split_part(e, $r$=$r$, 1), split_part(e, $r$=$r$, 2));
    raise notice $r$previous owner % keeps every right on table %$r$, split_part(e, $r$=$r$, 2), split_part(e, $r$=$r$, 1);
  end loop; end $t$'
    # TBL-GRANT-SQL-END
    POSTROLE=()
    if [[ -n "$ALIGN_TBL" && "${OGEVIA_ALIGN_TABLE_OWNER:-}" == tables ]]; then
      echo "TABLE OWNER ALIGNMENT (explicit owner decision): any of $ALIGN_TBL not owned by ogevia_owner -> owner ogevia_owner, in the same transaction as $MIG; the previous owner keeps every right on the table"
      PRE+=(-c "${TBL_HANDOVER_SQL//__TABLES__/$ALIGN_TBL}"); POSTROLE=(-c "$TBL_GRANT_SQL")
    fi
    set +e
    psql -X --no-password -v ON_ERROR_STOP=1 -1 \
      -c "select pg_advisory_xact_lock($LOCK)" \
      -c "do \$\$ begin if exists (select 1 from ogevia_meta.schema_migrations where version = '$MIG') then raise exception 'Migration already recorded; do not reapply'; end if; end \$\$" \
      ${PRE[@]+"${PRE[@]}"} \
      -c "set local role ogevia_owner" ${POSTROLE[@]+"${POSTROLE[@]}"} -f "$UP" -c "reset role" \
      -c "insert into ogevia_meta.schema_migrations(version,name,checksum) values ('$MIG','$STEM.sql','$UP_SHA')" 2>&1 | sed -E 's#postgres://[^ ]*#postgres://<redacted>#g'
    rc=${PIPESTATUS[0]}; set -e
    [[ "$rc" == 0 ]] || stop "apply failed; the transaction rolled back, nothing changed"
    echo "APPLIED $MIG with its ledger row, in one transaction. Approval: $OGEVIA_DEPLOY_APPROVAL. $SNAPINFO"
    verify_sql present && echo "VERIFIED $MIG after apply." || echo "!!! POST-STATE CHECK FAILED: do not continue; report this output." ;;
  verify)
    ROW="$(Q "select count(*) from ogevia_meta.schema_migrations where version = '$MIG' and name = '$STEM.sql' and checksum = '$UP_SHA'")"
    [[ "$ROW" == 1 ]] || { echo "!!! the $MIG ledger row is missing or its checksum differs from this checkout's file"; exit 1; }
    verify_sql present || { echo "!!! POST-STATE DOES NOT MATCH"; exit 1; }; echo "VERIFIED $MIG." ;;
  rollback)
    [[ "$NEWER" == 0 ]] || stop "a newer migration is applied; roll back newest first"
    ROW="$(Q "select count(*) from ogevia_meta.schema_migrations where version = '$MIG' and name = '$STEM.sql' and checksum = '$UP_SHA'")"; [[ "$ROW" == 1 ]] || stop "$MIG not recorded with this checkout's checksum"
    # Optional, 0171 only: OGEVIA_RESTORE_TABLE_OWNER=<role> gives the two tables 0171's apply handed to ogevia_owner back to that role, in the same transaction as the rollback.
    # Not needed for safety (the hand-over guard already proved the previous owner loses nothing); it exists to return to the exact earlier ownership on purpose.
    # TBL-RESTORE-SQL-BEGIN
    TBL_RESTORE_SQL='do $t$ declare r record; begin
  for r in select c.oid::regclass::text as tbl from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where c.relkind = $r$r$r$ and n.nspname || $r$.$r$ || c.relname = any (string_to_array($r$__TABLES__$r$, $r$ $r$)) and c.relowner = $r$ogevia_owner$r$::regrole order by 1 loop
    execute format($r$alter table %s owner to %I$r$, r.tbl, $r$__ROLE__$r$);
    raise notice $r$ownership of table % returned to %$r$, r.tbl, $r$__ROLE__$r$;
  end loop; end $t$'
    # TBL-RESTORE-SQL-END
    RESTORE=()
    if [[ "$MIG" == 0171 && -n "${OGEVIA_RESTORE_TABLE_OWNER:-}" ]]; then
      [[ "$OGEVIA_RESTORE_TABLE_OWNER" =~ ^[a-z_][a-z0-9_]{0,62}$ && "$OGEVIA_RESTORE_TABLE_OWNER" != ogevia_owner ]] || stop "OGEVIA_RESTORE_TABLE_OWNER must be a plain role name other than ogevia_owner"
      R="${TBL_RESTORE_SQL//__TABLES__/ogevia.client_qr_cards ogevia.missing_visit_reason_labels}"; RESTORE=(-c "${R//__ROLE__/$OGEVIA_RESTORE_TABLE_OWNER}")
      echo "TABLE OWNER RESTORE (explicit owner decision): ogevia.client_qr_cards and ogevia.missing_visit_reason_labels -> owner $OGEVIA_RESTORE_TABLE_OWNER, in the same transaction as the rollback"
    fi
    set +e
    psql -X --no-password -v ON_ERROR_STOP=1 -1 -c "select pg_advisory_xact_lock($LOCK)" -c "set local role ogevia_owner" -f "$DOWN" -c "reset role" ${RESTORE[@]+"${RESTORE[@]}"} -c "delete from ogevia_meta.schema_migrations where version = '$MIG'" 2>&1 | sed -E 's#postgres://[^ ]*#postgres://<redacted>#g'
    rc=${PIPESTATUS[0]}; set -e; [[ "$rc" == 0 ]] || stop "rollback failed; the transaction rolled back, nothing changed"
    echo "ROLLED BACK $MIG and removed its ledger row, in one transaction." ;;
esac
