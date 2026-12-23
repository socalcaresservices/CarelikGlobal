# TEST: migration 0156 and the web/API build for the Appearance correction (owner-run in CloudShell; PREPARED, NOT RUN)

Owner approval for a TEST deployment was given 2026-12-23 (choice: web plus 0156). **This session has no AWS CLI, no terminal confirmation, no TEST database connection and may not run `cdk deploy`, so nothing below has been run.** TEST only (`ogevia_sv_test`, stacks `Ogevia-prod-*`). Never touches `Ogevia-prd-*` or `ogevia_prd`. No switch changes: `serviceDelivery` stays OFF.

What changes: (1) database: `ogevia_api.set_my_appearance` refuses a caregiver (403). Nothing is deleted, no table changes. (2) web: no Appearance for caregivers (menu and direct address), staff tablet layout (menu starts as the icon rail at 768-1023 px when no choice is saved; the Schedule table scrolls inside its area). (3) API: no new route; the Handler code is redeployed by the same script.
Release source: branch `claude/test-time-determinism` (PR #160). Application commit `28dfdbfbec20500c95d00cf3b41b62889a6fdc6e`. Pin `PROPOSED_INTEGRATED_PINS_28dfdbfb.json` (53 pending migrations 0103-0156). Before you start, GitHub CI must be green on the checked-out commit.

## 1. Check out and verify the pin (read-only)
A fresh CloudShell has no checkout. Clone first (the repository is private: git asks for your GitHub user name and a personal access token with read access to this repository; never paste the token anywhere else).
```bash
[ -d /tmp/ogevia/.git ] || git clone https://github.com/socalcaresservices/CarelikGlobal.git /tmp/ogevia
cd /tmp/ogevia && git fetch origin claude/test-time-determinism && git checkout --detach origin/claude/test-time-determinism
git status --porcelain            # must print nothing
python3 docs/releases/2026-12-21-service-delivery-utilisation/integrated_pins.py check --pins docs/releases/2026-12-21-service-delivery-utilisation/PROPOSED_INTEGRATED_PINS_28dfdbfb.json   # PINS OK
export TC=docs/releases/2026-11-20-test-plan/toolchain OGEVIA_DEPLOY_APPROVAL=owner-2026-12-23-0156   # any text of 6-64 letters, digits, dot, dash or underscore; write it WITHOUT the angle brackets
```

## 2. Database first: 0156 (one transaction with its ledger row)
```bash
export OGEVIA_TEST_SNAPSHOT=your-snapshot-id   # replace with the id of a FRESH RDS snapshot of ogevia-postgres, no angle brackets; or OGEVIA_TEST_BACKUP=<dump> (+ .sha256)
bash $TC/TEST_PENDING_LEDGER.sh probe  0156      # read-only: needs 0155 recorded, 0156 absent
bash $TC/TEST_PENDING_LEDGER.sh apply  0156
bash $TC/TEST_PENDING_LEDGER.sh verify 0156      # ledger row with the file checksum; object check "appearance refused for caregivers present" true
```

## 3. Web and API (switch stays OFF)
```bash
export REPO=/tmp/ogevia OGEVIA_RELEASE_COMMIT=$(git rev-parse HEAD) OGEVIA_APP_BASE=28dfdbfbec20500c95d00cf3b41b62889a6fdc6e
export WORK=/tmp/r2work && mkdir -p $WORK
export OGEVIA_EXTRA_RECIPIENT=footietree@gmail.com,gegemails@yahoo.com
export OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn,coverageReadiness,seriesDecisions,staffDuplicates,importRollback,operationsReadiness,emailBounce,familyAccess,familySigning,language
export RT2N8_DIR=$HOME/ogevia-rollback-refs/rt2n8-serviceDelivery-$(date +%Y%m%d%H%M)
OGEVIA_SWITCH=serviceDelivery OGEVIA_TARGET=off bash $TC/TEST_R2_N8_SWITCH.sh      # asks for DEPLOY-TEST-serviceDelivery-OFF
bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_POST_DEPLOY_CHECK.sh $OGEVIA_RELEASE_COMMIT off     # ends POST-DEPLOY CHECK OK; the ledger now ends at 0156 with twelve rows for 0145-0156
```
(The switch variables are copied from the 0155 runbook, `DEPLOY_TEST_WEB_API_0155.md`; keep them identical to what TEST runs today.) Run step 2 first: the post-deploy check now expects ledger 0156.

## Rollback (newest first; TEST only)
```bash
OGEVIA_SWITCH=serviceDelivery bash $TC/TEST_R2_N8_SWITCH.sh rollback-web
OGEVIA_SWITCH=serviceDelivery bash $TC/TEST_R2_N8_SWITCH.sh rollback-api
bash $TC/TEST_PENDING_LEDGER.sh rollback 0156     # restores the 0056 function and removes the ledger row atomically; no data changed
```

## Owner checks after it passes (about 5 minutes, TEST)
1. Caregiver on a phone and on a desktop: no Appearance or chart settings in either menu; typing `/settings/appearance` lands on Verify Visit; Profile, Language and Sign Out still work.
2. Manager or owner: Appearance and charts still open and save.
3. Parent: no Appearance entry anywhere.
4. Tablet (about 768 px): Schedule, Clients and Action Needed do not scroll the whole page sideways.
Evidence so far is LOCAL only (real-browser scan on the local harness, database test, unit tests). Nothing here is verified on TEST.
