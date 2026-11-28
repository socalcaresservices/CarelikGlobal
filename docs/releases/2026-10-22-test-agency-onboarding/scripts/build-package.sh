#!/usr/bin/env bash
# Builds the OPERATOR PACKAGE for the TEST agency onboarding: only files, from a COMMIT (git archive), keeping the repository layout the scripts rely on:
#   docs/releases/2026-10-22-test-agency-onboarding/        this procedure
#   docs/releases/2026-10-21-auth-separation/scripts/common.sh   shared helpers
#   docs/releases/2026-10-19-prd-readiness/release/scripts/{lib.sh,window.sh}   the account check and the temporary window library
#   infra/aws/db/deploy/17_onboard_agency.sql               the one onboarding procedure
# No node_modules, no AWS change. Usage: bash build-package.sh <output dir>      (candidate = HEAD)
set -euo pipefail
OUT="${1:-}"; [[ -n "$OUT" ]] || { echo "usage: bash build-package.sh <output dir>" >&2; exit 2; }
REPO="$(git rev-parse --show-toplevel)"; cd "$REPO"
CAND=$(git rev-parse --verify HEAD^{commit})
STAGE=$(mktemp -d); trap 'rm -rf "$STAGE"' EXIT; mkdir -p "$STAGE/pkg"
git archive "$CAND" docs/releases/2026-10-22-test-agency-onboarding docs/releases/2026-10-21-auth-separation/scripts/common.sh \
  docs/releases/2026-10-19-prd-readiness/release/scripts/lib.sh docs/releases/2026-10-19-prd-readiness/release/scripts/window.sh infra/aws/db/deploy/17_onboard_agency.sql | tar -x -C "$STAGE/pkg"
jq -n --arg c "$CAND" --arg t "$(date -u +%FT%TZ)" '{package:"ogevia-test-agency-onboarding", candidate_commit:$c, built_at:$t, scope:"TEST only; the SQL refuses ogevia_prd"}' > "$STAGE/pkg/BUILD_INFO.json"
(cd "$STAGE/pkg" && find . -type f ! -name MANIFEST.sha256 | LC_ALL=C sort | sed 's|^\./||' | xargs -d '\n' sha256sum > MANIFEST.sha256)
mkdir -p "$OUT"; NAME="ogevia-test-agency-onboarding-${CAND:0:12}.tar.gz"
tar -C "$STAGE" --sort=name --owner=0 --group=0 --numeric-owner --mtime='2026-01-01 00:00:00' -czf "$OUT/$NAME" pkg
(cd "$OUT" && sha256sum "$NAME" > "$NAME.sha256")
echo "built $OUT/$NAME"; cat "$OUT/$NAME.sha256"; echo "candidate $CAND"; echo "files $(wc -l < "$STAGE/pkg/MANIFEST.sha256")"
