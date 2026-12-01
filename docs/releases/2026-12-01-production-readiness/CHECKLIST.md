# Release checklist: 2026-12-01-release-2 (DRAFT, prepared from `docs/release-process/RELEASE_CHECKLIST_TEMPLATE.md`)

**Status: Phase A (development gates) is filled from real results. Phases B to F are NOT STARTED and are not ticked.** A blank or "NOT STARTED" line is a failed line; this checklist is not complete and is not a production proposal. Production was not touched. Evidence rules: no secrets, real data or signature images.

## 0. Release identity
| Field | Value |
|---|---|
| Release ID | `2026-12-01-release-2` |
| Commit SHA to deploy | **NOT FIXED**: the production release commit is the merged commit after review (blocker 4 in `ASSESSMENT.md`). Latest gated branch head is recorded in section A. |
| Branch / pull request | `claude/amazing-clarke-8b309z`, draft PR #125 (includes PR #124) |
| Prepared by | Claude Code, 2026-12-01, for the owner |
| Change classification | feature, migration, API, dashboard, report, scheduling, availability/matching, user admin, visits/verification |
| Feature Test Plan | `docs/releases/2026-11-28-release-2-test/RUNBOOK.md` and `TEST_SCRIPTS.md` (scripts 1 to 9) |
| Catalog areas required | to be mapped by the owner against `docs/release-process/ACCEPTANCE_TEST_CATALOG.md` (NOT DONE) |

