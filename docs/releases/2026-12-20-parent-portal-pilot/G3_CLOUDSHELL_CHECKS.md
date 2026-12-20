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
Run in a fresh folder; replace `REL` with the merge commit id shown on the PR.
```bash
git clone --filter=blob:none https://github.com/socalcaresservices/CarelikGlobal.git ogevia-g3 && cd ogevia-g3 && git fetch -q origin e5dba76 2>/dev/null; export REL=PASTE_MERGE_COMMIT && git cat-file -t "$REL" && git cat-file -t e5dba76 && echo "--- application diff (expect empty):" && git diff --stat e5dba76 "$REL" -- apps packages infra ':!*.test.*' ':!infra/aws/test' ':!infra/aws/db/pending' && echo "--- end"
```
Expect `commit`, `commit`, then nothing between the two marker lines. Then migrations unchanged:
```bash
git diff --stat e5dba76 "$REL" -- infra/aws/db/pending/migrations && echo "--- end migrations"
```
Expect nothing before `--- end migrations`.
If `e5dba76` cannot be fetched (merge squashed history), tell me; I compare file hashes against `a16b058` instead.

## Reading the result
| Result | Meaning |
|---|---|
| Part A prints a hash; Part B diffs empty | **G3 closes.** TEST == pilot release; no TEST redeploy. |
| Part B shows application files | STOP. The merge brought code TEST never ran. I list the files; owner decides: re-test in TEST or exclude. |
| Part B shows migration changes | STOP. Production migration list would differ from what TEST proved. |

Note: the TEST hash proves the *TEST* bundle. Runbook 3.4 compares it against the bundle built for production from `REL`; if they differ the release stops there (by design).
