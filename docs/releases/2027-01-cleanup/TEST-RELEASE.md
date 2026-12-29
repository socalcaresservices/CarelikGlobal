# TEST release: January cleanup (migrations 0170 to 0177)

**Status: PREPARED, NOT RUN, NOT READY TO APPLY.** TEST only (`ogevia_sv_test`, demo site). Nothing here authorizes a deployment or touches production.

## Stop: fix these first
1. **Fixed in this branch, not applied anywhere: caregivers with an office role.** 0171 had dropped TEST's 0101 rule (`rp.role in (m.role, m.caregiver_office_role)`), so those people lost every permission, and its rollback did not restore it. 0171, its rollback and the 0171/0175 office-limit rules now use the office role. While limits are on such a person is limited like that role; their own caregiver work stays open (`office-role-kept.db.test.ts`, `office-gaps.db.test.ts`). Every other function that 0089-0102 define and a later pending file redefines was compared: no other unintended loss found, so no 0178. 0171 and 0175 changed, so **regenerate the release pin**.
2. **Done 2026-12-29:** 0177 and the TEST tooling for 0170 to 0177 are merged on `claude/january-ui-integration`, and the release pin is regenerated (latest `PROPOSED_INTEGRATED_PINS_*.json`). Gaps 1 to 4 below describe the state before that merge. The "Verified locally" section was not repeated after it.

## Order
`REL` is the final 40-character commit (after item 2), with its pin `PROPOSED_INTEGRATED_PINS_<REL or app commit>.json`. Code goes first because 0170 requires `packages/shared` to be deployed before it is applied. **The new API and web on a 0169 database have not been tested as a whole.**

**0. Phase A and B** (`docs/TESTING_AND_RELEASE_PROCESS.md`) on `REL`, with `pnpm test:all` run a second time with `OGEVIA_TEST_LIVE_BASELINE=0102`. Owner states commit, operator and window.

**1. Read-only preflight** (CloudShell, account 300094796789, us-west-2, clean checkout of `REL`)
```bash
export REPO=$PWD REL=$(git rev-parse HEAD) APP_BASE=<pin application commit> PIN=$PWD/docs/releases/2026-12-21-service-delivery-utilisation/PROPOSED_INTEGRATED_PINS_<sha>.json
export TC=docs/releases/2026-11-20-test-plan/toolchain C=$PWD/docs/releases/2027-01-cleanup
python3 docs/releases/2026-12-21-service-delivery-utilisation/integrated_pins.py check --pins $PIN      # PINS OK
bash $TC/TEST_DB_SESSION.sh psql -X -At -c "select count(*), max(version) from ogevia_meta.schema_migrations"      # expect 168|0169
for q in D9-cpr-tb-blocked E1-not-approved E7-unbillable-shifts F7-staff-readonly G1-offices background-approved-not-by-owner; do
  bash $TC/TEST_DB_SESSION.sh psql -X -v org_id=<organization uuid> -f $C/step1/$q.sql; done
bash $TC/TEST_DB_SESSION.sh psql -X -f $C/override-review/OVERRIDE_REVIEW.sql
```
Also run `step1/G10-client-offices.sql` once 0177 is merged. `step1/E2-office-eligibility.sql` needs 0171 and 0172, so it runs after step 3. Output holds names: keep it in CloudShell, never in the repository or chat.
Also record who has `caregiver_office_role` set, and check their permissions on screen after step 3.

**D5, CPR extension certificate check (before 0170).** TEST has one running CPR date extension (recorded 2026-12-01, reason "test", to 2027-11-14) with one future shift on 2026-12-29 when it was read. Find the record in section E of the override review (or D9). Open that caregiver's CPR certificate in the app and compare its expiry date. If valid, have it uploaded and verified; if not, accept that new shifts are refused after 0170. The extension does not lift the block. Change no dates by hand. No names in this repository (it is public).

**2. API and web, all new switches OFF** (writes TEST)
```bash
export OGEVIA_RELEASE_COMMIT=$REL OGEVIA_APP_BASE=$REL WORK=/tmp/r2work OGEVIA_DEPLOY_APPROVAL=<reference> OGEVIA_EXTRA_RECIPIENT=<the live TEST addresses>
export RT2N8_DIR=$HOME/ogevia-rollback-refs/rt2n8-january-$(date +%Y%m%d%H%M); mkdir -p $WORK
export OGEVIA_SWITCHES_ON=<every switch ON on TEST today, including serviceDelivery> OGEVIA_SD_ACCESS=<current SERVICE_DELIVERY_ACCESS on the Handler>
OGEVIA_SWITCH=billingReview bash $TC/TEST_R2_N8_SWITCH.sh      # code-only stage (no new route); type DEPLOY-TEST-billingReview
bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_POST_DEPLOY_CHECK.sh $REL on      # passes while the ledger is still 0169
```
Any route or resource change in the gate is a STOP. Against the recorded TEST build `d42feab`, all 17 new routes are behind switches.