## 1. Change contents
| Item | Value |
|---|---|
| Migrations in this release | 0124 NFC/QR visit verification, 0125 Authorization Worklist, 0126 service address history, 0127 caregiver sign-in admin, 0128 Coverage Readiness, 0129 sign-in change without an invitation record, 0130 availability requests in Needs action, 0131 series date decisions, 0132 Dashboard hours by location, 0133 shift-length limit. **Contiguity (VERIFIED 2026-12-01, owner-pasted read-only ledger): production is at 0112 with 111 rows, so the release is migrations 0113 to 0133 (21), in numeric order, plus 0113 to 0123 which are earlier Release 2 train items.** |
| Rollback script for each | `infra/aws/db/pending/rollback/<number>_*.down.sql`; classes in `infra/aws/db/pending/README.md` (0124's rollback drops 13 tables with their rows: BACKUP REQUIRED). Rollbacks are tested locally; the rollbacks for 0127 to 0131 were not exercised in TEST. |
| API routes added | 50 (29 homeLabels, 1 worklist, 1 signature email, 4 service addresses, 9 caregiver sign-in, 4 coverage readiness, 2 series decisions); every new route behind its own release switch, all OFF until turned on. |
| API routes changed | `GET /v1/attention` (adds `availabilityRequests`), `GET /v1/reports/utilisation` (optional `officeId` / `office=none`), `GET /v1/notification-center` (new category), and `confirmLongShift` accepted on `POST /v1/shifts`, `/shift-series`, `/shift-series/{id}/change`, `/shifts/{id}/makeup`, `/shifts/{id}/reschedule` and `/care-requests/{id}/assign`. None removed. |
| Screens added / changed | Care Team caregiver profile (contact and sign-in admin), Coverage Readiness, Availability requests (page and Dashboard row/chip), Schedule (Add shift, Change time, repeating shifts, series decisions, make-up), Dashboard (Needs action chips, Location choice, hours cards), Reports (subtabs, Chart/Table, rows behind totals, Location filter), Visit verification (reports kept in the address), Authorization worklist, Home stickers, Care Requests (long-request confirmation), Appearance (palette applies at once). |
| Infrastructure changes | One IAM statement on the identity function (`AdminDeleteUser`, `AdminUpdateUserAttributes`, only when the caregiver sign-in switch is on: **owner approval required**); the TEST email function's recipient list (TEST only, not for production). No other resource. |
| What deliberately does NOT change | Production behaviour until a switch is turned on; no automatic billing, no payer submission; Supabase and Netlify untouched. |
| Data changed or created | Additive tables and functions only; no data is rewritten. `0133` and `0132` store nothing; audit rows are written only when a long shift is confirmed. |

## A. Development gates (Phase A)
Run on commit `2fda278bd023531d36e9c42fffa883471c31ac2f` (the branch head that carries the last application change; later commits are docs only). Local PostgreSQL 16, `OGEVIA_TEST_DATABASE_URL` set. Results are the real command results of 2026-12-01.

| # | Gate | Result | Evidence |
|---|---|---|---|
| A1 | Install | not re-run (existing install) | n/a |
| A2 | Lint (G1) | **exit 0** | `pnpm lint` |
| A3 | Typecheck (G2) | **exit 0** | `pnpm typecheck` |
| A4 | Unit and static tests (G3a) | **exit 0**. shared 118, auth 155, ui 73, sv-api 145, web 1,628 (186 files), infra-aws 1,024 (91 files) | `pnpm test:all` |
| A5 | Build | **exit 0** | `pnpm build` |
| A6 | Database tests (G3b) | **all passed, 0 skipped**: 1,507 tests, 148 files | `pnpm test:all` (database stage) |
| A7 | API tests (G3c) | **all passed, 0 skipped**: 279 tests, 52 files | `pnpm test:all` (API stage) |
| A8 | CI on the pull request | **green on this commit**: `postgres`, `validate`, `harness` all success | PR #125 checks for this commit |
| A9 | Test counts did not drop versus the baseline | **NOT ASSESSED** (no recorded baseline for Release 2) | owner or reviewer to confirm |

`pnpm test:all` ended "PASS all suites ran, none skipped, all passed."

Change-specific (from the release records, not re-verified here): the reproducing-test-first discipline was used for the palette fix (four tests failed first); migrations are new files with `.down.sql` present and tested locally; every new route is covered by the cross-tenant sweep (`tenant-isolation-sweep.db.test.ts`); screens were checked at 390 px and 1280 px in a local browser run (`apps/web/e2e/reports-dashboard-responsive.mjs`, all pass). **Not done:** `docs/security-review-checklist.md` for the SECURITY DEFINER migrations (NOT DONE); the contrast tests were not separately recorded.

**Phase A signed:** NOT SIGNED (needs the owner or a reviewer).

## B to F
**NOT STARTED.** B (local harness, G4), C (pilot/test, G5: TEST acceptance is incomplete, see `RUNBOOK.md`), D (user acceptance), E (production approval, G6) and F (after deployment) have no results, and nothing here may be ticked until they do.

## Status update 2026-12-01 (evidence added after the draft above)
- **Phase C (TEST acceptance):** scripts 1 to 6, 8 and the long-shift validation are OWNER-REPORTED passed (not itemised); script 7 (NFC, R52) is PENDING HARDWARE VALIDATION. Owner scope decision: all of Release 2 including NFC goes live, NFC switch OFF until one physical tag tap is recorded. Not a phase sign-off.
- **Production inventory and ledger (VERIFIED, read-only, owner-pasted):** API 276 routes (TEST 349), web last updated 2026-10-23, SES sandbox, newest production snapshot automated 2026-12-01 12:14 UTC (no manual snapshot yet), ledger 111 rows newest 0112; `PRD_PENDING_LEDGER.sh probe 0113` OK (60 checks, 0 failing). Details: `PRODUCTION_ROLLOUT_PLAN_DRAFT.md` sections 8, 9 and 11.
- **Production deployment tooling still to build and review before any code step:** the API Handler/route change set and the web publish for Release 2 (the existing `PRD_0109_RELEASE.sh` is specific to 0109 and is not reusable as is).
- **Phases B, D, E, F, the BAA/HIPAA gate, the PR #125 merge, the manual production snapshot and the explicit owner GO: NOT DONE.**
