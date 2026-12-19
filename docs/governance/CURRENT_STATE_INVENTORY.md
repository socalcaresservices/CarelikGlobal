# Verified current-state inventory (directive section 30, Step 2)

As of 2026-12-15. Base: `main` at `3ed29b8` (2026-12-05, PR #151). Method: repository inspection, GitHub REST (PRs, CI), local gate run, existing release records.
**No live environment (DEV, TEST, PRD) was accessed**: this session has no AWS credentials, so everything about deployed state comes from release records and is labelled as such.

## 1. Environments and what each record says

| Environment | Evidence | State | Label |
|---|---|---|---|
| Code, `main` | GitHub REST, `git log` | HEAD `3ed29b8`, CI on it: success (2026-12-05). No commits after 2026-12-05. | VERIFIED |
| Production (PRD) | `docs/releases/2026-12-01-production-readiness/RELEASE_NIGHT_RECORD.md` | "Release 2" deployed 2026-12-02 from commit `24d861b8`: migrations through 0133, and 0134 per `PRODUCTION_EMAIL_STAGE.md` (ledger 133 rows; see `RELEASE_REGISTER.md`), 357 routes, 15 switches ON, web published. Evidence is pasted operator output; the smoke test is owner-reported only. Pilot data size at that time: 11 clients, 16 caregiver records, 1 agency. | VERIFIED as a record; live state UNKNOWN |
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


---

# Part 2: inventory by product section (added 2026-12-19)

Extracted from code at the baseline commit by read-only review. **Code existence is not deployment and is not proof it works.** Every row here has a matching row in the section register (`docs/ux/REQUIREMENTS-TRACKER.md`), where the ten completion stages are recorded; `INV-` rows are features that existed in code with no requirement. Correction to Part 1: the PRD last recorded migration is 0134, not 0133 (`RELEASE_REGISTER.md`).


## Method and global caveats
- Web routes: `apps/web/src/aws/aws-root.tsx` lines 96-162 (AWS/Cognito build, `VITE_AUTH_PROVIDER=cognito`). A SECOND web build exists: the legacy Supabase build (`apps/web/src/App.tsx`, `apps/web/src/routes/*.tsx`), selected in `apps/web/src/main.tsx` when the provider is unset. Its routes are listed in section F/B/C/E rows marked "LEGACY (Supabase)". Which build serves which environment is NOT VERIFIED here.
- Menu visibility: `apps/web/src/aws/aws-shell.tsx` lines 183-232 builds `links[]` with the `show` conditions; `apps/web/src/aws/nav-model.ts` only groups/matches them (groups: Dashboard, Clients, Caregivers, Scheduling, Approvals, Reports, Setup, My Work). "Roles" below are the permission keys that make the link show. Which SYSTEM ROLE holds which permission is decided in the database (role-permission tables; `packages/shared/src/permissions.ts` lists keys and 9 system roles: platform_owner, organization_owner, organization_admin, manager, scheduler, coordinator, staff, caregiver, read_only). The role-to-permission matrix was NOT extracted here: NOT VERIFIED except where a comment states it (accounts.manage = org owner; staff.read/manage = org owner; caregivers.compliance.manage = administrator; reports.export = owner+manager; caregivers.signin_override = owner+administrator; care requests approve/reject = Owner, Administrator, Manager, Scheduler per tracker R57).
- `staff` in the Roles column = any non-caregiver role (`!isCaregiver`, aws-shell.tsx line 168). `caregiver access` = caregiver role OR permission `availability.manage_own`.
- API: `apps/sv-api/src/routes.ts` (5259 lines, 360 route keys of form `"METHOD /v1/..."`). Every non-public route is authorised again in PostgreSQL (nav-model.ts header comment). 10 routes are `public: true` (token-protected, no Cognito).
- Switch = `features.*` in `infra/aws/lib/config.ts` line 108 type, applied to routes in `infra/aws/lib/service-verification-api-stack.ts` (route table with `feature:` field, ~lines 370-440 and above). Production config line 329: `staffManagement: true, signInOverride: true, bulkImport: false, staffDuplicates: false, requestCleanup: true, offices: true, officeAssignments: true, assignmentHistory: true`; every other switch is absent/off there. Per-environment TEST values are not extracted (NOT VERIFIED). Deployment is NOT judged here.
- Test files: matched BY NAME/TOPIC only (existence, not pass status). Web tests: `apps/web/src/aws/*.test.ts(x)`; API tests: `apps/sv-api/test/*.db.test.ts`; DB tests: `infra/aws/db/test/*.db.test.ts`; infra switch tests: `infra/aws/test/*-switch.test.ts`. Only `route-map.test.tsx` references most page components by symbol; many pages have no page-named test.
- COVERED_BY: from grep of `docs/ux/REQUIREMENTS-TRACKER.md` (rows R1-R59, G1-G8). "NONE" = no row names the page/feature. Where a row only mentions the area in passing it is cited as "(partial)". I read row titles in full and the rest by keyword; a few rows may cover a feature in text I did not fully read.
- Counts: web routes in aws-root.tsx = 4 public + 3 login/callback + ~52 protected; API route keys = 360 (10 public).
- AWS migrations: `infra/aws/db/migrations` 0001-0088 (88 files; "applied-state" NOT VERIFIED here); `infra/aws/db/pending/migrations` 35 files 0103-0138 (0108 sits in `pending/production-alignment`; 0089-0102 in `pending/live-test/migrations`). Gap: 0104-0138 mostly pending/unreleased per file location; actual TEST/PRD ledger state NOT VERIFIED here.

## Database areas by topic (AWS Postgres; cited by migration number)
- Foundation/tenancy/RLS/grants: 0001-0003, 0008, 0009; tenant isolation tests `tenant-isolation-sweep.db.test.ts`, `database-foundation-isolation.test.ts`.
- Authorizations/usage/hours accounting: 0004, 0016, 0049, 0052, 0057, 0059, 0067-0068, 0071, 0078-0084, 0096-0097, 0125, 0132. Billing: 0007, 0019, 0029 (rounding), 0062 (states), 0069-0070 (export, monthly chain), 0072.
- Visits/signatures/EVV: 0005-0006, 0013-0015, 0018, 0028 (outage), 0031, 0036 (signature recovery), 0046, 0050 (Wave 1 review), 0075, 0124 (NFC/QR labels), 0102 (client QR check-in, live-test), 0134-0137.
- Care requests / family portal / care offers: 0011, 0012, 0045, 0109 (cleanup), 0135 (family portal), 0136 (care alerts by role), 0138 (approve/reject).
- Scheduling/shifts/recurring: 0017, 0026, 0032, 0034 (series), 0035 (DST), 0037, 0051, 0053, 0063, 0075, 0120, 0131, 0133, 0137.
- Staff/caregiver readiness/documents: 0021, 0023, 0033, 0039-0044, 0048, 0054 (recruiting checklist), 0055 (compliance hold), 0064-0066, 0074, 0085-0088, 0090-0091 (live-test), 0094, 0101, 0103, 0107, 0121-0123, 0127, 0129.
- Offices/branding/notifications/SMS: 0038 (letterhead), 0110-0114, 0117 (open-shift SMS), 0118, 0126.
- Business compliance documents: 0093, 0099, 0100 (pending/live-test).
- Staff management/merge/import: 0086, 0087, 0105, 0106, 0115, 0116.
- Attention/appearance/notification centre: 0020, 0056, 0058, 0073, 0077, 0080, 0084, 0130.
- Legacy Supabase DB (`supabase/migrations`, 162 files, 20260715-20260828): platform/orgs/audit, clients/shifts, credentials, incidents, global search, applicants/candidates hiring (20260726190000, 20260727*, 20260813152000-163000, 20260821*), document requests/uploads, Stripe subscriptions/billing plans (20260807-20260812), service verification v1/v3, shift claim via text/Twilio (20260821150000-170000), billing approval pipeline.

---
## A. Parent / Family portal

| Feature | Web route / API group | Roles | Switch | Test files | COVERED_BY | Notes |
|---|---|---|---|---|---|---|
| Family link: view next-7-days coverage, schedule, request history, create/cancel care request (token link, no login) | `/family`, `/care` (PublicCareRequestPage, care-public-pages.tsx); API `public/care-portals/{token}` GET, `/requests` GET+POST, `/requests/{id}` GET, `/requests/{id}/cancel` POST (5 public routes) | None (public token) | none in route table (public); DB 0135 pending | `care-links.test.tsx`, `family-portal.test.ts`, `care-request-long-shift.test.tsx`; API `family-portal-0135.db.test.ts`; DB `care-requests.db.test.ts`, `care-token-security.db.test.ts`, `family-portal-0135.db.test.ts`, `shift-length-care-request-0133.db.test.ts` | R54, R55, R56, R57, G3, G5, G8 | 8-hour limit R54/R53 |
| Family accepts/declines a caregiver offer by link | `/care-offer` (PublicCareOfferPage); API `public/care-offers/{token}` (3 public routes) | None (public token) | none | `care-links.test.tsx`; DB `care-token-security.db.test.ts`, `manual-assignment.db.test.ts` | NONE (offer flow itself not a row; 0045 manual care offer not named) | possibly unrecorded |
| Visit confirmation / signature by client or representative via link (confirm visit, code, draw/typed signature, dispute) | `/confirm-visit` (ConfirmVisitPage); API `public/visit-confirmations/{token}/open`, `/respond` (2 public routes) | None (public token + confirmation code) | none | `confirm-visit.test.tsx`; API `signature-email.db.test.ts`, `signature-email.test.ts`; DB `signature-recovery.db.test.ts`, `signature-correction-idempotency.db.test.ts` | NONE (signature keyword absent from tracker) | possibly unrecorded; 0036, 0134 |
| Staff issue/replace/revoke the family link and send visit-confirmation requests | API `care-portals` (3: list, /clients, /revoke), `visits/{id}/confirmation-requests` (2), `late-confirmations/*` (2) | staff via care_requests.manage / visits.manage | none | `family-portal-0135.db.test.ts`; `scheduling-onboarding.db.test.ts` | R54, R57 (partial for confirmation-requests, late-confirmations: NONE) | late-confirmations (0049) not named in tracker |
| Signing-link email to client | API `POST visits/{visitId}/signature-link-email` | staff | `signatureEmail` | `signature-email*.test.ts`, `infra/aws/test/signature-email-switch.test.ts` | NONE | possibly unrecorded |
| Family notifications / staff alerts for new requests | API `care-notifications` (2), `care-alert-staff` (2) | staff | `requestCleanup` (care-notifications/read) | `notifications.db.test.ts`, DB `care-alerts-0136.db.test.ts`, `cover-alert-visibility.db.test.ts` | G3, R35, R55 | |
| Mobile usability of family pages | same pages | public | none | `apps/web/e2e/*.mjs` (smoke only) | R13, G8 | real-phone acceptance G8 NOT STARTED |

## B. Caregiver portal

| Feature | Web route / API group | Roles | Switch | Test files | COVERED_BY | Notes |
|---|---|---|---|---|---|---|
| Login / password / callback / first sign-in | `/login`, `/auth/callback`; API `me` (GET), `me/display-name`; Cognito handlers `identity-handler.ts`, `custom-message-handler.ts` | all signed-in | none | `aws-auth-return-path.test.tsx`, `aws-app.test.tsx`; API `identity.test.ts`, `custom-message.test.ts`, `auth-separation.test.ts`, `auth-cutover.db.test.ts` | G6 (idle log-off/MFA, partial); R14 (partial) | login flow itself has no row except G6 |
| My Schedule (assigned shifts, pick up open shifts) | `/my-shifts` (MyShiftsPage); API `my-shifts` (2), `open-shifts`, `shift-pickups` (3), `shifts/{id}/pickup` + `/pickup/withdraw` | caregiver access | none | `schedule.test.tsx`, `open-shift-workflow.test.tsx`, `route-map.test.tsx`; DB `wave1-pickup.db.test.ts`, `shift-access.db.test.ts` | R20, R5 (partial) | pickup 0051, 0063 |
| Verify Visit (start, end, GPS/location, sign, provisional unscheduled start) | `/service-verification` (pages/service-verification-page.tsx); API `visits` (23 routes: start/end/sign/confirm...), `visit-punch`, `location-data`, `clients/assigned`, `clients/directory`, `checkin` | caregiver access (`hasCaregiverAccess`) | `homeLabels` for visit-punch; `liveTestRepairs` for checkin | `apps/web/src/pages/service-verification-page.test.tsx`, `lib/service-verification.test.ts`, `sv-backend-aws.test.ts`, `visit-kind.test.tsx`, `visit-start-availability.db.test.ts`; API `workflow.db.test.ts`; DB `start-without-authorization.db.test.ts`, `verification.db.test.ts` | R8, R20, R23, R24, R59, R10 | |
| NFC sticker / label tap sign-in and punch | `/l` (LabelPunchGate/LabelPunchPage); API `label-punch` (2), `home-labels/resolve` | caregiver | `homeLabels` | `label-punch-page.test.tsx`, `label-link-flow.test.tsx`; API `home-labels.db.test.ts`; DB `nfc-qr-visit-0124.db.test.ts`, `nfc-qr-visit-0124-baseline.db.test.ts` | R52, R59, G8 | real-tap PENDING HARDWARE (R52) |
| Client QR check-in | `/checkin` (QrSignInGate / ClientQrCheckin); API `POST checkin`, `clients/{id}/qr-card` | caregiver / staff | `liveTestRepairs` (0102 live-test) | `client-qr.db.test.ts`, `apps/web/e2e/aws-slice-smoke.mjs` | G8 (partial); R52 (partial) | QR check-in (0102) has no dedicated row |
| Sign-in e-mail verification for caregivers | `/verify-signin-email` (VerifySigninEmailGate/Page); API `me/signin-email/{token}` GET + `/confirm` | any signed-in with token | `caregiverSignIn` | `verify-signin-email-page.test.tsx`; API `caregiver-signin-admin.db.test.ts`; infra `caregiver-signin-switch.test.ts` | G1 (partial, 0127) | |
| Availability (own) | `/availability` (CaregiverAvailabilityPage, OwnAvailabilityOnly); API `availability` (9: me, requests, overrides) | `availability.manage_own` | none | `availability-route.test.tsx`, `availability-attention.test.tsx`; DB `availability-approval.db.test.ts`, `overnight-availability.db.test.ts`, `availability-attention-0130.db.test.ts` | R18, R20, R47 | |
| My documents (upload, expiry) | `/documents` (shared page, "My documents" link); API `documents` (6), `document-readiness` (2), `document-versions` (2) | `documents.manage_own` | `requestCleanup` for 2 routes | `documents-cancel-retire.test.tsx`, `document-status.test.ts`; DB `documents.db.test.ts`, `document-reminders.db.test.ts`, `required-documents.db.test.ts` | R20, R37, G2 | |
| Own experience tags / own SMS prefs | API `experience/me` (2), `experience-tags` (2), `my-sms` (2) | caregiver (`experience.report_own`) | `openShiftSms` for my-sms | `readiness/my-experience.tsx` UI; `readiness-ui.test.tsx`; DB `caregiver-service-approvals.db.test.ts` | R47 (partial); my-sms/experience: NONE | possibly unrecorded |
| Caregiver onboarding / invitations | API `caregivers/{id}/onboarding`, `/onboarding/items`, `/onboarding/start`, `/invitation*` ; `onboarding` (3); `me/staff-invitations` (+accept) ; web `pending-invitations.tsx` | staff (admin); invitee | `staffManagement` for staff invitations | `pending-invitations.test.tsx`, `recruiting.test.tsx`; DB `onboarding.db.test.ts`, `invitations-planned.db.test.ts` | G1, R16, R25 (partial) | |
| Caregiver visit history / exceptions | included in visits API; visit exceptions `visit-exceptions` (3), `visits/{id}/punch-corrections`, `punch-corrections/{id}/decide` | staff review; caregiver sees own | `homeLabels` | `verification-reports-page.test.tsx`, `visit-review.test.tsx`; DB `visit-review.db.test.ts` | R3-R5 (partial); punch-corrections/visit-exceptions: NONE | 0124 |
| LEGACY (Supabase): public job application | `/apply/:orgSlug` (ApplyPage); `/candidate/:token` (CandidatePortalPage); `/upload/:token` (UploadPage); `/claim/:token` (ClaimShiftPage, shift claim via text/Twilio) | public | n/a (legacy build; edge functions `supabase/functions/submit-document-upload`) | `apps/web/src/pages/apply-page.test.tsx`, `claim-shift-page.test.tsx`, `upload-page.test.tsx` | NONE | CANDIDATE hiring: `docs/CANDIDATE_HIRING_V1.md` (audited 2026-08-21; says DB E2E and two-org RLS tests still need non-prod Supabase) |

## C. Staff / scheduling

| Feature | Web route / API group | Roles | Switch | Test files | COVERED_BY | Notes |
|---|---|---|---|---|---|---|
| Clients list/detail (names, status, office, documents, readiness, duplicates) | `/clients`, `/clients/:clientId`; API `clients` (32 routes), `client-duplicates`, `client-types` (2), `client-document-*` (5), `client-service-holds`, `client-offices` | `clients.names.read` (link); clients.manage | `offices`, `officeAssignments`, `serviceLocation`, `serviceAddresses`, `homeLabels` on subsets | `clients-view.test.tsx`, `client-admin.test.tsx`, `client-closure.test.tsx`, `client-address-rules.test.tsx`, `service-location.test.tsx`, `service-addresses-panel.test.tsx`, `names-duplicates.test.tsx`; API `client-documents.db.test.ts`, `duplicate-names.db.test.ts`, `client-service-location-*.db.test.ts`, `service-addresses.db.test.ts`; DB `client-admin.db.test.ts`, `client-readiness.db.test.ts`, `service-address-history-0126.db.test.ts` | R11, R23, R32, R34, R36, R46, R50 (partial); service address history 0126, service-location 0118, client documents 0074: NONE | |
| Caregivers (Care Team list, detail, status, hire, contact, background check, compliance) | `/care-team`, `/care-team/:caregiverRecordId`; API `caregivers` (37), `caregiver-load`, `caregiver-services` (5) | `caregivers.manage` or `visits.manage` | `officeAssignments`, `readinessOverrides`, `caregiverSignIn`, `signInOverride` on subsets | `care-team.test.tsx`, `caregiver-profile.test.tsx`, `caregiver-tabs.test.tsx`, `caregiver-signin-admin.test.tsx`, `signin-override-ui.test.tsx`, `readiness-ui.test.tsx`; DB `caregiver-readiness.db.test.ts`, `compliance-hold.db.test.ts`, `signin-override-0090.db.test.ts`, `hire-type.db.test.ts` | R10, R47, R48, R16, G1, G2, R6 | background-check verify API: tracker R10 says hard block (partial) |
| Services review (approve caregiver for service types) | `/care-team/services-review`; API `caregiver-services/*` incl. `bulk-approve`, `review` | `caregivers.manage` | none | `readiness-ui.test.tsx`; DB `caregiver-service-approvals.db.test.ts`, `caregiver-service-admin.db.test.ts` | R47 (partial); bulk-approve: NONE | 0040 |
| Availability requests review | `/care-team/availability-requests`; API `availability/requests` (5), `availability/overrides` | `availability.review` | none | `availability-attention.test.tsx`; DB `availability-approval.db.test.ts`, `availability-attention-0130.db.test.ts` | R47 (partial) | 0039, 0047, 0130 |
| Recruiting / candidate checklist (AWS) | `/care-team/recruiting` (RecruitingPage); API `onboarding/overview`, `onboarding/requirements` (2), `caregivers/{id}/onboarding*` | `caregivers.manage` | none | `recruiting.test.tsx`; DB `onboarding.db.test.ts` | R6, R39 (only passing mention; no recruiting row) -> effectively NONE | 0054; separate from the legacy candidate hiring |
| LEGACY (Supabase): Candidates pipeline, candidate detail, CSV import, candidate portal | `/candidates` (+detail) in tenant-routes.tsx; `supabase/migrations/20260813152000-163000_candidates_hiring_v1*`, `20260821130000`, `20260821140000`; `supabase/demo/candidate_hiring_demo_data.sql` | tenant staff (Supabase RLS) | n/a | `apps/web/src/pages/candidates-page.test.tsx`, `candidate-detail-page.test.tsx`; `docs/CANDIDATE_HIRING_TEST_MATRIX.md` | NONE (R39 mentions candidate exports only) | docs: `CANDIDATE_HIRING_V1.md`, `_BUILD_VERIFICATION.md`, `_RELEASE_NOTES.md`, `_PR_SUMMARY.md` |
| Schedule (calendar, add shift, assign, call-out, cancel, reschedule, make-up, notify cover, location override) | `/schedule` (SchedulePage); API `shifts` (15), `shifts-to-reconcile`, `assignments` (4), `assignment-history` | `shifts.manage` or `visits.manage` | `assignmentHistory`, `notifications` (notify-cover) | `schedule*.test.tsx` (6 files), `scheduling-patterns.test.tsx`, `scheduling-refusal.test.ts`, `shift-refresh.test.tsx`, `shift-authorization-context.test.tsx`; API `scheduling-enforcement.db.test.ts`, `scheduling-rules.db.test.ts`, `assignment-outcome.db.test.ts`; DB `shifts.db.test.ts`, `scheduling-enforcement-0131.db.test.ts`, `manual-assignment.db.test.ts` | R5, R10, R41, R43, R45, R53, R58 | |
| Recurring shifts / series and date decisions | `/schedule` (series UI `recurring-schedule.tsx`, `series-decisions.tsx`); API `shift-series` (8), `shift-series/decisions` | `shifts.manage` | `seriesDecisions` for decisions | `recurring-format.test.ts`, `series-decisions.test.tsx`; DB `shift-series.db.test.ts`, `recurring-rejections.db.test.ts`, `scheduling-patterns.db.test.ts`; infra `series-decisions-switch.test.ts` | R51 (passing mention), R53 (limit); series itself/decisions 0131: NONE | 0034, 0035, 0131 |
| Care requests (staff list, approve/reject, cleanup, cancel) | `/schedule/shift-requests` (CareRequestsPage; old `/care-requests` redirects); API `care-requests` (7), `care-opportunities` (2), `care-notifications` | `care_requests.read/manage` | `careDecisions` (decision route); `requestCleanup` | `care-requests-cleanup.test.tsx`, `care-request-long-shift.test.tsx`; API `care-request-decision-0138.db.test.ts`, `request-cleanup.db.test.ts`; DB `care-requests.db.test.ts`, `care-request-decision-0138.db.test.ts`, `request-cleanup-0109.db.test.ts` | R34, R35, R55, R57, G3, G5 | |
| Care Match / matching candidates | UI inside schedule + `readiness/matching-panel.tsx`; API `matching/candidates` | `matching.read` | none | `readiness-ui.test.tsx`; DB `matching.db.test.ts` | R34, R59 matched by keyword only; effectively NONE | 0043, 0091, 0098 |
| Open-shift pickup approvals, open-shift SMS, cover notifications | API `open-shifts`, `shift-pickups`, `sms-settings`/`sms-oncall`/`sms-history`, `cover-notification-*`, `cover-office-audiences`; web `pickup-requests.tsx`, `sms-settings.tsx` | `shifts.manage` | `openShiftSms`, `notifications` | `open-shift-workflow.test.tsx`, `open-shift-alert.test.tsx`; API `open-shift-sms-0117.db.test.ts`, `open-shift-sms-api-0117.db.test.ts`, `open-shift-sms-rollback-0117.db.test.ts`, `notifications-0113.db.test.ts`, `alert-exact-shift-0120.db.test.ts`; DB `notifications-0113.db.test.ts`, `cover-alert-visibility.db.test.ts` | R5 (pickup only, partial); SMS 0117 and cover notifications 0113: NONE | possibly unrecorded |
| Coverage readiness (scan, settings, reports) | `/coverage-readiness`; API `coverage-readiness` (4) | `shifts.manage` | `coverageReadiness` | `coverage-readiness-page.test.tsx`; API `coverage-readiness.db.test.ts`; DB `coverage-readiness-0128.db.test.ts`; infra `coverage-readiness-switch.test.ts` | NONE | 0128; unrecorded |
| Authorization worklist (read only) | `/authorizations/worklist`; API `authorization-worklist` | `authorizations.read` | `authorizationWorklist` | `authorization-worklist-page.test.tsx`; API `authorization-worklist.db.test.ts`; DB `authorization-worklist-0125.db.test.ts` | R55 (client name on worklist only) | 0125 |
| Authorization changes / impacts (amendments, decreases, rates, missing rate) | `/authorization-impacts`, `/authorizations/rates`; API `authorization-impacts` (2), `authorizations/*` (2), `clients/{id}/authorizations` | `authorizations.update` or `shifts.manage`; `authorizations.rates.manage` | none | `authorization-display.test.tsx`, `amendment-impacts.tsx` UI; DB `authorization-amendment-impacts.db.test.ts`, `authorization-decrease-review.db.test.ts`, `authorization-tiers.db.test.ts`, `authorization.db.test.ts`, `authorization-single-bucket.db.test.ts` | R5, R8 matched "rate" by keyword only; effectively NONE | 0022, 0057, 0068, 0071, 0096 |
| Home stickers (NFC/QR labels per client address) | `/home-stickers` (HomeStickersPage); API `home-labels` (8) | `clients.manage` | `homeLabels` | `home-labels.test.ts`, `home-labels.db.test.ts`, `home-labels-input.test.ts`, `label-link-flow.test.tsx`; DB `nfc-qr-visit-0124.db.test.ts`; infra `home-labels-switch.test.ts` | R52 (NFC tap only, partial) | stickers management itself: NONE; 0104, 0124 |
| Documents (staff view: requests, review, types, retire, reminders) | `/documents`; API `documents` (6), `document-types` (3), `document-requirements` (3), `document-reminder-days`, `documents/alerts|people|requests` | `documents.read`, `documents.manage` | `requestCleanup` (2 routes) | `documents-cancel-retire.test.tsx`, `document-status.test.ts`; DB `documents.db.test.ts`, `document-reminders.db.test.ts`, `standard-document-types-0094.db.test.ts`, `document-expiry-types.db.test.ts` | R7, R37, G2 | |
| Caregiver holds (compliance) | `/compliance` (ComplianceHoldsPage); API `compliance/holds`, `compliance/settings`, `compliance/sweep`, `caregivers/{id}/compliance` | `readiness.read` | none | `compliance/compliance.test.tsx`, `nav-caregiver-holds.test.tsx`; API `compliance.db.test.ts`; DB `compliance-hold.db.test.ts`, `compliance-shift-risk.db.test.ts` | R9, R32 (partial: dashboard rows) | 0055, 0064, 0066 |
| Client schedule report | `/reports/client-schedule`; (uses shifts API) | `shifts.manage` or `visits.read` | none | `client-schedule-report.test.tsx` | R56, R55 | |
| Upcoming staffing / needs attention queue / visit queue | `/staffing`, `/attention`, `/visit-review` (attention-pages.tsx); API `attention`, `attention/overview`, `attention-settings` (2) | `visits.manage` / `visits.read` (not in sidebar; reachable via links) | none | `attention-queues.test.tsx`, `attention-severity.test.ts`, `attention-counts-badges.test.tsx`, `needs-action-agree.test.tsx`; DB `attention-streams.db.test.ts`, `attention-tiers.db.test.ts` | R19 | |

## D. Management

| Feature | Web route / API group | Roles | Switch | Test files | COVERED_BY | Notes |
|---|---|---|---|---|---|---|
| Dashboard (home, KPIs, work queue, hours by office/service) | `/` (AwsLanding/AwsHomePage); API `action-issues` (2), `attention*`, `reports/agency-performance`, `reports/utilisation` | staff (`staff`) | none (office hours: DB 0132) | `home-page-month.test.tsx`, `home-today.test.tsx`, `dashboard-r4.test.tsx`, `sidebar-home.test.tsx`, `action-needed-page.test.tsx`; DB `dashboard-office-0132.db.test.ts`, `dashboard-reconciliation.db.test.ts` | R3, R4, R32, R33, R49, R50, R51, G4 | |
| Action Needed page | `/action-needed`; API `action-issues`, `action-issues/history` | `visits.read` | none | `action-needed.test.ts`, `action-needed-page.test.tsx`; API `action-issues.db.test.ts`; DB `action-issues.db.test.ts`, `over-limit-action-needed.db.test.ts` | R3, R19 | |
| Operations readiness | `/operations-readiness`; API `operations-readiness` | `visits.read` or `shifts.manage` | `operationsReadiness` | `operations-readiness.test.tsx`; API `operations-readiness.db.test.ts` | NONE | unrecorded |
| Reports hub (overview, visits, calendar, exceptions, caregiver, reconciliation, corrections, staff-access) | `/service-verification/reports` (pages/service-verification-reports-page.tsx); `/reporting`; API `reports` (8: agency-performance, audit, correction-history, missing-visits, monthly-approval-summary, monthly-chain, monthly-service-summary, utilisation), `exports` (2) | `visits.read`; `reports.export` (owner, manager) | `liveTestRepairs` for missing-visits | `reports-tabs-views.test.tsx`, `reporting-closure.test.tsx`, `report-export.test.ts`, `report-copy.test.ts`, `hours-table-sort.test.tsx`, `apps/web/src/pages/service-verification-reports-page.test.tsx`; API `reporting-closure.db.test.ts`, `exports-order.test.ts`, `missing-visits.db.test.ts`; DB `monthly-chain-report.db.test.ts`, `agency-performance-audit.db.test.ts` | R4, R27, R36, R38, R39, R46, R50, R51, G4 | |
| Billing review (approve, filters, states) | `/billing-review`; API `billing-review`, `billing-approvals` (2), `visits/{id}/billing-approval` | `billing.visits.read` | none | `billing-review-filters.test.tsx`, `billing-states.test.tsx`, `rounding.test.tsx`; API `accounting*.db.test.ts`; DB `billing-states.db.test.ts`, `rounding*.db.test.ts` | R42, R46, R50 (partial), R51 | 0019, 0062 |
| Visit review and corrections (single visit, correction history, review decisions) | `/visits/:visitId` (VisitReviewPage); `/visit-review`; API `visits/{id}/review|review-decision|corrections|close|authorization-review*`, `visit-review-decisions/{id}`, `late-confirmations` | `visits.read`, `visits.manage` | none | `visit-review.test.tsx`; API `review-corrections.db.test.ts`; DB `visit-review.db.test.ts`, `wave1-visit-review.db.test.ts`, `approved-visit-correction.db.test.ts`, `close-missed-visit.db.test.ts` | R19 (partial); Wave 1 review, corrections 0050/0031: NONE | |
| Visit verification reports and exceptions (NFC/QR) | `/verification` (VerificationReportsPage); API `verification-reports/{report}`, `visit-exceptions` (3), `verification-settings` (2), `punch-corrections` | `visits.read` | `homeLabels` | `verification-reports-page.test.tsx`; infra `home-labels-switch.test.ts` | R52 (partial); reports/exceptions NONE | |
| Outage visit records | `/outage-visits`; API `outage-visits` (3: list, not-used, reconciliation) | `visits.manage` | none | `route-map.test.tsx` (symbol only); DB `outage.db.test.ts` | R4 matched by keyword only; effectively NONE | 0028 |
| Employee supervision / caregiver performance | `reports/agency-performance`, `caregiver-load`, `reports/audit` | `visits.read` | none | DB `agency-performance-audit.db.test.ts` | R50, R51 (hours); supervision: NONE | |
| Notification centre & bell | `/notifications` (NotificationCenterPage); API `notification-center` (2), `notifications` (2: list, read), `notification-preferences` (2), `notification-settings` (2) | staff | `notifications` (centre, preferences); bell via `notifications` route | `notification-center.test.tsx`, `notifications-bell.test.tsx`; API `notifications.db.test.ts`, `notifications-0113.db.test.ts` | R1, R29, G3 | 0077, 0113 |
| Work-hour limits / policy | API `hour-limits` (2), `work-hour-policy` | `settings.update` | none | DB `work-hour-limits.db.test.ts`, `owner-hours-rule.db.test.ts`, `hours-accounting.db.test.ts` | G4, R53 (partial) | 0053, 0060 |

## E. Owner / administration

| Feature | Web route / API group | Roles | Switch | Test files | COVERED_BY | Notes |
|---|---|---|---|---|---|---|
| Staff directory, invitations, merge, duplicates, bulk invite | `/staff`; API `staff` (8), `staff-members`, `staff-roles`, `staff-audit`, `staff-merges` (2), `staff/duplicates`, `staff/merge-preview`, `me/staff-invitations` | `staff.read/manage` (org owner) | `staffManagement` (ON in PRD), `staffDuplicates` (OFF in PRD) | `staff-pages.test.tsx`, `staff-bulk-invite.test.tsx`, `staff-duplicates.test.tsx`; API `staff.db.test.ts`, `staff-duplicates.db.test.ts`; DB `staff-management.db.test.ts`, `staff-merge-0116.db.test.ts`, `staff-duplicates-0093.db.test.ts` | R6, R11, R25, R27, G1 | 0086-0087, 0106, 0116 |
| Staff types | `/settings/staff-types`; API `staff-types` (4) | `staff.read` | `staffManagement` | `staff-pages.test.tsx` | R11, R27 matched by keyword only; effectively NONE | 0086 |
| Roles & permissions | `/settings/roles`; API `role-permissions` | `staff.read` | `staffManagement` | `staff-pages.test.tsx`, `route-denial.test.tsx`; DB `access-roles.db.test.ts`, `enforcement-matrix.db.test.ts` | NONE | role matrix ownership for governance |
| Accounts (enable/disable sign-ins) | `/accounts`; API `accounts` (3) | `accounts.manage` (org owner) | none | `accounts.test.tsx`; API `accounts.db.test.ts`; DB `account-status.db.test.ts` | R10, R16, R27 (partial) | 0048 |
| Business compliance (agency documents, renewals) | `/business-compliance`; API `business-documents` (2) | `accounts.manage` | `liveTestRepairs` (routes in TEST only) | API `business-document-attachments.db.test.ts`; (no web test file found) | R9 | 0093, 0099, 0100 are in `pending/live-test`; not in `migrations/` |
| Agency settings: branding, letterhead, logo | `/settings/branding`; API `branding` (6: branding, letterhead, logo x3) | `organization.update` | none | `invitation-look.test.tsx`, `environment-letterhead-availability.test.tsx`; DB `letterhead.db.test.ts` | NONE | 0038 |
| Offices | `/settings/offices`; API `offices` (8), `client-offices`, `office-branding`, `people-facets` | `organization.update` | `offices`, `officeAssignments`, `invitationBranding` | `offices.test.tsx`, `office-assignments.test.tsx`; API `offices.db.test.ts`, `office-assignments.db.test.ts`; DB `offices-0110.db.test.ts`, `offices-0111.db.test.ts`, `office-branding-0114.db.test.ts` | R46, R13 (partial) | 0110, 0111, 0114 |
| Services catalogue (service types, hours) | `/settings/services`; API `services` (5), `services/{id}/*` | `authorizations.read` (view), `services.manage` | `homeLabels` for 1 route | `route-map.test.tsx`; DB `caregiver-service-admin.db.test.ts` | NONE | 0023 |
| Continuity pack (export/status) | `/continuity`; API `continuity/pack`, `continuity/status` | `continuity.export` | none | `continuity.test.tsx`; DB `continuity.db.test.ts` | NONE | 0027 |
| Appearance (palettes, chart style) | `/settings/appearance`; API `appearance` (3) | all staff | none | `appearance/dashboard-appearance-live.test.tsx`, `contrast.test.ts`, `issue-subject-and-palettes.test.ts`; API `attention-appearance.db.test.ts` | R33, R49 | |
| Billing rounding policy | `/settings/billing-rounding`; API `billing-rounding` (5) | `billing.rounding.manage` | none | `rounding.test.tsx`; DB `rounding.db.test.ts`, `rounding-regression.db.test.ts` | NONE | 0029 |
| Visit rules (variance rule) | `/settings/visit-rules`; API `visit-rules` (2) | settings | none | `wave1.test.tsx`; API `wave1.db.test.ts` | NONE | 0050 |
| Profile (own profile / display name) | `/profile`; API `me/display-name` | all | none | `caregiver-profile.test.tsx` (caregiver only) | R47 (caregiver profile only) | |
| Bulk import (CSV/XLSX staff and clients), import history, rollback | web `import-drawer.tsx`, `import-history.tsx`; API `imports` (3) | `staff.manage` | `bulkImport` (OFF in PRD), `importRollback` | `import-drawer.test.tsx`; API `bulk-import.db.test.ts`, `import-file.test.ts`, `xlsx-import.test.ts`; DB `bulk-import-0092.db.test.ts`, `import-rollback-0115.db.test.ts`; infra `bulk-import-switch.test.ts` | R11, R25 | 0105, 0115 |
| LEGACY (Supabase) platform owner console (organizations, feature flags, audit, system health, subscriptions/Stripe, support access) | `/organizations`, `/feature-flags`, `/audit`, `/system-health` (platform-routes.tsx); marketing `/`, `/pricing` (App.tsx `isMarketing`); `supabase/migrations/20260807*`, `20260811*`, `20260809160000-162000` | platform_owner | n/a | `platform-dashboard-page.test.tsx`, `feature-flags-page.test.tsx`, `system-health-page.test.tsx`, `organizations-page.test.tsx`, `pricing-page.test.tsx`, `marketing-page.test.tsx` | NONE | commercial (P3 by brief); whether live NOT VERIFIED |
| LEGACY (Supabase) tenant app pages (team, clients, schedule, billing, incidents, candidates, access, settings, credentials, authorizations) | `routes/tenant-routes.tsx`: `/team`, `/clients`, `/schedule`, `/billing`, `/incidents`, `/candidates`, `/access`, `/settings` | tenant roles | n/a | `apps/web/src/pages/*-page.test.tsx` (care-team, clients, incidents, billing, settings, access...) | NONE | incidents (`incidents.read/create/update` perms) has NO AWS-build route |

## F. Shared system

| Feature | Web route / API group | Roles | Switch | Test files | COVERED_BY | Notes |
|---|---|---|---|---|---|---|
| Authentication (Cognito login, Hosted callback, pre-token/custom message, auth separation) | `/login`, `/auth/callback`; `identity-handler.ts`, `custom-message-handler.ts`; `packages/auth` | all | none | `auth-separation.test.ts`, `identity.test.ts`, `custom-message.test.ts`; infra `auth-separation.test.ts`, `production-auth.test.ts`, `assert-web-auth.test.ts` | G6 (idle/MFA); login elsewhere NONE | |
| Tenant isolation (RLS) | all routes; DB 0002, 0008, 0065 | all | none | API `tenant-isolation-sweep.db.test.ts`; DB `database-foundation-isolation.test.ts` (infra), `final-enforcement.db.test.ts`, `enforcement-matrix.db.test.ts` | NONE as a row (only keyword mentions G1,R6,R10,R11,R35) | P0 area, no dedicated requirement |
| Roles and permissions model | `packages/shared/src/permissions.ts` (~75 permission keys, 9 roles); `view-kind.test.ts` | n/a | none | `view-kind.test.ts`, `route-denial.test.tsx`; DB `access-roles.db.test.ts` | NONE | see Roles & permissions page |
| Email: invitations, bounce handling, notification outbox | `email-handler.ts`, `email-events.ts`, `signin-email.ts`, `notify.ts`; DB 0134 | n/a | `notifications`, `invitationBranding` | `email-handler.test.ts`, `email-events.test.ts`; DB `email-bounce-0134.db.test.ts`, `email-hold.db.test.ts`, `one-email-0121.db.test.ts`; infra `email-bounce-handling.test.ts`, `invitation-email*.test.ts` | NONE (R54 mentions 0134 in passing) | |
| Scheduled jobs (compliance sweep, notification run, document reminders) | `apps/sv-api/src/scheduled.ts` | n/a | `notifications` (EventBridge run) | `scheduled.test.ts`; DB `document-reminders.db.test.ts` | NONE | |
| Document storage / evidence / exports | `documents.ts`, `evidence.ts`, `exports.ts`; infra `evidence-storage-stack` | n/a | none | `exports-order.test.ts`; infra `evidence-storage-stack.test.ts` | R39 (export order) | |
| Audit log | API `reports/audit`, `clients/{id}/audit`, `staff-audit`; legacy `/audit` | `audit.read` | none | `agency-performance-audit.db.test.ts` | R3, R6, R10 etc. mention audit per feature; no register-level audit requirement | |
| Backups / restore / rollback / observability | `infra/aws/db/restore`, `infra/aws/db/rollback`, `observability-stack` | ops | none | infra `observability-stack.test.ts`, `rollback*.db.test.ts`, `save-rollback-refs.test.ts` | G6 mentions backup in passing; NONE as row | |
| Release/deploy gating | `infra/aws/deploy`, diff gates, ledger checks, release pins | ops | all `features.*` | `infra/aws/test/diff-gate-*.test.ts`, `ledger-check-*.test.ts`, `release-pins.test.ts`, `production-*-release.test.ts` | R22, R26, R30 | |
| Accessibility / contrast / copy-length / mobile | all pages | all | none | `a11y-smoke.test.tsx`, `contrast.test.ts`, `copy-length.test.ts`, `apps/web/e2e/*.mjs` | R2, R12, R13, R14 | |
| EVV reconciliation / hours accounting (reservation buckets, one definition) | API `visits`, `reports/*`; DB 0067, 0079, 0080, 0082-0084 | staff | none | DB `reservation-lifecycle.db.test.ts`, `reconciliation-races.db.test.ts`, `hours-month-boundaries.db.test.ts`, `lineage-lock-race.db.test.ts`; API `hours-accounting.db.test.ts` | G4, R50 | |
| Help / info tips / page help | components `ui/info-tip`, `help-text.tsx`, `page-help` | all | none | `info-tip.test.tsx`, `page-help.test.tsx`, `help-text.test.tsx` | R2 | |
| Global search (legacy only) | `components/global-search.tsx`; `supabase/migrations/20260719290000_global_search*` | tenant staff | n/a | `global-search.test.tsx` | NONE | legacy build |

## Requested explicit areas (status of existence in code only)
- **Home stickers**: `/home-stickers`, API `home-labels` (8 routes), switch `homeLabels`, migrations 0104 and 0124 (both pending), tests `home-labels*.test.ts`, `label-link-flow.test.tsx`. Tracker: only R52 (NFC tap) -> management of stickers is unrecorded.
- **Service verification**: `/service-verification` and `/service-verification/reports`, API `visits`, `visit-punch`, `visits/{id}/sign*`; legacy tables 20260809042943_service_verification, 20260824010000_service_verification_v3; docs `docs/SERVICE_VERIFICATION_V3_BUILD_VERIFICATION.md`. Tracker rows R8, R20, R23, R24, R59 cover only the caregiver Verify Visit screen; core signing/GPS/V3 not a row.
- **Outage visits**: `/outage-visits`, API `outage-visits*` (3), migration 0028, test `outage.db.test.ts`. No tracker row.
- **Continuity**: `/continuity`, API `continuity/pack|status`, migration 0027, test `continuity.test.tsx`, `continuity.db.test.ts`. No tracker row.
- **Business compliance**: `/business-compliance`, API `business-documents` (2), migrations 0093/0099/0100 in `pending/live-test` (not in `migrations/`), switch `liveTestRepairs`. Tracker: R9 only (flag possibly other-venture records, display defects).
- **Recruiting (AWS)**: `/care-team/recruiting`, migration 0054; **Candidate hiring (legacy Supabase)**: `/candidates`, `/apply/:orgSlug`, `/candidate/:token`, migrations 20260813152000-163000 etc., docs `docs/CANDIDATE_HIRING_*.md`. No tracker row for either (R39 names candidate exports only). Docs state production readiness "conditional" on non-prod DB E2E + two-org RLS (CANDIDATE_HIRING_V1.md lines 3-9).

## Features with NO requirement row
- Visit confirmation / signature by link (`/confirm-visit`, public visit-confirmations, signature recovery 0036, late confirmations 0049, signature-link email)
- Family care offer by link (`/care-offer`, public care-offers, manual care offer 0045)
- Coverage readiness (`/coverage-readiness`, 0128, switch coverageReadiness)
- Home stickers management (`/home-stickers`, 0104/0124; R52 covers only the NFC tap)
- Client QR check-in and QR card (`/checkin`, 0102)
- Operations readiness (`/operations-readiness`)
- Authorization changes/impacts, rates review, missing-rate (`/authorization-impacts`, `/authorizations/rates`, 0068, 0071, 0096-0097)
- Outage visit records (`/outage-visits`, 0028)
- Continuity pack (`/continuity`, 0027)
- Billing rounding policy (`/settings/billing-rounding`, 0029)
- Visit rules / variance rule (`/settings/visit-rules`, 0050)
- Visit review decisions, Wave 1 review, correction history, punch corrections, visit exceptions (0031, 0050, 0124)
- Branding / letterhead / logo (`/settings/branding`, 0038)
- Services catalogue (`/settings/services`, 0023)
- Staff types and Roles & Permissions pages (0086)
- Open-shift SMS (0117), cover-shift notifications and notification preferences (0113), cover office audiences
- Care Match / matching candidates (0043, 0091, 0098)
- Recurring shift series and series date decisions (0034, 0131)
- Services review bulk-approve (0040)
- Client service location (0118), service address history (0126), client documents (0074), client authorizations admin (0022)
- Caregiver own experience tags and own SMS preferences
- Work-hour limits (0053, 0060)
- Tenant isolation / RLS as a stated requirement (P0 area; keyword mentions only)
- Roles-permission matrix, login/authentication (only G6 idle/MFA), scheduled jobs, email bounce handling (0134), backups/restore
- Recruiting checklist AWS (0054) and legacy candidate hiring (Supabase pipeline, apply page, candidate portal, CSV import)
- Legacy Supabase build entirely: platform owner console, Stripe subscriptions/billing plans/pricing, marketing site, incidents, credentials, global search, shift claim via text (Twilio), document upload tokens, support access
- Platform-level incidents feature (`incidents.*` permissions) has no AWS-build route or row

