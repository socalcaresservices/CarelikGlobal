# Consolidated TEST sequence (owner-run in CloudShell): PARTS A AND B READY (tooling tested on stand-ins only)

Nothing here has been run. This session has no AWS access. TEST only (`ogevia_sv_test`, stacks `Ogevia-prod-*`); never `Ogevia-prd-*` or `ogevia_prd`.
Source: branch `claude/service-delivery-consolidated` (PR #164). Application commit `c3fbe9013841b2638b2377925b2ba1e5600324bf`; pin `PROPOSED_INTEGRATED_PINS_c3fbe901.json` (58 migrations 0103-0161, 401 routes). Start only when GitHub CI is green on the head you check out.

## UPDATE 2026-12-24: ONE procedure for migrations 0162-0164 and the operational override code (supersedes Part B's three-route increment for what is still to be deployed)
Run `TEST_DEPLOY_OPERATIONAL_OVERRIDES.sh` (this folder) in CloudShell. It does, in order, stopping at the first failure: (1) preflight: clean checkout of the branch, pin check, `probe 0162`; (2) `apply` then `verify` for 0162, 0163, 0164, each through `TEST_DB_SESSION.sh` and `TEST_PENDING_LEDGER.sh` (snapshot gate, one transaction per file); (3) `TEST_R2_N8_SWITCH.sh` with `OGEVIA_SWITCH=operationalOverrides` (gate `stage8y`: exactly 4 new routes, new Handler code, `SERVICE_DELIVERY_ACCESS`); (4) `TEST_POST_DEPLOY_CHECK.sh` (17 serviceDelivery routes, ledger last 0164); (5) a final status report. TEST only. Needs `OGEVIA_TEST_SNAPSHOT` (fresh snapshot id) and `OGEVIA_DEPLOY_APPROVAL`. The switch list includes `careDecisions`.
```bash
[ -d /tmp/ogevia/.git ] || git clone https://github.com/socalcaresservices/CarelikGlobal.git /tmp/ogevia
cd /tmp/ogevia && git fetch origin claude/service-delivery-consolidated && git checkout --detach origin/claude/service-delivery-consolidated
export OGEVIA_TEST_SNAPSHOT=your-fresh-rds-snapshot-id OGEVIA_DEPLOY_APPROVAL=owner-2026-12-24-overrides
bash docs/releases/2026-12-24-service-delivery-owner-only/TEST_DEPLOY_OPERATIONAL_OVERRIDES.sh
```
Failure handling: a failed migration leaves nothing from itself behind (one transaction) and earlier ones recorded; roll back newest first with `TEST_PENDING_LEDGER.sh rollback <migration>`. A stopped code step leaves the database additive (old code keeps working); undo with `OGEVIA_SWITCH=operationalOverrides ... rollback-web`, then `rollback-api`. NOT RUN: the script is syntax-checked only; its parts are tested against stand-ins, never AWS.

## Part A. Database 0161 (READY: `TEST_PENDING_LEDGER.sh` and `VERIFY_PENDING.sql` now know 0161; needs 0160 recorded)
Old code keeps working after 0161 (additive; the patched usage functions only differ for visits that carry a Concurrent Care approval, and none exist yet).
```bash
[ -d /tmp/ogevia/.git ] || git clone https://github.com/socalcaresservices/CarelikGlobal.git /tmp/ogevia
cd /tmp/ogevia && git fetch origin claude/service-delivery-consolidated && git checkout --detach origin/claude/service-delivery-consolidated
git status --porcelain
python3 docs/releases/2026-12-21-service-delivery-utilisation/integrated_pins.py check --pins docs/releases/2026-12-21-service-delivery-utilisation/PROPOSED_INTEGRATED_PINS_c3fbe901.json
export TC=docs/releases/2026-11-20-test-plan/toolchain OGEVIA_DEPLOY_APPROVAL=owner-2026-12-24-0161
export OGEVIA_TEST_SNAPSHOT=your-fresh-rds-snapshot-id
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh probe 0161
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh apply 0161
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh verify 0161
```
(`OGEVIA_TEST_SNAPSHOT`: the id of a fresh RDS snapshot of `ogevia-postgres`. `git status` must print nothing; the pin check must say `PINS OK`.) Rollback: `bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh rollback 0161`.

## Part B. Code and web: the incremental stage `concurrentCare` (READY, tested against stand-ins only, never against AWS)
`TEST_R2_N8_SWITCH.sh` now accepts `OGEVIA_SWITCH=concurrentCare` (gate `stage8x`). It is built for TEST as it is today (serviceDelivery already ON, ten routes live):
- adds exactly the 3 Concurrent Care routes (`GET /v1/concurrent-care`, `GET /v1/concurrent-care/hours`, `POST /v1/concurrent-care/commands`), the new Handler code and the web build;
- sets `SERVICE_DELIVERY_ACCESS` to `OGEVIA_SD_ACCESS` (`owner`, `management` or `all`; default `owner`); the gate refuses any other value or any other changed variable;
- there is no switch-OFF assembly (the routes share serviceDelivery's switch); the exact delta against the live template is gated before anything changes; the three routes must answer 404 before and 401 after;
- verifies 0161 is applied (Part A first); never changes the database; restores `config.ts`; confirmation word `DEPLOY-TEST-concurrentCare`.
Choose the access value for this pass: `all` lets managers use the office functions AND opens the two caregiver functions (pickup decisions, unscheduled visits) for the TEST acceptance; `management` opens office functions only. Recommended for this acceptance: `all` (TEST only).
```bash
cd /tmp/ogevia && git fetch origin claude/service-delivery-consolidated && git checkout --detach origin/claude/service-delivery-consolidated
export REPO=/tmp/ogevia OGEVIA_RELEASE_COMMIT=$(git rev-parse HEAD) OGEVIA_APP_BASE=c3fbe9013841b2638b2377925b2ba1e5600324bf
export TC=docs/releases/2026-11-20-test-plan/toolchain OGEVIA_DEPLOY_APPROVAL=owner-2026-12-24-cc-increment
export WORK=/tmp/r2work && mkdir -p $WORK
export OGEVIA_EXTRA_RECIPIENT="$(grep -o 'OGEVIA_EXTRA_RECIPIENT=[^ ]*' docs/releases/2026-12-21-service-delivery-utilisation/TEST_APPLY_DEPLOY_0156.md | head -1 | cut -d= -f2)"
export OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn,coverageReadiness,seriesDecisions,staffDuplicates,importRollback,operationsReadiness,emailBounce,familyAccess,familySigning,language,parentPortalOffice,serviceDelivery
export RT2N8_DIR=$HOME/ogevia-rollback-refs/rt2n8-concurrentCare-$(date +%Y%m%d%H%M)
OGEVIA_SWITCH=concurrentCare OGEVIA_SD_ACCESS=all bash $TC/TEST_R2_N8_SWITCH.sh
bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_POST_DEPLOY_CHECK.sh $OGEVIA_RELEASE_COMMIT on
```
(The extra-recipient line reads the same value used for the 0156 run from the committed runbook; nothing is printed.) If the gate stops with a route mismatch before anything is changed, `parentPortalOffice` may be OFF on your TEST: remove it from `OGEVIA_SWITCHES_ON` and run again. A STOP before the confirmation prompt changes nothing.
Rollback (TEST only): `OGEVIA_SWITCH=concurrentCare bash $TC/TEST_R2_N8_SWITCH.sh rollback-web`, then `... rollback-api`, then Part A rollback if needed. `rollback-routes` is not applicable (the old Handler answers the three routes 404).

## Part C. After Part B (seed, owner-run, TEST only)
```bash
psql "$DEMO_DB_URL" -v org_slug=your-agency-slug -v caregiver_code=your-caregiver-code -f infra/aws/db/deploy/08_seed_service_delivery_synthetic.sql
```
Removal: `09_remove_service_delivery_synthetic.sql` (cancels future synthetic shifts only). Then the checklist `CONSOLIDATED_ACCEPTANCE_CHECKLIST.md`.
