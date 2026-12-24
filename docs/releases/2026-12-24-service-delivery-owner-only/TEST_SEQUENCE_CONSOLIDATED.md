# Consolidated TEST sequence (owner-run in CloudShell): PART A READY, PART B BLOCKED on a tooling gap

Nothing here has been run. This session has no AWS access. TEST only (`ogevia_sv_test`, stacks `Ogevia-prod-*`); never `Ogevia-prd-*` or `ogevia_prd`.
Source: branch `claude/service-delivery-consolidated` (PR #164). Application commit `c3fbe9013841b2638b2377925b2ba1e5600324bf`; pin `PROPOSED_INTEGRATED_PINS_c3fbe901.json` (58 migrations 0103-0161, 401 routes). Start only when GitHub CI is green on the head you check out.

## Part A. Database 0161 (READY: `TEST_PENDING_LEDGER.sh` and `VERIFY_PENDING.sql` now know 0161; needs 0160 recorded)
Old code keeps working after 0161 (additive; the patched usage functions only differ for visits that carry a Concurrent Care approval, and none exist yet).
```bash
[ -d /tmp/ogevia/.git ] || git clone https://github.com/socalcaresservices/CarelikGlobal.git /tmp/ogevia
cd /tmp/ogevia && git fetch origin claude/service-delivery-consolidated && git checkout --detach origin/claude/service-delivery-consolidated
git status --porcelain
python3 docs/releases/2026-12-21-service-delivery-utilisation/integrated_pins.py check --pins docs/releases/2026-12-21-service-delivery-utilisation/PROPOSED_INTEGRATED_PINS_c3fbe901.json
export TC=docs/releases/2026-11-20-test-plan/toolchain OGEVIA_DEPLOY_APPROVAL=owner-2026-12-24-0161
export OGEVIA_TEST_SNAPSHOT=your-fresh-rds-snapshot-id
bash $TC/TEST_PENDING_LEDGER.sh probe 0161
bash $TC/TEST_PENDING_LEDGER.sh apply 0161
bash $TC/TEST_PENDING_LEDGER.sh verify 0161
```
(`OGEVIA_TEST_SNAPSHOT`: the id of a fresh RDS snapshot of `ogevia-postgres`. `git status` must print nothing; the pin check must say `PINS OK`.) Rollback: `bash $TC/TEST_PENDING_LEDGER.sh rollback 0161`.

## Part B. Code and web (BLOCKED: do not run `TEST_R2_N8_SWITCH.sh` for this yet)
Two gaps, both found by reading the tool, neither testable without AWS:
1. TEST already has `serviceDelivery` ON with 10 routes. `TEST_R2_N8_SWITCH.sh` and gate `stage8u` assume OFF to ON (they expect the 13 routes to be absent first, and refuse `serviceDelivery` in `OGEVIA_SWITCHES_ON`). The consolidated build adds 3 routes to an ON switch, which that path would refuse.
2. Management or `all` access on TEST needs `serviceDeliveryAccess` set in the TEST config; gate `stage8u` currently allows only `SERVICE_DELIVERY_ACCESS=owner`.
Recommended: I add one incremental stage (3 routes, 0161, access value as an explicit input, gate plus tests) and issue Part B once that is merged and CI is green. Alternative (not recommended): roll the existing 10 routes back first with `rollback-routes`, which discards the current TEST acceptance state.

## Part C. After Part B (seed, owner-run, TEST only)
```bash
psql "$DEMO_DB_URL" -v org_slug=your-agency-slug -v caregiver_code=your-caregiver-code -f infra/aws/db/deploy/08_seed_service_delivery_synthetic.sql
```
Removal: `09_remove_service_delivery_synthetic.sql` (cancels future synthetic shifts only). Then the checklist `CONSOLIDATED_ACCEPTANCE_CHECKLIST.md`.
