#!/usr/bin/env bash
# G3 Part B (read-only, local git only; no AWS): is REL (the merge commit of the full release) the same application the Owner accepted on TEST?
#   cd <clone checked out at REL> && bash <path-to>/G3_PART_B_CHECK.sh <REL-commit-id>
# Keep THIS FILE OUTSIDE the clone, or run it from the checkout only if it is committed in REL (a stray untracked file makes integrated_pins.py report uncommitted changes).
# Revision 3 (2026-12-23, FULL release): the accepted TEST application is e08b25f2 (web published to TEST; API code = fb451567 = the same Handler asset; application files = 291b3748).
# Checks, each PASS/FAIL: REL exists; e08b25f2 is in REL's history; no DEPLOYED path (application, packages, infra lib/bin/db, lockfile, package files; tests excluded) differs between e08b25f2 and REL;
# migrations 0139-0160 are byte-identical to e08b25f2; integrated_pins.py check (when REL is checked out). Exit 0 only if every check passes. Changes nothing.
set -uo pipefail
REL="${1:-}"; [[ "$REL" =~ ^[0-9a-f]{7,40}$ ]] || { echo "STOP: give the merge commit id (7-40 hex)" >&2; exit 2; }
TEST_BUILD=e08b25f237cd0c00f453fad4b1eca530a147b5a4; APP=291b3748; PINS=docs/releases/2026-12-21-service-delivery-utilisation/PROPOSED_INTEGRATED_PINS_291b3748.json
fail=0; OUT="$(mktemp)"
ok()  { echo "PASS  $*"; }
bad() { echo "FAIL  $*"; fail=1; }
git cat-file -e "$REL^{commit}" 2>/dev/null && ok "REL $REL exists" || { echo "STOP: $REL not found in this clone (fetch it first)" >&2; exit 2; }
for c in $TEST_BUILD $APP; do git cat-file -e "$c^{commit}" 2>/dev/null || { echo "STOP: $c not in this clone (full history needed: git fetch --unshallow)" >&2; exit 2; }; done
git merge-base --is-ancestor $TEST_BUILD "$REL" && ok "TEST build ${TEST_BUILD:0:8} is in REL's history" || bad "TEST build ${TEST_BUILD:0:8} is NOT in REL's history (squash or rebase merge?)"
DEPLOYED=(apps packages infra/aws/lib infra/aws/bin infra/aws/db infra/aws/package.json pnpm-lock.yaml package.json pnpm-workspace.yaml ':(glob,exclude)**/*.test.ts' ':(glob,exclude)**/*.test.tsx')
X="$(git diff --name-only $TEST_BUILD "$REL" -- "${DEPLOYED[@]}")"
[[ -z "$X" ]] && ok "no deployed path differs between the TEST build and REL (application, packages, infra lib/bin/db, lockfile)" || { bad "deployed paths differ from the TEST build:"; echo "$X" | sed 's/^/        /'; }
M="$(git diff --name-only $TEST_BUILD "$REL" -- infra/aws/db/pending infra/aws/db/migrations)"
[[ -z "$M" ]] && ok "migrations (including 0139-0160) are byte-identical to the TEST build" || { bad "migration files differ from the TEST build:"; echo "$M" | sed 's/^/        /'; }
if [[ "$(git rev-parse HEAD)" == "$(git rev-parse "$REL^{commit}")" ]]; then
  python3 docs/releases/2026-12-21-service-delivery-utilisation/integrated_pins.py check --pins "$PINS" >"$OUT" 2>&1 && ok "integrated_pins.py check: $(tail -1 "$OUT")" || { bad "integrated_pins.py check:"; tail -5 "$OUT" | sed 's/^/        /'; }
else echo "NOTE  integrated_pins.py not run: check out REL first (git checkout $REL), then re-run this script"; fi
echo
[[ $fail == 0 ]] && echo "G3 PART B: ALL CHECKS PASSED for $REL (record it; no TEST redeploy needed)" || echo "G3 PART B: FAILED: do not proceed; paste this output"
exit $fail
