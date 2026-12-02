# Production email stage (Release Train 2, section 2.4) — PREPARED, NOT RUN

**Status 2026-12-02: PREPARED and tested locally. NOT applied, NOT deployed.** Production is unchanged and production email is OFF. Nothing here runs without the owner's separate, explicit GO for each step.
Tooling: `infra/aws/scripts/production-email-release.sh` + `.py` (modeled on `production-r2-release.sh/.py`), read-only SQL `docs/releases/2026-11-20-test-plan/toolchain/PRD_EMAIL_BACKLOG.sql`,
tests `infra/aws/test/production-email-release.test.ts` (9, real synthesized templates). What was run: local synthesis with the script's own config edit (`cdk synth`), the planner on that output, unit tests, lint, typecheck. Nothing touched AWS.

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
- **Open-recipients step** (removing the allow-list so production emails real staff): NOT BUILT. It needs AWS to approve production access first (request under review since 2026-12-02, up to 96 h; `ProductionAccessEnabled` must be true) and your separate GO. I will build it when you ask; it is a one-variable change on the email function.
- SES reputation alarms have no alarm actions; nothing pages anyone. Un-suppress screen: not built. Live tests of queued-email skip, signing-link refusal, staff notice and a complaint event: not done on TEST.
- The planner refuses a template whose Handler code is not the code deployed on TEST (commit `6a945974…`, hash from the TEST capture), so you must record `OGEVIA_EXPECT_JS_SHA256` from that capture before step 4.
