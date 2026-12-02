# TEST batch: the retry fix, row 38, and one short check each for bulkImport, importRollback, staffDuplicates, operationsReadiness

TEST only (`Ogevia-prod-*`, database `ogevia_sv_test`, https://demo.ogevia.com); synthetic data only; production is not touched. Release commit for all TEST stages below: **`e1771e5182bf8cc7fe7597e8a3d930638003a3bb`** (CI is checked before you run it; see my reply). The earlier block for `5dcf52ca` deploys the same application code: if you already ran it, still run these; if you have not, **skip it**, the first stage below deploys the retry fix as well. Approval reference for all three stages: `R57-TEST-2026-12-02-OWNER`. Type each confirmation word yourself, never paste it. Stop on any `STOP:` line or any `NO` from a gate, and paste the whole output.

## 0. Set up (once; stay in this CloudShell tab for all three stages)
```bash
cd ~ && rm -rf /tmp/r2work /tmp/cg && mkdir -p /tmp/r2work && git clone -q --depth 1 -b claude/amazing-clarke-8b309z https://github.com/socalcaresservices/CarelikGlobal.git /tmp/cg && cd /tmp/cg && git fetch -q --depth 1 origin e1771e5182bf8cc7fe7597e8a3d930638003a3bb && git checkout -q e1771e5182bf8cc7fe7597e8a3d930638003a3bb && git log -1 --oneline && export REPO=/tmp/cg WORK=/tmp/r2work TC=/tmp/cg/docs/releases/2026-11-20-test-plan/toolchain OGEVIA_RELEASE_COMMIT=e1771e5182bf8cc7fe7597e8a3d930638003a3bb OGEVIA_APP_BASE=e1771e5182bf8cc7fe7597e8a3d930638003a3bb OGEVIA_DEPLOY_APPROVAL=R57-TEST-2026-12-02-OWNER OGEVIA_EXTRA_RECIPIENT=footietree@gmail.com,gegemails@yahoo.com && echo ready
```
Expect: `e1771e51 TEST stages 8l/8m: ...` then `ready`.

## 1. Stage `staffDuplicates` (5 routes; deploys the retry fix with it; TEST goes 349 to 354 routes)
```bash
export OGEVIA_SWITCH=staffDuplicates OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn,coverageReadiness,seriesDecisions && bash $TC/TEST_R2_N8_SWITCH.sh
```
Type `DEPLOY-TEST-staffDuplicates`. Expect: `EXPECTED-ONLY: YES (stage8l, off)`, `(stage8l, on)`, `(stage8l, post)`; `PASS 354 routes live`; the 401 lines for the five routes; `RELEASE 2 STAGE 8 COMPLETE (TEST): staffDuplicates ON (354 routes), web serves e1771e51...`. Then archive `/tmp/r2work/rt2n8-*` as you did before.

## 2. Stage `importRollback` (2 routes; 354 to 356)
```bash
export OGEVIA_SWITCH=importRollback OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn,coverageReadiness,seriesDecisions,staffDuplicates && bash $TC/TEST_R2_N8_SWITCH.sh
```
Type `DEPLOY-TEST-importRollback`. Expect: `YES (stage8m, off)`, `(stage8m, on)`, `(stage8m, post)`; `PASS 356 routes live`; `... COMPLETE (TEST): importRollback ON (356 routes)`.

## 3. Stage `operationsReadiness` (1 route; 356 to 357)
```bash
export OGEVIA_SWITCH=operationsReadiness OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn,coverageReadiness,seriesDecisions,staffDuplicates,importRollback && bash $TC/TEST_R2_N8_SWITCH.sh
```
Type `DEPLOY-TEST-operationsReadiness`. Expect: `YES (stage8n, off)`, `(stage8n, on)`, `(stage8n, post)`; `PASS 357 routes live`; `... COMPLETE (TEST): operationsReadiness ON (357 routes)`. Rollback for any stage: `OGEVIA_SWITCH=<that switch> ... bash $TC/TEST_R2_N8_SWITCH.sh rollback-web`, then `rollback-routes`, then `rollback-api` (same variables).

## 4. Checks (about 25 minutes, https://demo.ogevia.com as the TEST Administrator; synthetic people only)
| Check | Do this | Pass looks like (if not, send a screenshot) |
|---|---|---|
| **Row 38: Remove app access** (the retry fix) | Care Team > a synthetic caregiver that has an app sign-in > Overview > App sign-in > Manage > **Remove app access**, reason "test", confirm | message that access was removed; that caregiver can no longer sign in; the caregiver's record, assignments, visits and documents are still there; the status shows "Removed". A second try says "App access was already removed" |
| **bulkImport** (already on in TEST) | Care Team > **Import from a file**; download the template (`ogevia-people-template.csv`); add two synthetic rows (Test ImportOne, Test ImportTwo, with `@example.test` emails); upload | a preview says **2 new**; the button reads **Import 2 new**; then "Imported 2." Upload the same file again: "2 already existed and were skipped" |
| **importRollback** (after stage 2) | Reopen the import drawer > **Earlier imports** > the import you just made > **Roll back this import**, reason "test" | the two synthetic people become **Inactive** (not deleted); trying again says "That import was already rolled back." |
| **staffDuplicates** (after stage 1) | Import a second file with two rows that share the same name but have different emails; then Staff > **Possible duplicates** | the pair is listed under "Same name"; **Merge wizard** shows the two records and asks you to choose values; after merging, **Undo this merge** (reason) restores both |
| **operationsReadiness** (after stage 3) | Menu > Dashboard group > **Operations readiness** | the page loads with the counts; a caregiver account (phone or private window) does **not** see that menu entry |
Send me one line per row ("pass" or what you saw). I record each under the runbook and in the scope checklist.
