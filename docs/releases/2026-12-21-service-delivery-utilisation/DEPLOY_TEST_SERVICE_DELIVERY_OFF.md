# TEST deployment runbook: web + API with `serviceDelivery` OFF (owner-run in CloudShell; PREPARED, NOT RUN)

Release source: branch `claude/ogevia-service-delivery-switch`, application commit `237550c7a78261ed01302753abd7d025c09c00b5`, pin `PROPOSED_INTEGRATED_PINS_237550c7.json`. Needs: the branch pushed, the owner's approval of the pin, and the owner's go for the deployment itself. Database: unchanged (0145-0154 already applied; no migration in this runbook).

```bash
cd /tmp/ogevia && git fetch origin claude/ogevia-service-delivery-switch && git checkout --detach origin/claude/ogevia-service-delivery-switch
git status --porcelain            # must print nothing
python3 docs/releases/2026-12-21-service-delivery-utilisation/integrated_pins.py check --pins docs/releases/2026-12-21-service-delivery-utilisation/PROPOSED_INTEGRATED_PINS_237550c7.json   # PINS OK
export REPO=/tmp/ogevia OGEVIA_RELEASE_COMMIT=$(git rev-parse HEAD) OGEVIA_APP_BASE=237550c7a78261ed01302753abd7d025c09c00b5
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
It checks: AWS account, API up (401 without a token), the Handler points at `ogevia_sv_test` and SMS is mock, earlier routes still 401, the ten new routes 404, the served web bundle carries this commit and `VITE_APP_ENV=test`, and the ledger ends at 0154 with ten rows for 0145-0154.

Owner's own check after it passes (about 10 minutes): sign in as an office user (Dashboard, Visit verification, Schedule load; no Planned usage / Service delivery menu items); as a caregiver (Start/End service behaves as before, My shifts loads); as a parent (Parent Portal opens, signing page).

## Rollback (newest first; TEST only)
```bash
OGEVIA_SWITCH=serviceDelivery bash $TC/TEST_R2_N8_SWITCH.sh rollback-web     # previous web build from $RT2N8_DIR
OGEVIA_SWITCH=serviceDelivery bash $TC/TEST_R2_N8_SWITCH.sh rollback-routes  # prints "nothing to do": this deployment added no routes
OGEVIA_SWITCH=serviceDelivery bash $TC/TEST_R2_N8_SWITCH.sh rollback-api     # previous Handler code
```
(same exported variables; `TC=docs/releases/2026-11-20-test-plan/toolchain`.) The database does not need to change: the previous application works with 0145-0154 (old 9-argument `record_punch` and 4-argument `client_qr_checkin` calls are kept). If a database undo is ever wanted: `TEST_PENDING_LEDGER.sh rollback <n>` newest first, on `ogevia_sv_test` only, after a fresh snapshot; or restore that TEST snapshot into a NEW instance. Never restore an instance-wide snapshot over a production database; this runbook touches no production resource.

## Turning the switch ON is a separate step with its own approval
`OGEVIA_TARGET=on` (default) with the same `OGEVIA_SWITCH=serviceDelivery`; the script adds the ten JWT routes, and `TEST_POST_DEPLOY_CHECK.sh <commit> on` expects them to answer 401. Not prepared for execution until you ask.
