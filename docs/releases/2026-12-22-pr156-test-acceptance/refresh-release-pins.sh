#!/usr/bin/env bash
# PREPARED, NOT RUN. Controlled release-pin refresh for the PR #156 TEST release. Local git and files only; no AWS, no database.
# Run ONLY after the owner approves the pin refresh, on the branch claude/inspiring-pascal-m27iyc (never on PR #155), with a clean tree.
#   APP=<40-hex application commit: the LAST commit that changed application files under apps/ or packages/, test files excluded>  bash refresh-release-pins.sh
# What it does: regenerates PINS_0109.json and PINS_0110.json for APP (only `applicationCommit` changes; every hash is recomputed from this checkout),
# and rewrites the PINNED constant in infra/aws/test/release-pins.test.ts. It then runs the pin check and the pin test, and leaves the changes UNCOMMITTED for review.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
[[ "${APP:-}" =~ ^[0-9a-f]{40}$ ]] || { echo "STOP: set APP to the 40-hex application commit" >&2; exit 2; }
[[ "$(git rev-parse --abbrev-ref HEAD)" == "${EXPECT_BRANCH:-claude/inspiring-pascal-m27iyc}" ]] || { echo "STOP: wrong branch (PR #156 only)" >&2; exit 2; }
[[ -z "$(git status --porcelain --untracked-files=no)" ]] || { echo "STOP: tracked files are modified" >&2; exit 2; }
git cat-file -e "$APP^{commit}" || { echo "STOP: $APP is not in this checkout" >&2; exit 2; }
CHANGED=$(git diff --name-only "$APP" HEAD -- apps packages pnpm-lock.yaml infra/aws/lib infra/aws/bin infra/aws/db | grep -v '\.test\.tsx\?$' || true)
[[ -z "$CHANGED" ]] || { echo "STOP: application files changed after $APP:"; echo "$CHANGED"; exit 2; }
TC=docs/releases/2026-11-20-test-plan/toolchain
for r in 0109 0110; do python3 "$TC/release_pins.py" generate --app-commit "$APP" --release "$r" --out "$TC/PINS_$r.json"; done
sed -i -E "s/^const PINNED = \"[0-9a-f]{40}\";/const PINNED = \"$APP\";/" infra/aws/test/release-pins.test.ts
git diff --stat
python3 "$TC/release_pins.py" check --allow-dirty | tail -1
(cd infra/aws && npx vitest run test/release-pins.test.ts 2>&1 | grep -E "Tests |FAIL")
echo "Review 'git diff', then commit the three files (pins JSON x2 + release-pins.test.ts). Do not edit anything else."
