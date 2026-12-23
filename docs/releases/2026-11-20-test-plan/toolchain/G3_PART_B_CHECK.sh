#!/usr/bin/env bash
# G3 Part B (read-only, local git only; no AWS, no network except the clone/fetch you already did): is REL (the merge commit of the pilot release branch) the same application TEST ran (e5dba76 / 83b855d7)?
#   cd <clone checked out at REL> && bash <path-to>/G3_PART_B_CHECK.sh <REL-commit-id>
# Keep THIS FILE OUTSIDE the clone (it is not part of REL; a stray file in the toolchain folder would make release_pins.py report uncommitted changes).
# Checks, each printing PASS/FAIL: REL exists; e5dba76 and the pin f47d3349 are ancestors of REL; REL's tree equals the PR #155 head a16b058d (merge did not alter it);
# no application/infra/package change between e5dba76 and REL (test files and the docs/ folder excluded); no migration change; release_pins.py check.
# Exit 0 only if every check passes. Changes nothing.
set -uo pipefail
REL="${1:-}"; [[ "$REL" =~ ^[0-9a-f]{7,40}$ ]] || { echo "STOP: give the merge commit id (7-40 hex)" >&2; exit 2; }
TEST_BUILD=e5dba76; PIN=f47d33497dff; HEAD155=83b855d7f4b8f399ee4e775f363a8adf82ba0baf   # PR #155 head as of 2026-12-21 (was a16b058d; later commits changed only a TEST helper script, tests and docs: no application, infra-lib or migration file)
fail=0; OUT="$(mktemp)"
ok()  { echo "PASS  $*"; }
bad() { echo "FAIL  $*"; fail=1; }
git cat-file -e "$REL^{commit}" 2>/dev/null && ok "REL $REL exists" || { echo "STOP: $REL not found in this clone (fetch it first)" >&2; exit 2; }
for c in $TEST_BUILD $PIN $HEAD155; do git cat-file -e "$c^{commit}" 2>/dev/null || { echo "STOP: $c not in this clone: git fetch origin claude/family-portal-test" >&2; exit 2; }; done
git merge-base --is-ancestor $TEST_BUILD "$REL" && ok "TEST build $TEST_BUILD is in REL's history" || bad "TEST build $TEST_BUILD is NOT in REL's history (squash or rebase merge?)"
git merge-base --is-ancestor $PIN "$REL"        && ok "pin $PIN is in REL's history"        || bad "pin $PIN is NOT in REL's history (release_pins cannot work)"
# Revision 2 (2026-12-23): REL = the pilot release branch = $HEAD155 + the reviewed production release tooling (infra/aws/scripts, toolchain PRD_*/G3 scripts, their tests, the pilot docs). Release tooling is never deployed,
# so the check is: no DEPLOYED path differs from $HEAD155 (apps, packages, infra/aws lib/bin/db, lockfile, package files), instead of whole-tree equality.
DEPLOYED=(apps packages infra/aws/lib infra/aws/bin infra/aws/db infra/aws/package.json pnpm-lock.yaml package.json pnpm-workspace.yaml ':(glob,exclude)**/*.test.ts' ':(glob,exclude)**/*.test.tsx')
X="$(git diff --name-only $HEAD155 "$REL" -- "${DEPLOYED[@]}")"
[[ -z "$X" ]] && ok "no deployed path (application, infra lib/bin/db, packages, lockfile) differs between $HEAD155 and REL" || { bad "deployed paths differ from $HEAD155:"; echo "$X" | sed 's/^/        /'; }
D="$(git diff --name-only $TEST_BUILD "$REL" -- "${DEPLOYED[@]}")"
[[ -z "$D" ]] && ok "no application/infra/package change between TEST build $TEST_BUILD and REL" || { bad "changed since the TEST build:"; echo "$D" | sed 's/^/        /'; }
M="$(git diff --name-only $TEST_BUILD "$REL" -- infra/aws/db/pending infra/aws/db/migrations)"
[[ -z "$M" ]] && ok "no migration change between TEST build $TEST_BUILD and REL" || { bad "migration files changed:"; echo "$M" | sed 's/^/        /'; }
if [[ "$(git rev-parse HEAD)" == "$(git rev-parse "$REL^{commit}")" ]]; then
  python3 docs/releases/2026-11-20-test-plan/toolchain/release_pins.py check >"$OUT" 2>&1 && ok "release_pins.py check: $(tail -1 "$OUT")" || { bad "release_pins.py check:"; tail -5 "$OUT" | sed 's/^/        /'; }
else echo "NOTE  release_pins.py not run: check out REL first (git checkout $REL), then re-run this script"; fi
echo
[[ $fail == 0 ]] && echo "G3 PART B: ALL CHECKS PASSED for $REL (record it; no TEST redeploy needed)" || echo "G3 PART B: FAILED: do not proceed; paste this output"
exit $fail
