# G3 — CloudShell checks: TEST already equals the pilot release

**Goal:** prove the code production will get (`REL`, the merge commit of PR #155) is the same application code TEST was accepted on (web build `e5dba76`), and record the TEST API Handler hash that the production code step (runbook 3.4) must match. No TEST redeploy is needed if the diff is empty.
**Everything below is read-only.** TEST stacks (`Ogevia-prod-*`) are only described/downloaded, nothing is changed, nothing production is touched. Run in AWS CloudShell, account 300094796789, us-west-2, in a fresh folder.

## Already verified by me today (VERIFIED, repo only, before merge)
- `e5dba76` vs PR #155 head `a16b058`: **no difference** in `apps`, `packages`, `infra` outside test files. The only change is 14 added lines in `infra/aws/test/test-parent-portal.test.ts` (a test, not shipped code).
- Still to do after the owner merges: repeat against the real merge commit (Part B).

## Part A — TEST Handler hash (can run now; read-only)
```bash
set -u; [ "$(aws sts get-caller-identity --query Account --output text)" = 300094796789 ] && FN=$(aws cloudformation list-stack-resources --stack-name Ogevia-prod-ServiceVerificationApi --query 'StackResourceSummaries[?ResourceType==`AWS::Lambda::Function` && starts_with(LogicalResourceId,`Handler`)].PhysicalResourceId' --output text) && D=$(mktemp -d) && curl -fsS "$(aws lambda get-function --function-name "$FN" --query Code.Location --output text)" -o "$D/h.zip" && echo "TEST handler index.js sha256: $(unzip -p "$D/h.zip" index.js | sha256sum | cut -d' ' -f1)" && aws lambda get-function-configuration --function-name "$FN" --query '{codeSha256:CodeSha256,lastModified:LastModified,runtime:Runtime}' --output json
```
Expect one `TEST handler index.js sha256: <64 hex>` line plus the three fields. Paste both. I record the hash in the tracker; it becomes `OGEVIA_EXPECT_JS_SHA256` in runbook 3.4.
`STOP`/blank output = wrong account or stack not found: paste it and stop.

## Part B — after the owner merges PR #155 (REL = merge commit)
One script runs all checks (read-only, local git only, no AWS): `docs/releases/2026-11-20-test-plan/toolchain/G3_PART_B_CHECK.sh`. It checks that `REL` exists; `e5dba76` and the pin `f47d3349` are in `REL`'s history; **`REL`'s tree equals the PR #155 head `a16b058d`**; no application/infra/package change and no migration change since the TEST build; and `release_pins.py` prints PINS OK. Exit 0 only if all pass.
**Dry-run today (VERIFIED):** run with the PR head standing in for `REL`, in a clean worktree: all 7 checks PASS, `PINS OK`. After the real merge it only needs the real id.

In a fresh CloudShell folder (replace `PASTE_MERGE_COMMIT`):
```bash
git clone -q https://github.com/socalcaresservices/CarelikGlobal.git ogevia-g3 && git clone -q --depth 1 --branch claude/inspiring-pascal-m27iyc https://github.com/socalcaresservices/CarelikGlobal.git ogevia-g3-tool && cd ogevia-g3 && git fetch -q origin claude/family-portal-test && export REL=PASTE_MERGE_COMMIT && git checkout -q "$REL" && bash ../ogevia-g3-tool/docs/releases/2026-11-20-test-plan/toolchain/G3_PART_B_CHECK.sh "$REL"
```
(The script is run from the second clone on purpose: it is not part of `REL`, and a stray file inside the checkout would make `release_pins.py` report uncommitted changes.)
Expect seven `PASS` lines and `G3 PART B: ALL CHECKS PASSED`. On any `FAIL` or `STOP:`, paste the output and stop.

## Reading the result
| Result | Meaning |
|---|---|
| Part A prints a hash; Part B prints ALL CHECKS PASSED | **G3 closes.** TEST == pilot release; no TEST redeploy. |
| Part B prints a `FAIL` on the application-change line | STOP. The merge brought code TEST never ran. I list the files; owner decides: re-test in TEST or exclude. |
| Part B prints a `FAIL` on the migration line | STOP. Production migration list would differ from what TEST proved. |

Note: the TEST hash proves the *TEST* bundle. Runbook 3.4 compares it against the bundle built for production from `REL`; if they differ the release stops there (by design).
