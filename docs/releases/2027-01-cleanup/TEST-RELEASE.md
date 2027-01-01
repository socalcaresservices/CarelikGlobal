# TEST release: January cleanup (migrations 0170 to 0177)

**Status: PREPARED, NOT RUN, NOT READY TO APPLY.** TEST only (`ogevia_sv_test`, demo site). Nothing here authorizes a deployment or touches production.

## Before anything runs
1. The Owner gives a TEST approval naming the commit, operator and time window.
2. The release pin matches the commit (`PINS OK` in step 1).
3. Read "Not verified" at the end: nothing here has run in AWS.

## Order
`REL` is the final 40-character commit; `APP_BASE` is the application commit in the latest `PROPOSED_INTEGRATED_PINS_<sha>.json` under `docs/releases/2026-12-21-service-delivery-utilisation/`. Code goes first because 0170 requires `packages/shared` to be deployed before it is applied. **The new API and web on a 0169 database have not been tested as a whole.** Run steps 2 to 4 in one window: between 0170 and `shiftExceptions` the Owner has no override.

**0. Phase A and B** (`docs/TESTING_AND_RELEASE_PROCESS.md`) on `REL`. Also run `OGEVIA_TEST_WITH_LIVE=1 pnpm --filter @carelik/infra-aws test:db`; its known failures are listed in `LIVE-LAYER-FAILURES.md`.

**1. Read-only preflight** (CloudShell, account 300094796789, us-west-2, clean checkout of `REL`)

CloudShell home is 1 GB and too small: clone into `/tmp/ogevia`, and keep `WORK` and `RT2N8_DIR` under `/tmp`. `/tmp` does not survive the CloudShell session, so **download each `RT2N8_DIR` (the rollback capture) after steps 2 and 4** (zip it, then Actions, Download file).

The organization id: `bash $TC/TEST_DB_SESSION.sh psql -X -At -c "select id, slug, display_name from ogevia.organizations"`.
```bash
export REPO=$PWD REL=$(git rev-parse HEAD) APP_BASE=<pin application commit>
export PIN=$PWD/docs/releases/2026-12-21-service-delivery-utilisation/PROPOSED_INTEGRATED_PINS_${APP_BASE:0:8}.json
export TC=docs/releases/2026-11-20-test-plan/toolchain C=$PWD/docs/releases/2027-01-cleanup
python3 docs/releases/2026-12-21-service-delivery-utilisation/integrated_pins.py check --pins $PIN      # PINS OK
bash $TC/TEST_DB_SESSION.sh psql -X -At -c "select count(*), max(version) from ogevia_meta.schema_migrations"      # expect 168|0169
for q in D9-cpr-tb-blocked E1-not-approved E7-unbillable-shifts F7-staff-readonly G1-offices G10-client-offices background-approved-not-by-owner; do
  bash $TC/TEST_DB_SESSION.sh psql -X -v org_id=<organization uuid> -f $C/step1/$q.sql; done
bash $TC/TEST_DB_SESSION.sh psql -X -f $C/override-review/OVERRIDE_REVIEW.sql
```
`step1/E2-office-eligibility.sql` needs 0171 and 0172, so it runs after step 3. Output holds names: keep it in CloudShell, never in the repository or chat. Also record who has `caregiver_office_role` set, and check their permissions on screen after step 3.

**Note (D5).** 0170 blocks new shifts for the record with the running "test" CPR extension until a document is verified. The extension does not lift the block; change no dates by hand. The certificate check is no longer a precondition for TEST (Owner, relayed 2026-12-29).

