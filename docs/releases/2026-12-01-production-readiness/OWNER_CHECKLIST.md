# Owner checklist: Release 2 go-live (2026-12-01)

Nothing here has been run in production. Production execution stays pending until you give a GO for an exact commit and feature list. "Evidence" points to `PRODUCTION_DECISION_EVIDENCE.md` (PDE), `SCOPE_CHECKLIST.md` (SC) and `PRODUCTION_ROLLOUT_PLAN_DRAFT.md` (PL).

## A. Decisions I need from you (one answer each; my recommendation first)
| # | Decision | Recommendation | Why / consequence |
|---|---|---|---|
| 1 | **AWS BAA / HIPAA.** Confirm the AWS Business Associate Addendum is accepted for account 300094796789 (AWS Artifact console, Agreements) and that counsel has reviewed the HIPAA position. | Confirm before any production change. | CLAUDE.md section 8: no production ePHI until the BAA/security gate is confirmed. I cannot see Artifact from here. Production already holds real data; this gate is yours and counsel's. |
| 2 | **Retention periods**, in years, per record class: visit and signature records, audit events, billing records, backups/snapshots (now 7 days), CloudWatch logs, evidence bucket. | Tell me your counsel's numbers; I will write them into the config and docs. I will not invent them. | Retention is not set in code by this release. It decides S3 lifecycle and log retention later. |
| 3 | **Review and merge.** PR #125 contains all of PR #124 (verified: #124's head `5d0eca70` is an ancestor of #125's head). Review #125, merge it into `main`, then close #124 if GitHub does not mark it merged. | Review #125 once; it is the one release candidate. | Production deploys the **merged commit**; I will verify its CI and give you its full SHA. Both PRs are drafts today; `main` has no required checks, so your review is the control. |
| 4 | **IAM permission** on the identity function: `cognito-idp:AdminDeleteUser` and `AdminUpdateUserAttributes` on the production user pool (PDE section B). | **Approve.** At launch only the withdraw-unused-invitation delete is reachable (guarded by a database check and the Cognito status `FORCE_CHANGE_PASSWORD`); the attribute update is unreachable without email. | If you decline, the `caregiverSignIn` switch must stay off and I will remove it from the change set. |
| 5 | **First launch without email, live SMS, readiness enforcement** (PDE E, F, D). | **Approve this split.** Launch 1 = everything else on. Launch 2 = email (needs SES production access, a production email function, bounce handling) and a later decision on SMS. Readiness enforcement is never switched on by a release. | What staff can do at launch is in section C. |
| 6 | **Five switches left off** although you asked for the entire build: `bulkImport`, `importRollback` (CSV import), `staffDuplicates` (duplicate-staff merge), `invitationBranding` (changes the sign-in pool's messages; needs a verified SES identity), `operationsReadiness`. | Leave all five for Launch 2; each is its own change. | Say "turn on X" per item if you want it in Launch 1 and I will add it to the change set with its own check. |
| 7 | **Payroll and billing comparison / parallel run, Patriot export, Sandata reconciliation, family access, second-agency onboarding.** | Not built, no brief exists (SC section 5). Tell me which you want next and for payroll/billing give me one de-identified closed pay period from your current system. | I cannot compare against data I do not have, and I will not fabricate a parallel run. |
| 8 | **Over-12-hour shifts** are refused from the moment migration 0133 is applied until the new web is published. | Accept; the window is minutes. | Shorter shifts are unaffected. |
| 9 | **The final GO**, in this form: "GO production for commit `<full SHA>`: migrations 0113 to 0133, new Handler code, switches ON (`list`), web publish. Not included: `list`." | Give it only after sections B and C are done. | I do not treat anything else as a GO. |

## B. Steps for you to run, one at a time (I stop after each until you paste the output)
**B1. Live route list** (read-only; reconciles the 6-route difference, PDE I). In CloudShell:
```bash
API=$(aws cloudformation list-stack-resources --stack-name Ogevia-prd-ServiceVerificationApi --query 'StackResourceSummaries[?ResourceType==`AWS::ApiGatewayV2::Api`].PhysicalResourceId' --output text) && aws apigatewayv2 get-routes --api-id "$API" --query 'Items[].RouteKey' --output json | python3 -c 'import json,sys; r=sorted(json.load(sys.stdin)); print(len(r)); print("\n".join(r))'
```
Expected: a number (276 expected) then one route per line. Paste all of it. Stop if it errors.

**B2. API route quota** (read-only; the plan needs 348 routes on one API). In CloudShell:
```bash
aws service-quotas list-service-quotas --service-code apigateway --query "Quotas[?contains(QuotaName,'Routes per API')].{name:QuotaName,value:Value}" --output table
```
Expected: a row "Routes per API" with a value of at least 348 (the repository notes a raise to 600). Stop and tell me if it is 300.

**B3. Production pre-flight** (read-only; uses the same approved access window as the ledger read). Tells me whether readiness enforcement is already on, whether duplicate emails exist (masked), the database size (restore time) and row counts. In CloudShell (you will TYPE the word it asks for):
```bash
cd ~ && rm -rf /tmp/cg && git clone -q --depth 1 -b claude/amazing-clarke-8b309z https://github.com/socalcaresservices/CarelikGlobal.git /tmp/cg && bash /tmp/cg/docs/releases/2026-11-20-test-plan/toolchain/PRD_READONLY_SQL.sh
```
Expected: `Type exactly  PRODUCTION-READ-PREFLIGHT  to continue:`, then rows labelled 1 to 5, then `ADMIN HOST RESTORED`. Stop if you see `RESTORE FAILED` and paste it.

**B4. At release time only** (after the GO; not now): the manual snapshot, the migration runs, `code`, `switches`, `web`. I will give each as one block with its expected output when you give the GO.

## C. What your office staff and caregivers can use at Launch 1 (see SC for the full 46-row table)
- **Can use:** everything in Release 2 except what needs email or live SMS: Care Team contact and sign-in administration (invitation change/cancel, contact email, remove app access), Authorization worklist, service addresses with history, NFC/QR home stickers with clock-in/out and client signature on the phone (copy-link signing; paper fallback), missing-signature and visit-verification reports, Coverage Readiness (screen and Check now), availability requests in Needs action, repeating-shift decisions, Dashboard hours by location, the 12-hour shift limit, in-app cover notifications.
- **Cannot use until Launch 2:** alert emails, the emailed signing link ("Email the link" answers "make a link and copy it instead"), "send verification to new address" for an active caregiver's sign-in email, the daily coverage digest, live texting.
- **Dormant until you switch it on:** readiness enforcement and the availability block / one-shift override that depend on it.
- **Behaviour changes on day one regardless of switches:** client create/edit needs a service city and 5-digit ZIP; one email address = one person (new writes only); an unset CPR/TB document type no longer blocks an approved caregiver (migration 0122); over-12-hour shifts need the confirm box.

## D. Owner reports, 2026-12-02 (OWNER-REPORTED; the pasted outputs for B1 and B3 are still needed as evidence)
- **B2 (route quota):** the owner reports the default for "Routes per HTTP API" (`L-65B5C802`) is 300 and that a raise to 600 is APPROVED. TEST already serves 349 routes in the same account and region, which would not be possible under an applied quota of 300, so the raise appears to be in effect; **the applied value has not been shown to me.** The `switches` step must not run until `aws service-quotas get-service-quota --service-code apigateway --quota-code L-65B5C802 --query Quota.Value` prints 600 (a quota of 300 would stop the change set at route 300 and CloudFormation would roll it back; nothing would be lost, but the release would fail).
- **B3 check 1 (readiness enforcement):** 0 rows from `organization_readiness_settings` means no agency has a settings row. VERIFIED in code (`readiness_enforced`, migration 0055:213-222): with no row, enforcement is OFF (report only) for CPR, TB, availability and the other document checks. The always-on checks (caregiver active, double-booking) apply regardless and are existing behaviour.
- **B3 duplicate email:** one duplicate reported. Migration 0121 only checks NEW writes and does not fail on an existing duplicate, so it does not block the release; the owner is fixing it in Care Team so alerts reach the right person.

## E. Updates 2026-12-02 (owner instructions recorded; OWNER-REPORTED unless stated)
- **BAA:** the owner reports the AWS BAA is active (accepted 2026-09-28). Decision 1 is closed on that basis (the agreement itself is in AWS Artifact; I have not seen it). **Before Launch 2:** confirm every AWS service that touches client data, including SES and AWS End User Messaging SMS, is HIPAA-eligible. I could not read the official AWS list from this session (aws.amazon.com is blocked here), so this is UNVERIFIED: see `LAUNCH2_AWS_REQUESTS.md` section 1 for what a search summary suggested and for the exact page to check. Being HIPAA-eligible does not make an application compliant.
- **Switches (decision 6):** the owner asked for TEST checks of bulkImport, importRollback, staffDuplicates and operationsReadiness, so the production change set now turns on **15 switches (81 routes)**; invitationBranding stays off (it needs a verified SES identity and changes the sign-in pool's messages).
- **Test-data purge:** the owner authorised a hard delete of ALL production shifts and ALL inactive caregivers (production is described as test data only), approval reference `OWNER-GO-PRD-SHIFT-PURGE-2026-12-01`. Tooling: `cleanup/PRD_DELETE_SHIFTS.sh` (dry run, snapshot gate under 2 hours, typed `PRODUCTION-DELETE-SHIFTS`), `cleanup/PRD_PURGE.sql`, `cleanup/PRD_PURGE_REPORT.sql`, tested locally with synthetic data (`apps/sv-api/test/prd-purge.db.test.ts`, 7 tests). **Expect blockers:** append-only guards on documents, compliance holds, work approvals and background-check events refuse deletes and the script never disables a guard; a caregiver who has any of those is blocked and reported, and the run stops (or, only if you set `OGEVIA_PURGE_SKIP_BLOCKED=1`, keeps that caregiver). Execution record (snapshot id, script checksum, output) is added here after the run.
- **New documents:** `RELEASE_NIGHT.md` (the command sheet), `TEST_BATCH.md`, `GO_TEXT.md`, `STAFF_NOTES.md`, `LAUNCH2_AWS_REQUESTS.md`.

## F. Snapshot record (OWNER-REPORTED CloudShell output, 2026-12-02)
Manual snapshot of `ogevia-prod-postgres`: **`ogevia-r2-prd-202612020916`**, status `available`, encrypted `True`, type `manual` (created about 09:16 UTC 2026-12-02). Gates: the purge accepts it only until about 11:16 UTC (2 hours); the migrations, code, switches and web accept it for 24 hours (about 09:16 UTC 2026-12-03). After that, take a fresh one. This snapshot is of the production instance as it stands before any release step; nothing has been changed since.

## G. Launch 2 status, 2026-12-02 (OWNER-REPORTED)
- **Item 2 (Launch 2 decisions): DONE.** SES production-access request submitted 2026-12-02, Under review (AWS: up to 96 hours). HIPAA eligibility of Amazon SES and "Amazon Pinpoint and End User Messaging" (voice and WhatsApp excluded) confirmed on AWS's list, checked 2026-12-02.
- **Bounce and complaint handling:** the owner approved the cost and asked for it to be built now (`BOUNCE_HANDLING.md`). **Production email stays off** until it is deployed and tested AND AWS approves. Each deployment step (the migration, the CDK change, the TEST stage, the production stage) needs its own explicit approval.
- Still open: retention periods (counsel); a physical NFC tag (R52); the toll-free number request (only if live texting is wanted: it does not enable texting by itself).
