# Ogevia consolidated completion register and report (2026-12-21)

Scope: PR #155 (`83b855d7`, Parent Portal pilot, 0139–0144), PR #156 (`46894e6c`, caregiver Spanish, name display, dashboard, client calendar), PR #157 (`4700a94f`, service delivery, utilisation, three ways in, 0145–0149), merged ONLY in a scratch worktree (never pushed, merged or deployed). Nothing here is applied to any database, deployed, or merged.
Evidence labels: VERIFIED = run in this session on the scratch integrated tree (HEAD `7f406adc`); INFERRED; UNKNOWN.

## 1. Integrated build: check results (VERIFIED)

| Check | Result |
|---|---|
| Merge | #155+#157 clean. +#156: 1 conflict (`client-qr.tsx` imports, both kept). |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` (all packages) | pass (6/6, 7/7, 6/6 tasks). |
| Web tests | 221 files, 1902 tests. 1 failed before fix (see defect D1), passes after. Full web run was done before the D1 fix; D1 file re-run 7/7. |
| sv-api tests (non-DB) | 13 files, 152 pass. |
| sv-api DB tests (PG 18.7) | 60 files, 319 pass. |
| infra/aws DB suite (PG 18.7) | 167 files: 166 pass, 1 failed before fix (D2), passes after (re-run of that file). Full suite not re-run after the D2 fix. |
| infra/aws non-DB suite | all pass except `release-pins.test.ts` (4 tests), which fail by design until a candidate pin exists (D3, D4). |
| Security/regression | Tenant-isolation, RLS, permission, idempotency and concurrency suites are inside the DB suites above and pass. No separate scanner was run (UNKNOWN: dependency audit, SAST). |

## 2. Defects and failed tests

