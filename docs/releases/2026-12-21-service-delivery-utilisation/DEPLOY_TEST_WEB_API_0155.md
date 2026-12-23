# TEST deployment of the web and API containing migration 0155's screens (owner-run in CloudShell; PREPARED, NOT RUN)

Authorisation needed: the owner's explicit go for this deployment (not yet given beyond "prepare"). TEST only. Database: unchanged here (0155 is already applied and VERIFIED; the script re-verifies 0145-0155 and stops if any is missing).
What this deploys: the web build and the API Handler code from the pinned application commit `f9d5fbc96722cafc67b9d54bfde165f74c76e43e` (Chain categories, rounding reason, Visits & EVV, Spanish emails, export standardisation). No new API route, no new resource; `serviceDelivery` stays OFF (its ten routes must still answer 404). Release source is the head of `claude/ogevia-service-delivery-switch` once the commits are pushed; the pin below names the application commit, and the script checks the release commit differs from it only in tooling, tests and documents.
`OGEVIA_APP_BASE` below is the pin's application commit (`f9d5fbc96722cafc67b9d54bfde165f74c76e43e`). `OGEVIA_DEPLOY_APPROVAL` is any reference of 6-64 letters, digits, dot, dash or underscore (for example `owner-2026-12-23-web-api-0155`).
The steps below are the previous (237550c7) deployment runbook with the commit updated and 0155 added to the checks.


Release source: branch `claude/ogevia-service-delivery-switch`, application commit `f9d5fbc96722cafc67b9d54bfde165f74c76e43e`, pin `PROPOSED_INTEGRATED_PINS_f9d5fbc9.json`. Needs: the branch pushed, the owner's approval of the pin, and the owner's go for the deployment itself. Database: unchanged (0145-0155 already applied; no migration in this runbook).

```bash
cd /tmp/ogevia && git fetch origin claude/ogevia-service-delivery-switch && git checkout --detach origin/claude/ogevia-service-delivery-switch
git status --porcelain            # must print nothing
python3 docs/releases/2026-12-21-service-delivery-utilisation/integrated_pins.py check --pins docs/releases/2026-12-21-service-delivery-utilisation/PROPOSED_INTEGRATED_PINS_f9d5fbc9.json   # PINS OK
export REPO=/tmp/ogevia OGEVIA_RELEASE_COMMIT=$(git rev-parse HEAD) OGEVIA_APP_BASE=f9d5fbc96722cafc67b9d54bfde165f74c76e43e
export WORK=/tmp/r2work && mkdir -p $WORK
export OGEVIA_DEPLOY_APPROVAL=<your reference> OGEVIA_EXTRA_RECIPIENT=footietree@gmail.com,gegemails@yahoo.com
export OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn,coverageReadiness,seriesDecisions,staffDuplicates,importRollback,operationsReadiness,emailBounce,familyAccess,familySigning,language
export RT2N8_DIR=$HOME/ogevia-rollback-refs/rt2n8-serviceDelivery-$(date +%Y%m%d%H%M)
OGEVIA_SWITCH=serviceDelivery OGEVIA_TARGET=off bash docs/releases/2026-11-20-test-plan/toolchain/TEST_R2_N8_SWITCH.sh
```
Confirmation word asked by the script: `DEPLOY-TEST-serviceDelivery-OFF`. The script refuses a dirty tree, a commit that differs from the audited application, a gate that finds anything but a code-only change, or any of the ten routes appearing; after deploying it expects the ten routes to still answer 404.

Then, read-only:
```bash
bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_POST_DEPLOY_CHECK.sh $OGEVIA_RELEASE_COMMIT off     # ends POST-DEPLOY CHECK OK
```
It checks: AWS account, API up (401 without a token), the Handler points at `ogevia_sv_test` and SMS is mock, earlier routes still 401, the ten new routes 404, the served web bundle carries this commit and `VITE_APP_ENV=test`, and the ledger ends at 0155 with eleven rows for 0145-0155.

Owner's own check after it passes (about 10 minutes): sign in as an office user (Dashboard, Visit verification, Schedule load; no Planned usage / Service delivery menu items); as a caregiver (Start/End service behaves as before, My shifts loads); as a parent (Parent Portal opens, signing page).

## Rollback (newest first; TEST only)
```bash
OGEVIA_SWITCH=serviceDelivery bash $TC/TEST_R2_N8_SWITCH.sh rollback-web     # previous web build from $RT2N8_DIR
OGEVIA_SWITCH=serviceDelivery bash $TC/TEST_R2_N8_SWITCH.sh rollback-routes  # prints "nothing to do": this deployment added no routes
OGEVIA_SWITCH=serviceDelivery bash $TC/TEST_R2_N8_SWITCH.sh rollback-api     # previous Handler code
```
(same exported variables; `TC=docs/releases/2026-11-20-test-plan/toolchain`.) The database does not need to change: the previous application works with 0145-0155 (the only effect of 0155 on the old build: a rounding approval is refused for lack of a reason; the Chain screen ignores the new columns) and with 0145-0154 (old 9-argument `record_punch` and 4-argument `client_qr_checkin` calls are kept). If a database undo is ever wanted: `TEST_PENDING_LEDGER.sh rollback <n>` newest first, on `ogevia_sv_test` only, after a fresh snapshot; or restore that TEST snapshot into a NEW instance. Never restore an instance-wide snapshot over a production database; this runbook touches no production resource.

## Turning the switch ON is a separate step with its own approval
`OGEVIA_TARGET=on` (default) with the same `OGEVIA_SWITCH=serviceDelivery`; the script adds the ten JWT routes, and `TEST_POST_DEPLOY_CHECK.sh <commit> on` expects them to answer 401. Not prepared for execution until you ask.

## What to check after it passes (owner, about 10 minutes, TEST)
1. Reports, Monthly reconciliation, December: Billable (signed) 0, Accepted late 4, Pending review 3 ("2 accepted by a reviewer"), the row says it adds up, and the Hours report shows Billable 4. The CSV export has the new column names.
2. Calendar summary for the client: the "All services" total equals the row (4), not 7.
3. Billing review: the Rounding area shows nothing to approve (no policy exists); nothing else changed.
4. Earlier checks: office Dashboard, Visit verification, Schedule; a caregiver Start/End; a parent page.
Failure of any of these: roll back web first (below), then tell me what you saw.
