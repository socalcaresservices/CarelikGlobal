# Email bounce and complaint handling (section 2.4 of LAUNCH2_AWS_REQUESTS.md)

**Status 2026-12-02: BUILT and tested locally; NOT APPLIED and NOT DEPLOYED anywhere.** Owner approved the cost. Production email stays OFF until this is deployed AND AWS approves the SES production-access request (submitted 2026-12-02, under review, owner-reported).

## What it does
1. SES publishes BOUNCE, COMPLAINT and REJECT events for the Ogevia configuration set to an SNS topic (encrypted with a customer-managed key; only SES from this account and this configuration set may publish).
2. The API Lambda is subscribed to the topic. It accepts a notification only from exactly the topic named in `EMAIL_EVENTS_TOPIC_ARN` and calls `ogevia_api.system_email_event`. It logs counts only, never an address.
3. The database decides: a **PERMANENT bounce or a complaint suppresses** the address; a transient or undetermined bounce and a reject are recorded only. Suppression stores a SHA-256 hash and a masked form (`j***@example.com`), never the address. The event log is append-only and a redelivered notification changes nothing.
4. A queued email or digest to a suppressed address is **skipped** (`skipped / suppressed`), never sent. A signing-link email or sign-in-change verification to a suppressed address is refused with `email_suppressed` (409) before anything is created; staff copy the link instead.
5. A delivery whose message bounced permanently is marked `failed` (`bounced`/`complaint`) with an audit row that holds the masked address only.
6. Staff see a notice on the caregiver's contact email in the Care Team profile: "Email to this address bounced, so Ogevia has stopped emailing it." (via `GET /v1/caregivers/{id}/signin-summary`, field `emailStatus`; absent if the migration is not applied, so the page still loads).
7. CloudWatch alarms on SES `Reputation.BounceRate` (> 4%) and `Reputation.ComplaintRate` (> 0.08%), account level.

## Files
Migration `0134_email_bounce_handling.sql` and rollback (class DATA-LOSS: drops the suppression list), `apps/sv-api/src/email-events.ts`, `config.ts`, `index.ts`, `routes.ts`, web `caregiver-signin-data.ts` / `caregiver-signin-admin.tsx`, CDK `service-verification-api-stack.ts` + `config.ts` (`notificationEmail.bounceHandling`). Tests: `infra/aws/db/test/email-bounce-0134.db.test.ts` (13), `apps/sv-api/test/email-events.test.ts` (6), `infra/aws/test/email-bounce-handling.test.ts` (3), web test (2).

## Limits, stated plainly
- **Alarms have no notification action yet.** They show in CloudWatch; wiring them to the observability alarm topic is a separate change.
- An address suppressed because of a complaint or bounce stays suppressed until an administrator removes the row; **there is no un-suppress screen** (add only if needed). SES's own account suppression list also applies.
- The SNS topic invokes the API Lambda directly; a poison message is ignored, a database failure makes SNS retry. No dead-letter queue.
- Not verified against real SES events: sandbox test with the SES simulator addresses (`bounce@simulator.amazonses.com`, `complaint@simulator.amazonses.com`) is required on TEST after deployment.

## To deploy (each step needs its own owner approval)
**TEST** uses the existing stage tool `TEST_R2_N8_SWITCH.sh` with the switch `emailBounce` (gate `diff_gate_rt2.py --stage stage8o`, tested on real synthesis). It changes ONLY: the new Handler code, the SES configuration set `Ogevia-prod-Email`, its BOUNCE/COMPLAINT/REJECT event destination, one KMS-encrypted SNS topic, the API's subscription and invoke permission, two SES alarms, the email function's configuration-set variable and send permission, and `EMAIL_EVENTS_TOPIC_ARN` on the Handler. No route, no switch, no recipient change. It then publishes the web (the bounced notice). Rollbacks: `rollback-web`, `rollback-routes` (removes the bounce infrastructure), `rollback-api`; the database is rolled back separately (`TEST_PENDING_LEDGER.sh rollback 0134`).
1. Migration 0134 applied and verified on TEST first (`TEST_PENDING_LEDGER.sh`; the stage script verifies it and refuses otherwise).
2. Run the stage (commands in the session that prepared it); then send to the SES simulator addresses and confirm a suppression row, a skipped queued email and the staff notice.
3. Production: only after TEST passes, SES is approved, and a production email stage with its own diff gate exists.