| ID | Finding | Cause | Status |
|---|---|---|---|
| D1 | `action-queue.test.tsx` "every client issue row also opens that client's own calendar…" | VERIFIED date-dependent TEST defect. The test builds deadlines from a fixed clock (`2026-12-21T12:00Z`, +5h = 17:00Z) but the page classifies against the real clock; after 17:00Z that day the deadline is past, the row is "backlog", not "upcoming", and the calendar link is not in the filtered list. Not a product defect. | Fixed in scratch (`isoLive` = real-clock deadlines for page tests; classifier tests keep the fixed clock; assertions unchanged). In `INTEGRATION_FIXES.patch`. Belongs on #156's branch. |
| D2 | `verify-pending-0124-0125.db.test.ts` fails with `column "channel" does not exist` | VERIFIED semantic merge defect. #155 limits that test to migrations ≤0133; #157 added rollbacks of 0145–0148 that were never applied there. | Fixed in scratch (removed the 2 lines; rollbacks of 0145–0148 are exercised in their own DB tests). In `INTEGRATION_FIXES.patch`. |
| D3 | `release-pins.test.ts` ×3 | By design: pins name application commit `f47d33497dff` (#155's pin) while application files differ. #157's prepared re-pin (`REPIN_90234e0.patch`) is based on main's old pin `e5f24f9c35b0` and is therefore STALE for the integrated build. | Needs the candidate pin after scope freeze (Section 6). Historical pin files must be preserved, not edited. |
| D4 | "older accepted TEST source" test uses commit `6cbab00`, not an ancestor of main/#155/#156/#157 | VERIFIED: `git merge-base --is-ancestor` = 1. The test cannot reach its "files changed" path. | Open. Plan: replace with an ancestor-independent case (synthetic drift against a temp repo) so the guard stays strict. Not weakened. |
| D5 | PR #156 `postgres` check red; PR #157 `postgres` red | Both from `release_pins.py` (D3). | Known, commented once. |

## 3. Register: tracker rows R1–R68 (from `docs/ux/REQUIREMENTS-TRACKER.md` on the integrated tree; status text is the tracker's own, truncated)

| ID | Requirement | Category | Tracker status (start) |
|---|---|---|---|
| R1 | Single navigation system: no sidebar sub-items repeated as page tabs; remove the | Incomplete | IN PROGRESS. (a), (b), (d) done locally. (c) the "stray control" is, by the owner's descri |
| R2 | Help icons never overlap or sit between fields and labels; one consistent help p | Incomplete | IN PROGRESS. (a), (b) done locally (every tip joins one header panel). (c) Not converted:  |
| R3 | Fix production load failures (dashboard action list, schedule figures, Action Ne | Incomplete | IN PROGRESS. (a) and (b) done locally: the dashboard tile, the Schedule figures and the Ac |
| R4 | Compact dashboard: KPI row plus one prioritized work queue; remove the large sol | Done locally / determination | DONE locally (with deviations, below). One row of compact figures (the four server-defined |
| R5 | Schedule is calendar-first; Add shift opens in a drawer; one exceptions queue; o | Done locally / determination | DONE locally (with deviations from the mockup, below). The page opens on: title and ONE pr |
| R6 | Duplicate staff records: root cause plus a server-side dedupe/merge-review tool  | Built + tested locally, not deployed | BUILT locally; NOT applied or released anywhere (pending migration 0093; routes behind the |
| R7 | CPR/TB document types can be set up; no "Document type not set up" for required  | Superseded | DONE locally for (a) to (c); (d) handled differently, see below. (a) "Use standard CPR and |
| R8 | Caregiver Verify Visit shows only today's assigned visits; "Other assigned clien | Done locally / determination | DONE locally. Start shows only the visits scheduled today for this caregiver; with exactly |
| R9 | Business Compliance: flag records that may belong to other ventures (Riverine, O | Incomplete | PARTLY DONE. (a) NOT DONE and cannot be done from here: the records are in the deployed da |
| R10 | Admin can schedule and assign a client to a caregiver, and approve for work, wit | Built + tested locally, not deployed | 2026-11-15 UPDATE: the two API routes are DEPLOYED to production (`signInOverride` is ON f |
| R11 | Bulk import of staff and clients from CSV/XLSX: template, server-side validation | Built + tested locally, not deployed | BUILT locally; NOT applied or released anywhere (pending migration 0092; API route behind  |
| R12 | Less space, less clutter: progressive disclosure; one primary button per view; c | Incomplete | PARTLY DONE. (a) Rarely used detail is collapsed or in a drawer: dashboard hours and billi |
| R13 | Mobile: no horizontal scroll at 390 px; touch targets of at least 44 px; caregiv | Done locally / determination | (a) MET on the local harness: 0 of 20 office screens overflow at an emulated 390 px with t |
| R14 | Loading, empty, error and success states on every changed screen | Done locally / determination | DONE locally for every screen changed in this build, each with its states tested: Dashboar |
| R15 | Resolve overlap with PR #106 (one implementation only) | Superseded | DONE (2026-11-10). (a) #106's head is an ancestor of this branch. (b) Draft PR [#108](http |
| R16 | Determine whether PR #107 fixes caregivers stuck at "Invited" | Done locally / determination | DONE (determination only). No. #107's code (`fb491a5`, M-1 commit `69e61bf`) is already in |
| R17 | Owner approved the Phase 3 mockup before the build (record the date, or mark BLO | Done locally / determination | DONE. Owner approved the mockup in writing on 2026-11-10 ("I approve the mockup, continue" |
| R18 | Office roles must not reach the caregiver-only Availability route | Done locally / determination | DONE locally |
| R19 | One definition and one name for "needs attention", and fewer overlapping lists | Done locally / determination | DONE locally. Owner approved 2026-11-10 (keep server definitions, one headline number). Th |
| R20 | Caregiver phone navigation is a 4-item bottom bar (My Schedule, Verify Visit, Av | Done locally / determination | DONE locally. At 390 px a caregiver gets four tabs in a bottom bar (My Schedule, Verify Vi |
| R21 | Withdraw unreleased migration 0089 (sign-in as "follow-up") in favour of the ove | Done locally / determination | DONE locally. The first idea (migration 0089, sign-in as a "follow-up" for everyone) was w |
| R22 | Confirm which commit is deployed to demo.ogevia.com and app.ogevia.com | Blocked | BLOCKED on the owner (live SHA). The repo's own release records give the last RECORDED dep |
| R23 | Caregiver-facing client label (replace the "CL-3711AABD17" code) | Built + tested locally, not deployed | BUILT locally (pending migration 0091, not applied anywhere). Assigned clients: first name |
| R24 | "Verify visit" is not in the manager or owner menu | Done locally / determination | DONE locally |
| R25 | Sign-in invitations for imported staff are a separate, explicit bulk action | Built + tested locally, not deployed | DONE locally. A "Send sign-in links" panel on the Staff page (administrators with `staff.m |
| R26 | Every change passes the repository gates before any demo deployment, and CI runs | Incomplete | IN PROGRESS. Run on 2026-11-10 at commit `5591c72` (working tree = HEAD): repository-wide  |
| R27 | Reduce overlapping report and people screens | Done locally / determination | DONE locally by naming and pointers, not by removing screens (no removal without your deci |
| R28 | Keep what already works (regression guard) | Incomplete | IN PROGRESS. Existing tests for these pass after PR 1 and PR 2 (web suite 131 files, 1,270 |
| R29 | Obtain the real production error for the three failing endpoints | Blocked | BLOCKED on the owner (no AWS access in this session; the owner said "not sure" how to get  |
| R30 | Demo-only automated deploys (GitHub Actions + AWS OIDC): proposal, then build | Incomplete | IN PROGRESS. (a) done 2026-11-10. (b) pending: the owner has not approved. Nothing is crea |
| R31 | A downloadable, self-contained clickable preview for every milestone, built from | Incomplete | IN PROGRESS. Tooling built and run for milestone 1: owner and caregiver views, offline tes |
| R32 | Dashboard "Needs action first": a caregiver's document or hold problem names the | Built + tested locally, not deployed | DONE locally (branch `claude/dashboard-caregiver-names-palettes`). Front-end only: the API |
| R33 | Dashboard chart colors: add two schemes, one of them primary colors (owner, 2026 | Built + tested locally, not deployed | DONE locally (same branch). Colors: Primary #1D4ED8 #DC2626 #EAB308 #16A34A; Ogevia #03239 |
| R34 | Care requests: a cancelled or closed request is not counted or listed as needing | Built + tested locally, not deployed | DONE locally (branch `claude/ops-fixes-requests-documents-sorting`). Front-end only. Not d |
| R35 | Care requests: the "N new alerts" pill opens the alerts and they can be cleared  | Built + tested locally, not deployed | BUILT locally; NOT applied or released (pending migration 0109; route `POST /v1/care-notif |
| R36 | Reports: the client monthly calendar lists every active client, not only clients | Built + tested locally, not deployed | DONE locally. Front-end only (existing `GET /v1/clients`). Not deployed. |
| R37 | Documents: cancel a document request; retire a duplicate document type (owner, 2 | Built + tested locally, not deployed | BUILT locally; NOT applied or released (pending migration 0109; routes behind `requestClea |
| R38 | Every list table can be sorted by its columns: A–Z / Z–A for text, newest/oldest | Incomplete | IN PROGRESS. DONE locally for Documents, Care requests, Clients, Caregivers, Staff, Billin |
| R39 | Every export lists rows in the same order as the screen it comes from (owner, 20 | Built + tested locally, not deployed | IMPLEMENTED and tested locally (not deployed). Evidence: `docs/releases/2026-11-20-export- |
| R40 | One caregiver picker wherever a caregiver is chosen (owner, 2026-11-20, feature  | Built + tested locally, not deployed | IMPLEMENTED and tested locally (not deployed). Evidence: `docs/releases/2026-11-20-caregiv |
| R41 | An existing shift's change forms open in a side drawer, not inline under the row | Built + tested locally, not deployed | IMPLEMENTED and tested locally (not deployed). Evidence: `docs/releases/2026-11-20-shift-d |
| R43 | Shift changes refresh the dashboard and request lists (owner, 2026-11-20) | Built + tested locally, not deployed | IMPLEMENTED and tested locally (not deployed). Commits eef6b23, fea082a. |
| R44 | On a phone, Documents and Staff can be sorted (owner, 2026-11-20, mobile view im | Built + tested locally, not deployed | IMPLEMENTED and tested locally (not deployed). Real-phone check NOT DONE. Evidence: `docs/ |
| R45 | A refused scheduling change says what to do next (owner, 2026-11-20) | Built + tested locally, not deployed | IMPLEMENTED and tested locally (not deployed). Evidence: `docs/releases/2026-11-20-schedul |
| R42 | The office can filter Billing review by review reason (VIS-26; owner, 2026-11-20 | Built + tested locally, not deployed | IMPLEMENTED and tested locally (not deployed). Evidence: `docs/releases/2026-11-20-office- |
| R46 | Offices (minimal): name the agency's offices, give each client a responsible off | On TEST (owner acceptance pending) | DEPLOYED TO TEST (release commit 9f21c499, ledger 109/0110, 265 routes) and owner-verified |
| R47 | Caregiver profile redesign (owner, 2026-11-27): four tabs (Overview, Readiness,  | Incomplete | IN PROGRESS |
| R48 | Admin override of a CPR/TB readiness block (owner, 2026-11-27): the row CPR \ | Blocked | Blocked \ |
| R49 | Palette and chart-style changes apply immediately everywhere (owner, 2026-11-29) | On TEST (owner acceptance pending) | DONE locally; DEPLOYED TO TEST 2026-12-01 (web build 06dd92e0), not yet verified in TEST.  |
| R50 | Reconcile Dashboard and Reports totals to TEST source records for one month and  | On TEST (owner acceptance pending) | RUN ON TEST 2026-11-29 08:54 Pacific (agency-wide, November 2026; operator output): the Da |
| R51 | Dashboard and Reports subtabs show only their own content; chart and table share | On TEST (owner acceptance pending) | DONE locally; DEPLOYED TO TEST 2026-12-01 (web build 06dd92e0, rollback `webfix-20261201T1 |
| R52 | NFC sticker tap on a physical phone (0124) | Awaiting owner / hardware | PENDING HARDWARE VALIDATION (owner, 2026-12-01): a real NFC acceptance test needs a physic |
| R53 | Server-side shift-length limit (owner, 2026-12-01): the server enforces the same | On TEST (owner acceptance pending) | DEPLOYED TO TEST 2026-12-01 (migration 0133 applied and verified; stage 8k, web 840d48a0), |
| R54 | Permanent Family Portal (owner, 2026-12-03): one link per client showing coverag | On TEST (owner acceptance pending) | IMPLEMENTED; MIGRATION APPLIED TO TEST, CODE DEPLOYED TO TEST (stage8p familyPortal, web 0 |
| R55 | Staff screen follow-ups after the Family Portal (owner, 2026-12-05): client name | On TEST (owner acceptance pending) | IMPLEMENTED IN CODE, NOT DEPLOYED (2026-12-05): web tests, API DB test, typecheck, lint pa |
| R56 | Client-specific schedule experience (owner, 2026-12-05): A. printable/exportable | Built + tested locally, not deployed | A IMPLEMENTED, NOT DEPLOYED (2026-12-05): 5 new web tests, nav and route tests updated, ty |
| R57 | Care requests: Approve and Reject (owner, 2026-12-05: the buttons did not show;  | Awaiting owner / hardware | PENDING OWNER APPROVAL TO RELEASE |
| R58 | Edit the times of a shift that has started when no visit exists (owner, 2026-12- | Awaiting owner / hardware | PENDING OWNER APPROVAL TO APPLY |
| R59 | NFC sign-in lands on Verify Visit; Start visit does nothing visible (owner, 2026 | Incomplete | OPEN |
| R60 | Parent & Family Portal with individual access (owner decisions F0 to F8, 2026-12 | Awaiting owner / hardware | OUTSTANDING: owner to confirm and record each remaining check: physical NFC sticker, reque |
| R61 | Family portal: visit confirmation and signature for parents (mockup Visit Histor | Superseded | SUPERSEDED BY R64 (no separate work) |
| R62 | Family portal: email notifications to parents (mockup Notifications; F6 deferred | Incomplete (remainder deferred) | MISSING-SIGNATURE SCOPE: SEE R65. REMAINDER: DEFERRED |
| R63 | Family access identifies each authorised person and the agency's explicit signin | On TEST (owner acceptance pending) | BUILT: yes. AUTOMATED-TEST: PASS (local; CI on commit 4087643b: harness pass, validate and |
| R64 | Completed-visit signing in the Parent Portal (owner, 2026-12-20, Priority 2): Vi | Built + tested locally, not deployed | APPROVED by owner 2026-12-20 (not an open question). IN PROGRESS: BUILT (committed to the  |
| R65 | Automatic missing-signature notifications and reminders (owner, 2026-12-20, Prio | On TEST (owner acceptance pending) | APPROVED by owner 2026-12-20; scope limited to missing-signature notifications and reminde |
| R66 | English and Spanish across the whole application (owner, 2026-12-20, Priority 4) | Built + tested locally, not deployed | APPROVED by owner for all three portals, Parent Portal first. PARENT PORTAL: BUILT (commit |
| R67 | Navigation by role (owner, 2026-12-20, Priority 5): Parent Portal primary Home,  | On TEST (owner acceptance pending) | PARENT PORTAL: BUILT and AUTOMATED-TEST PASS locally (`family-app.test.tsx`): four primary |
| R68 | Recognisable client and caregiver NAMES instead of internal codes (owner, 2026-1 | On TEST (owner acceptance pending) | OPEN. Observed 2026-12-20 from the owner's screenshots: the office report `Visits to revie |

Category counts: on TEST 11, built and tested locally not deployed 21, done locally 13, incomplete 13, awaiting owner/hardware 4, blocked 3, superseded 3. "On TEST" means deployed to TEST by the owner's own records; per the tracker rules nothing is "verified on demo" until the owner confirms.

## 4. Service delivery, utilisation and three ways in (PR #157). These have NO rows in the tracker yet: SD rows proposed below (to be added, never replacing rows)

| ID | Requirement (owner decision) | Built | Tested (evidence) | Integrated (web/API reachable) | Status |
|---|---|---|---|---|---|
| SD1 | Delivery classification incl. missed-visit list reads it (D1) | 0145 | `service-delivery-0145.db.test.ts` | Via the existing missed-visit routes (same signature) | Built + tested, not deployed |
| SD2 | Same-day early/late = "Completed — Time changed" on agency local day (D3) | 0146 | `same-day-time-change-0146.db.test.ts` | Classification only; no web label/filter yet | PARTIAL |
| SD3 | Utilisation settings: checkpoints 10/15/20/25, at-risk 85%, behind-pace 15%, admin-configurable (Decision 1) | 0147 | `utilisation-projection-0147.db.test.ts` (19) | NO API route, NO web screen | DB ONLY |
| SD4 | Planned usage targets per client/service; seven separate measures; at-risk/behind rules; advisory only | 0147 | same | NO API route, NO web screen | DB ONLY |
| SD5 | NFC, QR, Manual all enforce the same rules; scan alone never starts/ends | 0148 | `three-ways-in-0148`, `three-ways-location-billing-0148` DB tests; sv-api `client-qr`, `home-labels` DB tests | API + web (`sv-backend-aws.ts` punch path) | Built + tested, not on device |
| SD6 | Manual start/end on the verified punch path when the release switch is ON; no silent fallback | web | `sv-backend-aws.test.ts` (+9) | Yes | Built + tested; unscheduled manual start still on `/v1/visits` (INCOMPLETE) |
| SD7 | Per-sticker QR printing | web | `verification-reports-page.test.tsx` | Yes | Built + tested |
| SD8 | Location rules by service/shift authorisation, `locationBasis` values | 0148 | `three-ways-location-billing-0148.db.test.ts` (10) | In punch response; no office screen yet | Built + tested |
| SD9 | Caregiver next scheduled shift in assigned-client list | 0149 | `assigned-next-shift-0149.db.test.ts` (3) | Web consumes it | Built + tested |
| SD10 | #156's client utilisation view (monthly chain only, "no new rule, no new endpoint") vs #157's planned-usage utilisation | n/a | n/a | NOT RECONCILED: two utilisation models exist | INCOMPLETE |
| SD11 | One data contract with the dashboard session | `DATA_CONTRACT.md` | n/a | Contract exists; dashboard consumption not built | INCOMPLETE |

## 5. Consolidated report

### Completed and integrated requirements
Everything marked Done locally in Section 3 and SD1, SD5–SD9 above, on the integrated tree: lint, typecheck, build, web 1902, API 152 + 319 DB, infra DB 1709 all green after D1/D2 fixes (D1 and D2 files re-run individually; full re-runs of the web and infra DB suites after the fixes are still to do on the final tree).

### Built but not integrated
SD3, SD4 (utilisation/planned-usage DB functions without any API route or screen), SD2 (no label), SD10 (two utilisation models), SD11 (dashboard contract unconsumed). Adding API routes changes the route set and needs owner approval before CDK changes; the CDK route-count pins (259/262 → new) must be updated with it.

### Unfinished requirements
All "Incomplete", "Blocked" and "Awaiting owner/hardware" rows in Section 3 (R1–R3, R9, R12, R26, R28, R30, R31, R38, R47, R59, R62, R68 and others), plus SD2–SD4, SD6 (unscheduled start), SD10, SD11, real-device NFC/QR/GPS acceptance, browser-level expired-session test.

### Defects and failed tests
D1–D5 above.

### Exact outstanding development work
1. Apply D1 and D2 fixes on their owning branches (#156 test; merge-resolution in the integration branch).
2. Reconcile SD10: one utilisation model, one data contract; add read routes and a web view for SD3/SD4 (owner approval needed for the new routes), keep advisory-only rules.
3. SD2 label "Completed — Time changed" in the schedule/visit lists.
4. SD6: unscheduled manual start onto the verified path (needs owner decision on creating the provisional visit inside `record_punch`).
5. R68 name-display audit remainder; R12 and others per tracker.
6. D4 pin test redesign.
7. Extend `TEST_PENDING_LEDGER.sh` and `VERIFY_PENDING.sql` for 0145–0149 (needs #155 as base).
8. Re-run full suites on the final integrated commit.

### Migration and release dependencies
- Order: 0139–0144 (#155) then 0145–0149 (#157); 0145–0149 assume #155's objects. Nothing applied anywhere.
- AWS TEST apply of 0145–0149 requires the nine owner conditions in `TEST_APPLY_READINESS_0145_0149.md`; unmet: PR #155 verified in TEST, ledger checksums, review, fresh snapshot, TEST target confirmation (none can be checked from here).
- Pin: the integrated build changes application files; the candidate pin is proposed only after the application commit is final.

### TEST acceptance requirements
- Parent Portal pilot per `docs/releases/2026-12-20-parent-portal-pilot/`.
- Real-phone NFC, QR, Manual start/end including switching between them, GPS prompts, mobile widths.
- Caregiver Spanish on a phone; name display by role.
- Utilisation: settings, planned usage, projection once SD3/SD4 have a surface.
- Rollback rehearsal for 0145–0149 on TEST snapshot.

## 6. Pin plan (not applied)
Historical `PINS_0109.json`/`PINS_0110.json` stay unchanged. Propose a NEW candidate pin file for the final integrated commit (and a test that targets it); explain in the owner note if the existing guard files must change. `REPIN_90234e0.patch` is superseded by this plan because #155 already re-pinned to `f47d33497dff`.
