# Live TEST onboarding: run sheet for review (nothing has been run)

**Status 2026-10-22: prepared and tested locally; NOT executed. Production and SoCal Care Services are not touched by any step. The commit is local (not pushed).**
Procedure code: `17_onboard_agency.sql` (the one onboarding implementation), `scripts/h-test-agency.sh`, `scripts/test-guard.sh`. Tests: `tenant-onboarding.db.test.ts`, `tenant-onboarding.api.db.test.ts`, the "H TEST agency onboarding" block in `auth-cutover-scripts.db.test.ts`.

## 1. The exact TEST resources (read them yourself first; commands in section 4)
| Resource | Value | Source |
|---|---|---|
| AWS account / region | `300094796789` / `us-west-2` | live checks so far |
| TEST sign-in pool | `us-west-2_849AYz5J7` (the shared pilot pool; Production left it on 2026-10-21) | config + your deploy output |
| TEST identity (invitation) function | `Ogevia-prod-IdentityAdmin` (must act on the TEST pool) | stack code; checked live by the script |
| TEST API stack / API id | `Ogevia-prod-ServiceVerificationApi` / `s0epy5rgzb` | inventory |
| TEST API handler Lambda | `Ogevia-prod-ServiceVerificationApi-Handler886CB40B-2ZkW4XDDj5vu` (read live 2026-10-22); must be named `Ogevia-prod-…`, must be named `Ogevia-prod-…`, serve `DB_NAME=ogevia_sv_test`, `OGEVIA_ENV=prod`, and trust the TEST pool | checked by the script |
| TEST database | `ogevia_sv_test` on RDS instance `ogevia-prod-postgres` | config |
| Temporary network access | ONE inbound rule, tcp 5432, from the admin host's own IP `10.20.132.179/32`, on the **shared** RDS security group `sg-00530a1f4f7648e65`; removed and verified by hash | window library |
| Admin host | EC2 tagged `ogevia-db-admin-temp`, group `sg-00e01e2ca80442c1f`, must already be running (the script never starts it) | window library |
| Existing TEST agencies | `ogevia-test-slice` (`7e570000-0000-4000-8000-000000000001`) and, if seeded, the synthetic pilot agency (`5c500000-0000-4000-8000-000000000001`) | seeds 02 and 04 |
| TEST site | `https://d2xumch5w0izfg.cloudfront.net` (`WebOrigin` of `Ogevia-prod-WebHosting`, read live 2026-10-22) | CloudFormation |
| NOT used, and detected | production pool (`Ogevia-prd-Auth` output), production API (`zk527zk4ua`), `Ogevia-prd-IdentityAdmin`, database `ogevia_prd`, SoCal Care Services | |

## 2. How each step is pinned to TEST (and what makes it stop)
| Step | Pinned by | Fails closed when |
|---|---|---|
| Boundary (every mode) | the production pool and API are READ and must differ from the TEST ones; `Ogevia-prd-IdentityAdmin` must act on the production pool | the production pool/API cannot be read, equals the TEST pool/API, or the production identity function is not on the production pool |
| Invitation | calls only `Ogevia-prod-IdentityAdmin`; it must act on the TEST pool; the email must have NO sign-in in the production pool and must not be `OGEVIA_PRD_ADMIN_EMAIL`; an email with an existing TEST sign-in is refused | any of those; wrong typed phrase (`INVITE-TEST-OWNER`) |
| Database connection | window library pointed at TEST (`OGEVIA_WINDOW_TARGET=test`): the TEST handler must serve `ogevia_sv_test` / `prod`; every psql call goes through a guard that accepts **only** `-d ogevia_sv_test` (refuses `ogevia_prd`, connection strings, `PGDATABASE`, a missing `-d`); the SQL itself refuses any database other than `expected_db` and refuses `ogevia_prd` outright | the handler is not the TEST function/database/pool; a call that is not exactly `ogevia_sv_test` (exit 97) |
| Security-group access | one /32 rule for the admin host only, verified added and verified removed (rule-set hash equals the recorded original); `--restore-only` after an interrupted run | the live admin IP differs from `OGEVIA_EXPECT_HOST_IP`, a rule for it already exists, the group changed in any other way |
| Onboarding SQL | one transaction; slug validated and unique; reserved names refused; the owner identity must not belong to ANY agency; the new agency must come out empty | anything unexpected: everything rolls back |
| Existing agencies unchanged | whole-row fingerprint of every other agency's operational tables before and after (a re-run excludes only the agency itself) | the fingerprints differ |
| API checks (`verify`) | TEST API address read from the TEST stack and must differ from the production API; the handler is re-checked; **both tokens' issuer must be the TEST pool before any request is sent** (a production token is never sent anywhere); only statuses and counts printed | a token not issued by the TEST pool, or any leak |

