# Production rollout plan for Release 2: DRAFT (nothing here has been run; production was not touched)

**Status: draft for owner review. This is not a deployment proposal.** Per `CLAUDE.md` and `docs/TESTING_AND_RELEASE_PROCESS.md`, no production deployment is proposed until the blockers in `ASSESSMENT.md` are closed, the release checklist (`docs/release-process/RELEASE_CHECKLIST_TEMPLATE.md`) is complete, and the owner gives an explicit GO. Production stacks are `Ogevia-prd-*`, database `ogevia_prd`; TEST is `Ogevia-prod-*` and `ogevia_sv_test`. The two must never be confused: every production step names the production resources explicitly and every TEST script refuses a production database name.

## 0. What is UNKNOWN about production (must be established read-only first)
- The production migration ledger: which of 0113 to 0133 are already applied. The TEST ledger is not evidence of production's.
- The production API route count and web build, and whether the earlier request-cleanup release is live there.
- The production email, SMS and SES state (sandbox or not), and which sender is verified.
- The production AWS BAA / HIPAA gate status (owner decision; blocker 3).
Step 1 below produces this; nothing else starts before it is reviewed.

## 1. Read-only inventory of production (no change)
Run the existing read-only inventory (`TEST_INVENTORY.sh` pattern, adapted for `Ogevia-prd-*`) and a ledger read. Output: ledger rows, stack status, route count, web version, SES status. Owner reviews it.

## 2. Pre-conditions (all must be true)
1. TEST acceptance complete with evidence for rows 1 to 60 and scripts 1 to 9, the NFC real-phone run, and the mailbox check.
2. Pilot validation and user acceptance done (phases C and D); release checklist complete; **explicit owner GO** recorded.
3. BAA / HIPAA gate and retention decisions made by the owner and counsel.
4. PR #125 reviewed and merged (PR #124 first); the production release commit is the merged commit, with its pins regenerated.
5. A fresh production RDS snapshot, verified available and under 24 hours old, and a recorded rollback reference for each step.

## 3. Order (each step separately approved, separately verified, separately reversible)
1. **Database, one migration per run, in numeric order, only those the production ledger lacks.** Each run: probe, apply, verify (the same ledger tool, pointed at production with its own production guard). Each migration is additive (see `infra/aws/db/pending/README.md`); the rollback for each is tested locally and was applied in TEST for none yet, so a production rollback is rehearsed in TEST first (pre-condition to add to the checklist).
2. **Code, every new feature switch OFF.** Deploy the API and web with all Release 2 switches OFF so production behaviour does not change; verify the route count equals the production baseline.
3. **Turn on one switch per run, smallest first,** in the order TEST used: addresses and offices, then the caregiver sign-in corrections (one IAM statement needs owner approval), coverage readiness, availability requests, scheduling enforcement, dashboard location, shift-length limit. After each: its acceptance script, then wait for the owner before the next.
4. **Not turned on at launch unless separately decided:** readiness enforcement (affects every caregiver and shift), alert email to real caregivers (needs SES production access), live texting (needs a provider decision), the daily digest email.

## 4. Stop conditions (stop and report, never push through)
A failed or unexpected gate (`EXPECTED-ONLY` not YES); a route count that differs from the expected; a migration verify with any failing check; an error rate or failed-sign-in alarm; any cross-agency read; a missing or stale snapshot. A stop leaves production exactly as it was, because each step is reversible and the previous step's rollback reference is kept.

