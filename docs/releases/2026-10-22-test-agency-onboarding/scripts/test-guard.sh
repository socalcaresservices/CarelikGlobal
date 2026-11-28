#!/usr/bin/env bash
# Fail-closed guards for the TEST agency onboarding. Sourced by h-test-agency.sh (and by its tests); defines functions only, runs nothing.
TEST_ONLY_DB=ogevia_sv_test

# 0 only if the psql arguments name EXACTLY ogevia_sv_test as the database and nothing that looks like production or a connection string that could name another database.
assert_test_db_args() {
  local a prev="" have=0
  for a in "$@"; do
    case "$a" in *ogevia_prd*|*ogevia-prd*|postgres://*|postgresql://*|*dbname=*|*PGDATABASE*) return 1 ;; esac
    if [[ "$prev" == -d ]]; then [[ "$a" == "$TEST_ONLY_DB" ]] && have=1 || return 1; fi
    prev="$a"
  done
  [[ "$have" == 1 && -z "${PGDATABASE:-}" && -z "${PGSERVICE:-}" ]]
}

# prints one claim of a JWT (the payload is decoded locally; the token itself is never printed). Empty if the token is malformed.
jwt_claim() {
  local p; p=$(printf '%s' "$1" | cut -d. -f2 | tr '_-' '/+'); [[ -n "$p" ]] || return 0
  while (( ${#p} % 4 )); do p="$p="; done
  printf '%s' "$p" | base64 -d 2>/dev/null | jq -r --arg k "$2" '.[$k] // empty' 2>/dev/null
}

# 0 only if the token was issued by the given user pool (issuer and, when present, token_use/client claims are not asserted here: the API does that)
token_from_pool() { [[ "$(jwt_claim "$1" iss)" == "https://cognito-idp.us-west-2.amazonaws.com/$2" ]]; }
