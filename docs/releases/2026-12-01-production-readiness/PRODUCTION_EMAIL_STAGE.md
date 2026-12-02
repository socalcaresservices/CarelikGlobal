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

## Decisions I need from you (none can be assumed)
1. **From / Reply-To / sender identity.** TEST uses `Ogevia <scheduling@ogevia.com>` and the `ogevia.com` domain identity. Use the same for production? (Recommended: yes.) Reply-To address?
2. **Allow-list (1 to 10 addresses).** Production sends ONLY to these until a later step removes the list. Recommended: the three TEST addresses (admin.ogevia@gmail.com, footietree@gmail.com, gegemails@yahoo.com), each a verified SES identity (needed while SES is in the sandbox; preflight prints this).
3. **Queued backlog (important).** Production has had notifications on since Release 2, but no email function, so email deliveries may be queued. Once step 2 applies, the 5-minute sweep tries them: addresses NOT on the allow-list are refused and those deliveries are recorded as **permanently failed** (in-app notifications are unaffected; they are not re-sent later when recipients open up). `PRD_EMAIL_BACKLOG.sql` shows the counts (read-only, counts only). UNKNOWN until you run it.
   - Recommended: run the count first. If the backlog is small or you accept those emails being dropped, proceed with the allow-list. If you do not, wait for AWS to approve production access and do the open-recipients step instead (below).
4. **GO reference** for this stage (becomes `OGEVIA_DEPLOY_APPROVAL`), and the merged release commit.

## Order and commands (you run them; paste output back)
1. Read-only backlog count (existing approved production read window): `bash PRD_READONLY_SQL.sh PRD_EMAIL_BACKLOG.sql`.
2. Manual snapshot of `ogevia-prod-postgres`, then migration 0134: `PRD_PENDING_LEDGER.sh probe 0134`, `apply 0134` (type `PRODUCTION-APPLY-0134`), `verify 0134`.
3. `bash production-email-release.sh preflight` (read-only: account, stacks settled, snapshot, bucket private, nothing from this stage exists, SES facts). Required environment is listed at the top of the script.
4. `bash production-email-release.sh egress` (type `ENABLE-PRODUCTION-EMAIL-ROUTE`), then `bash production-email-release.sh email` (type `DEPLOY-PRODUCTION-EMAIL`).
5. Smoke test (I will prepare it with your GO): one email to an allow-listed address; one simulator bounce through the production configuration set.
Rollbacks: `rollback-email` (type `ROLLBACK-PRODUCTION-EMAIL`), then `rollback-egress` (type `ROLLBACK-PRODUCTION-EGRESS`). Each restores the captured template; a private backup is in the assets bucket under `ogevia-production-release/`. Sent mail cannot be recalled.

## Not built / not done (stated plainly)
- **Open-recipients step** (removing the allow-list so production emails real staff): NOT BUILT. It needs AWS to approve production access first (request under review since 2026-12-02, up to 96 h; `ProductionAccessEnabled` must be true) and your separate GO. I will build it when you ask; it is a one-variable change on the email function.
- SES reputation alarms have no alarm actions; nothing pages anyone. Un-suppress screen: not built. Live tests of queued-email skip, signing-link refusal, staff notice and a complaint event: not done on TEST.
- The planner refuses a template whose Handler code is not the code deployed on TEST (commit `6a945974…`, hash from the TEST capture), so you must record `OGEVIA_EXPECT_JS_SHA256` from that capture before step 4.