## 5. Rollback
Code first (web, routes, API: the stage scripts' `rollback-web`, `rollback-routes`, `rollback-api`), then the database (`rollback <migration>` newest first). Rollback references are archived off CloudShell with checksums at every step (the TEST captures for stages 8e and 8f were lost when `/tmp` was cleared; this must not recur: archive immediately after each step).

## 6. Owner decisions needed to unblock this plan
The BAA/HIPAA gate and retention periods; the PR review and merge; the production switch order and which optional capabilities stay off; whether Managers and Schedulers may approve availability and overrides; the SES and SMS decisions. Nothing in this draft authorizes any of them.

## 7. Owner scope decision, 2026-12-01 (recorded; this is scope, not the release GO)
The owner decided that all of Release 2 goes live, **including NFC (R52)**, with adjustments afterwards if needed. Effect on this plan: step 3 gains NFC / home labels as a final switch; the NFC real-phone run (`NFC_DEVICE_RUN.md`) is no longer a pre-condition for deploying the code, and moves to the first production tag, with the NFC switch OFF until one physical tag has been tapped and the result recorded (rollback is switching it off). This does **not** replace pre-conditions 2 to 5 in section 2 (checklist, BAA/HIPAA, PR #125 review and merge, snapshot and production inventory); each still needs the owner's explicit confirmation and, for deployment, the explicit GO. No production action has been taken.

## 8. Production inventory, 2026-12-01 ~16:50 UTC (VERIFIED: owner-pasted output of `PRD_INVENTORY.sh`, read-only, account 300094796789, us-west-2)
- **Production API** `Ogevia-prd-ServiceVerificationApi`: UPDATE_COMPLETE 2026-11-22; handler last modified 2026-11-22 08:03 UTC, codeSha256 `222d1mJu4CJerUXQG36So64ZPA0p/YA8FDLqtgLOULU=`, nodejs24.x, db `ogevia_prd`; **276 routes** (TEST has 349: production is about 73 routes behind).
- **Production web** `Ogevia-prd-WebHosting`: last updated **2026-10-23**: the production web build is old; Release 2 is a large jump, not an increment.
- **Database** `ogevia-prod-postgres`: available, private, encrypted, 7-day backups, engine 18.3. Newest production snapshot is automated `rds:ogevia-prod-postgres-2026-12-01-12-14` (UTC); no manual production snapshot exists. The manual snapshots `ogevia-r2-0132/0133` are of the TEST instance.
- **SES: sandbox** (`ProductionAccess=false`, 200/day); verified identities: domain ogevia.com, admin.ogevia@gmail.com, footietree@gmail.com, gegemails@yahoo.com. Account-level, so TEST and production share it; alert email to real caregivers is not possible until production access is granted.
- **Still UNKNOWN:** the production migration ledger (needs a DB session; a production access change, owner approval required), the production web build contents, the AWS BAA status (AWS Artifact console, owner).
- Consequence: the release must be staged as migrations in numeric order from whatever the ledger shows, then code with all switches OFF, then switches one at a time. A manual production snapshot is taken immediately before the first step (the automated one is acceptable only as a fallback).

## 9. Production migration ledger, 2026-12-01 (VERIFIED: owner-pasted output of `PRD_LEDGER_READ.sh`; read-only transaction; admin host restored, "ADMIN HOST RESTORED" printed)
- Production ledger: **111 rows, newest 0112** (0001 to 0107, then 0109, 0110, 0111, 0112). Number 0108 is intentionally absent (production-alignment proposal, not in the ledger).
- **Production lacks 21 migrations: 0113 to 0133** (notifications, office branding, import history rollback, staff merge hardening, open-shift SMS, client service location, cover key, alert opens exact shift, one email one person, CPR/TB not a block, readiness override, NFC/QR, authorization worklist, service address history, caregiver sign-in admin, coverage readiness, sign-in change, availability attention, series date decisions, dashboard hours by location, shift-length limit).
- Order of work: manual production snapshot, then migrations 0113 to 0133 one per run in numeric order (probe, apply, verify, each with its rollback reference), then code with every switch OFF, then switches one at a time (NFC last).
- Open: the production ledger tool (a production-guarded counterpart of `TEST_PENDING_LEDGER.sh`) does not exist yet and must be built and reviewed before any apply; the production web build contents remain unknown.

## 10. Production ledger tool (built 2026-12-01; NOT RUN; syntax-checked only)
`docs/releases/2026-11-20-test-plan/toolchain/PRD_PENDING_LEDGER.sh probe|apply|verify|rollback <0113..0133>`: production counterpart of `TEST_PENDING_LEDGER.sh` (same prerequisite table, same one-transaction apply with its ledger row, same VERIFY_PENDING.sql). Added guards: account and reviewed RDS host/private/deletion-protected; admin host has exactly its one group before the access window and is restored on exit; database must be `ogevia_prd`; strict numeric order (every lower migration from 0113 recorded, none newer); apply needs `OGEVIA_DEPLOY_APPROVAL` (the owner GO reference), a **manual** snapshot of `ogevia-prod-postgres` under 24 hours old (`OGEVIA_PRD_SNAPSHOT`), and a typed word `PRODUCTION-APPLY-<migration>`; rollback only for the newest applied migration with `PRODUCTION-ROLLBACK-<migration>`. Unverified until its first read-only `probe` on production: `set local role ogevia_owner` as the production master user (it works on TEST), and `VERIFY_PENDING.sql` against the production schema. Not authorised to run `apply` until the owner records the release GO.

## 11. First run of the production ledger tool, 2026-12-01 (VERIFIED: owner-pasted output; READ-ONLY probe; nothing changed)
`PRD_PENDING_LEDGER.sh probe 0113`: database ogevia_prd, ledger 111 rows / newest 0112, 0113 rows 0, prerequisites missing none, lower migrations missing none, newer applied 0; `VERIFY_PENDING 0113 (absent): 60 checks, 0 failing`; `PROBE OK`; `ADMIN HOST RESTORED`. This confirms the tool's connection, order guard and VERIFY_PENDING.sql against the production schema for 0113. Still unverified: `set local role ogevia_owner` as the production master user (first exercised by `apply`, which is inside one transaction and rolls back on failure), and the probes for 0114 to 0133 (each only possible after its predecessor is applied).

## 12. Production code and web tooling (built 2026-12-01; NOT RUN; locally tested only)
`infra/aws/scripts/production-r2-release.sh code|web|rollback-code|rollback-web` with `production-r2-release.py` (modelled on the reviewed 2026-11-21 release, `production-0109-release.py`): **code** = the live production API template with ONLY the Handler Code replaced by the asset the TEST deploy of the same release already published (reviewed CloudFormation change set; routes, environment, IAM, auth unchanged; every Release 2 switch OFF), accepted only if its `index.js` sha256 equals the value the owner records from the TEST capture (`OGEVIA_EXPECT_JS_SHA256`); **web** = capture, publish through the existing `deploy-production.sh web`, verify; rollbacks restore the captured template/files. Guards: account, clean checkout at the release commit, manual snapshot under 24 h, private encrypted backup bucket, `OGEVIA_LEDGER_ATTESTED=0133` (only after `PRD_PENDING_LEDGER.sh verify 0133`), route count unchanged, Release 2 routes answer 404, TEST stack unchanged; typed words `DEPLOY-PRODUCTION-CODE`, `PUBLISH-PRODUCTION-WEB`, and the two rollbacks.
- **Tested here:** `infra/aws/test/production-r2-release.test.ts` (5 tests: patch on synthetic templates, refusals, shell guards before any AWS write). **Not tested here (needs AWS):** the change-set check against the real production stack, the asset copy, CloudFront verification.
- **Not covered, each needs its own reviewed stage:** turning on any switch (adds routes: a template change, not code-only), the 5-minute scheduled runs and the email function that alerts/coverage readiness/caregiver sign-in depend on, the one IAM statement for caregiver sign-in (owner approval), SES production access, SMS. NFC (`homeLabels`, 29 routes) is the last of these.
- **To record at release time:** the TEST capture's `index.js` sha256 (printed by the `assets` check) goes into the release checklist before `code` runs.
