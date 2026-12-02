# Release 2 scope checklist: every requested feature, reconciled (2026-12-01)

**Status: reconciliation document, not a deployment proposal.** Nothing here was run or deployed; production was not touched. Repository: branch `claude/amazing-clarke-8b309z`, head `8add1c89` (= PR #125 head; 212 commits ahead of `origin/main` `cb3c8723`, fetched 2026-12-01). PR #124 head `5d0eca70` is an ancestor of `8add1c89` (VERIFIED `git merge-base`). **#124 carries migrations 0113-0123; #125 adds 0124-0133** (VERIFIED: `git ls-tree 5d0eca70` lists 0113-0123 only). Both PRs are open drafts, nothing merged (VERIFIED, GitHub REST).

Tags: **V** = VERIFIED (read in repo), **I** = INFERRED, **U** = UNKNOWN. Test status words: PASSED-EV (evidence in repo), ORP (OWNER-REPORTED-PASSED, no itemised output), NOT TESTED, PENDING HW, FAILED (none open). Abbreviations: RB = `docs/releases/2026-11-28-release-2-test/RUNBOOK.md`; TS = `.../TEST_SCRIPTS.md`; PL = `docs/releases/2026-12-01-production-readiness/PRODUCTION_ROLLOUT_PLAN_DRAFT.md`; ASM = `.../ASSESSMENT.md`; MS = `docs/releases/MASTER_STATUS_2026-11-28.md`; TR = `docs/ux/REQUIREMENTS-TRACKER.md`; PEND = `infra/aws/db/pending/README.md`; NFC = `docs/releases/2026-11-23-nfc-qr-visits/README.md`; AUD = `docs/audit/2026-11-2*`.

## 0. What "first launch" means in this document (PL sections 8-13)
| Fact | Evidence |
|---|---|
| Production today: API 276 routes (handler 2026-11-22), web last updated **2026-10-23**, ledger 111 rows newest **0112**, SES **sandbox**, no email function, no manual snapshot | PL 40-46, 48-52 (V, owner-pasted read-only output) |
| Database: **0113-0133 (21 migrations)** applied one per run. Several change behaviour at once, with no switch: 0121 one email = one person (new writes only), 0122 unset CPR/TB type no longer blocks an approved caregiver, 0123 override tables, 0132 Dashboard hours by location, 0133 server-side 12-hour shift guard | PEND 27-30, migration headers (V) |
| Code: new Handler only, then **11 switches ON in one change set = +72 routes**: notifications 10, openShiftSms 7, serviceLocation 2, readinessOverrides 3, homeLabels 29, authorizationWorklist 1, signatureEmail 1, serviceAddresses 4, caregiverSignIn 9, coverageReadiness 4, seriesDecisions 2 (sum 72) | `infra/aws/scripts/production-r2-release.sh` lines 104-106; route counts by `feature:` in `infra/aws/lib/service-verification-api-stack.ts` (V) |
| Same change set: one `rate(5 minutes)` rule (notify sweep), one identity-policy statement (`AdminDeleteUser`, `AdminUpdateUserAttributes`), env `SMS_MODE=mock`, `SERVICE_LOCATION=on`, `COVER_ALERT_ADDRESS_RULES=on` | PL 67 (V) |
| **Stays OFF at launch although in the code**: `bulkImport`, `importRollback`, `invitationBranding`, `operationsReadiness`, `staffDuplicates`, `liveTestRepairs` | not in the flag list at `production-r2-release.sh:104`; production config line 322 (V) |
| **No email function in production**, so `sendEmail` is undefined in the Handler and the notify sweep (V: `apps/sv-api/src/index.ts:42,52`); per-agency alert settings default OFF (`enabled`, `email_enabled`, `auto_notify` all `default false`, `0113_notifications.sql:18-20`, V) | |
| Per-agency readiness enforcement stays OFF (activation is an owner action and, per `docs/audit/2026-11-27-gap-list.md` C-4, one-way) | PL 68; gap list C-4 (V) |
| Web publish is the last step; the old 2026-10-23 web build cannot send `confirmLongShift`, so an unconfirmed over-12-hour shift is refused from the moment 0133 is applied until the new web is live | RB 163, PL 71 (I) |

## 1. Named items (classification first, then the full table)
| Item | Classification | Evidence |
|---|---|---|
| Email notifications and alert email | **Built (in #124/#125), partly tested in TEST, NOT usable in production at launch** | `apps/sv-api/src/notify.ts`, `email-handler.ts`; PL 68 |
| SMS | **Partly built: mock only; live SMS outside Release 2** | 0117, `apps/sv-api/src/sms.ts`; MS row 15 |
| Signing links | **Built**; copy-link works in production, **email of the link does not** (route answers 503) | `routes.ts:5136,5152` |
| Readiness enforcement | **Built; ships OFF** | PL 26, 68; `routes.ts:4368` |
| Sandata reconciliation or import | **Not built; outside Release 2; outside CLAUDE.md boundary** | CLAUDE.md section 10; NFC line 4 |
| Patriot payroll export | **Not built; no brief; outside Release 2** | AUD closeout G6 |
| Second-agency access | **Partly built (isolation only); onboarding NOT in #125; production gate on hold** | CROSS_AGENCY_ISOLATION_PLAN section 7 |
| Family access (portal) | **Not built** (public care-request link exists; save-to-phone PR #110 not in #125) | `routes.ts:3577-3616` |
| Payroll and billing comparison / parallel run | **Not built; no requirement text anywhere in the repo; outside Release 2** | repo-wide grep (V) |
| Service addresses | **Built** (0118, 0124, 0126) | see table |
| Open/cancelled shift visibility | **Built in #124**; call-out/cancel flows never exercised in TEST | closeout E6 |
| Duplicate alerts | **Built (fix 0119)** | 0119 header |
| Admin contact and sign-in changes | **Built (0127, 0129)**; one of its four actions needs email | RB 55-65 |
| Scheduling holds | **Built**; new holds only appear with enforcement ON | tracker R48 |
| Caregiver mobile sign-in, My Shifts | **Built, existing production core**; real-phone test not done | `aws-root.tsx:141` |
| NFC/QR clock-in/out | **Built; NFC never tapped on a real tag (PENDING HW)** | TR R52 |
| Client signature, missing-signature report | **Built (0124)** | NFC lines 31-41 |

## 2. Feature table
Columns: **Feature** | **Requested / tracked** | **Built where, which PR** | **TEST status** | **What works in production at first launch** | **Still needs (owner = O, engineering = E)**

| Feature | Requested / tracked | Built where / PR | TEST status | At production first launch | Still needs |
|---|---|---|---|---|---|
| Email notifications: cover-shift email and alert email | Owner 2026-11-23 (closeout D2, E22); TR 118 | 0113; `notify.ts`, `email-handler.ts`, `email-index.ts`; #124. Email Lambda is a separate stack, not in the production template | ORP (TS script 6 reported passed). Evidence: 1 `sent` row with provider id 2026-11-26, SES accepted 2026-11-29; inbox receipt was unconfirmed in RB 263 and never itemised after | **ABSENT.** No email function in production; SES sandbox 200/day, 4 verified identities (PL 44). Cover alerts are in-app only, and only after an admin turns on the agency alert settings (default off). Staff cannot email anyone from Ogevia | O: SES production access, production sender, BAA gate. E: a reviewed production stage that adds the email function (PL 63 says it is "not covered") |
| Daily exception report email (coverage readiness digest) | Owner 2026-11-29; RB row 42 | 0128; #125 | NOT TESTED (no script covers rows 39-42) | **ABSENT** (no email; also off by default). Report page and CSV work | O: decide on digest. E: none until email exists |
| SMS: mock sender | Owner 2026-11-23 (closeout E7) | 0117, `sms.ts`; `openShiftSms` 7 routes; #124 | NOT TESTED in TEST by owner (closeout E7: mock-text results never reported; `sms_settings` had no row 2026-11-27) | **MOCK ONLY.** `SMS_MODE=mock`: nothing is ever sent to a phone. Screens and settings exist; texts are recorded, not delivered | O: decide to leave mock |
| SMS: live | Closeout E8 (deferred) | not built | NOT TESTED (not built) | **NOT AVAILABLE** | O: choose provider, number, registration. E: build sender. Outside Release 2 |
| Signing link: staff make a link, caregiver/office gives the 6-digit code by phone (existing 0036 link, now with history) | NFC brief; RB rows 8-9 | 0124, `confirm-visit-page.tsx`, public route `/confirm-visit`; #125 | NOT TESTED (no script; steps live in NFC_DEVICE_RUN, pending hardware) | **WORKS** (copy the link, read the code by phone). Link page is public and token-bound (V: `aws-root.tsx:99`) | O: run the signing steps once. E: none |
| Signing link: email the link | Owner 2026-11-27 ("signing-link emails"); MS row 8 | `signature-email.ts`, `POST /v1/visits/{visitId}/signature-link-email`, switch `signatureEmail`; #125 | NOT TESTED (MS 11-28: "no inbox result yet"; no later result in repo) | **DOES NOT WORK.** Route answers 503 "Email is not set up for this agency yet. Make a link and copy it instead." and creates no link (V `routes.ts:5152`) | Needs production email function (see row 1) |
| Readiness enforcement (CPR/TB, availability, other blocks) | Owner 2026-10-30; TR R7, R48; RB row 49 | 0055 (production core), 0122, 0123, `routes.ts:4368`; #124 + #125 | ORP (TS script 2). `state` at 16:27 UTC still read "OFF (warnings only)" (RB 299); activation evidence not supplied | **OFF.** Warnings only ("Not blocking yet", RB 303 screenshot). 0122 still changes one rule in the database: an approved caregiver is not blocked by an unset CPR/TB type. Whether production enforcement is already active today is **U** | O: choose when to activate (one-way, affects every caregiver and shift). Run script 2 report first |
| Sandata reconciliation or import | Closeout G4 (no brief) | none. NFC README line 4: "Sandata stays the EVV system of record (nothing here replaces or calls it)" | NOT TESTED (not built) | **NOT AVAILABLE.** Caregivers still log in to Sandata/CalEVV separately | O: supply brief; UPDATE_PACKET D6/K-02 (ask Sandata/DDS) still open. Outside Release 2 and CLAUDE.md section 10 |
| Patriot payroll export | Closeout G6 (no brief) | none; no file in repo mentions it outside AUD. `docs/product/BILLING_ROUNDING.md:21`: "Ogevia has no payroll feature" | NOT TESTED (not built) | **NOT AVAILABLE** | O: supply brief and decide scope (`OGEVIA_UX_CHANGE_LIST.md:159` lists payroll execution as "do not add"). Outside Release 2 |
| Payroll and billing comparison / parallel run | This request (no earlier source) | none. Only the 0124 report "Payroll and billing review" (`verification-reports-page.tsx:29`), a review list of recorded minutes, not a comparison | NOT TESTED (not built) | The review report is available with `homeLabels`; **no comparison, no parallel-run tooling** | O: write the brief. Outside Release 2 |
| Second-agency access: tenant isolation | Closeout G7; CROSS_AGENCY_ISOLATION_PLAN | Isolation sweep `apps/sv-api/test/tenant-isolation-sweep.db.test.ts` (new routes included) | PASSED-EV (local/CI: 320 routes, 640 probes, 0 leaks per PR #125 text). TEST X1-X5 ORP 2026-11-01, X6 verified; Lambda hash vs production **U** | Isolation holds in code (I). Production stays one agency | O: lift the hold, accept gap in writing |
| Second-agency access: onboarding a real second agency | Same | `17_onboard_agency.sql`, `h-test-agency.sh` only on `claude/determined-franklin-on6umd` (`6b009586`), **NOT in #125**, TEST-only (refuses production) | NOT TESTED | **NOT AVAILABLE.** No production onboarding path; plan gate in force | O: contract, BAA, data rules. E: production onboarding design |
| Family access (portal) | Closeout F15 (PR #110) | Only the existing public care-request link (`routes.ts:3577-3616`). Save-to-phone help is PR #110, **not in #125** (I). A deferral sentence in a product doc was **not located** (U) | NOT TESTED (not built) | The care-request link keeps working. No family login, no family view of visits or signatures | O: decide on #110 and any portal |
| Service addresses: one edit flow (address, county, office) | Owner 2026-11-24; closeout E11 | 0118, `service-location.tsx`; `serviceLocation` 2 routes; #124 | NOT TESTED (closeout E11/E12: owner never reported; only MS "Winchester/Temecula" screenshots) | **WORKS** after switch (2 routes + env `SERVICE_LOCATION=on`). City+ZIP required before alerts | O: three-minute check |
| Service addresses: home labels' address, history, one current home address, alternate/historical, delete if never used | Owner 2026-11-28 | 0124 (`client_service_locations`), 0126; `serviceAddresses` 4 routes; #125 | NOT TESTED (RB rows 13-22 have no recorded result; MS 87 lists them outstanding) | **WORKS** (code), **U** whether the two address models (0118 vs 0124) are reconciled (closeout H1 noted the difference; no later record) | O: run rows 13-22. E: confirm 0118/0124 reconciliation |
| Open and cancelled shift visibility (board, request, office queue, statuses, exact-shift link) | Owner 2026-11-25; closeout E5, E17, E18 | 0117, 0119, 0120; #124 | ORP (owner screenshots 11-25, "pass all" 11-26). Call-out, client-cancel, replacement flows never run (closeout E6) | **WORKS in-app** (open-shifts route has no switch; `notifications` adds the centre). Alert-by-email absent | O: run call-out/cancel scenarios if wanted |
| Duplicate alerts | Closeout E13 | 0119 `cover_key`; #124 | PASSED-EV (closeout E13: ledger 118/0119 verified, cleanup applied, owner paste 11-24) | **N/A at first launch** (I): production has no earlier alerts, so no duplicates can arise from the 0117 upgrade | none |
| Duplicate availability notifications | TS script 1 | 0130 | ORP (TS script 1 expects no `duplicate notifications` row) | Works after DB + code (no switch) | none |
| Admin contact and sign-in changes: contact email add/edit/clear; change/cancel pending invitation; remove app access | Owner 2026-11-29; RB rows 29-33, 38 | 0127, 0129; `caregiver-signin-admin.tsx`; `caregiverSignIn` 9 routes; #125 | ORP (TS script 5 reported passed; `$E signin` output not supplied) | **WORKS** after the IAM statement is approved (identity function calls Cognito). New invitation uses Cognito default sender (I) | O: approve IAM statement (PL 69) |
| Admin sign-in change: "Send verification to new address" (active caregiver) | RB rows 33-37 | `routes.ts:5014-5036` | ORP (TS script 5 steps 1, 6-8) | **DOES NOT WORK.** Needs email; answers 503 "Email is not set up for this agency yet, so the new address cannot be verified. Nothing was changed." | Production email function |
| Scheduling holds (caregiver holds page, menu entry, override line) | Owner 2026-11-27; MS row 1 | Page in production core; menu entry `fcaf67c2`; #124 | ORP (owner smoke: readiness passed, closeout matrix 27). Enforcement-on cases are in rows 49-60 | **WORKS** as a list. New holds only appear for agencies with enforcement on (I) | none until activation |
| Caregiver mobile sign-in and My Shifts | TR R8, R20, R13; closeout F12 | Production core + UX redesign code (`caregiverBar` is in `origin/main` `aws-shell.tsx`, V); `/my-shifts` `aws-root.tsx:141` | PASSED-EV for the harness only (TR R13 (a),(b): 0 of 20 screens overflow, 0 under-44 px). Real phone **NOT DONE** (TR R13 (c)) | **WORKS** (unchanged core); the 2026-10-23 web is replaced by the new build, so this is a visible redesign | O: one real-phone pass |
| NFC clock-in/out (real tag tap) | Owner brief 2026-11-23; TR R52 | 0124, 0126 uniform refusal; `label-punch-page.tsx`, `/l`; `homeLabels` 29 routes; #125. A different design, `bb0fab8d` (label redesign, "0127"), is on `claude/nfc-qr-verification-model` and **not in #125** | **PENDING HW** (TR R52: owner has no NTAG tag; QR is not a substitute; `NFC_DEVICE_RUN.md` not run) | **Routes ON but unproven.** Code is live, stickers must be registered and printed first. Taps are authenticated, refused taps log to Visit exceptions and Audit History | O: obtain tag, run NFC_DEVICE_RUN. PL 7 vs 66-71 disagree whether NFC is ON at launch (section 4) |
| QR scan to sign-in and Verify Visit | RB row 27 | 0124; `/l`, `/checkin` | NOT TESTED (needs a phone; no result recorded) | Works as above; **no clock-in is recorded by the scan** (V RB 194) | O: phone pass |
| Client signature on the phone (finger), no pasted image | RB row 7 | `stroke-pad.tsx`, `visit-signing.tsx`; 0124; #125 | NOT TESTED (steps 6-8 of NFC_DEVICE_RUN) | **WORKS** (code); API refuses uploaded or pasted pictures (local tests, I) | O: device run |
| Sign later and the "Checked out without signature" list | RB rows 6, 26 | 0124 `unsigned_checkouts` report (`verification-reports-page.tsx:22`) | NOT TESTED | **WORKS.** Staff see the list, owner, delivery attempts, CSV/Excel/Print. Link by email does not (above) | O: device run |
| Missing-signature report (unsigned checkouts) | Closeout G3 | same | NOT TESTED | **WORKS**; part of 6 reports behind `homeLabels` (office filter, exports) | none |
| Home stickers menu, Sticker ID field, print/register | Owner 2026-11-28; RB rows 13-14 | `HomeStickersPage` `/home-stickers`; 0124/0126 | NOT TESTED (RB rows 13-14 no result) | **WORKS** (code). Physical stickers: artwork, printing and NFC programming NOT DONE (closeout G2) | O: print and program |
| Authorization Worklist (missing, expired, expiring, exhausted, nearly exhausted; CSV/Excel/Print) | Owner directive 2026-11-27; RB rows 1-2 | 0125, `authorization-worklist-page.tsx`; 1 route; #125 | ORP (partial; MS row 2: page loads, missing/expired show, office filter, CSV, Excel); print preview and other filters not reported | **WORKS** | none |
| Coverage readiness (open shift that cannot alert, with the reason) | Owner 2026-11-29; RB rows 39-41 | 0128; `coverage-readiness-page.tsx`; 4 routes; #125 | NOT TESTED (rows 39-41 are in no script) | **WORKS** page, banner, count; the 5-minute rule runs the checks. **No email**. Alerts to caregivers only if agency alert settings are on | O: run rows 39-41 |
| Availability requests in Needs action | Owner 2026-11-29; RB rows 43-48 | 0130 (no switch, no route); #125 | ORP (TS script 1) | **WORKS** after DB + code | none |
| One-shift availability override; repeating-date decisions | Owner 2026-11-29; RB rows 50-60 | 0131; `seriesDecisions` 2 routes; `series-decisions.tsx`; #125 | ORP (TS scripts 3, 4) | Present but **dormant** while enforcement is OFF (I) | O: activate enforcement later |
| Dashboard and Reports (subtabs, chart/table from one data set, rows behind totals, Location filter, Needs-action chips) | Owner 2026-11-29; TR R50, R51 | web; #125 | ORP (TS script 8). R50 reconciliation: operator output 2026-11-29 shows figures equal their source rows (TR 130) = PASSED-EV for the numbers | **WORKS** with the new web build | none |
| Palette applies at once everywhere | TR R49 | `appearance-hooks.ts`; #125 | ORP (script 8 step 5) | **WORKS** | none |
| Dashboard hours by location | Owner 2026-12-01; RB 2i | 0132, `dashboardOffice` code-only stage | PASSED-EV for the database (`state`: 0132 present, RB 299); screen ORP (script 8) | **WORKS** (no switch) | none |
| Server-side 12-hour shift limit, DB guard | TR R53 | 0133, `shift-length.db.test.ts`; #125 | PASSED-EV (probe: "PASS: the database refused a 22-hour shift", RB 274; guards installed 2, RB 283) | **LIVE as soon as 0133 is applied.** Existing long shifts untouched | E: apply web promptly after DB |
| Long-shift screens: confirm box, confirm save, Change time, care-request assign | TR R53; RB 271-277, 303 | `long-shift-notice.tsx`; `confirmLongShift` | box shown: PASSED-EV (RB 303 screenshot). Save-after-tick and Change time: ORP (RB 306); audit rows for checks 4-5 never evidenced (RB 283, 300). Care-request path NOT TESTED (RB 291) | **WORKS** once the web publishes. Family care request of 3 h or more is still accepted at any length; staff assignment asks for the tick | O: decide family-request cap |
| In-app notification centre, preferences, history | Owner 2026-11-23; closeout D1 | 0113, `notification-center.tsx`; `notifications` 10 routes; #124 | ORP (owner screenshots 11-25, "pass all" 11-26) | **WORKS** in-app | none |
| CPR/TB admin override (scoped, reason, revoke) | TR R48 | 0123; `readinessOverrides` 3 routes; #124 | NOT TESTED for the five enforcement-on cases per TR 122; script 3 exercises the availability override only | Present, dormant while enforcement OFF | O: run the five cases before activation |
| One email = one person | Owner 2026-11-27 | 0121; #124 | NOT TESTED (matrix 15: in TEST, owner cases unrun) | **LIVE at 0121** (new writes only). `CHECK_DUPLICATE_EMAILS.sql` read-only check on production not run (gap list S-2) | O: approve the read-only check |
| Unset CPR/TB type not a block | Owner 2026-11-27 | 0122; #124 | NOT TESTED (enforcement was OFF in TEST until script 2) | **LIVE at 0122.** Needs a decision that this is acceptable | O: confirm |
| Caregiver profile redesign (4 tabs) | TR R47 | `6a1f813e`; #124 | NOT TESTED (owner smoke only; screenshot sign-off pending) | **WORKS**, no switch | O: sign-off |
| Bulk import (CSV, history, rollback), duplicate-staff merge, operations readiness, branded invitations | TR R6, R11; closeout D3-D5, D7 | 0105, 0106, 0115, 0116, 0114; #124 | NOT TESTED (closeout D3-D7: no acceptance; staffDuplicates OFF in TEST) | **OFF in production** (switches not in the launch list). Code is present, routes absent | O: decide; E: nothing |
| Exports (CSV/Excel/Print) on holds, documents, readiness, worklist, verification reports | Owner 2026-11-27 | `report-export.ts`, `export-menu.tsx`; #125 | NOT TESTED (only the Worklist CSV/Excel is ORP, MS row 2) | **WORKS** | none |
| Offices, assignments, request cleanup, sign-in override (earlier releases) | TR R10, R34-R37, R46 | 0103, 0109-0112 | ORP (owner-reported on TEST and production, TR 106-112; no itemised output) | **Already live** in production | none |
| Care-request long-shift confirmation | Owner 2026-12-01 | `care-request-long-shift.test.tsx` | NOT TESTED (RB 291 "NOT YET VERIFIED") | Works once web publishes | O: one test |

## 3. Walkthrough rows 49-60 (RB 216-227), individually
All twelve rows are **ORP**: the owner reported scripts 2, 3 and 4 passed on 2026-12-01 with no itemised output (RB 306). Mapping: row 49 = TS script 2; rows 50-58 = script 3; rows 59-60 = script 4 (V, TS 32-67). **Evidence supplied for these rows: none** except the 13-hour Add-shift screenshot (RB 303) and the `state` line "readiness checks OFF" at 16:27 UTC (RB 299), which pre-dates the owner's report. `$E readiness`, `$E override`, `$E series` output was requested (TS 39, 56, 67) and is **not in the repo (U)**.

| Row | Check | Test status | Production at first launch (enforcement OFF) |
|---|---|---|---|
| 49 | Activate readiness checks after reading the report of affected shifts; Add shift stops saying "Not blocking yet" | ORP (script 2). Prerequisite CPR/TB current for the synthetic caregiver | **Not done in production.** The panel keeps saying "Not blocking yet". Activation is an owner action |
| 50 | 9-11 PM outside approved hours: "Blocked: Outside approved hours.", Schedule shift off, Manager has no override | ORP (script 3 step 1) | Warning only, shift saves. No block, so no override is needed |
| 51 | "Save as an open shift (no caregiver) instead" saves unassigned and reserved | ORP (script 3 step 2) | Works (not enforcement dependent, I) |
| 52 | "Choose a caregiver" on that open shift is blocked with the same reason | ORP (step 3) | Assign succeeds with a warning |
| 53 | Manager and Scheduler cannot approve the override; direct call answers 403 | ORP for the screen (step 4). 403 by direct call: PASSED-EV in local tests only (`scheduling-enforcement.db.test.ts`, README 16) | Rule exists in the API (V); nothing to approve until blocks exist |
| 54 | Admin override with a reason, then Assign; shift shows "Assigned with Admin override"; audit has authorization and use | ORP (step 5); `$E override` output not supplied | Dormant (nothing blocks) |
| 55 | Another 9-11 PM shift on another day is blocked again (override is for one shift) | ORP (step 6) | Dormant |
| 56 | Change time into 9-11 PM: same pre-check and reason; shift keeps its time | ORP (step 7) | Dormant. The 12-hour guard still applies (0133) |
| 57 | A shift inside approved hours assigns normally | ORP (step 8) | Works |
| 58 | Hard stops (overlap, too few authorized hours, expired CPR, work-hour limit) each refused with its own words, override or not | ORP (step 9). The expired-CPR case needs enforcement ON | Overlap and authorization-hours stops already live in production core (matrix: base DONE-PRD); expired-CPR stop only with enforcement |
| 59 | Repeating shift at 9-11 PM: dates that fit saved, "N repeating dates need a decision" | ORP (script 4 step 1) | Decision list appears only when a date is blocked, so effectively dormant (I) |
| 60 | Manager decides unassigned/skip; Override only for the Administrator; the list empties | ORP (script 4 steps 2-4); `$E series` not supplied | Routes present; dormant |

Rows 1-48 for completeness (RB 168-215): rows 1-2 Worklist **ORP** (partial, MS row 2); rows 3-28 (addresses, stickers, NFC, signing, timing, QR) **NOT TESTED / PENDING HW** (no script except script 7; MS 87 lists rows 13-22 outstanding); rows 29-38 **ORP** (script 5); rows 39-42 coverage readiness and daily report **NOT TESTED** (in no script); rows 43-48 **ORP** (script 1).

## 4. Contradictions found (which document is newer / authoritative)
| # | Documents | Disagreement | Authoritative |
|---|---|---|---|
| 1 | PL section 7 (line 38: "NFC switch OFF until one physical tag has been tapped") vs PL section 13 (line 70: NFC `homeLabels`, 29 routes, **inside the one ON step**; owner: "all should go live now, entire build") | Is NFC on at launch? | Section 13 is later and matches the script flag list (`production-r2-release.sh:104`), but section 7 was never marked superseded. **Owner must confirm.** |
| 2 | PL 67 title "ON every Release 2 switch" / "entire build" vs the flag list | Five code-present switches stay OFF (`bulkImport`, `importRollback`, `invitationBranding`, `operationsReadiness`, `staffDuplicates`) | The flag list (code) wins: those features do not go live |
| 3 | AUD matrix/gap list/inventory/closeout (11-26, 11-27): "Authorization worklist: no brief, MISSING" vs MS row 2, PEND 22, PR #125 text | Built or not | MS (11-28), PEND and #125: built as 0125 from the owner directive of 2026-11-27 |
| 4 | AUD (11-26/27) NFC migration "0120", "not renumbered" vs PR #125 text and PEND 21 | Number | 0124 (renumbered 2026-11-27) |
| 5 | AUD closeout G3 and deployment-status: "email of the sign-later link NOT BUILT" vs MS row 8, NFC lines 132-138, RB 7 | Built or not | Newer: built (`signature-email.ts`), deployed to TEST, **inbox result still absent** |
| 6 | PR #124 body: "Migrations 0113-0116"; "SMS not built" vs its head containing 0117-0123 (mock SMS, 0121-0123). PR #125 body lists only 0124, 0125, exports, compliance but the head contains 0124-0133 | PR descriptions stale | The migrations directory and git (V) |
| 7 | MS (11-28): TEST 330 routes, 0126 not applied, `serviceAddresses` OFF vs RB 249-306 (ledger to 0133, 349 routes, serviceAddresses in `OGEVIA_SWITCHES_ON`) | TEST state | RB (11-29 to 12-01) |
| 8 | TR rows R49, R51, R53 ("NOT YET VERIFIED IN TEST") vs RB 306 (owner reports scripts 8 and 9 passed) | Verified or not | RB 306 for the owner's decision; neither contains itemised evidence. TR not updated |
| 9 | ASM blocker 5 ("production rollout plan and rollback captures do not exist") vs PL sections 10-13 (tooling built, tested on doubles) | Plan existence | PL (later). Rollback rehearsal in TEST for any migration: none (PL 23) |
| 10 | CHECKLIST 21: "API routes added 50" vs PL 67 "+72" | Route count | Both right: 50 are the #125-only routes; #124 adds 22 (notifications 10, SMS 7, location 2, overrides 3). PL 67 is the production total (V: sum 72) |
| 11 | PL 41-42: production "about 73 routes behind" TEST (349 vs 276) vs +72 | One route | I: TEST also has `bulkImport` (1 route), which production keeps OFF |
| 12 | AUD matrix row 38 and inventory: UX redesign #108 "not merged, not in main" vs `origin/main` `aws-shell.tsx` containing `caregiverBar` (5 hits, V) | UX code lineage | The code is in main (via #123 or an equivalent); the status of PR #108 itself is **U** |
| 13 | AUD inventory section 3 item 2: "CSV/Excel/PDF for holds, documents, readiness MISSING" vs PR #125 body (exports built) | Exports | #125 (newer). PDF is browser print only |
| 14 | MS row 20 sweep "321 routes" vs PR #125 text "320 routes" | Count at different commits | Both stale; CI re-runs it |

## 5. Outside Release 2 (requested, not in #124/#125 or not live at launch)
| Item | Where it stands | Evidence |
|---|---|---|
| Sandata reconciliation or import | No brief, nothing built; Sandata stays EVV system of record | CLAUDE.md 10; AUD G4 |
| Patriot payroll export | No brief, nothing built | AUD G6 |
| Payroll/billing comparison and parallel run | No source text, nothing built | grep (V) |
| Second-agency onboarding procedure | Exists on `claude/determined-franklin-on6umd` (`6b009586`, TEST-only); not in #125 | `git log HEAD..origin/...` (V) |
| Second-agency access in production | Gate on hold; hash comparison and `ogevia_readonly` holder unconfirmed | ISOLATION_PLAN 7 |
| Family/client portal | Not built; #110 save-to-phone not in #125 (I) | AUD F15 |
| Live SMS | Mock only | AUD E8 |
| Production email function, SES production access, branded sender | Not built for production; Cognito sender/trigger not wired | AUD D3, PL 63 |
| Branded invitations, bulk import, duplicate merge, operations readiness | In the code, switches OFF at launch | `production-r2-release.sh:104` |
| Document-expiry reminders | Not built (notifications cover cover-shift and availability categories only) | AUD inventory section 3 |
| Server-side PDF/Excel report service | Not built (print-to-PDF only; new tool needs approval) | AUD gap M-5 |
| Retention configuration and enforcement; written retention periods | Policy draft only (`docs/compliance/RETENTION_POLICY.md`), periods blank | MS rows 23-24 |
| AWS BAA verification, HIPAA/security sign-off | No evidence on record | MS rows 25-26; ASM blocker 3 |
| NFC label redesign "NFC is the check-in, QR is login" (`bb0fab8d`, branch `claude/nfc-qr-verification-model`, numbered 0127) | Different NFC design, not in #125 | `git branch --contains` (V) |
| NFC offline queue, address lookup/geocoding | Not built | NFC 26, 114 |
| Two web fixes `daecfc75`, PR #121 (copyable cover text), PR #122 (open-shift board, CI failing), #110 | Not in #125 | other-branch inventory `RELEASE_INVENTORY.md` (I) |
| Production DB alignment 0108 (two manual 2026-11-14 changes) | Proposal only, not applied | PEND 41 |
| County dataset, public homepage, Care Match, finance reconciliation, end-to-end demo | Deferred, unknown or not started | AUD closeout E14, F7, F11, F14, F17 |
| Real-phone test of the caregiver flow and profile | Not done | TR R13(c) |

## 6. Counts (feature table section 2, 46 rows)
| Status | Rows |
|---|---|
| PASSED-EV (primary status; rows: second-agency isolation, duplicate alerts, caregiver mobile harness only, dashboard hours DB, 12-hour DB guard, long-shift box) | 6 |
| ORP (OWNER-REPORTED-PASSED, no itemised output) | 14 |
| NOT TESTED (includes the not-built items) | 25 |
| PENDING HW | 1 |
| FAILED | 0 |
Section 3 (rows 49-60, 12 rows): ORP 12 (one sub-check, the direct 403, is PASSED-EV in local tests). Section 1 lists 17 named items: not built or outside Release 2 = 4 (Sandata, Patriot, payroll/billing comparison, family portal); partly built = 2 (SMS mock only, second-agency isolation only); built but ships off or only partly usable at launch = 3 (email, signing links, readiness enforcement); built = 7 (service addresses, open/cancelled visibility, duplicate alerts, admin contact/sign-in, scheduling holds, mobile/My Shifts, client signature and missing-signature report); NFC/QR built but PENDING HW = 1.

## 7. Top gaps
1. Nothing merged. Production deploys from `main`; #124 and #125 are open drafts, the release checklist phases B-F are NOT STARTED, and there is no owner GO (ASM 5, 11-14, 49-56).
2. No email in production: alert email, signing-link email, sign-in-email verification and the daily digest cannot work; SES is in the sandbox (PL 44, 68).
3. NFC has never been tapped on a real tag (R52), and PL section 7 versus 13 disagree on whether NFC is ON at launch.
4. Rows 3-28 (addresses, stickers, signing, timing, QR) and rows 39-42 (coverage readiness) have no recorded result and no script.
5. The AWS BAA, HIPAA review and retention periods are not confirmed (CLAUDE.md section 8: no production PHI until then).
6. Production steps unproven: no manual snapshot; `set local role ogevia_owner` first exercised by `apply`; no migration rollback rehearsed in TEST; 0121 duplicate-email read-only check not run; rollback captures for TEST stages 8e/8f lost.
7. The owner-reported passes (scripts 1-6, 8, long-shift checks) carry no itemised output; shift-length checks 4-5 have no audit evidence.
8. Readiness enforcement stays OFF, so the availability block, one-shift override and repeating-date decisions are dormant at launch; today's production enforcement state is unknown.
9. Not built: Sandata, Patriot, payroll/billing parallel run, second-agency onboarding in production, family portal, live SMS, expiry reminders.
10. Production web is from 2026-10-23 and its contents are unknown (PL 45); 0133 refuses long shifts until the new web publishes; one IAM statement needs owner approval; four built features stay off although the owner asked for "entire build".
