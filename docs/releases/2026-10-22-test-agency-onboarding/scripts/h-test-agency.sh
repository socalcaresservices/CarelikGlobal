#!/usr/bin/env bash
# H: TEST-environment agency onboarding (operator procedure). TEST ONLY: it is wired to the pilot API stack, the TEST pool and the database ogevia_sv_test, and the SQL
# (infra/aws/db/deploy/17_onboard_agency.sql) refuses ogevia_prd. No production agency is created by anything here.
#   OGEVIA_DEPLOY_APPROVAL=<ref> OGEVIA_TEST_OWNER_EMAIL=<dedicated test owner inbox> bash h-test-agency.sh invite
#       YELLOW: ONE Cognito invitation in the TEST pool (identity function Ogevia-prod-IdentityAdmin). Refuses the production administrator's email and any email that already has a TEST sign-in.
#   OGEVIA_DEPLOY_APPROVAL=<ref> OGEVIA_TEST_OWNER_EMAIL=... OGEVIA_TEST_AGENCY_SLUG=<slug> OGEVIA_TEST_AGENCY_NAME='<name>' [OGEVIA_TEST_AGENCY_TZ=America/Los_Angeles] OGEVIA_EXPECT_HOST_IP=<admin host ip> bash h-test-agency.sh onboard
#       YELLOW: the temporary security-group window (as in the production releases), then the one onboarding SQL against ogevia_sv_test only; proves zero-state and that the existing
#       agencies' records are byte-identical before and after; the rule is removed and verified. Typed phrase OPEN-5432-WINDOW-TEST-ONBOARD-AGENCY.
#   bash h-test-agency.sh verify      READ-ONLY (HTTP): with the new owner's token (and optionally an existing test user's), proves the owner sees only the new agency, the new agency is
#       empty, the owner cannot read the existing agencies, and an existing user cannot read the new agency. Only statuses and counts are printed; tokens are never shown.
#   bash h-test-agency.sh --restore-only   after an interrupted window
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AUTHSEP="${OGEVIA_AUTHSEP_SCRIPTS:-$HERE/../../2026-10-21-auth-separation/scripts}"
source "$AUTHSEP/common.sh"
source "$HERE/test-guard.sh"
PRD_API_STACK="$API_STACK"      # common.sh: the PRODUCTION api stack; window.sh later re-points API_STACK at TEST, this stays for the boundary checks
ARG="${1:-}"
[[ $# -eq 1 && "$ARG" =~ ^(invite|onboard|verify|--restore-only)$ ]] || { echo "usage: bash h-test-agency.sh invite|onboard|verify|--restore-only" >&2; exit 2; }
need aws jq
TEST_POOL="$SHARED_POOL"; TEST_ID_FN=Ogevia-prod-IdentityAdmin; TEST_API_STACK="$PILOT_API_STACK"; TEST_DB=ogevia_sv_test
EMAIL_RE='^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'; SUBRE='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
# the existing TEST agencies (synthetic seeds 02 and 04): the owner of a new agency must see none of them
EXISTING_TEST_ORGS="${OGEVIA_EXISTING_TEST_ORGS:-7e570000-0000-4000-8000-000000000001 5c500000-0000-4000-8000-000000000001}"
CURL="${OGEVIA_CURL:-curl}"
cog() { local j; j=$(A cognito-idp admin-get-user --user-pool-id "$1" --username "$2" --output json 2>/dev/null) || return 1
  jq -r '[(.UserAttributes[] | select(.Name=="sub") | .Value), .UserStatus, (.Enabled|tostring)] | join("|")' <<<"$j"; }
owner_email_checked() {
  EMAIL="${OGEVIA_TEST_OWNER_EMAIL:-}"; [[ "$EMAIL" =~ $EMAIL_RE ]] || stop "set OGEVIA_TEST_OWNER_EMAIL to the dedicated TEST owner's own inbox"
  if [[ -n "${OGEVIA_PRD_ADMIN_EMAIL:-}" && "${EMAIL,,}" == "${OGEVIA_PRD_ADMIN_EMAIL,,}" ]]; then stop "that is the production administrator's email. A test agency needs its OWN dedicated owner identity."; fi
}
# FAIL CLOSED: establish where PRODUCTION is, then prove every TEST target is something else. Any doubt stops the run before anything is changed.
boundary_check() {
  PRD_POOL=$(stack_out "$AUTH_STACK" UserPoolId); PRD_API_URL=$(stack_out "$PRD_API_STACK" ApiUrl)
  [[ "$PRD_POOL" =~ ^us-west-2_[A-Za-z0-9]+$ && "$PRD_POOL" != "$TEST_POOL" ]] || stop "cannot establish the production boundary: the production pool is unreadable or equals the TEST pool. Nothing was changed."
  [[ "$PRD_API_URL" =~ ^https://[a-z0-9]+\.execute-api\.us-west-2\.amazonaws\.com$ ]] || stop "cannot establish the production boundary: the production API address is unreadable. Nothing was changed."
  [[ "$TEST_ID_FN" == Ogevia-prod-* && "$TEST_ID_FN" != *-prd-* && "$TEST_DB" == ogevia_sv_test && "$TEST_API_STACK" == Ogevia-prod-* ]] || stop "internal: the TEST target names are not the TEST slice"
  local pid; pid=$(A lambda get-function-configuration --function-name Ogevia-prd-IdentityAdmin --output json 2>/dev/null | jq -r '.Environment.Variables.COGNITO_USER_POOL_ID // empty')
  [[ "$pid" == "$PRD_POOL" ]] || stop "the production identity function does not act on the production pool ('${pid:-unreadable}'): the pool separation is not in the expected state. Nothing was changed."
  ok "production boundary established: its pool, API and identity function are separate from the TEST ones"
}
# the TEST API's handler Lambda must serve ONLY the TEST database, the TEST environment and the TEST pool
test_handler_check() {
  local fn="$1" cfg db env pool api
  [[ "$fn" == Ogevia-prod-* && "$fn" != *-prd-* ]] || stop "the API handler '$fn' is not a TEST function. Nothing was changed."
  cfg=$(A lambda get-function-configuration --function-name "$fn" --output json 2>/dev/null) || stop "cannot read the TEST handler $fn"
  db=$(jq -r '.Environment.Variables.DB_NAME // empty' <<<"$cfg"); env=$(jq -r '.Environment.Variables.OGEVIA_ENV // empty' <<<"$cfg"); pool=$(jq -r '.Environment.Variables.COGNITO_USER_POOL_ID // empty' <<<"$cfg")
  [[ "$db" == "$TEST_DB" && "$env" == prod && "$pool" == "$TEST_POOL" ]] || stop "the TEST handler serves database '${db:-unset}', environment '${env:-unset}', pool '${pool:-unset}' (expected $TEST_DB / prod / the TEST pool). Nothing was changed."
  ok "the TEST API handler serves $TEST_DB, environment prod and the TEST pool only"
}
# the dedicated test owner must not be anyone with a PRODUCTION sign-in
not_a_production_identity() {
  if cog "$PRD_POOL" "$EMAIL" >/dev/null 2>&1; then stop "that email has a PRODUCTION sign-in. A TEST agency owner must be a different, dedicated identity. Nothing was changed."; fi
  ok "the owner's email has no sign-in in the production pool"
}
need_approval() { [[ "${OGEVIA_DEPLOY_APPROVAL:-}" =~ $APPROVAL_RE ]] || stop "set OGEVIA_DEPLOY_APPROVAL to the owner's approval reference"; }

if [[ "$ARG" == invite ]]; then
  check_account; need_approval; owner_email_checked; boundary_check; not_a_production_identity
  ENV_POOL=$(A lambda get-function-configuration --function-name "$TEST_ID_FN" --output json 2>/dev/null | jq -r '.Environment.Variables.COGNITO_USER_POOL_ID // empty')
  [[ "$ENV_POOL" == "$TEST_POOL" ]] || stop "the TEST identity function acts on '${ENV_POOL:-unknown}', not the TEST pool. Refusing to send an invitation."
  ok "the TEST identity function acts on the TEST pool only"
  say "== PROPOSED (YELLOW): create ONE sign-in for the new test owner in the TEST pool; Cognito sends ONE email with a temporary password to that address. No database change."
  read -r -p "Type INVITE-TEST-OWNER to send it (anything else stops, nothing changed): " ANS || true
  [[ "${ANS:-}" == INVITE-TEST-OWNER ]] || { say "Declined. Nothing was changed."; exit 0; }
  umask 077; OUTF="$AB/test-invite.out"
  A lambda invoke --function-name "$TEST_ID_FN" --payload "$(jq -nc --arg e "$EMAIL" '{action:"invite",email:$e}')" --cli-binary-format raw-in-base64-out "$OUTF" --output json >/dev/null 2>&1 || { rm -f "$OUTF"; stop "the identity function could not be invoked"; }
  RESP=$(jq -c '{ok, existingAccount, error}' "$OUTF" 2>/dev/null); rm -f "$OUTF"
  [[ "$(jq -r '.existingAccount // false' <<<"$RESP")" != true ]] || stop "that email ALREADY has a TEST sign-in. A new agency needs a new, dedicated owner identity: use another email. Nothing further was done."
  [[ "$(jq -r '.ok // false' <<<"$RESP")" == true ]] || stop "the invitation was refused: $(jq -r '.error // "unknown"' <<<"$RESP")"
  C=$(cog "$TEST_POOL" "$EMAIL") || stop "the sign-in cannot be read back from the TEST pool"
  [[ "${C%%|*}" =~ $SUBRE && "${C#*|}" == "FORCE_CHANGE_PASSWORD|true" ]] && ok "the dedicated test owner exists in the TEST pool (status FORCE_CHANGE_PASSWORD)" || stop "the new sign-in is in an unexpected state"
  say "INVITED. The owner opens the email, signs in at the TEST site, sets a password and enrols an authenticator app. THEN run: bash h-test-agency.sh onboard   (before the first sign-in the owner will see no agency)"
  exit 0
fi

if [[ "$ARG" == verify ]]; then
  check_account; boundary_check
  API=$(stack_out "$TEST_API_STACK" ApiUrl); [[ "$API" =~ ^https://[a-z0-9]+\.execute-api\.us-west-2\.amazonaws\.com$ ]] || stop "cannot read the TEST API address"
  [[ "$API" != "$PRD_API_URL" ]] || stop "the TEST API address equals the production API address. Nothing was called."
  VFN=$(A cloudformation list-stack-resources --stack-name "$TEST_API_STACK" --output json 2>/dev/null | jq -r '[.StackResourceSummaries[] | select(.ResourceType=="AWS::Lambda::Function" and (.LogicalResourceId | startswith("Handler")))][0].PhysicalResourceId // empty')
  [[ -n "$VFN" ]] || stop "cannot find the TEST API handler function"; test_handler_check "$VFN"
  OWNER_T="${OGEVIA_NEW_OWNER_TOKEN:-}"; EXIST_T="${OGEVIA_EXISTING_TEST_TOKEN:-}"
  [[ -n "$OWNER_T" ]] || { read -r -s -p "Paste the NEW test owner's access token (not shown): " OWNER_T || true; echo; }
  [[ -n "$EXIST_T" ]] || { read -r -s -p "Paste an EXISTING test agency user's access token (not shown; empty to skip): " EXIST_T || true; echo; }
  [[ -n "$OWNER_T" ]] || stop "the new owner's token is required"
  token_from_pool "$OWNER_T" "$TEST_POOL" || stop "the new owner's token was not issued by the TEST pool (a production or foreign token is never sent anywhere). Nothing was called."
  if [[ -n "$EXIST_T" ]]; then token_from_pool "$EXIST_T" "$TEST_POOL" || stop "the existing user's token was not issued by the TEST pool. Nothing was called."; fi
  body() { local f; f=$(mktemp "$AB/hdr.XXXXXX"); chmod 600 "$f"; printf 'header = "Authorization: Bearer %s"\n' "$2" > "$f"; "$CURL" -s -w '\n%{http_code}' --max-time 30 -K "$f" "$API$1"; rm -f "$f"; }
  # prints "<status> <number of list items>" (a list is any top-level array in the JSON object); never the content
  probe() { local out st js; out=$(body "$1" "$2"); st="${out##*$'\n'}"; js="${out%$'\n'*}"; printf '%s %s' "$st" "$(jq -r '[.. | arrays | length] | add // 0' <<<"$js" 2>/dev/null || echo ?)"; }
  ME=$(body /v1/me "$OWNER_T"); ME_ST="${ME##*$'\n'}"; ME_JS="${ME%$'\n'*}"
  [[ "$ME_ST" == 200 ]] && ok "the new owner signs in (HTTP 200)" || stop "the new owner's token is not accepted (HTTP $ME_ST)"
  NMEM=$(jq -r '.memberships | length' <<<"$ME_JS"); NEWORG=$(jq -r '.memberships[0].organizationId // empty' <<<"$ME_JS"); NROLE=$(jq -r '.memberships[0].role // empty' <<<"$ME_JS")
  [[ "$NMEM" == 1 && "$NROLE" == organization_owner && "$NEWORG" =~ ^[0-9a-f-]{36}$ ]] && ok "the new owner belongs to exactly ONE agency, as its owner" || nope "the new owner's memberships are not exactly one owner membership ($NMEM, role '$NROLE')"
  for ep in clients caregivers visits; do
    r=$(probe "/v1/$ep?organizationId=$NEWORG" "$OWNER_T"); [[ "$r" == "200 0" ]] && ok "new agency /v1/$ep: empty (HTTP 200, 0 items)" || nope "new agency /v1/$ep: '$r' (expected '200 0')"
  done
  for org in $EXISTING_TEST_ORGS; do for ep in clients caregivers visits; do
    r=$(probe "/v1/$ep?organizationId=$org" "$OWNER_T"); case "$r" in "200 0"|"403 "*|"404 "*) ok "new owner -> existing agency ${org:0:8}… /v1/$ep: nothing returned ($r)";; *) nope "new owner -> existing agency ${org:0:8}… /v1/$ep: '$r' (must be empty or refused)";; esac
  done; done
  if [[ -n "$EXIST_T" ]]; then
    for ep in clients caregivers visits; do r=$(probe "/v1/$ep?organizationId=$NEWORG" "$EXIST_T"); case "$r" in "200 0"|"403 "*|"404 "*) ok "existing user -> new agency /v1/$ep: nothing returned ($r)";; *) nope "existing user -> new agency /v1/$ep: '$r' (must be empty or refused)";; esac; done
  else info "no existing-agency token supplied: the 'existing users cannot see the new agency' API check was skipped"; fi
  unset OWNER_T EXIST_T OGEVIA_NEW_OWNER_TOKEN OGEVIA_EXISTING_TEST_TOKEN
  [[ $bad == 0 ]] && say "API ISOLATION CHECKS PASSED." || { say "API ISOLATION CHECKS FAILED."; exit 1; }
  exit 0
fi

# --- onboard / --restore-only: the temporary window, pointed at the TEST slice ---
export OGEVIA_WINDOW_TARGET=test
WIN_RESTORE_CMD="bash h-test-agency.sh --restore-only"
source "$VENDOR/window.sh"
WIN_PHRASE=OPEN-5432-WINDOW-TEST-ONBOARD-AGENCY
# every database call in this script goes through these: psql may only be pointed at ogevia_sv_test (the shared server also holds the production database)
eval "$(declare -f RO | sed '1s/^RO/RO_unchecked/')"; eval "$(declare -f RW | sed '1s/^RW/RW_unchecked/')"
RO() { assert_test_db_args "$@" || { say "STOP: refusing a database call that is not exactly $TEST_DB"; return 97; }; RO_unchecked "$@"; }
RW() { assert_test_db_args "$@" || { say "STOP: refusing a database call that is not exactly $TEST_DB"; return 97; }; RW_unchecked "$@"; }
on_exit() { local rc=$?; win_close; [[ $RC != 0 ]] && exit "$RC"; exit "$rc"; }
trap on_exit EXIT
trap 'say "Interrupted: cleaning up."; exit 130' INT TERM HUP
say "== H TEST agency onboarding: $ARG ($TARGET_LABEL $DB_EXPECT) UTC $(date -u +%FT%TZ)"
check_account
if [[ "$ARG" == --restore-only ]]; then win_restore_only; exit "$RC"; fi
need_approval; owner_email_checked; boundary_check; not_a_production_identity
SQL="${OGEVIA_ONBOARD_SQL:-$HERE/../../../../infra/aws/db/deploy/17_onboard_agency.sql}"; [[ -f "$SQL" ]] || stop "the onboarding SQL was not found ($SQL)"
SLUG="${OGEVIA_TEST_AGENCY_SLUG:-}"; NAME="${OGEVIA_TEST_AGENCY_NAME:-}"; TZN="${OGEVIA_TEST_AGENCY_TZ:-America/Los_Angeles}"
[[ "$SLUG" =~ ^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$ ]] || stop "set OGEVIA_TEST_AGENCY_SLUG (3-40 characters: lowercase letters, digits, hyphens)"
[[ -n "$NAME" ]] || stop "set OGEVIA_TEST_AGENCY_NAME"
[[ ! -f "$WIN_OPEN" ]] || stop "an earlier window is marked OPEN ($WIN_OPEN). Run: bash h-test-agency.sh --restore-only"
C=$(cog "$TEST_POOL" "$EMAIL") || stop "cannot read the new owner's sign-in in the TEST pool (run: bash h-test-agency.sh invite)"
OWNER_SUB="${C%%|*}"; ST="${C#*|}"
[[ "$OWNER_SUB" =~ $SUBRE && "${ST##*|}" == true ]] || stop "the new owner's sign-in is missing or disabled"
FN=$(A cloudformation list-stack-resources --stack-name "$API_STACK" --output json 2>/dev/null | jq -r '[.StackResourceSummaries[] | select(.ResourceType=="AWS::Lambda::Function" and (.LogicalResourceId | startswith("Handler")))][0].PhysicalResourceId // empty')
[[ -n "$FN" ]] || stop "cannot find the TEST API handler function"; test_handler_check "$FN"; printf '%s\n' "$FN" > "$B/handler-function-name.txt"
win_preflight
win_propose "onboard the TEST agency '$SLUG' with its dedicated owner (no clients, caregivers, schedules, visits, authorizations or reservations); prove it is empty and that the existing agencies' records are unchanged"
win_open
# a fingerprint of EVERY other agency's records (excluding the new agency): whole-row hashes of the operational tables
fp_sql() {   # $1 = a validated uuid; psql does not interpolate variables in -c, so the (validated) literal is written into the statement
  [[ "$1" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || stop "internal: not a uuid"
  printf '%s' "$FP_TEMPLATE" | sed "s/@EX@/$1/g"
}
FP_TEMPLATE="select md5(string_agg(t || ':' || n || ':' || h, ',' order by t)) from (
  select 'clients' t, count(*) n, coalesce(md5(string_agg(x::text,'|' order by x::text)),'') h from ogevia.clients x where organization_id <> '@EX@'
  union all select 'caregiver_records', count(*), coalesce(md5(string_agg(x::text,'|' order by x::text)),'') from ogevia.caregiver_records x where organization_id <> '@EX@'
  union all select 'shifts', count(*), coalesce(md5(string_agg(x::text,'|' order by x::text)),'') from ogevia.shifts x where organization_id <> '@EX@'
  union all select 'service_visits', count(*), coalesce(md5(string_agg(x::text,'|' order by x::text)),'') from ogevia.service_visits x where organization_id <> '@EX@'
  union all select 'client_authorizations', count(*), coalesce(md5(string_agg(x::text,'|' order by x::text)),'') from ogevia.client_authorizations x where organization_id <> '@EX@'
  union all select 'authorization_reservations', count(*), coalesce(md5(string_agg(x::text,'|' order by x::text)),'') from ogevia.authorization_reservations x where organization_id <> '@EX@'
  union all select 'audit_events', count(*), coalesce(md5(string_agg(x::text,'|' order by x::text)),'') from ogevia.audit_events x where organization_id <> '@EX@'
  union all select 'organization_memberships', count(*), coalesce(md5(string_agg(x::text,'|' order by x::text)),'') from ogevia.organization_memberships x where organization_id <> '@EX@') s"
NIL=00000000-0000-0000-0000-000000000000
# a re-run: the agency may already exist; the fingerprint is always of EVERY OTHER agency
PRE_ID=$(RO -d "$DB_EXPECT" -At -c "select id from ogevia.organizations where slug = '$SLUG'"); [[ "$PRE_ID" =~ ^[0-9a-f-]{36}$ ]] || PRE_ID="$NIL"
BEFORE_FP=$(RO -d "$DB_EXPECT" -c "$(fp_sql "$PRE_ID")") || stop "cannot fingerprint the existing agencies"
BEFORE_N=$(RO -d "$DB_EXPECT" -c "select count(*) from ogevia.organizations") || stop "cannot count the agencies"
say "before: $BEFORE_N agencies; existing-agency fingerprint ${BEFORE_FP:0:12}…"
MIGRATING=1
if OUT=$(RW -d "$DB_EXPECT" -v expected_db="$DB_EXPECT" -v agency_slug="$SLUG" -v agency_name="$NAME" -v agency_timezone="$TZN" -v owner_sub="$OWNER_SUB" -v owner_name="" -v approval_ref="$OGEVIA_DEPLOY_APPROVAL" -f "$SQL" 2>&1); then
  MIGRATING=0; printf '%s\n' "$OUT" | grep -v -e "$OWNER_SUB" | tee -a "$LOG" | sed 's/^/   /'
else
  MIGRATING=0; say "REFUSED OR FAILED (rolled back; nothing changed): $(printf '%s' "$OUT" | grep -v -e "$OWNER_SUB" | grep -i -m1 -e 'ERROR' -e 'Refusing' | sed 's/^ERROR: *//')"; RC=1
fi
NEWORG=$(RO -d "$DB_EXPECT" -At -c "select id from ogevia.organizations where slug = '$SLUG'")
if [[ "$NEWORG" =~ ^[0-9a-f-]{36}$ ]]; then
  AFTER_FP=$(RO -d "$DB_EXPECT" -c "$(fp_sql "$NEWORG")") || stop "cannot fingerprint the existing agencies"
  [[ "$AFTER_FP" == "$BEFORE_FP" ]] && ok "the existing agencies' records are exactly as before (every row of the operational tables)" || { nope "AN EXISTING AGENCY'S RECORDS CHANGED"; RC=1; }
  ZERO=$(RO -d "$DB_EXPECT" -At -F ' | ' -c "select 'clients=' || (select count(*) from ogevia.clients where organization_id = '$NEWORG') || ' caregivers=' || (select count(*) from ogevia.caregiver_records where organization_id = '$NEWORG') || ' shifts=' || (select count(*) from ogevia.shifts where organization_id = '$NEWORG') || ' visits=' || (select count(*) from ogevia.service_visits where organization_id = '$NEWORG') || ' authorizations=' || (select count(*) from ogevia.client_authorizations where organization_id = '$NEWORG') || ' reservations=' || (select count(*) from ogevia.authorization_reservations where organization_id = '$NEWORG') || ' | onboarding_requirements=' || (select count(*) from ogevia.onboarding_requirements where organization_id = '$NEWORG') || ' owner_memberships=' || (select count(*) from ogevia.organization_memberships where organization_id = '$NEWORG' and role = 'organization_owner' and status = 'active')")
  say "zero-state: $ZERO"
  [[ "$ZERO" == "clients=0 caregivers=0 shifts=0 visits=0 authorizations=0 reservations=0 | onboarding_requirements=5 owner_memberships=1" ]] && ok "the new agency is empty (the five default checklist rows are expected)" || { nope "THE NEW AGENCY IS NOT IN THE EXPECTED ZERO STATE"; RC=1; }
  say "agency id (for the API checks): $NEWORG"
else
  say "no agency '$SLUG' exists after the run"
fi
win_close
say "SECURITY GROUP: $([[ -f "$WIN_OPEN" ]] && echo 'NOT RESTORED, see the instructions above' || echo 'restored and verified identical to the original')"
[[ "${RC:-0}" == 0 ]] && say "ONBOARDING DONE. Next: the owner signs in at the TEST site; then: bash h-test-agency.sh verify"
exit "${RC:-0}"
