# Production email stage (Release Train 2, section 2.4) — PREPARED, NOT RUN

**Status 2026-12-02: DEPLOYED to production, allow-listed, owner-run (pasted output); SMOKE TEST PASSED except the inbox check (owner to confirm).** Release commit `e76deb82c8fff753b97de6319a34676f9c3407fd` (PR 131 fixed a script bug the stage's own safety check caught before any AWS change; PR 130 first release candidate cc999457 was not used for the deploy). Production email is limited to the two allow-listed addresses; real staff do not receive email.
Tooling: `infra/aws/scripts/production-email-release.sh` + `.py` (modeled on `production-r2-release.sh/.py`), read-only SQL `docs/releases/2026-11-20-test-plan/toolchain/PRD_EMAIL_BACKLOG.sql`,
tests `infra/aws/test/production-email-release.test.ts` (16, real synthesized templates). What was run: local synthesis with the script's own config edit (`cdk synth`), the planner on that output, unit tests, lint, typecheck. Nothing touched AWS.

## What the stage changes (reviewed shapes; anything else is refused and the change set is deleted)
| Step | Stack | Change |
|---|---|---|
| 0 | database `ogevia_prd` | Migration 0134 (`PRD_PENDING_LEDGER.sh`, snapshot first). Additive: suppression table, event log, functions. Harmless until the Handler variable exists. |
| 1 `egress` | `Ogevia-prod-NetworkEgress` (TEST-owned, shared) | ONE in-place edit: the Lambda VPC endpoint policy admits `Ogevia-prd-NotificationEmail`. No replacement, no new resource, no cost. TEST is touched only by this one policy entry. |
| 2 `email` | `Ogevia-prd-ServiceVerificationApi` | +14 resources: email function, role, policy, log group; bounce path (CMK key + alias, encrypted SNS topic + policy, API subscription, SES configuration set `Ogevia-prd-Email`, event destination BOUNCE/COMPLAINT/REJECT, two reputation alarms with no actions). Handler: code replaced with the asset accepted on TEST (hash you record), three variables (`EMAIL_FUNCTION_NAME`, `APP_ORIGIN`, `EMAIL_EVENTS_TOPIC_ARN`), one invoke statement. No route added. |

Recurring cost: SNS/SES/KMS key (about $1/month) and email volume; the key is the only fixed item. UNKNOWN: exact total; small at this volume.

## Owner decisions (2026-12-02)
- **GO reference:** `OWNER-GO-PRD-EMAIL-2026-12-02` (owner-given). **Release commit:** the `main` commit after the owner merges PR 130 (not yet merged; Claude does not merge).
- **Sender:** `SoCal Care Services <admin@socalcareservices.com>`; Reply-To `admin@socalcareservices.com`. Sender identity: the verified `socalcareservices.com` domain identity or the `admin@` address identity. UNVERIFIED: SES state and identities not yet checked (owner-run read-only check, then paste output).
- **Allow-list:** `admin@socalcareservices.com,socalcaresservices@gmail.com` (the Gmail address has a double "s", as the owner wrote it). In the SES sandbox each must be a verified recipient identity.
- **Backlog:** the ENTIRE existing queued backlog is HELD (not sent, not failed) by `PRD_EMAIL_HOLD.sh hold` immediately before the `email` step. Held rows are kept and can be restored with `restore`. Emails newly queued after the hold for addresses off the allow-list are still refused and recorded as failed during the allow-list period (in-app notifications are unaffected); re-run `hold` before the smoke test if you want those parked too.
- Owner approved all six steps on 2026-12-02: merge, SES check, two test emails, backlog hold, production stage, smoke test. Each command still needs the owner to run it and type its confirmation word.

## Order and commands (you run them; paste output back)
0. Read-only SES check and the two direct test emails (owner-run; commands in the chat). Read-only backlog count: `bash PRD_READONLY_SQL.sh PRD_EMAIL_BACKLOG.sql`.
2. Manual snapshot of `ogevia-prod-postgres`, then migration 0134: `PRD_PENDING_LEDGER.sh probe 0134`, `apply 0134` (type `PRODUCTION-APPLY-0134`), `verify 0134`.
2b. Immediately before step 4: `bash PRD_EMAIL_HOLD.sh hold` (type `HOLD-PRODUCTION-EMAIL-BACKLOG`; needs the GO reference and the same fresh snapshot). It prints counts before and after, and rolls back if any deliverable row remains. Tested on the real schema (`infra/aws/db/test/email-hold.db.test.ts`, 4 tests). On RDS it sets `row_security = off`; if the master role is not allowed, the script fails closed and nothing is changed.
3. `bash production-email-release.sh preflight` (read-only: account, stacks settled, snapshot, bucket private, nothing from this stage exists, SES facts). Required environment is listed at the top of the script.
4. `bash production-email-release.sh egress` (type `ENABLE-PRODUCTION-EMAIL-ROUTE`), then `bash production-email-release.sh email` (type `DEPLOY-PRODUCTION-EMAIL`).
5. Smoke test (I will prepare it with your GO): one email to an allow-listed address; one simulator bounce through the production configuration set.
To release the held backlog later (only if you decide to): `bash PRD_EMAIL_HOLD.sh restore` (type `RESTORE-PRODUCTION-EMAIL-BACKLOG`).
Rollbacks: `rollback-email` (type `ROLLBACK-PRODUCTION-EMAIL`), then `rollback-egress` (type `ROLLBACK-PRODUCTION-EGRESS`). Each restores the captured template; a private backup is in the assets bucket under `ogevia-production-release/`. Sent mail cannot be recalled.

## Not built / not done (stated plainly)
- **Open-recipients step** (`production-email-release.sh open`): DEPLOYED 2026-12-02 (see Production evidence, open step). Original description: Removes the allow-list so production emails real staff and caregivers. AWS production access is already granted; wait until the `socalcareservices.com` domain shows DKIM `SUCCESS` (the script refuses otherwise unless `OGEVIA_ACCEPT_UNVERIFIED_DOMAIN=yes`).
  - Change: ONE in-place edit to `Ogevia-prd-ServiceVerificationApi`: the email function loses the `SES_ALLOWED_RECIPIENTS` variable, and its send policy loses the two recipient identity ARNs (the sender identity stays). No new resource, no cost, no replacement. The planner (`open-delta`/`open-changes`) refuses any other difference, and the change set is deleted if its shape differs.
  - Type `OPEN-PRODUCTION-EMAIL` to execute; `rollback-open` (type `ROLLBACK-PRODUCTION-OPEN`) restores the allow-list.
  - Consequences: queued and future emails go to real recipients. Held backlog stays held until `PRD_EMAIL_HOLD.sh restore`. Emails the sweep generated during the allow-list period for off-list recipients were recorded as permanently failed and are NOT recovered by restore. Sent mail cannot be recalled. Bounces/complaints are suppressed automatically (migration 0134).
  - First attempt 2026-12-02 (release commit `4bc25969`, GO `OWNER-GO-PRD-EMAIL-OPEN-2026-12-02`): the planner refused the real change set because CloudFormation also listed the API function's `HandlerPolicy` as a dynamic re-evaluation (`PolicyDocument`, `Dynamic/ResourceAttribute`; it refers to the email function). The change set was deleted and nothing changed. The planner now accepts exactly that one shape (a follow-up commit); everything else is still refused.
  - Tested: 16 tests in `infra/aws/test/production-email-release.test.ts` on real synthesized templates (accepts the exact delta, refuses variants, sender also on the allow-list); real `cdk synth` with the script's own config edit plus `open-delta`. Nothing touched AWS.
- **SES alarm actions** (`production-email-release.sh alarms`): DEPLOYED 2026-12-03 and tested (see Production evidence, alarms step). The two SES reputation alarms notify `admin@socalcareservices.com`.
- (superseded) SES reputation alarms have no alarm actions; nothing pages anyone. Un-suppress screen: not built. Live tests of queued-email skip, signing-link refusal, staff notice and a complaint event: not done on TEST.
- The planner refuses a template whose Handler code is not the code deployed on TEST (commit `6a945974…`, hash from the TEST capture), so you must record `OGEVIA_EXPECT_JS_SHA256` from that capture before step 4.

## Production evidence (2026-12-02, owner-run in CloudShell, GO `OWNER-GO-PRD-EMAIL-2026-12-02`)
| Step | Result |
|---|---|
| SES | account out of the sandbox (`ProductionAccessEnabled` true, review GRANTED, case 179621741700759); sender `admin@socalcareservices.com` and the Gmail test address verified; domain `socalcareservices.com` still PENDING (DNS), so mail shows "via amazonses.com / unverified" until the DKIM records are added |
| Snapshot | manual `ogevia-prd-email-202612021753` of `ogevia-prod-postgres` |
| Migration 0134 | applied on production, ledger 132 to 133 rows, 16 checks 0 failing, checksum `c8519f27...` equals TEST |
| `egress` | endpoint policy now admits `Ogevia-prd-NotificationEmail` (one in-place change). A first attempt stopped before any change on a script bug (fixed in PR 131); a second run of the step stopped on "already admitted" (safe) |
| Backlog hold | ran; 0 queued, retrying or stuck email deliveries existed, 0 held |
| `email` | change set matched the reviewed shape; Handler code equals the TEST-accepted code; 357 routes unchanged |
| Smoke 5a | two allow-listed addresses `ok:true` (message ids returned); an off-list address refused `recipient_not_allowed` |
| Smoke 5b | simulator bounce through `Ogevia-prd-Email`: Handler logged `email_event records 1, processed 1, suppressed 1` |
NOT VERIFIED: the two inboxes (sender name, delivery, reply address of the function-sent messages); complaint event; queued-email skip and signing-link refusals on production; any message to real staff.

## Production evidence, open step (2026-12-02, owner-run in CloudShell, GO `OWNER-GO-PRD-EMAIL-OPEN-2026-12-02`)
| Step | Result |
|---|---|
| Domain | `socalcareservices.com` DKIM SUCCESS / verified (owner-reported); two fresh test emails to the allow-listed inboxes arrived and a reply was received (owner-reported; sender name and DKIM/SPF `PASS` lines not itemised) |
| Release commit | `6aa1987a77672f58e13700c98e349ac818808dba` (PR 134). First attempt at `4bc25969` stopped at the planner: the real change set also listed the API function's `HandlerPolicy` as `Dynamic/ResourceAttribute`; change set deleted, nothing changed. PR 134 accepts exactly that shape |
| Snapshot | manual `ogevia-prd-open-202612022036` (79 min old at the run) |
| Backlog hold | ran twice; 0 held, 0 queued rows; the backlog stays held (empty) |
| `open` | planner `PASS` (delta and change-set shape); private backup `s3://cdk-hnb659fds-assets-300094796789-us-west-2/ogevia-production-release/open-202612022154/open-before.tgz`; after-check: `Ogevia-prd-NotificationEmail` has no recipient allow-list |
NOT VERIFIED: a send to an address that was not on the allow-list (simulator check pending); first real notification email; bounce/complaint handling on real mail. Rollback: `rollback-open` (type `ROLLBACK-PRODUCTION-OPEN`, `WORK=/tmp/prdwork/open-202612022154`, same variables).

## SES alarm actions (optional step after open): DEPLOYED 2026-12-03
What it does: ONE reviewed change to `Ogevia-prd-ServiceVerificationApi`: +3 resources (SNS topic `Ogevia-prd-SesAlarms`, its topic policy, one email subscription to `OGEVIA_ALARM_EMAIL`) and the two SES alarms (`Ogevia-prd-Ses-BounceRate`, `-ComplaintRate`) gain one alarm action and one OK action pointing at that topic. Nothing is deleted; no email, code, route, database or recipient change. Cost: about zero.
Why the topic policy has an explicit CloudWatch allow: a CloudFormation topic policy REPLACES the topic's default policy and CDK adds no CloudWatch statement for a same-account alarm; with only the HTTPS-only deny, CloudWatch would be refused and no alarm email would ever arrive. The planner refuses a topic policy without that allow (scoped to account and `alarm:Ogevia-prd-Ses-*`) and refuses any other statement.
The topic is not KMS-encrypted (CloudWatch cannot use the AWS-managed SNS key); messages carry a metric name and threshold only.
Commands (after `open`; same checkout, WORK, GO and variables as `open`, plus `OGEVIA_ALARM_EMAIL=<address>`): `bash production-email-release.sh alarms` (type `APPLY-PRODUCTION-SES-ALARMS`). Afterwards click "Confirm subscription" in the email AWS sends to that address; alarm emails arrive only after that. Rollback: `rollback-alarms` (type `ROLLBACK-PRODUCTION-SES-ALARMS`).
Tested: 20 tests in `infra/aws/test/production-email-release.test.ts` on real synthesized templates (accepts the exact delta; refuses another address, a repeat, an extra change, an encrypted topic, a missing CloudWatch allow, a wildcard principal; change-set shape); real `cdk synth` with the script's own edit for `open` and `alarms` plus `alarms-delta`; full infra suite 1070 tests, lint, typecheck. NOT run on AWS. UNKNOWN until run: that an alarm email actually arrives (a test needs an alarm to change state, e.g. `aws cloudwatch set-alarm-state`).

## Production evidence, alarms step (2026-12-03, owner-run in CloudShell, GO `OWNER-GO-PRD-EMAIL-ALARMS-2026-12-03`)
| Step | Result |
|---|---|
| Release commit | `1e814ebd3baa86f1223c8337cfd9c6d57270ce9f` (PR 137). Two earlier attempts stopped before any change: (1) the planner refused because the live alarms carry the `ogevia:deployment-status` tag stamped with the email stage's GO reference (only that tag differed; fixed narrowly in PR 137); (2) a confirmation was not typed after a `tee` pipe garbled the prompt order. Nothing changed in either |
| Before | no `SesAlarm*` resources; both alarms had 0 alarm and 0 OK actions (read-only check) |
| `alarms` | planner `PASS` (delta, then change set: three additions and two in-place alarm modifications); private backup `s3://cdk-hnb659fds-assets-300094796789-us-west-2/ogevia-production-release/alarms-202612030239/alarms-before.tgz` (the applying run made its own backup); script after-check passed (`SES ALARMS WIRED`) |
| Subscription | email subscription to `admin@socalcareservices.com` confirmed (owner-reported) |
| Test | `set-alarm-state` ALARM on `Ogevia-prd-Ses-BounceRate`; the alarm email arrived (owner-reported) |
NOT VERIFIED: the later automatic OK email; any alarm caused by real bounce or complaint rates. Rollback: `rollback-alarms` (type `ROLLBACK-PRODUCTION-SES-ALARMS`, `WORK=/tmp/prdwork/alarms-202612030239`, same variables).
