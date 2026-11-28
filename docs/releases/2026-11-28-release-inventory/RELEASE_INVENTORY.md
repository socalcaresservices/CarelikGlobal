# Ogevia production release inventory and recommendation (2026-11-28)

**Method and limits.** Computed from git (all `origin/*` fetched 2026-11-28), the GitHub pull-request list and CI check runs, and the repository's own release records. Production state below is what the **release records** say was deployed; this session has **no AWS access**, so nothing was re-read live (UNKNOWN until the owner's read-only captures). Evidence tags: VERIFIED = read in git/CI today; RECORDED = stated in a repository release record; UNKNOWN = needs a live read or an owner decision. No feature is listed as existing unless a file path is named.

## 0. Repository state
| Item | Result |
|---|---|
| `main` | `cb3c8723` (merge of PR #126). Contains the whole production lineage up to release commit `c7691b63` (VERIFIED: `merge-base --is-ancestor` = yes) plus the stabilization work merged by PR #123 (`698ae23b`). |
| Remote branches | 124. **31** fully merged into `main`; **93** not fully merged, of which **81** are October-era lines (last commit before 2026-11-01: superseded pilot/test branches, no unique release value found) and **12** have commits since 2026-11-01 (section 5). |
| Open PRs | 33 (draft or stacked, except a few stale October non-drafts). Releasable: **#124**, **#125**. Blocked: **#122** (CI failing; migration 0086 collides with production's 0086). Obsolete/stacked (recommend close after owner confirms): #43, #51–#73 (October pilot-era stacks), #98–#101, #103–#109, #120. Small and clean: #110 (save-to-phone help, `1bd7f28a`), #121 (copyable cover-shift text, `468eeefe`). |
| Local-only commits | Only mine: `6b009586` (agency onboarding tooling). **Pushed today** to `claude/determined-franklin-on6umd` (no deployment). Other sessions' local commits cannot be seen from here. |
| Merge conflicts | `6b009586` merges **clean** with `main`, with PR #124 and with PR #125 (`git merge-tree`). #125 contains #124 (its own PR text) and merges clean into `main` (GitHub `mergeable_state: clean`). |
| CI (GitHub Actions: `validate`, `harness`, `postgres`) | #125 head `ef5b116e` **all success** (2026-11-28); #124 head `5d0eca70` **all success** (2026-11-27); #122 head `cbceb5f7` **validate and postgres FAILED**. |

## 1. Already in Production (RECORDED; commit `c7691b63`, database ledger 0001-0112 minus 0108, web published from it)
Records: `docs/releases/2026-11-23-deployment-audit/AUDIT.md`, `docs/releases/2026-11-01-prd-0088/DEPLOYED_RECORD_PRD.md`, `docs/releases/2026-11-15-signin-override-production/DEPLOYED_RECORD_PRD.md`, `docs/stabilization/executive-summary.md`.
- **Service Verification core** (start/end, server time, confirmation, signatures, locked visits, corrections, authorizations, billing review): `apps/sv-api/src/routes.ts`, `infra/aws/db/migrations/0001-0085`. Deployed on AWS; production sign-in verified by the owner 2026-11-01 and by me 2026-10-22 (full login worked after the header fix, `4f4488c`).
- **Production sign-in separation** (own Cognito pool `us-west-2_FHJoX71ca`, MFA on, API trusts only it, shared pool forbidden): `infra/aws/lib/auth-stack.ts`, `config.ts`; user-verified 2026-10-21/22 (`9e8582b`, `4f4488c`, both in `main`).
- **Staff management, staff types, readiness approve-for-work** (0086-0088), **sign-in override** (0090, 2 routes, 2026-11-15), **request cleanup** (0109), **Offices** (0110), **office assignments, counties, colours** (0111), **assignment history** (0112): `docs/releases/2026-11-21-offices`, `2026-11-22-office-assignments`; switches ON in `infra/aws/lib/config.ts` (production block).
- UX redesign and navigation, sorting on Documents/Care requests/Clients/Caregivers/Staff/Billing review/Reports, export ordering, caregiver picker, shift drawer, error messages, Active/History schedule, corrected-invitation tool (used once), app icon: audit table items 1-27.
- **Open item (owner):** the 2026-11-22 release is "not yet confirmed by the owner in the production app" (`executive-summary.md`).

## 2. Built but not deployed
| Work | Where (branch / commit / PR) | State |
|---|---|---|
| Stabilization on `main` after `c7691b63`: sorting completion (`94386b97`), dependency security (5 production advisories to 0; zod 4, react-router, qs: `e39304a5`, `3900474a`), config alignment, **branded-invitation renderer** (`44fa813e`, pool setting OFF), schema-fingerprint tool, 0108 *proposal* (not applied) | `main` `cb3c8723`; PRs #123, #126 (merged) | Merged to `main`; **not deployed; no TEST run of this commit** (`executive-summary.md`: readiness 7/10 for a web-only release) |
| **Release Train 2** (migrations 0113-0123): cover-shift notifications (in-app + SES email, `apps/sv-api/src/notify.ts`, 0113), **branded invitations** (Cognito custom-message trigger `apps/sv-api/src/custom-message-handler.ts`, per-office look 0114), bulk import with XLSX (0115), staff merge wizard (0116), **open-shift SMS with a mock sender** (`apps/sv-api/src/sms.ts`, 0117), client service location (0118), alert/readiness fixes (0119-0123), ops readiness page, sorting, dependency fixes | branch `feature-completion-phase-2` @ `5d0eca70`, **PR #124** (95 commits, +19,493/-600) | CI green; **all switches OFF; no migration applied anywhere; not verified on TEST**; no real SES send, live Cognito trigger or device check (PR text) |
| **Release 2 integration** = #124 plus **NFC/QR visit verification** (0124: `infra/aws/db/pending/migrations/0124_nfc_qr_visit_verification.sql`, `apps/web/src/aws/client-qr.tsx`, `infra/aws/db/test/nfc-qr-visit-0124.db.test.ts`), **Authorization Worklist** (0125; `apps/web/src/aws/authorization-worklist-page.tsx`, route `GET /v1/authorization-worklist`), service-address history (0126), CSV/Excel/Print exports, office filter on six reports, **compliance package** `docs/compliance/` (retention policy draft, HIPAA, BAA, security checklists) | branch `claude/amazing-clarke-8b309z` @ `ef5b116e`, **PR #125** (127 commits, +27,573/-616; its own text: "#124 can merge first and alone") | CI green; **all new switches OFF; not deployed; local tests per PR: web 1,535, infra 993, sv-api 139, DB 1,402 + API DB 248, cross-tenant sweep 320 routes / 640 probes / 0 leaks** |
| Staff bulk import (0105) and duplicate merge (0106) in production code | in `c7691b63`; routes absent (`bulkImport: false`, `staffDuplicates: false` in production config) | Deployed but OFF; no TEST end-to-end pass on record (`feature-readiness.md`) |
| Save-to-phone help (public care request page) | `claude/peaceful-clarke-uw8l1h` `1bd7f28a`, PR #110 | clean merge; front-end only; not checked on a real phone |
| Copyable cover-shift text | `codex/cover-shift-text` `468eeefe`, PR #121 | one commit, 13 lines; overlaps #124 notifications |
| Two web fixes (error wording, dashboard single-value charts) | `claude/compassionate-thompson-jk5ozb` `daecfc75` | small; clean merge per `branch-analysis.md` |
| **Agency onboarding tooling (TEST only)**: `infra/aws/db/deploy/17_onboard_agency.sql` (refuses production), `docs/releases/2026-10-22-test-agency-onboarding/scripts/h-test-agency.sh` + `test-guard.sh`, parameterized `window.sh`, regression tests (13 DB + 6 API + 10 script) | `claude/determined-franklin-on6umd` @ `6b009586` (pushed today; no PR yet) | tests pass locally; **not run against live TEST**; production creation **not approved** |

## 3. In progress
- **TEST acceptance of the whole 0113-0126 set**: nothing applied to TEST yet. Remaining: snapshot, apply migrations on `ogevia_sv_test`, switches ON in TEST only, run the acceptance list in `docs/release-train-2/deployment-plan.md` and `docs/releases/2026-11-23-nfc-qr-visits/README.md`.
- **Live TEST onboarding of a second agency**: scripts and run sheet are ready (`docs/releases/2026-10-22-test-agency-onboarding/LIVE_TEST_RUN_SHEET.md`); waiting on four inputs (approval reference, test-owner inbox, slug/name, admin host IP) and a decision on TEST-pool MFA (read live today: `MfaConfiguration OFF`; the 2026-10-21 inventory recorded ON).
- **Production database alignment** (0108): proposal only; two manual production DB changes from 2026-11-14 are not in migrations until the owner runs the read-only capture (`docs/stabilization/database-audit.md`, `compare-production-schema.sh`).
- **NFC/QR**: gaps named in its README: no screen shows expected places on the caregiver schedule, no geocoding provider, no offline queue, no real-phone test.

## 4. Missing (discussed, not implemented; no code found)
Real SMS provider (only the mock sender exists: `apps/sv-api/src/sms.ts`); push notifications; per-office branded email sender (needs SES decision; renderer and trigger exist, per-office from-address does not); **retention enforcement** (no purge job, no retention periods: policy file is a draft with blank periods); platform-owner role, platform admin UI/API and any UI for creating an agency (`organization_memberships.role` forbids `platform_owner`: `infra/aws/db/migrations/0002_identity_tenancy.sql`); support-access workflow on AWS; automated BAA evidence; offline punch queue; service worker (PWA beyond an install manifest); a separate TEST RDS instance (TEST shares the production instance).

## 5. Launch scope (20 items)
Legend: Prod = production status per records; TEST = status in the TEST environment.
| # | Item | Branch / commit / PR | Code (files) | TEST | Production | Remaining work |
|---|---|---|---|---|---|---|
| 1 | Agency onboarding | `claude/determined-franklin-on6umd` @ `6b009586`; no PR | `infra/aws/db/deploy/17_onboard_agency.sql`, `…/test-agency-onboarding/scripts/h-test-agency.sh` | Not run live | **Not approved** (SQL refuses `ogevia_prd`) | Run live TEST onboarding; production needs a platform role, audit of invitations, owner approval (`PRODUCTION_ROLLOUT_REQUIREMENTS.md`) |
| 2 | Branded invitation emails | renderer: `main` `44fa813e`; trigger + per-office look: PR #124 `5d0eca70` (0114) | `infra/aws/lib/invitation-email.ts`; `apps/sv-api/src/custom-message-handler.ts` | Not deployed | Not deployed (pool setting OFF) | Deploy the trigger (infra change), SES sender decision, real email-client check |
| 3 | Multi-agency architecture | `main` | `0002_identity_tenancy.sql`; `apps/sv-api/test/tenant-isolation-sweep.db.test.ts`; my `tenant-onboarding*.db.test.ts` | Isolation sweep in CI (local DB) | In production (1 agency: SoCal Care Services) | Cross-agency isolation on live TEST data is a recorded TEST gap |
| 4 | Multi-location support | `main` / `c7691b63`; 0110-0112 | `apps/web/src/aws/offices.tsx`, `office-assignments.tsx`, `infra/aws/db/pending/migrations/0110_offices.sql`, `0111_…`, `0112_…` | Deployed and accepted (release records) | **Live** (switches `offices`, `officeAssignments`, `assignmentHistory` ON) | Owner confirmation of the 2026-11-22 release in the app |
| 5 | Second-agency access | `main` (switcher) + `6b009586` (creation) | `apps/web/src/aws/aws-shell.tsx` (agency switcher), `17_onboard_agency.sql` | Not run live | Not exercised (one agency) | Live TEST run; production creation not approved |
| 6 | Authorization worklist | PR #125 `ef5b116e` | `0125_authorization_worklist.sql`, `apps/web/src/aws/authorization-worklist-page.tsx`, `apps/sv-api/test/authorization-worklist.db.test.ts` | Not deployed | Not deployed (`authorizationWorklist` OFF) | TEST pass; then enable (read-only report, lowest risk) |
| 7 | QR check-in | PR #125 `ef5b116e` (0124) | `apps/web/src/aws/client-qr.tsx`, `0124_nfc_qr_visit_verification.sql`, `nfc-qr-visit-0124.db.test.ts`; older per-client card `0102` (TEST only) | Not deployed | Not deployed | Real-phone TEST; sticker/label process; owner decisions 1-5 in its README |
| 8 | NFC check-in | PR #125 `ef5b116e` (0124, same link as QR) | same | Not deployed | Not deployed | Same, plus tag programming on a real phone |
| 9 | SMS notifications | PR #124 `5d0eca70` (0117, mock sender); PR #122 `cbceb5f7` (older port) | `apps/sv-api/src/sms.ts`, `open-shift-sms-0117.db.test.ts` | Not deployed | Not deployed | Choose/connect a provider, consent and quiet-hours review, 10DLC-type registration (owner decision); **do not merge #122** |
| 10 | Retention policy controls | PR #125 (docs) | `docs/compliance/RETENTION_POLICY.md` (DRAFT, periods blank); behaviors: append-only `audit_events`, versioned KMS S3, finite CloudWatch retention in CDK | n/a | Documentation only; **no enforcement code** | Owner/counsel set periods; build disposal jobs only after |
| 11 | Audit logging | `main` | `0005_service_visits.sql:289` `ogevia.write_audit`; `audit_events` append-only; `agency.created` / `agency.owner_assigned` in `17_onboard_agency.sql` | Tested | **Live** | Add invitation, suspend and support-access events (production requirements doc) |
| 12 | HIPAA-related safeguards | `main`; PR #125 docs | encryption, private RDS, MFA ON in production pool, server-side tenant checks (`infra/aws/lib/*`, `packages/auth`); `docs/compliance/HIPAA_READINESS_CHECKLIST.md` (draft) | n/a | Technical controls live; **checklist unsigned** | Owner/counsel sign-off; real-vs-synthetic data class decision |
| 13 | AWS security configuration | `main` | `infra/aws/lib/*-stack.ts`, `config.ts`; production boundary verified live 2026-10-21/22 | **TEST pool MFA OFF (read 2026-11-28)** | Production pool MFA ON, deletion protection ACTIVE, RDS private | Decide TEST MFA; capture the live drift list (`configuration-drift.md`); 6 TEST-only routes (`liveTestRepairs`) intentionally differ |
| 14 | BAA readiness | PR #125 docs | `docs/compliance/BAA_READINESS_CHECKLIST.md` (draft) | n/a | **UNKNOWN** whether an AWS BAA is in force; `CLAUDE.md` forbids production PHI until it is | **Release blocker for real client data** |
| 15 | Reporting | `main`; PR #125 (exports, office filter) | `apps/web/src/aws/reporting-page.tsx`, `monthly-chain-report.tsx` | Deployed | **Live**; exports/office filter pending | Merge/TEST #125 |
| 16 | Scheduling | `main` | `apps/web/src/aws/schedule-page.tsx`, `infra/aws/db/migrations/` (shifts, recurring, reservations) | Deployed | **Live** | Cover-shift notifications (#124) pending |
| 17 | Caregiver onboarding | `main` | `0054_recruiting_onboarding_checklist.sql`, `0088_…readiness…`, `apps/web/src/aws/readiness/` | Deployed | **Live** (4 of 5 default checklist items retired by 0088) | Bulk import OFF; owner confirms checklist |
| 18 | Requests workflow | `main` | `apps/web/src/aws/care-requests-page.tsx`, `0109_request_cleanup.sql` | Deployed | **Live** (`requestCleanup` ON) | Save-to-phone help (#110) |
| 19 | Compliance workflow | `main` | `0055_caregiver_compliance_hold.sql`, `0064_…`, `0066_compliance_shift_document_risks.sql`, `apps/web/src/aws/compliance/` | Deployed | **Live** | None recorded as blocking |
| 20 | Mobile / PWA | `main`; #110 | `apps/web/public/site.webmanifest`, `apps/web/index.html` (manifest, icons, viewport) | Deployed | Manifest only (no service worker, no offline) | Real-phone checks (R13/R44 not done); offline is not built |

## 6. Release candidate, commits to merge, commits not ready
**Release candidate RC-2026-11-28 = `claude/amazing-clarke-8b309z` @ `ef5b116e` (PR #125, includes PR #124) + `6b009586` (onboarding tooling).** Basis: CI green, merges clean, every new switch OFF (merging changes nothing in production until deployed).

**Merge into `main`, in this order (human action; I did not merge):**
1. PR #124 `5d0eca70` (95 commits) alone, as its own PR text asks.
2. PR #125 `ef5b116e` (its 32 commits beyond #124: 0124, 0125, 0126, exports, compliance docs). Re-pin the release pins once after #124 (its README, decision 1).
3. `6b009586` (the onboarding tooling; clean).
4. Optional small: PR #110 `1bd7f28a`, `daecfc75`.

**Not ready (do not merge):** PR #122 `cbceb5f7` (CI failing; 0086 collides with production 0086 `infra/aws/db/migrations/0086_staff_management.sql`; 11 conflicts: `apps/web/src/aws/schedule-page.tsx`, `aws-shell.tsx`, `infra/aws/db/scripts/migrations.ts` and others; superseded by 0117 in #124); PR #121 (overlaps #124); every October-era stacked PR (#43-#73, #98-#109, #120); branches `claude/compassionate-thompson-jk5ozb` and `claude/practical-tesla-r07odb` as whole branches (248 and 185 patches not in `main` but their trees are older than `main`; only `daecfc75` is wanted).

## 7. True release blockers (each with its location)
1. **No TEST run of this RC.** `docs/TESTING_AND_RELEASE_PROCESS.md` requires TEST pilot and owner acceptance before production; migrations 0113-0126 are in `infra/aws/db/pending/migrations/` and applied nowhere. Not a code defect; a process gate.
2. **Production schema drift is unresolved.** Ledger "0001-0112 minus 0108"; two manual 2026-11-14 database changes are not in migrations (`docs/stabilization/database-audit.md`, `infra/aws/db/pending/migrations/0108_production_database_alignment.sql` is proposal-only). The migration runner for 0113+ must not run until the owner's read-only capture (`docs/stabilization/compare-production-schema.sh`) is compared.
3. **BAA / data class UNKNOWN** (`docs/compliance/BAA_READINESS_CHECKLIST.md`; `CLAUDE.md` section 8: no production PHI until the BAA gate is confirmed). Blocks real client data, not synthetic launch.
4. **Owner decisions** the code cannot make: SES sender and recipient rule (#124), SMS provider (`apps/sv-api/src/sms.ts` is a mock), retention periods (`RETENTION_POLICY.md` blanks), NFC/QR owner decisions 1-5.
5. **PR #122** is blocked by the 0086 clash and failing CI (above).

Not blockers: MFA on the TEST pool (decision, test-only), the pre-existing date-dependent test failures on `main` (`lineage-lock-race`, `recurring-rejections`, `scheduling-patterns`, a calendar test: reproduced on the base commit; CI on #125 is green).

## 8. Production deployment plan (existing operator scripts and gates; every step needs the owner's explicit GO)
0. Merge as in section 6 (no deployment). Rebuild pins once.
1. **TEST**: snapshot; apply 0113-0126 on `ogevia_sv_test` (existing TEST migration wrapper); deploy API and web with all new switches OFF; verify unchanged behaviour; then switch ON in TEST one at a time (worklist, exports, notifications with SES sandbox, NFC/QR with a real phone, bulk import with one synthetic CSV, SMS on the mock sender) and record each result.
2. **Owner acceptance** of TEST (the written Phase C statement).
3. **Production read-only capture** (drift): compare schema; decide 0108.
4. **Production release, switches OFF**: snapshot; migrations through the temporary window; API (routes absent while OFF); web publish; verify sign-in pool, routes, anonymous 401s (scripts from the 2026-11-01 and 2026-10-21 releases).
5. **Enable switches by separate two-step route releases**, lowest risk first: `authorizationWorklist` (read-only), exports, notifications (after SES), NFC/QR (after real-phone TEST), bulk import (small first file), staff duplicates last.
6. Rollback per step: switch OFF; web restore; API previous code asset; database `rollback-db` only with owner authorization and the snapshot.

## 9. Go / no-go
- **GO: merge #124, then #125, then `6b009586` into `main`.** Complete, tested, CI green, merge-clean, switches OFF; merging does not alter production.
- **GO: start the TEST run (step 1).** It is the shortest path to production for everything in section 2.
- **NO-GO: deploying any of this to production today.** The blockers are the missing TEST pass (1), the unresolved production drift (2) and the owner decisions (4). None is a code bug; each is a gate the repository's own process requires.
- **NO-GO: real client data in production** until the BAA/data-class question (3) is answered.
- **NO-GO: PR #122, SMS with a live provider, production agency creation, platform admin UI** (not built or not approved).
