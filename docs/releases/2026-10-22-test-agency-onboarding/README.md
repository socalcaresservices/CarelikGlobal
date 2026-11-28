# TEST agency onboarding (operator procedure) — status 2026-10-22

**TEST ONLY. Nothing here changes Production. As of this commit it is implemented and tested locally; it is NOT yet run against the live TEST environment** (that needs the owner in CloudShell; see "Run it").

## What exists
| Piece | File | Notes |
|---|---|---|
| The ONE onboarding procedure | `infra/aws/db/deploy/17_onboard_agency.sql` | parameterized, one transaction, refuses `ogevia_prd`, validates, proves the zero state, audits. `12_`/`13_prd_bootstrap_*` created the first production tenant and are history, not used again |
| TEST operator script | `scripts/h-test-agency.sh invite / onboard / verify / --restore-only` | invitation in the TEST pool; temporary security-group window pointed at `ogevia_sv_test` (the existing `window.sh`, now parameterized with `OGEVIA_WINDOW_TARGET=test`; production behaviour unchanged); API isolation checks with the new owner's token |
| Regression tests | `infra/aws/db/test/tenant-onboarding.db.test.ts` (13), `apps/sv-api/test/tenant-onboarding.api.db.test.ts` (6), script tests in `infra/aws/db/test/auth-cutover-scripts.db.test.ts` (7 new) | run the real SQL with the real psql |
| Production requirements | `PRODUCTION_ROLLOUT_REQUIREMENTS.md` | platform roles, support access, audit events, slug rules |

## Run it (CloudShell, us-west-2; every YELLOW step needs the owner's approval reference)
```
export OGEVIA_DEPLOY_APPROVAL=<reference>
export OGEVIA_TEST_OWNER_EMAIL=<a NEW inbox, not the production administrator's>
export OGEVIA_PRD_ADMIN_EMAIL=<the production administrator's email>      # only so the script can refuse it
bash h-test-agency.sh invite                  # type INVITE-TEST-OWNER
export OGEVIA_TEST_AGENCY_SLUG=<slug> OGEVIA_TEST_AGENCY_NAME='<name>' OGEVIA_EXPECT_HOST_IP=<admin host ip>
bash h-test-agency.sh onboard                 # type OPEN-5432-WINDOW-TEST-ONBOARD-AGENCY
# the owner signs in at the TEST site (set password, enrol the authenticator), copies the access token (not shown to anyone), then:
bash h-test-agency.sh verify
```
Expected `onboard` result: `ONBOARDED agency …`, `PASS the existing agencies' records are exactly as before`, `zero-state: clients=0 caregivers=0 shifts=0 visits=0 authorizations=0 reservations=0 | onboarding_requirements=5 owner_memberships=1`, `RESTORED (verified)`.

## Limits (stated plainly)
- Not run live. The login of the dedicated owner at the TEST site and the live API isolation checks are **NOT VERIFIED** until the steps above run.
- The slug of an existing TEST agency cannot be reused; there is no delete. To retire a TEST agency: owner-approved `status = 'suspended'` (not provided as a script).
- The sweep covers one-argument read functions; the other write/read functions rely on their own existing tests.
