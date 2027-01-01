#!/usr/bin/env bash
# TEST database only: Release Train 2 migrations 0113-0150 and the January cleanup 0170-0177, Verify Visit 0178-0179, CPR/TB extension 0180, caregiver reinstatement 0181, caregiver landing 0182, assignment change requests 0183, status words 0184, cover alert eligibility 0185, shift swap 0186 (0145 service delivery, 0146 same-day time change, 0147 utilisation and planned usage, 0148 three ways in, 0149 next scheduled shift are Release 3; 0124 NFC/QR, 0125 Authorization Worklist, 0126 service address history, 0127 caregiver sign-in admin 0128 coverage readiness, 0129 and 0130 availability requests in Needs action, 0131 series date decisions, 0132 Dashboard hours by location, 0133 shift-length limit are Release 2), ONE migration per run, each in ONE transaction with its ledger row.
# Same rules as TEST_0112_LEDGER.sh (owner rule 2026-11-10: never untracked SQL; version, filename and SHA-256 recorded in
# ogevia_meta.schema_migrations in the same transaction; rollback removes the row in the same transaction).
#
#   TEST_PENDING_LEDGER.sh probe    <0113|0114|0115|0116|0117|0118|0119|0120|0121|0122|0123|0124|0125|0126|0127|0128|0129|0130|0131|0132|0133|0134|0135|0136|0137|0138|0139|0140|0141|0142|0143|0144|0145|0146|0147|0148|0149|0150|0151|0152|0153|0154|0155|0156|0157|0158|0159|0160|0161|0162|0163|0164|0165|0166|0167|0168|0169|0170|0171|0172|0173|0174|0175|0176|0177|0178|0179|0180|0181|0182|0183|0184|0185|0186|0187|0188>   read-only: identity, ledger, prerequisites, target absent
#   TEST_PENDING_LEDGER.sh apply    <migration>             needs OGEVIA_DEPLOY_APPROVAL + a backup: OGEVIA_TEST_SNAPSHOT=<fresh RDS snapshot id of ogevia-postgres> or OGEVIA_TEST_BACKUP=<dump> (+ .sha256)
#   TEST_PENDING_LEDGER.sh verify   <migration>             read-only: ledger row with the file's checksum, VERIFY_PENDING.sql all true
#   TEST_PENDING_LEDGER.sh rollback <migration>             needs OGEVIA_DEPLOY_APPROVAL; runs the down script + removes the row atomically
#
# Order: 0113, 0114, 0115, 0116, 0117 (0117 needs 0113 and 0104; 0113 needs 0110, 0111 and 0091; 0115 needs 0105; 0116 needs 0106 - checked from the ledger below).
# Roll back in reverse order. Connection = the operator's own libpq variables (PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE=ogevia_sv_test).
# This script never reads a secret store and never prints a password. A database not named ogevia_sv_test, or containing "prd", is refused.
# Unlike the 0112 script it does not assume an exact ledger row count (the TEST ledger is read and reported, not guessed); it requires the
# prerequisite versions to be recorded and the target to be absent. Run `probe` first and read the ledger line it prints.
set -euo pipefail
set +x +H
umask 077
stop() { echo "STOP: $*" >&2; exit 2; }
MODE="${1:-}"; MIG="${2:-}"
case "$MODE" in probe|apply|verify|rollback) ;; *) stop "usage: probe|apply|verify|rollback <0113|0114|0115|0116|0117|0118|0119|0120|0121|0122|0123|0124|0125|0126|0127|0128|0129|0130|0131|0132|0133|0134|0135|0136|0137|0138|0139|0140|0141|0142|0143|0144|0145|0146|0147|0148|0149|0150|0151|0152|0153|0154|0155|0156|0157|0158|0159|0160|0161|0162|0163|0164|0165|0166|0167|0168|0169|0170|0171|0172|0173|0174|0175|0176|0177|0178|0179|0180|0181|0182|0183|0184|0185|0186|0187|0188>";; esac
case "$MIG" in
  0113) STEM=0113_notifications;               NEED="0091 0110 0111";;
  0114) STEM=0114_office_branding;             NEED="0113";;
  0115) STEM=0115_import_history_rollback;     NEED="0105 0114";;
  0116) STEM=0116_staff_merge_hardening;       NEED="0106 0115";;
  0117) STEM=0117_open_shift_sms;              NEED="0063 0104 0113";;
  0118) STEM=0118_client_service_location;     NEED="0111 0113 0117";;
  0119) STEM=0119_cover_key_legacy_round0;     NEED="0117";;
  0120) STEM=0120_alert_opens_exact_shift;     NEED="0117 0119";;
  0121) STEM=0121_one_email_one_person;        NEED="0113";;
  0122) STEM=0122_unset_cpr_tb_type_not_a_block; NEED="0103";;
  0123) STEM=0123_readiness_override;          NEED="0103 0122";;
  0124) STEM=0124_nfc_qr_visit_verification;   NEED="0110 0111";;
  0125) STEM=0125_authorization_worklist;      NEED="0110 0111";;
  0126) STEM=0126_service_address_history;     NEED="0110 0111 0124";;
  0127) STEM=0127_caregiver_signin_admin;      NEED="0113";;
  0128) STEM=0128_coverage_readiness;          NEED="0113 0117 0119";;
  0129) STEM=0129_signin_change_without_invitation; NEED="0127";;
  0130) STEM=0130_availability_requests_attention; NEED="0113 0117 0120";;
  0131) STEM=0131_series_date_decisions;       NEED="0060 0061";;
  0132) STEM=0132_dashboard_hours_by_office;   NEED="0110 0111";;
  0133) STEM=0133_shift_length_limit;          NEED="0060 0061";;
  0134) STEM=0134_email_bounce_handling;        NEED="0113 0117 0128";;
  0135) STEM=0135_family_portal;               NEED="0060 0061";;
  0136) STEM=0136_care_alerts_by_role;       NEED="0135";;
  0137) STEM=0137_started_shift_time_edit;   NEED="0060 0061";;
  0138) STEM=0138_care_request_decision;     NEED="0135";;
  0139) STEM=0139_family_request_overlap_and_alert_dedupe; NEED="0135 0136 0138";;
  0140) STEM=0140_family_representatives;    NEED="0124 0135 0136 0138 0139";;
  0141) STEM=0141_family_relationship_and_signing_authority; NEED="0140";;
  0142) STEM=0142_family_visit_signing; NEED="0124 0140 0141";;
  0143) STEM=0143_family_signing_reminders; NEED="0113 0124 0134 0140 0141 0142";;
  0144) STEM=0144_user_language; NEED="0139 0143";;
  # Release 3 (Service delivery, utilisation, three ways in). Functional prerequisites plus the ordering rule; 0145 also needs the whole Parent Portal run (0139-0144) recorded first.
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
  # January cleanup (0170-0177). Apply one at a time, in order; roll back newest first.
  0170) STEM=0170_cpr_tb_background_blocks; NEED="0169";;
  0171) STEM=0171_office_access; NEED="0170";;
  0172) STEM=0172_office_profile; NEED="0171";;
  0173) STEM=0173_one_shift_exception; NEED="0172";;
  0174) STEM=0174_override_rules; NEED="0173";;
  0175) STEM=0175_office_gaps; NEED="0174";;
  0176) STEM=0176_shift_override_save; NEED="0175";;
  0177) STEM=0177_client_one_office; NEED="0176";;
  # Verify Visit hours and schedule-free EOR visits (TEST, Owner 2026-12-31). One at a time, in order; roll back newest first.
  0178) STEM=0178_caregiver_visit_hours; NEED="0177";;
  0179) STEM=0179_eor_schedule_free; NEED="0178";;
  0180) STEM=0180_cpr_tb_extension_allows_work; NEED="0179";;
  0181) STEM=0181_caregiver_reinstatement; NEED="0180";;
  0182) STEM=0182_my_hire_type; NEED="0181";;
  0183) STEM=0183_assignment_change_requests; NEED="0182";;
  0184) STEM=0184_status_words; NEED="0183";;
  0185) STEM=0185_cover_eligibility; NEED="0184";;
  0186) STEM=0186_shift_swap; NEED="0185";;
  0187) STEM=0187_preview_shared_caregiver; NEED="0185";;
  0188) STEM=0188_office_scope_once; NEED="0185";;
  *) stop "migration must be one of 0113 0114 0115 0116 0117 0118 0119 0120 0121 0122 0123 0124 0125 0126 0127 0128 0129 0130 0131 0132 0133 0134 0135 0136 0137 0138 0139 0140 0141 0142 0143 0144 0145 0146 0147 0148 0149 0150 0151 0152 0153 0154 0155 0156 0157 0158 0159 0160 0161 0162 0163 0164 0165 0166 0167 0168 0169 0170 0171 0172 0173 0174 0175 0176 0177 0178 0179 0180 0181 0182 0183 0184 0185 0186 0187 0188";;
