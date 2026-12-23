# AWS TEST: apply migration 0155 (owner-run in CloudShell)

Authorised by the owner on 2026-12-23: apply 0155 to **TEST only**. Not production. Not applied yet: this session cannot reach AWS, so the steps below are run by you.
What 0155 is: logic only (replaces `get_monthly_chain_report`, adds a required reason to `approve_billing_rounding_adjustment`). No table is created or changed, no record is touched. Rollback is logic only and tested.

Prerequisites (from the earlier window, VERIFIED): TEST ledger is 153 rows, latest 0154. Tooling here is from the commit named in `PROPOSED_INTEGRATED_PINS_<sha8>.json` (newest file in this folder).

## 1. Get the tooling (sparse clone, as before, then your approval reference)
```bash
cd ~ && rm -rf ogevia-tool && git clone --depth 1 --filter=blob:none --sparse --branch claude/ogevia-service-delivery-switch https://github.com/socalcaresservices/CarelikGlobal.git ogevia-tool && cd ogevia-tool && git sparse-checkout set docs/releases/2026-12-21-service-delivery-utilisation docs/releases/2026-11-20-test-plan/toolchain infra/aws/db/pending && git log -1 --format=%H
```
Send me the printed commit. (Do not apply from any other commit.)

## 2. Fresh snapshot (the tool refuses without one under 24 hours old)
```bash
SNAP=ogevia-test-pre-0155-$(date -u +%Y%m%d%H%M); echo $SNAP; aws rds create-db-snapshot --region us-west-2 --db-instance-identifier ogevia-postgres --db-snapshot-identifier $SNAP --query 'DBSnapshot.Status' --output text && aws rds wait db-snapshot-available --region us-west-2 --db-snapshot-identifier $SNAP && echo READY $SNAP
```

## 3. Probe (read-only), apply, verify
Use your usual TEST database session settings (PGHOST, PGPORT, PGUSER, PGPASSWORD, `PGDATABASE=ogevia_sv_test`).
```bash
cd ~/ogevia-tool && export REPO=$PWD T=docs/releases/2026-11-20-test-plan/toolchain && bash $T/TEST_PENDING_LEDGER.sh probe 0155
```
Expect: `ledger (rows/last): 153/0154`, `prerequisites missing: none`, `PROBE OK`.
```bash
export OGEVIA_DEPLOY_APPROVAL="owner 2026-12-23 apply 0155 TEST" OGEVIA_TEST_SNAPSHOT=<the READY snapshot id> && bash $T/TEST_PENDING_LEDGER.sh apply 0155 && bash $T/TEST_PENDING_LEDGER.sh verify 0155
```
Expect: `APPLIED 0155 …` then `VERIFIED 0155 …` (2 checks, 0 failing). If anything prints STOP, nothing changed (one transaction); send me the output.

## 4. Look at the result (read-only), then send me the output
```bash
bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_READONLY_BILLING_TRACE.sh 2026-12-01 2026-12-31
```
Section D lists the decisions behind the two 1-minute approvals. Then in the web app, **Reports → Monthly reconciliation, December**: expect Billable (signed) 0, Accepted late 4, Pending review 3 ("2 accepted by a reviewer" if section D confirms), Check "Adds up".
**Important:** the web and API in TEST still run the older build, which ignores the new columns, so the new Chain columns appear only after the application is deployed from this commit. That deployment is a **separate approval**. Applying 0155 alone is safe with the old build (the older screens keep working; the one behavioural change is that approving a rounding adjustment now requires a reason, and the older screen does not send one, so until the new web build is deployed a rounding approval would be refused. No rounding policy exists on TEST, so nothing is waiting to be approved).

## Rollback (TEST, logic only)
```bash
bash $T/TEST_PENDING_LEDGER.sh rollback 0155
```
(needs `OGEVIA_DEPLOY_APPROVAL`). Or restore the snapshot above.

## Not authorised by this approval
Deploying the web/API, merging PR #159, enabling any release switch, activating a rounding policy (payer rule UNKNOWN), anything in production.
