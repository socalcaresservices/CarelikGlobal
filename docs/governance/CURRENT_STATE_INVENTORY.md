# Verified current-state inventory (directive section 30, Step 2)

As of 2026-12-15. Base: `main` at `3ed29b8` (2026-12-05, PR #151). Method: repository inspection, GitHub REST (PRs, CI), local gate run, existing release records.
**No live environment (DEV, TEST, PRD) was accessed**: this session has no AWS credentials, so everything about deployed state comes from release records and is labelled as such.

## 1. Environments and what each record says

| Environment | Evidence | State | Label |
|---|---|---|---|
| Code, `main` | GitHub REST, `git log` | HEAD `3ed29b8`, CI on it: success (2026-12-05). No commits after 2026-12-05. | VERIFIED |
| Production (PRD) | `docs/releases/2026-12-01-production-readiness/RELEASE_NIGHT_RECORD.md` | "Release 2" deployed 2026-12-02 from commit `24d861b8`: migrations 0113–0133 (ledger 132 rows), 357 routes, 15 switches ON, web published. Evidence is pasted operator output; the smoke test is owner-reported only. Pilot data size at that time: 11 clients, 16 caregiver records, 1 agency. | VERIFIED as a record; live state UNKNOWN |
| PRD after 2026-12-02 | `docs/releases/2026-12-05-production-sequence/PRODUCTION_SEQUENCE.md` | 0135, 0136, 0137 prepared, "NOTHING here has been run in Production", go/no-go NO-GO on 2026-12-05. 0138 and `careDecisions` excluded. No later record exists. | UNKNOWN whether run since |
| TEST | same sequence doc, PR #150 | 0135–0138 and `careDecisions` recorded as applied to TEST on 2026-12-05. | Record only |
| DEV | none | No DEV environment is documented separately; local runs only. | UNKNOWN |
| Real-phone NFC/QR | `docs/releases/MASTER_STATUS_2026-11-28.md` rows 4–6; `docs/releases/2026-11-23-nfc-qr-visits/README.md` s.7 | No real iPhone/Android result is recorded. NFC link fix (2026-12-05) is built and tested but not deployed; which URL the owner's tag stores is UNKNOWN. | Not verified |

## 2. Automated checks run in this session (local, 2026-12-15, Node 22.23.5, pnpm 9.15.4)

| Gate | Result |
|---|---|
| `pnpm typecheck` | PASS |
| `pnpm lint` | PASS |
| `pnpm build` | PASS |
| `pnpm test` | PASS (exit 0): auth 155, ui 73, sv-api 151, web 1,681 tests; infra-aws 1,063 passed with **16 tests (2 files) skipped** because this checkout was shallow; investigated 2026-12-15: with the two pinned commits and history present all 16 run and pass (`CODEX_REVIEW_PACKAGE.md` section C); `test:all` in CI fails on any skip |
| `pnpm test:all` (database suites incl. tenant-isolation sweep, needs PostgreSQL 18) | NOT RUN here. CI `postgres` job on `3ed29b8` is recorded as success by GitHub. |

Local tests do not prove deployment health or owner acceptance.

## 3. Code and database inventory (VERIFIED by inspection)

- Monorepo: `apps/web` (React/Vite), `apps/sv-api` (Lambda API), `apps/netlify-functions`, `packages/{auth,shared,ui}`, `infra/aws` (CDK, us-west-2).
- Database of record: AWS PostgreSQL. Numbered migrations: `infra/aws/db/migrations` 0001–0088 and `infra/aws/db/pending/migrations` 0103–0138 (35 files; "pending" is a folder name, the ledger decides what is applied). `supabase/migrations` (162 files, 2026-07 to 2026-08) is the legacy system.
- Feature switches in infra: 23 (assignmentHistory, authorizationWorklist, bulkImport, careDecisions, caregiverSignIn, coverageReadiness, homeLabels, importRollback, invitationBranding, liveTestRepairs, notifications, officeAssignments, offices, openShiftSms, operationsReadiness, readinessOverrides, seriesDecisions, serviceAddresses, serviceLocation, signInOverride, signatureEmail, staffDuplicates, staffManagement).
- Tests: 573 test files in the repository (count of `*.test.*`).
- Open PRs: 154 (this work), 153, 152 (docs for 0138), 139 (staff screens, dev/test only), plus about 30 long-lived drafts and older open PRs from October–November (#43–#122) that look obsolete or superseded. Their status is INFERRED from titles and dates; they have not been individually triaged.

## 4. Status of previously requested modifications

| Item | Status | Evidence |
|---|---|---|
| Release 2: offices, NFC/QR labels, authorization worklist, caregiver sign-in admin, readiness, notifications, exports | Deployed to PRD 2026-12-02 (record); owner-reported smoke test; no itemised acceptance | RELEASE_NIGHT_RECORD |
| Family portal: permanent link, schedule/coverage view, 8-hour request limit (0135), alerts by role (0136), started-shift edits (0137) | Code on `main`; TEST applied per record; PRD not run per last record | PRODUCTION_SEQUENCE |
| Approve/Reject care requests (0138, `careDecisions`) | On `main`; TEST only; PRD plan prepared (PR #152, docs) | PR #152 |
| NFC sticker link fix | Built, not deployed | `2026-12-05-nfc-link-fix/README.md` |
| Live SMS | Mock transport only; provider not chosen | MASTER_STATUS row 15 |
| Retention enforcement | Not started; policy draft has blank periods | `docs/compliance/RETENTION_POLICY.md` |
| Second-agency onboarding | Not started | MASTER_STATUS row 21 |
| Email: production SES access | "Under review" on 2026-12-02; current state UNKNOWN | RELEASE_NIGHT_RECORD |
| R16: caregivers stuck at Invited | See DEF-001 | tracker R16 |

## 5. Classification (directive section 7 categories)

| Category | Items |
|---|---|
| Works (code, tests pass; PRD acceptance partly owner-reported) | Scheduling with authorization reservation, offices, authorization worklist, caregiver sign-in override and admin tools, visit verification database logic, tenant-isolation sweep (CI) |
| Developed, not deployed (PRD) | 0135–0138 family-portal and care-decision work; NFC link fix; staff-screen release (#139) |
| Deployed, not verified | Release 2 items without itemised acceptance (`ACCEPTANCE_TEST_0127.md` result cells empty); real-phone NFC; email delivery of invitations |
| Approved, not developed | Retention configuration; second-agency onboarding; live SMS; stale-invitation list (proposed) |
| Duplicated / inconsistent | Document status read from several endpoints (DEF-002); duplicate staff alert on retried care request (DEF-003); hours defined differently on Dashboard, Reports, Schedule (DEF-004); two notification systems (`care_notifications`, `user_notifications`) |
| Obsolete / to retire | `supabase/` legacy tree (to confirm), CareLik-era constitution and operating record, 30+ stale PRs |
| Missing | Defect register, permissions matrix, scheduled-visit-to-EVV reconciliation, idle log-off, break-glass, restore drill, MFA proof for AWS admins |