**3. Migrations** (writes TEST; one at a time, in order; only after the ledger tool covers them)
```bash
export OGEVIA_TEST_SNAPSHOT=$(bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_SNAPSHOT.sh create | tee /dev/stderr | awk '/^created /{print $2}')
R=docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_RUN_MIGRATION.sh
for MIG in 0170 0171 0172 0173 0174 0175 0176 0177; do
  MIG=$MIG bash $R preflight && MIG=$MIG bash $R probe && MIG=$MIG bash $R apply || break      # type APPLY-<MIG>-TEST each time
done
```
Then run E1, E2, E7, D9 and G10 again and check a dual-role person's permissions on screen.

**4. Release switches: leave all OFF.** `shiftExceptions` (6 routes; 0173, 0176), `officeAccess` (4; 0171), `officeProfile` (6; 0172), `cprTbReceived` (1; 0170). No existing script or gate can turn any of them on. Each is a later step with its own approval.

## What changes for TEST users (0170 applies at once, whatever the switches)
- CPR/TB not verified, or background not approved, blocks new shifts, without the enforcement switch. An extension no longer lifts it. A live visit is refused only for background or an inactive profile.
- A caregiver not approved for the service cannot be newly assigned (shifts, series, pickup, standing assignments).
- Only the Owner overrides. Authorization limits, background, legal, payer and overlapping care cannot be overridden; earlier such approvals release nothing (0174).
- **With `shiftExceptions` off the Owner has no one-shift exception:** only verifying the document or approving the service clears a block.
- New assignments are refused when the caregiver is not in the client's office or the service is not offered there (0175). Other office limits do nothing while off.
- New clients get one office and office totals count the primary one (0177).
- Existing shifts and assignments are not cancelled. New screens ship with step 2.

## Rollback (newest first)
| Step | Undo | Limit |
|---|---|---|
| 3 | For 0177 down to 0170: `bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh rollback <n>` (after the tool covers them) | 0170 drops document-receipt rows. 0171 is refused while office limits are on. Two CHECK constraints return `NOT VALID`. Approvals stay on file and release nothing. |
| 3, whole | Restore the step 3 snapshot into a NEW instance (separate approval) | Loses later TEST data. |
| 2 web | `OGEVIA_SWITCH=billingReview bash $TC/TEST_R2_N8_SWITCH.sh rollback-web` (same variables) | |
| 2 API | same, with `rollback-api` | `rollback-routes` does not apply. Roll the database back first. Old code on the new database is untested. |
| 1 | Read-only | |

## Gaps in existing tooling (not changed)
1. `TEST_PENDING_LEDGER.sh` accepts 0113 to 0169 only, so `TEST_RUN_MIGRATION.sh` cannot probe or apply 0170 onward.
2. `VERIFY_PENDING.sql` has no object checks for 0170 onward (the tool needs at least one per migration).
3. `TEST_POST_DEPLOY_CHECK.sh` expects the ledger to end at 0164 to 0169, so it will report FAIL after step 3, and it checks no route of the four new switches.
4. `TEST_R2_N8_SWITCH.sh` and `diff_gate_rt2.py` have no stage for this release or the four switches. Step 2 borrows the `billingReview` code-only stage, whose own checks name 0168.
5. `integrated_pins.py` still labels the expected ledger "0144 to 0154" and pins older tool files; the runner's default `MIG`, `APP_BASE` and pin are old.
6. `TEST_SNAPSHOT.sh` names snapshots `...pre-0145...` (cosmetic).
7. `db/verification/01_schema_version.sql` still expects 0088.
8. Step 0 cannot pass as written: with the 0089-0102 baseline loaded (`OGEVIA_TEST_LIVE_BASELINE=0102` or `OGEVIA_TEST_WITH_LIVE=1`), older database tests that assume an 88-row ledger fail (18 files, 2026-12-29; none applies 0171 or 0175; `lineage-lock-race` timed out in the full run and passes alone).

## Verified locally (2026-12-29, PostgreSQL 16, own database, application commit 5103e2de plus 0177 from `f6c922cc`)
- From a 0169 state (168 rows, as TEST): each of 0170 to 0177 applied, rolled back and re-applied; re-apply schema identical every time.
- All eight rolled back newest first, then re-applied: passed, schema identical to the first apply. Against the 0169 schema, rollback differed only by the old item 1 (since fixed; schema comparison not repeated) and the two `NOT VALID` constraints.
- Preflight SQL ran at 0169 (all but E2) and at 0177 (all).
- Pin `PROPOSED_INTEGRATED_PINS_5103e2de.json`: PINS OK at `d5fe890f` (no 0177).
- **Not verified:** data with real content (the database held no records), the apply scripts themselves, anything in AWS, and the G1-G4 suites (not run for this document).