**The one honest limit:** the TEST and PRODUCTION databases live on the SAME RDS instance and share one security group. The temporary rule therefore opens the network path to the instance that also holds `ogevia_prd`; it cannot be narrower. What prevents any Production access is the layered guard above (TEST handler check, the psql argument guard, the SQL's own refusal, read-only first session), plus the rule being removed and verified. The master credential is the instance's one credential and is read into shell memory only.

## 3. Approval needed (nothing runs without it)
1. An approval reference for THIS change (for example `CR-2026-10-22-TEST-AGENCY`).
2. A dedicated test owner inbox that is not the production administrator's and has no production sign-in.
3. Agency slug and display name for the TEST agency (for example `test-agency-two` / `Test Agency Two`; slugs are permanent and reserved names are refused).
4. The admin host private IP (previously `10.20.132.179`; the script re-reads it live and refuses a mismatch).
5. Confirmation that the five default checklist rows are acceptable (you approved this).

## 4. Commands (CloudShell, us-west-2; upload the package, verify its checksum, unpack as before; run from `docs/releases/2026-10-22-test-agency-onboarding/scripts`)
**A. Read-only confirmation of the resource values above (changes nothing):**
```
aws cognito-idp describe-user-pool --user-pool-id us-west-2_849AYz5J7 --region us-west-2 --query 'UserPool.[Name,MfaConfiguration,AdminCreateUserConfig.AllowAdminCreateUserOnly]' --output text
aws lambda get-function-configuration --function-name Ogevia-prod-IdentityAdmin --region us-west-2 --query 'Environment.Variables.COGNITO_USER_POOL_ID' --output text
aws cloudformation describe-stacks --stack-name Ogevia-prod-ServiceVerificationApi --region us-west-2 --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text
FN=$(aws cloudformation list-stack-resources --stack-name Ogevia-prod-ServiceVerificationApi --region us-west-2 --output json | jq -r '[.StackResourceSummaries[] | select(.ResourceType=="AWS::Lambda::Function" and (.LogicalResourceId | startswith("Handler")))][0].PhysicalResourceId'); echo "$FN"   # exactly one name; the same selection the script uses
aws lambda get-function-configuration --function-name "$FN" --region us-west-2 --query 'Environment.Variables.{db:DB_NAME,env:OGEVIA_ENV,pool:COGNITO_USER_POOL_ID}' --output table
aws cloudformation describe-stacks --stack-name Ogevia-prod-WebHosting --region us-west-2 --query "Stacks[0].Outputs[?OutputKey=='WebOrigin'].OutputValue" --output text
aws cloudformation describe-stacks --stack-name Ogevia-prd-Auth --region us-west-2 --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue" --output text   # PRODUCTION pool: must DIFFER from the TEST pool
```
Expected: the TEST pool is `us-west-2_849AYz5J7` for both the pool and the identity function; the handler shows `db=ogevia_sv_test`, `env=prod`, `pool=us-west-2_849AYz5J7`; the production pool printed last is `us-west-2_FHJoX71ca` (different).

**B. Invitation (YELLOW, one email):**
```
export OGEVIA_DEPLOY_APPROVAL=<reference>
export OGEVIA_TEST_OWNER_EMAIL=<dedicated test inbox>
export OGEVIA_PRD_ADMIN_EMAIL=<the production administrator's email>     # an extra guard; the script also checks the production pool itself
bash h-test-agency.sh invite            # type INVITE-TEST-OWNER
```
**C. Onboarding (YELLOW: the temporary window, then one agency):**
```
export OGEVIA_TEST_AGENCY_SLUG=<slug> OGEVIA_TEST_AGENCY_NAME='<display name>' OGEVIA_EXPECT_HOST_IP=<admin host ip>
bash h-test-agency.sh onboard           # read the proposal; type OPEN-5432-WINDOW-TEST-ONBOARD-AGENCY
```
Expected: `ONBOARDED agency …`, `PASS the existing agencies' records are exactly as before`, `zero-state: clients=0 caregivers=0 shifts=0 visits=0 authorizations=0 reservations=0 | onboarding_requirements=5 owner_memberships=1`, `RESTORED (verified)`. Keep a second CloudShell tab ready: `bash h-test-agency.sh --restore-only` if the session dies while the window is open.
**D. The owner signs in at the TEST site** (password, authenticator), then (READ-ONLY, tokens never shown):
```
bash h-test-agency.sh verify            # asks for the new owner's token and, optionally, an existing TEST user's token
```
Expected: `the new owner belongs to exactly ONE agency, as its owner`, empty clients/caregivers/visits, nothing returned for the existing agencies, `API ISOLATION CHECKS PASSED`.

## 5. Rollback
Nothing here deletes data. The temporary rule is removed by the script (or `--restore-only`). The TEST agency, if unwanted, is retired by an owner-approved `status = 'suspended'` (no script is provided; there is no delete path). The invited TEST sign-in can be disabled in the TEST pool; Production and SoCal Care Services are not involved.