**2. API and web, January switches OFF** (writes TEST)
```bash
export OGEVIA_RELEASE_COMMIT=$REL OGEVIA_APP_BASE=$REL WORK=/tmp/ogevia-work OGEVIA_DEPLOY_APPROVAL=<reference> OGEVIA_EXTRA_RECIPIENT=<the live TEST addresses>
export RT2N8_DIR=/tmp/ogevia-rollback-refs/january-code-$(date +%Y%m%d%H%M); mkdir -p $WORK
export OGEVIA_SWITCHES_ON=<every switch ON on TEST today, including serviceDelivery> OGEVIA_SD_ACCESS=<current SERVICE_DELIVERY_ACCESS on the Handler>
OGEVIA_SWITCH=januaryCode bash $TC/TEST_R2_N8_SWITCH.sh      # type DEPLOY-TEST-januaryCode
bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_POST_DEPLOY_CHECK.sh $REL on      # ledger still 0169
```
Any route or resource change in the gate is a STOP.

**3. Migrations** (writes TEST; one at a time, in order)
```bash
export OGEVIA_TEST_SNAPSHOT=$(bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_SNAPSHOT.sh create | tee /dev/stderr | awk '/^created /{print $2}')
R=docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_RUN_MIGRATION.sh
for MIG in 0170 0171 0172 0173 0174 0175 0176 0177; do
  MIG=$MIG bash $R preflight && MIG=$MIG bash $R probe && MIG=$MIG bash $R apply || break      # type APPLY-<MIG>-TEST each time
done
```
Then run E1, E2, E7, D9, G10 and `step1/G1-gain-loss.sql` again.

**4. Turn on `shiftExceptions`** (needed for acceptance: without it the Owner has no override)
```bash
export RT2N8_DIR=/tmp/ogevia-rollback-refs/january-shiftexceptions-$(date +%Y%m%d%H%M)
OGEVIA_SWITCH=shiftExceptions bash $TC/TEST_R2_N8_SWITCH.sh      # 6 routes; type DEPLOY-TEST-shiftExceptions
OGEVIA_SWITCHES_ON=$OGEVIA_SWITCHES_ON,shiftExceptions bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_POST_DEPLOY_CHECK.sh $REL on
```
The other three stay OFF until separately approved: `cprTbReceived` (1 route; 0170), `officeAccess` (4; 0171, 0175), `officeProfile` (6; 0172). Each is run the same way, with every switch already ON listed in `OGEVIA_SWITCHES_ON`.

## Next TEST release (after `de47e966`): code, then three switches
No new migration. **Needs its own approval.** `<REL>` is the 40-character commit named in that approval.
```bash
cd /tmp && git clone https://github.com/socalcaresservices/CarelikGlobal.git ogevia && cd ogevia && git checkout -q <REL>
export REPO=$PWD REL=$(git rev-parse HEAD) TC=docs/releases/2026-11-20-test-plan/toolchain
export OGEVIA_RELEASE_COMMIT=$REL OGEVIA_APP_BASE=$REL WORK=/tmp/ogevia-work OGEVIA_DEPLOY_APPROVAL=<reference> OGEVIA_EXTRA_RECIPIENT=<the live TEST addresses>
export OGEVIA_SWITCHES_ON=<every switch ON on TEST today, including serviceDelivery AND shiftExceptions> OGEVIA_SD_ACCESS=<current SERVICE_DELIVERY_ACCESS>
mkdir -p $WORK
CHECK=docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_POST_DEPLOY_CHECK.sh
export RT2N8_DIR=/tmp/ogevia-rollback-refs/next-code-$(date +%Y%m%d%H%M)
OGEVIA_SWITCH=januaryCode bash $TC/TEST_R2_N8_SWITCH.sh && bash $CHECK $REL on      # type DEPLOY-TEST-januaryCode
```
Then, for office limits and office screens, one at a time:
```bash
for SW in cprTbReceived officeAccess officeProfile; do
  export RT2N8_DIR=/tmp/ogevia-rollback-refs/next-$SW-$(date +%Y%m%d%H%M)
  OGEVIA_SWITCH=$SW bash $TC/TEST_R2_N8_SWITCH.sh || break      # type DEPLOY-TEST-<switch>
  export OGEVIA_SWITCHES_ON=$OGEVIA_SWITCHES_ON,$SW
  bash $CHECK $REL on || break
done
```
Download the `/tmp/ogevia-rollback-refs` folders before closing CloudShell. Turning the `officeAccess` switch on limits nobody: the Owner still turns limits on per agency, after reading `step1/G1-gain-loss.sql`.

