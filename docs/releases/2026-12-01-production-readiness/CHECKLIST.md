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
| Migrations in this release | 0124 NFC/QR visit verification, 0125 Authorization Worklist, 0126 service address history, 0127 caregiver sign-in admin, 0128 Coverage Readiness, 0129 sign-in change without an invitation record, 0130 availability requests in Needs action, 0131 series date decisions, 0132 Dashboard hours by location, 0133 shift-length limit. **Contiguity: the production ledger is UNKNOWN, so every earlier migration production lacks (0113 to 0123) must be included once it is read.** |
| Rollback script for each | `infra/aws/db/pending/rollback/<number>_*.down.sql`; classes in `infra/aws/db/pending/README.md` (0124's rollback drops 13 tables with their rows: BACKUP REQUIRED). Rollbacks are tested locally; the rollbacks for 0127 to 0131 were not exercised in TEST. |
| API routes added | 50 (29 homeLabels, 1 worklist, 1 signature email, 4 service addresses, 9 caregiver sign-in, 4 coverage readiness, 2 series decisions); every new route behind its own release switch, all OFF until turned on. |
| API routes changed | `GET /v1/attention` (adds `availabilityRequests`), `GET /v1/reports/utilisation` (optional `officeId` / `office=none`), `GET /v1/notification-center` (new category), and `confirmLongShift` accepted on `POST /v1/shifts`, `/shift-series`, `/shift-series/{id}/change`, `/shifts/{id}/makeup`, `/shifts/{id}/reschedule` and `/care-requests/{id}/assign`. None removed. |
| Screens added / changed | Care Team caregiver profile (contact and sign-in admin), Coverage Readiness, Availability requests (page and Dashboard row/chip), Schedule (Add shift, Change time, repeating shifts, series decisions, make-up), Dashboard (Needs action chips, Location choice, hours cards), Reports (subtabs, Chart/Table, rows behind totals, Location filter), Visit verification (reports kept in the address), Authorization worklist, Home stickers, Care Requests (long-request confirmation), Appearance (palette applies at once). |
| Infrastructure changes | One IAM statement on the identity function (`AdminDeleteUser`, `AdminUpdateUserAttributes`, only when the caregiver sign-in switch is on: **owner approval required**); the TEST email function's recipient list (TEST only, not for production). No other resource. |
| What deliberately does NOT change | Production behaviour until a switch is turned on; no automatic billing, no payer submission; Supabase and Netlify untouched. |
| Data changed or created | Additive tables and functions only; no data is rewritten. `0133` and `0132` store nothing; audit rows are written only when a long shift is confirmed. |

## A. Development gates (Phase A)
SEE SECTION A BELOW (filled from the gate run on the head recorded there).
