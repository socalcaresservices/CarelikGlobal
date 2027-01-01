# Publish steps: caregiver documents and sign-in (web only)

Status: **PREPARED, NOT RUN.** Nothing is on TEST or Production. PR 201. Website files only: no database, API, route or switch change.
Run in AWS CloudShell (Oregon), one tab. Type confirmation words; never paste them. Stop at any FAIL or STOP and send the output.

## Also goes out with this publish (merged to `main` by PR 199, not part of PR 201)
A named shift clean-up button beside Add shift on the Schedule, and updated status words on the Documents page. Web files only.
The local browser screens below were taken before PR 199 was merged in.

## What is already checked (development and local copy, synthetic data)
- `pnpm test`, `typecheck`, `lint`, `build` pass. Database and API suites run in the GitHub `postgres` check: confirm it is green before step 1.
- Local copy (screens in `evidence/`): a caregiver missing both documents uploads and approves CPR and TB on the Documents tab, and each block clears at once
  (the background-check block correctly stays). A name on the Documents list opens that caregiver's tab. No sideways scroll at 390 px.
  A stale sign-in link restarts sign-in. No page errors or failed requests in the final run.
- The local setup applies database updates only up to 0107; the later ones (to 0188, not 0186) were applied by hand for this check.
- Not checked: other roles, a real phone, real Cognito sign-in.

## 1. Publish to TEST
```bash
[ -d /tmp/cg/.git ] || git clone -q https://github.com/socalcaresservices/CarelikGlobal.git /tmp/cg; cd /tmp/cg && git fetch -q origin && git checkout -q origin/claude/inspiring-planck-oz8pmb
```
```bash
export REL=$(git rev-parse HEAD)
```
```bash
REPO=/tmp/cg OGEVIA_RELEASE_COMMIT=$REL WORK=/tmp/webfix OGEVIA_DEPLOY_APPROVAL=OWNER-GO-TEST-DOCS-2027-01 bash docs/releases/2026-11-20-test-plan/toolchain/TEST_WEB_FIX.sh
```
Type `PUBLISH-TEST-WEB`. Expect `TEST WEB PUBLISHED`. Undo: the same line with ` rollback-web` added at the end.

## 2. Check on TEST (https://d2xumch5w0izfg.cloudfront.net, synthetic data)
Sign in; on one caregiver upload and approve CPR and TB; the CPR and TB hold clears; a name on Documents opens that caregiver.

## 3. Merge
On GitHub, mark PR 201 ready and choose **Create a merge commit** (not squash or rebase: the release pin needs the original commits).

## 4. Publish to Production (only after your GO for this change)
```bash
cd /tmp/cg && git fetch -q origin && git checkout -q origin/main && export REL=$(git rev-parse HEAD) WORK=/tmp/prdwork/docs-signin OGEVIA_DEPLOY_APPROVAL=OWNER-GO-PRD-DOCS-2027-01
```
```bash
export P=docs/releases/2027-01-production/PRODUCTION_JANUARY_RELEASE.sh && bash $P setup
```
Expect `PINS OK` and `JANUARY-SETUP-DONE` (the January script is reused for its web step only; run no other step).
```bash
bash $P snapshot
```
Run the `export OGEVIA_PRD_SNAPSHOT=...` line it prints. The web step requires it; the snapshot is stored until you remove it (small storage cost).
```bash
bash $P web
```
Type `PUBLISH-PRODUCTION-WEB`. Expect `PRODUCTION WEB PUBLISHED`. Undo, in the same session: `bash $P rollback-web`.

## 5. After
Repeat step 2 on app.ogevia.com with a real caregiver who is waiting. Then retire any leftover duplicate type under Documents > Document types and reminder days.