## Owner acceptance checklist
On the demo site, with test records only. Mark each Yes or No.

| # | Do this | It passes when |
|---|---|---|
| 1 | Sign in as Owner. Open Today, Schedule, Caregivers, Clients, Reports | Every page loads with no error |
| 2 | Try to give a new shift to a caregiver whose CPR or TB is not verified | It is refused and says why |
| 3 | As Owner, override that block for that one shift and write a reason | The shift is saved; the next shift is still refused |
| 4 | Try the same override as Administrator or Manager | No override is offered |
| 5 | Try a caregiver with no passed background check | Refused, with no override for anyone |
| 6 | Try a caregiver not approved for the service | Refused |
| 7 | Extend a CPR or TB date | The block stays until the document is verified |
| 8 | Upload and verify the document, then assign again | The shift saves with no override |
| 9 | Open a caregiver, change a field, try to leave | You are warned; Save shows "Changes saved" |
| 10 | Start and end a visit as a caregiver on a phone | Time in, time out and confirmation save |
| 11 | Look at a shift that existed before this release | It is unchanged and not cancelled |
| 12 | Open a person who is both office staff and caregiver | They can still do both jobs |

Accepting TEST does not approve production.

## What changes for TEST users (0170 applies at once, whatever the switches)
- CPR/TB not verified, or background not approved, blocks new shifts, without the enforcement switch. An extension no longer lifts it. A live visit is refused only for background or an inactive profile.
- A caregiver not approved for the service cannot be newly assigned (shifts, series, pickup, standing assignments).
- Only the Owner overrides. Authorization limits, background, legal, payer and overlapping care cannot be overridden; earlier such approvals release nothing (0174).
- **Until `shiftExceptions` is on (step 4) the Owner has no one-shift exception:** only verifying the document or approving the service clears a block.
- New assignments are refused when the caregiver is not in the client's office or the service is not offered there (0175). Other office limits do nothing while off.
- New clients get one office and office totals count the primary one (0177).
- Existing shifts and assignments are not cancelled. New screens ship with step 2.
- After 0170 and 0173, the 0122 and 0123 object checks no longer pass: those functions were replaced on purpose.

## Rollback (newest first)
| Step | Undo | Limit |
|---|---|---|
| 4 | `OGEVIA_SWITCH=shiftExceptions bash $TC/TEST_R2_N8_SWITCH.sh rollback-web`, then `rollback-routes`, then `rollback-api` (same variables and `RT2N8_DIR` as step 4) | Recorded exceptions stay in the database. |
| 3 | For 0177 down to 0170: `bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh rollback <n>` | 0170 drops document-receipt rows. 0171 is refused while office limits are on. Two CHECK constraints return `NOT VALID`. Approvals stay on file and release nothing. |
| 3, whole | Restore the step 3 snapshot into a NEW instance (separate approval) | Loses later TEST data. |
| 2 | `OGEVIA_SWITCH=januaryCode ... rollback-web`, then `rollback-api` (step 2 `RT2N8_DIR`) | `rollback-routes` does not apply. Roll the database back first. Old code on the new database is untested. |
| 1 | Read-only | |

## Cosmetic tooling leftovers
`integrated_pins.py` labels the expected ledger "0144 to 0154"; the runner's default `MIG`, `APP_BASE` and pin are old (set them as above); snapshots are named `...pre-0145...`; `db/verification/01_schema_version.sql` still expects 0088.

## Verified locally (PostgreSQL 16, synthetic, empty of real records)
- From a 0169 state (as TEST): each of 0170 to 0177 applied, rolled back and re-applied; re-apply schema identical. All eight rolled back newest first and re-applied: identical.
- Preflight SQL ran at 0169 (all but E2) and at 0177 (all).

**Not verified:** data with real content, the apply and switch scripts against AWS, and the new code on a 0169 database.