esac
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="${REPO:-$(cd "$HERE/../../../.." && pwd)}"
UP="$REPO/infra/aws/db/pending/migrations/$STEM.sql"
DOWN="$REPO/infra/aws/db/pending/rollback/$STEM.down.sql"
VERIFY="$HERE/VERIFY_PENDING.sql"
for f in "$UP" "$DOWN" "$VERIFY"; do [[ -f "$f" ]] || stop "missing file: $f (set REPO to a checkout of the release branch)"; done
UP_SHA="$(sha256sum -- "$UP" | cut -d' ' -f1)"
LOCK=$((4317200 + 10#${MIG:2}))

DB="${PGDATABASE:-}"
[[ "$DB" == ogevia_sv_test ]] || stop "PGDATABASE must be ogevia_sv_test (got '${DB:-unset}')"
[[ "$DB" != *prd* ]] || stop "a production database name is never allowed"
Q() { psql -X -At -v ON_ERROR_STOP=1 -c "$1" 2>&1 | sed -E 's#postgres://[^ ]*#postgres://<redacted>#g'; return "${PIPESTATUS[0]}"; }
CUR="$(Q 'select current_database()')" || stop "cannot connect (check PGHOST, PGPORT, PGUSER, PGPASSWORD in your shell)"
[[ "$CUR" == "$DB" ]] || stop "connected to '$CUR', expected '$DB'"
LEDGER="$(Q 'select count(*)||'"'"'/'"'"'||max(version) from ogevia_meta.schema_migrations')"
HAS_ROW="$(Q "select count(*) from ogevia_meta.schema_migrations where version = '$MIG'")"
MISSING=""
for v in $NEED; do n="$(Q "select count(*) from ogevia_meta.schema_migrations where version = '$v'")"; [[ "$n" == 1 ]] || MISSING="$MISSING $v"; done
echo "database: $CUR   ledger (rows/last): $LEDGER   $MIG rows: $HAS_ROW   prerequisites missing:${MISSING:- none}"

verify_sql() { # expect absent|present
  local out rows bad
  out="$(psql -X -At -F '|' -v ON_ERROR_STOP=1 -v mig="$MIG" -v expect="$1" -f "$VERIFY" 2>&1)" || { echo "$out" | sed -E 's#postgres://[^ ]*#postgres://<redacted>#g'; return 1; }
  rows="$(echo "$out" | grep -c '|' || true)"; bad="$(echo "$out" | grep -c '|f|' || true)"
  echo "VERIFY_PENDING $MIG ($1): $rows checks, $bad failing"
  [[ "$rows" -ge 2 && "$bad" -eq 0 ]]
}
require_approval() { [[ -n "${OGEVIA_DEPLOY_APPROVAL:-}" ]] || stop "no explicit owner approval reference (set OGEVIA_DEPLOY_APPROVAL)"; }

case "$MODE" in
  probe)
    [[ -z "$MISSING" ]] || stop "prerequisite migrations not recorded in the TEST ledger:$MISSING"
    [[ "$HAS_ROW" == 0 ]] || stop "$MIG is already recorded"
    verify_sql absent || stop "$MIG objects already exist or the check failed"
    echo "PROBE OK: prerequisites present, $MIG absent. Nothing was changed."
    ;;
  apply)
    require_approval
    [[ -z "$MISSING" && "$HAS_ROW" == 0 ]] || stop "prerequisites missing or $MIG already recorded; run probe"
    # Backup gate: EITHER an RDS snapshot of the TEST instance (OGEVIA_TEST_SNAPSHOT=<snapshot id>) OR a logical dump (OGEVIA_TEST_BACKUP=<file>).
    SNAP="${OGEVIA_TEST_SNAPSHOT:-}"; BK="${OGEVIA_TEST_BACKUP:-}"
    if [[ -n "$SNAP" ]]; then
      command -v aws >/dev/null && command -v jq >/dev/null || stop "the snapshot check needs the aws CLI and jq"
      [[ "$SNAP" =~ ^[A-Za-z][A-Za-z0-9-]{0,254}$ ]] || stop "the snapshot id looks wrong"
      INFO="$(AWS_PAGER='' aws --region us-west-2 --cli-connect-timeout 5 --cli-read-timeout 30 rds describe-db-snapshots --db-snapshot-identifier "$SNAP" --query 'DBSnapshots[0].{status:Status,instance:DBInstanceIdentifier,created:SnapshotCreateTime,type:SnapshotType}' --output json 2>/dev/null)" || stop "cannot read snapshot $SNAP (wrong id, region or permissions)"
      [[ "$(jq -r .instance <<<"$INFO")" == ogevia-postgres ]] || stop "snapshot $SNAP is not a snapshot of the TEST instance ogevia-postgres"
      [[ "$(jq -r .status <<<"$INFO")" == available ]] || stop "snapshot $SNAP is not available yet (status $(jq -r .status <<<"$INFO")); wait for it to finish"
      CREATED="$(jq -r .created <<<"$INFO")"; AGE=$(( $(date +%s) - $(date -d "$CREATED" +%s 2>/dev/null || echo 0) ))
      [[ "$AGE" -ge -300 && "$AGE" -le 86400 ]] || stop "snapshot $SNAP is older than 24 hours (or has no creation time); take a fresh one for this release"
      echo "backup gate: RDS snapshot $SNAP of ogevia-postgres, available, taken $((AGE/60)) min ago"
    else
      [[ -n "$BK" && -s "$BK" && -f "$BK.sha256" ]] || stop "set OGEVIA_TEST_SNAPSHOT to a fresh available snapshot of ogevia-postgres, or OGEVIA_TEST_BACKUP to a NON-EMPTY dump (with its .sha256)"
      [[ "$(stat -c %s "$BK")" -ge 100000 ]] || stop "the backup is smaller than 100 kB; a real TEST dump is larger. Check that pg_dump finished"
      if command -v pg_restore >/dev/null; then pg_restore --list "$BK" >/dev/null 2>&1 || stop "the backup is not a readable pg_dump custom-format archive"; fi
      (cd "$(dirname "$BK")" && sha256sum --check --status "$(basename "$BK").sha256") || stop "backup checksum does not match"
    fi
    verify_sql absent || stop "pre-check failed"
    set +e
    psql -X -v ON_ERROR_STOP=1 -1 \
      -c "select pg_advisory_xact_lock($LOCK)" \
      -c "do \$\$ begin if exists (select 1 from ogevia_meta.schema_migrations where version = '$MIG') then raise exception 'Migration already recorded; do not reapply'; end if; end \$\$" \
      -c "set local role ogevia_owner" -f "$UP" -c "reset role" \
      -c "insert into ogevia_meta.schema_migrations(version,name,checksum) values ('$MIG','$STEM.sql','$UP_SHA')" 2>&1 | sed -E 's#postgres://[^ ]*#postgres://<redacted>#g'
    rc=${PIPESTATUS[0]}; set -e
    [[ "$rc" == 0 ]] || stop "apply failed; the transaction rolled back, nothing changed"
    echo "APPLIED $MIG with its ledger row, in one transaction. Now run: verify $MIG"
    ;;
  verify)
    ROW="$(Q "select count(*) from ogevia_meta.schema_migrations where version = '$MIG' and name = '$STEM.sql' and checksum = '$UP_SHA'")"
    [[ "$ROW" == 1 ]] || { echo "!!! the $MIG ledger row is missing or its checksum differs from the file in this checkout"; exit 1; }
    verify_sql present || { echo "!!! POST-STATE DOES NOT MATCH"; exit 1; }
    echo "VERIFIED $MIG: recorded with the checksum of this checkout's file, object checks pass."
    ;;
  rollback)
    require_approval
    ROW="$(Q "select count(*) from ogevia_meta.schema_migrations where version = '$MIG' and name = '$STEM.sql' and checksum = '$UP_SHA'")"
    [[ "$ROW" == 1 ]] || stop "$MIG is not recorded as applied with this checkout's checksum"
    set +e
    psql -X -v ON_ERROR_STOP=1 -1 \
      -c "select pg_advisory_xact_lock($LOCK)" \
      -c "set local role ogevia_owner" -f "$DOWN" -c "reset role" \
      -c "delete from ogevia_meta.schema_migrations where version = '$MIG'" 2>&1 | sed -E 's#postgres://[^ ]*#postgres://<redacted>#g'
    rc=${PIPESTATUS[0]}; set -e
    [[ "$rc" == 0 ]] || stop "rollback failed; the transaction rolled back, nothing changed"
    echo "ROLLED BACK $MIG and removed its ledger row, in one transaction. Roll back later migrations first (reverse order)."
    ;;
esac
