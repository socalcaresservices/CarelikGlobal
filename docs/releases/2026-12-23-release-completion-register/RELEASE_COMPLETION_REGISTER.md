# Ogevia release completion register (one register)

Prepared 2026-12-23 (Pacific evening) on branch `claude/fix-time-of-day-skips` (PR #159 head `18937215` plus one local, unpushed commit).
**Full table: `release-completion-register.tsv` (476 rows, 13 columns: ID, source, description, owner directive and date, classification, code and migration refs, automated test results, TEST deployment status, functional verification evidence, owner acceptance, outstanding action, responsible party, release-blocking).** This file is the index, the blocker list and the acceptance script. It replaces no existing record: it points at them.

## How this was built, and its limits (read first)
- Rows come from the repository's own records: `docs/ux/REQUIREMENTS-TRACKER.md` (R1-R68 and later blocks), `docs/releases/MASTER_STATUS_2026-11-28.md` (M1-M27), `docs/releases/2026-12-*` (corrective-action register, TEST apply/deploy results, parent-portal gates, PR #155/#157/#159 bodies and CI), plus requirements recovered for the application areas the owner listed (docs, migrations, tests, the single non-PR GitHub issue #74).
- Three readers extracted the rows. **Their classifications are NOT independently verified.** I spot-checked the load-bearing facts against the source files (below). Codex must review the register before it is relied on.
- Where two sources disagree on a row, the more conservative class is used and the row says so (6 rows: R60, R63-R67).
- Nothing is classed COMPLETE AND VERIFIED unless a record shows a passing result and an owner/operator acceptance. The 19 rows that are rest on recorded owner or operator confirmations (not independent tests), mostly on earlier builds; the current TEST build (`f9d5fbc9`) was deployed 2026-12-23 and the owner's screen checks on it are recorded as not done. **Re-verify those 19 on the current build.**
- I have no AWS, TEST or production access from this container. Nothing about deployed TEST was verified by me; TEST facts below are read from the deploy records.

## Verified spot checks (this session)
- TEST ledger: 154 rows, latest 0155 applied 2026-12-23 (`TEST_APPLY_RESULT_0155.md`). TEST web/API: release `848c4798`, application `f9d5fbc9`, `serviceDelivery` OFF, 382 routes, post-deploy check OK (`TEST_DEPLOY_RESULT_0155_BUILD.md`). Owner screen checks on it: not done (same file).
- PR #159 (draft, base `claude/family-portal-test`, not `main`): `validate` and `harness` pass; `postgres` FAILS on both attempts (attempt 1 at 19:00, rerun attempt 2 at 19:56 PT: 1754 passed, 1 skipped, gate refuses skips). The 04:15 PT scheduled rerun is kept.
- #157 `postgres` also fails (`release-pins.test.ts`: application files changed since the pinned commit); #157 is superseded by #159. #155: all three checks pass; draft.

## Status (BLUE / GREEN / RED)
**BLUE (verified current status)**
- Register rows: 476. COMPLETE AND VERIFIED 19 (re-verify on `f9d5fbc9`) · DEPLOYED BUT NOT VERIFIED 200 · IMPLEMENTED BUT NOT DEPLOYED 120 · PARTIALLY IMPLEMENTED 66 · NOT IMPLEMENTED 31 · BLOCKED 40 · FAILED 0. Release-blocking YES: 85 rows (table below). Counts re-taken from the TSV after the test-time correction (TH-1..TH-3 moved to IMPLEMENTED BUT NOT DEPLOYED).
- Production holds migrations through 0138; TEST holds through 0155 (records of 2026-12-20 and 2026-12-23).

**GREEN (completed and independently verified)**: none yet. Independent (Codex) verification has not been done. Locally verified only (PostgreSQL 16, faked clock, zero failed and zero skipped): infra database suite 1769/1769 at 8 instants and sv-api 337/337 at the same 8 plus 12 more (every weekday, winter and summer), on branch `claude/test-time-determinism`. GitHub CI result: see the section below.

**RED (outstanding, failed, blocked)**
1. PR #159 CI gate (`postgres` job) fails on commit `18937215` (time-of-day skip in `same-day-time-change-0146`; failed twice). The replacement fix is on branch `claude/test-time-determinism` (test files only). Open until GitHub CI on that branch is green, Codex has reviewed it, and the fix is on the PR #159 branch (the owner's merge decision). Responsible: Claude, then Codex, then Owner.
2. The month-end skips (five files) are removed on the same branch; their calendar is pinned and a wrong pin fails loudly. Same open items as 1.
3. The 22 failures found by the first sweeps and the further ones found by the later sweeps were all TEST-FIXTURE defects (rows TH-3). No application defect was found, so no application code, rule or migration changed. Three of the fixture defects (weekday overlaps and a hard-coded -08:00 offset) were real CI flakes on the real clock, not only at month end. The classification of the financial-logic failures is pending independent review (Codex).
4. Deployed TEST not verified against requirements (owner screen checks not done; I cannot reach TEST). Responsible: Operator/Codex for automated probes, Owner for the acceptance script.
5. Production readiness gaps per records: production lacks 0139-0155; production tooling for 0139-0144 is a listed P0; BAA and HIPAA review unsigned (master directive section 8 rule 1 forbids production PHI until the BAA gate is confirmed); email delivery never accepted; live cross-tenant steps never run. Responsible: Owner (BAA/HIPAA/SES), Operator (tooling/migrations), Claude (isolation sweep on the release build).

**Can Ogevia go live tonight? No.** Exact reasons: (a) CI gate on the release branch is red; (b) the release build on TEST has not been accepted (owner checks and gates G2-G10 open); (c) production is 17 migrations behind TEST with migration tooling for 0139-0144 outstanding; (d) the BAA/HIPAA gate is unsigned. **Earliest realistic release opportunity (estimate, not a commitment):** the first evening after (1) CI is green, (2) the acceptance script below passes on `f9d5fbc9`, (3) tooling and a production dry run for 0139-0155 are complete, and (4) the BAA/HIPAA gate is confirmed. Items 1-3 are about two to four working days if nothing new fails; item 4 depends on third parties and is UNKNOWN. Merging and production deployment need your explicit approval.

## Conflicts between records (need a decision or a reading by Codex)
1. Register says "nothing deployed" but `f9d5fbc9` is on TEST; PRs #157/#159 and THREE_WAYS_IN say 0148/0155 are not applied, but the TEST apply results say both are applied. The apply/deploy result files are newer and are used.
2. #156 was merged into #155's branch on 2026-12-22 (235 application files since `83b855d7`), so gates G1-G3 and the pins named in them are stale.
3. MASTER (2026-11-28) says requestCleanup, sorting, export order, caregiver picker and shift drawer are live in Production; tracker rows R35-R45 say not deployed. MASTER says offices are in Production; tracker R46 says not.
4. homeLabels is OFF in INTEGRATED_TEST_READINESS but ON in the deploy runbook and switch audit.
5. R11 (XLSX import) and R7(d) (automatic CPR/TB setup) conflict with later owner decisions.
6. NAM-03: the HIPAA checklist wants client codes in alerts/reports; the owner wants names first.
7. Family production plan says the menu returns to the left; the staff UI release says right-side.

## Release-blocking rows (85)
| ID | Class | Requirement | Release-blocking because | Outstanding action | Responsible |
|---|---|---|---|---|---|
| R3 | PARTIALLY IMPLEMENTED | Fix production load failures; failed load shows unavailable never 0 | unresolved production endpoint failures (action-issues, attention, notifications) | Obtain real error (R29) then fix SQL half; verify 3 endpoints on TEST | Owner (capture); Claude |
| R22 | BLOCKED | Confirm commits deployed to demo and production | cannot state what production runs (partly answered by 2026-12-20 read-only check) | Owner supplies live production SHA (Production check 2 on 2026-12-20 recorded web 3ee1b17d) | Owner |
| R26 | PARTIALLY IMPLEMENTED | Repository gates and CI pass before any deployment | release checklist not completed | Run gate and phone-width checks per release; completed release checklist missing (MASTER section 12) | Claude |
| R29 | BLOCKED | Obtain real production error for three failing endpoints | root cause of production load failures unknown | Owner runs read-only CloudWatch query or DevTools capture | Owner |
| R50 | DEPLOYED BUT NOT VERIFIED | Reconcile Dashboard and Reports totals to TEST source records | financial totals integrity | Re-run on current TEST build | Operator |
| R60 | DEPLOYED BUT NOT VERIFIED | Parent and Family Portal with individual access (F0-F8) | pilot gates G2,G3,G5,G7-G10 open | Owner records remaining checks (physical sticker, request-care duplicate, multi-client chooser, hours-hidden, help contact, cross-agency) /… | Owner |
| R66 | PARTIALLY IMPLEMENTED | English and Spanish across application (narrowed 2026-12-20 to Parent and Caregiver porta… | G5 bilingual review blocks pilot | Caregiver Portal Spanish not done on deployed build; qualified bilingual review of signing/attestation/care wording (G5) not done / SOURCE … | Owner; Claude |
| M8 | DEPLOYED BUT NOT VERIFIED | MASTER item 8: Signing-link email (switch signatureEmail) | email delivery unverified for signature flow | Delivery check to footietree@gmail.com (as stated in MASTER) | Owner |
| M9 | IMPLEMENTED BUT NOT DEPLOYED | MASTER item 9: Address history (0126): one current home address, alternate/historical, de… | 0126 never run in TEST at MASTER date | Run 0126 database step and serviceAddresses deploy in TEST; RUNBOOK acceptance rows 13-22 | Operator; Owner |
| M11 | IMPLEMENTED BUT NOT DEPLOYED | MASTER item 11: Stickers never anonymous: six checks, no visit, no client info, reason, l… | security (anonymous sticker access) fix is in unapplied 0126 | Deploy 0126; verify refusal logging | Operator; Owner |
| M14 | DEPLOYED BUT NOT VERIFIED | MASTER item 14: Branded invitation emails | production sender identity undecided | Delivery check; choose production sender | Owner |
| M20 | DEPLOYED BUT NOT VERIFIED | MASTER item 20: Multi-agency isolation (tenant and role, every route probed) | tenant isolation is P0 and must hold on the release build | Re-run sweep on release build including new routes | Claude |
| M23 | IMPLEMENTED BUT NOT DEPLOYED | MASTER item 23: Retention policy document | compliance document unreviewed | Counsel review; owner approval | Owner |
| M25 | PARTIALLY IMPLEMENTED | MASTER item 25: HIPAA and security review | MASTER says no real client data should move until reviewed | Qualified reviewer sign-off | Owner |
| M26 | NOT IMPLEMENTED | MASTER item 26: AWS BAA verification | MASTER says real client data must not move until verified | Owner verifies BAA agreement and scope in AWS | Owner |
| M27 | PARTIALLY IMPLEMENTED | MASTER item 27: Production readiness and go-live process | checklist not completed | Complete release checklist; TEST, pilot, acceptance phases open | Owner; Claude |
| PILOT-G2-G3-G5-G7-G8-G9-G10 | NOT IMPLEMENTED | Pilot go-live gates for PR #155 other than G1, G4, G6 (G5 = bilingual Spanish review; oth… | pilot go-live gates open | Close gates; production tooling exists only on #156 branch so merge of #155 lacks it: owner decision needed | Owner |
| C1.1 | DEPLOYED BUT NOT VERIFIED | Parent Portal: family access, schedules, care requests, visit history, signatures, notifi… | pilot gates open | Go-live gates G2, G3, G5, G7, G8, G9, G10; production tooling deferred by owner | Owner |
| C3.2 | IMPLEMENTED BUT NOT DEPLOYED | Caregiver Portal batch 2: Spanish for profile, documents, offers, etc. | G5 Spanish review gate | Phone check on TEST; G5 bilingual review | Owner |
| C5.1 | IMPLEMENTED BUT NOT DEPLOYED | Authorised, delivered, scheduled/reserved, available hours as separate figures | figure definitions unconfirmed | Owner confirms Delivered/Verified wording and Utilisation = Verified / Authorised | Owner |
| C5.3 | PARTIALLY IMPLEMENTED | Utilisation by client, location, county, service | location totals could double count until attribution rules approved | Office attribution rules PROPOSED NOT APPROVED; shifts carry no office | Owner |
| C7.3 | IMPLEMENTED BUT NOT DEPLOYED | Consistent totals across Dashboard, Scheduling, Authorisations and Reports | report totals unverified on deployed build | Reconciliation covers authorised and billable-eligible only; run on TEST | Owner; Claude |
| C7.4 | IMPLEMENTED BUT NOT DEPLOYED | Operational and financial permissions separated: dollars only with billing.read | financial data exposure is P0 | Confirm on TEST by role | Claude; Owner |
| D4 (decision 2026-12-21) | PARTIALLY IMPLEMENTED | Office attribution: Client Primary Office vs responsible shift office | office totals can overlap until rule approved | Shifts carry no office; shown Unassigned; schema design not applied | Owner |
| D7 (decision 2026-12-21) | BLOCKED | TEST migration verification (ledger check) | cannot confirm TEST migration state from this register | Owner runs read-only ledger check; temporary SG window needs explicit approval | Owner |
| Ledger (corr 2026-12-21) | BLOCKED | TEST migration ledger on release-readiness checklist | migration state of TEST unverified in this register | Owner supplies ledger output; no SG change without approval | Owner |
| REL-1 | IMPLEMENTED BUT NOT DEPLOYED | Role-based Dashboard views: manager sees no dollars; Financial tab only with billing.read | financial visibility by role | Verify on TEST by role | Owner |
| SD5 | IMPLEMENTED BUT NOT DEPLOYED | NFC, QR, Manual share one workflow | affects verified visit workflow; acceptance missing | Real-device acceptance PENDING; apply 0148 | Operator; Owner |
| SD6 | IMPLEMENTED BUT NOT DEPLOYED | Manual start/end on verified punch path; unscheduled manual start with location evidence | visit integrity path unapplied | Apply 0150 with approval; acceptance | Operator; Owner |
| C4.5 | IMPLEMENTED BUT NOT DEPLOYED | No exact duplicate shifts | duplicate-shift data integrity gap | Owner approval for TEST apply | Owner; Operator |
| OD-6 | IMPLEMENTED BUT NOT DEPLOYED | Migration 0152 (duplicate shifts) | see C4.5 | See C4.5 | Owner; Operator |
| X1 | IMPLEMENTED BUT NOT DEPLOYED | All 32 TEST findings in one register; owner-only pilot for serviceDelivery | 32 TEST findings not yet closed on deployed build | Deploy; accept findings | Owner; Operator |
| X3 | DEPLOYED BUT NOT VERIFIED | Monthly Chain categories, duration-based rounding with reason, one Billable definition | billing categories and rounding rule unresolved | Owner confirm; payer rule UNKNOWN so rounding NOT activated | Owner |
| CAR-2 | DEPLOYED BUT NOT VERIFIED | More screen lacks Sign Out; order Notifications, My Access, Profile, Help and Contact; Sp… | High severity, acceptance outstanding | Open More on a phone, confirm order and Sign out | Owner |
| CAR-5 | DEPLOYED BUT NOT VERIFIED | Spanish sign-in, MFA, password reset and invitation/reset emails by sender-chosen languag… | High, unverified on TEST | TEST: invite test caregiver in Spanish, read email, sign in, trigger Forgot password; confirm identity Lambda deployed | Owner (checks); Operator (con… |
| CAR-9 | DEPLOYED BUT NOT VERIFIED | Client Schedule rows open nothing; date should open the shift (High) | High | Click a row on TEST | Owner |
| CAR-12 | DEPLOYED BUT NOT VERIFIED | Named caregiver shown on an Unfilled (called-out) shift; report must say Called out (High… | High | Owner confirms the test shift's call-out history and report wording | Owner |
| CAR-14 | DEPLOYED BUT NOT VERIFIED | Single Visits and EVV workspace replacing two overlapping places for visit problems (High… | High | Click each tab; open old bookmark; phone check | Owner |
| CAR-15 | DEPLOYED BUT NOT VERIFIED | Missing-punch rows open the visit or shift (High) | High | Click rows on TEST | Owner |
| CAR-16 | PARTIALLY IMPLEMENTED | Actions for missing times; dedicated 'request more evidence' and 'Request time correction… | High, acceptance gap | Owner decides whether the two actions are required for acceptance; build if so | Owner (decision); Claude (bui… |
| CAR-17 | DEPLOYED BUT NOT VERIFIED | Start review versus Resolve wording ('Being reviewed: not corrected yet') (High) | High | Read wording on TEST | Owner |
| CAR-20 | DEPLOYED BUT NOT VERIFIED | Billing approval form below table; now a side drawer for Approve and Void (High) | High | Open drawer on TEST | Owner |
| CAR-21 | DEPLOYED BUT NOT VERIFIED | Billing drawer shows client name, caregiver, service, date, worked, eligible, approved, a… | High | Check drawer fields by role | Owner |
| CAR-26 | DEPLOYED BUT NOT VERIFIED | Monthly Chain 7 worked vs 3 vs 4 billable explanation and label (High). Trace run: cause … | High | Owner reads December Chain/Hours on deployed build: expect Billable 0, Accepted late 4, Pending 3, Adds up | Owner |
| CAR-27 | DEPLOYED BUT NOT VERIFIED | Approved 0.07 h / $2.13 shows zero billable; show eligible minutes (High) | High | Owner confirms screen shows eligible 4 min | Owner |
| CAR-BILL | DEPLOYED BUT NOT VERIFIED | Owner direction 2026-12-22: Monthly Chain separates Billable, Accepted late, Pending revi… | High items 26/27 depend on it | Owner checks Reports > Monthly reconciliation December, Calendar total, Billing review rounding area, CSV headers | Owner |
| 0155-DEP | DEPLOYED BUT NOT VERIFIED | Web and API built from application f9d5fbc9 deployed to TEST (serviceDelivery OFF, 382 ro… | acceptance on deployed build outstanding | Owner screen checks: December Chain/Hours/Calendar/Billing review; office, caregiver, parent smoke | Owner |
| MIG-0148 | DEPLOYED BUT NOT VERIFIED | NFC, QR and manual share one workflow; visit_punches.channel; record_punch/client_qr_chec… | changes punch behaviour for caregivers; not accepted on a device | Owner functional check on TEST; owner-run read-only probes | Owner |
| TWI-1 | DEPLOYED BUT NOT VERIFIED | NFC: tap opens Ogevia, authenticates, opens assigned visit, start or end; never mandatory | real-device acceptance outstanding | Real-device NFC run on TEST | Owner |
| TWI-2 | DEPLOYED BUT NOT VERIFIED | QR: scan opens Ogevia, authenticates, opens assigned client/service, start or end, home o… | real-device acceptance outstanding | Real-device QR run | Owner |
| TWI-3 | DEPLOYED BUT NOT VERIFIED | Manual: sign in, pick client/service, review, Start/End Service with location evidence, s… |  | Real-device manual run; caregiver smoke | Owner |
| TWI-4 | DEPLOYED BUT NOT VERIFIED | Same rules for three ways (identity, assignment, authorisation, location, duplicates, sig… |  | Cross-way switching on TEST | Owner |
| TWI-6 | PARTIALLY IMPLEMENTED | Test each way alone and every switch; expired sessions, unavailable GPS, unassigned, cros… |  | Real-device acceptance; expired-session e2e in browser | Owner (device); Claude (brows… |
| QNA-R3 | PARTIALLY IMPLEMENTED | A copied QR cannot independently establish presence (assignment, window, location evidenc… | owner decision on T1 | Gap: poor-location punch still saves, flagged; no stronger proof available | Owner |
| QNA-T4 | BLOCKED | Token leakage via URL, referrer or logs; UNKNOWN whether any access log records request b… | before production | Check API and CDN log settings before production | Operator |
| QNA-T13 | BLOCKED | Sealed token key OGEVIA_QR_ENCRYPTION_KEY handling beyond code UNKNOWN | before production | Confirm key storage and rotation before production | Operator |
| QNA-PRODGATE | NOT IMPLEMENTED | Before any production request: pen-style route test, log check T4, key check T13, throttl… | production gate | All listed 'not met' | Owner |
| SDS-B | DEPLOYED BUT NOT VERIFIED | Activates on deploy with switch OFF: client names, QR End retry key, NFC channel, Dashboa… | changes what staff and caregivers see on day one | Owner smoke test of office, caregiver and parent apps | Owner |
| ITR-4 | DEPLOYED BUT NOT VERIFIED | Release pin: integrated pin approved 12-22 (42a9d72a); later pins fd0ddaa8, 4ab36be2, bc9… | CI postgres red until pin/skip fixed | Pin of any commit changing app files after f9d5fbc9 needs new pin | Owner |
| ITR-5 | NOT IMPLEMENTED | Not verified: real-device NFC/QR/GPS; behaviour on TEST; browser run on TEST; dependency … | security gate unmet | Schedule device test, browser run on TEST, dependency audit/SAST | Owner; Codex (independent run) |
| ITR-7 | IMPLEMENTED BUT NOT DEPLOYED | Time-of-day skip in same-day-time-change-0146.db.test.ts makes CI postgres fail (CI treat… | red required check on #159 | Owner approves push of e7a25d7d; re-run CI | Owner (approve push); Claude |
| GL-P0-1 | IMPLEMENTED BUT NOT DEPLOYED | Production tooling for migrations 0139-0144 (PRD_PENDING_LEDGER.sh) | needed for production pilot | Dry-run read-only probe (G9); confirm tooling in the merge commit | Operator; Claude |
| GL-P0-2 | BLOCKED | No release commit: neither #155 nor #156 merged; main at 3ed29b87 |  | Owner decides release content and merges; re-pin; CI green | Owner |
| GL-P0-6 | IMPLEMENTED BUT NOT DEPLOYED | Production release step for Parent Portal switches (production-r2-release.{sh,py} family … | pilot | Dry-run review before any production use | Claude; Operator |
| GL-P1-2 | BLOCKED | Spanish developer draft needs qualified bilingual review of signing, consent, notificatio… | pilot gate or English-only | See G5 | Owner |
| G1 | BLOCKED | Release = PR #155 only (decided 2026-12-20); contradicted: #156 merged into #155 branch 2… | pilot scope changed | Owner re-decides release content (G1 vs P0-2) | Owner |
| G2 | BLOCKED | Owner merges PR #155 (merge commit), CI green on merge, PINS OK; #155 open, draft, head 3… |  | Merge decision; G2_MERGE_READINESS_CHECK.md expects head a16b058d/83b855d7 which no longer match | Owner |
| G3 | BLOCKED | TEST Handler hash recorded; REL diff vs e5dba76 empty (G3 Part A/B) |  | Re-baseline: REL tree no longer equals TEST e5dba76 build | Operator; Owner |
| G5 | BLOCKED | Qualified bilingual reviewer signs Spanish wording (219 screen keys plus email) | or English-only decision | Owner finds reviewer, sends packet; or pilot English-only; counsel question on attestation text | Owner |
| G7 | BLOCKED | Production email sender configured and able to reach real parents (PRD_EMAIL_CONFIG_CHECK… |  | Run read-only check; production email stage deployed 2026-12-02 allow-listed to two addresses; SES production access under review since 202… | Operator |
| G8 | NOT IMPLEMENTED | 2-3 pilot families ready (name, verified email, relationship, authority on file); blank t… | pilot | Office fills private copy | Owner |
| G9 | BLOCKED | Production read-only probe 0139 returns PROBE OK (G9_PRODUCTION_DRYRUN_WINDOW.md); needs … | pilot | Approve window; run | Owner; Operator |
| G10 | BLOCKED | Owner GO checklist signed with GO reference | pilot | Owner signs after G2-G9; names people and window | Owner |
| H-R2-SES | BLOCKED | SES production access request: submitted 2026-12-02, under review (up to 96 h, owner-repo… | real parents cannot receive email | AWS decision outcome unknown; confirm inbox | Owner |
| SPA-01 | DEPLOYED BUT NOT VERIFIED | [Spanish language support] Parent/Family portal fully in US Spanish; per-user language pe… | tracker line 365 states G5 review blocks the pilot go-live gate | Qualified bilingual review (SPA-04); phone check in EN and ES; production application of 0139-0144 | Owner / Claude Code |
| SPA-02 | PARTIALLY IMPLEMENTED | [Spanish language support] Caregiver portal and visit verification in Spanish (shell, vis… | R66 requires Caregiver Portal Spanish; tracker line 167 says 'No' deployed | Confirm which commit carries caregiver Spanish; deploy to TEST; iPhone/Android check in ES; mobile bottom bar clipping fix 9d4c690 unseen o… | Claude Code / Owner |
| SPA-04 | BLOCKED | [Spanish language support] Qualified bilingual review of Spanish signing, consent and ema… | tracker line 365 'NOT TESTED ... blocks the pilot' | Reviewer to return packet (G5_REVIEWER_FOLLOW_UP_CHECKLIST.md) | Owner / external bilingual re… |
| SCH-09 | BLOCKED | [Scheduling and recurring schedules] Cover-shift email and live SMS to caregivers | for email/SMS cover alerts in production (gap list 'Production blockers' 2); NO for in-app | Owner: confirm email arrival and exact-shift link; SES production access; SMS provider decision | Owner |
| SIG-02 | DEPLOYED BUT NOT VERIFIED | [Parent signatures and notifications] Parent/Family portal: authorised representatives, r… | GO_LIVE_ASSESSMENT.md P0 list (production tooling, release commit, off-switch) | Production tooling for 0139-0144; merge/release decision; G5 review | Owner / Operator |
| SIG-03 | BLOCKED | [Parent signatures and notifications] Reminder and alert emails (one email = one person),… | gap list Production blockers 2 (email never verified end to end) | SES production access, production email stage, owner confirm delivery | Owner / Operator |
| CHB-01 | DEPLOYED BUT NOT VERIFIED | [Monthly Chain, Hours, Calendar, Billing] Monthly Chain report with separate Billable (si… | owner's own priority (billing figures; register findings rated High) | Owner December Chain/Hours/Calendar/Billing check | Owner / Codex |
| CMP-03 | BLOCKED | [Compliance and document management] Written data retention periods and disposal (draft) | gap list 2026-11-27 Production blockers 5 ('written retention/BAA confirmation') | Owner and counsel complete the table | Owner / counsel |
| CMP-04 | BLOCKED | [Compliance and document management] BAA / HIPAA readiness items (security officer, risk … | directive section 8 rule 1 'No production PHI until BAA/security gate confirmed' | Owner confirms BAA; restore test; names security officer | Owner |
| TH-1 | IMPLEMENTED BUT NOT DEPLOYED | Same-day-time-change (0146) tests must run at any time of day without skips | the CI postgres gate on PR #159 failed during 19:00-04:00 PT | Fix on `claude/test-time-determinism` (0146 file pinned, plus 13 fixed-instant boundary tests). Needs green GitHub CI, Codex review, owner merge decision | Claude; Codex; Owner |
| TH-2 | IMPLEMENTED BUT NOT DEPLOYED | Month-end skips in lineage-lock-race, owner-hours-rule, pending-hours-guards, review-reopen-accounting and apps/sv-api review-corrections | for CI: the gate failed on the last day of every month | Skips removed (54 calls), calendar pinned, loud setup check. Same open items as TH-1 | Claude; Codex |
| TH-3 | IMPLEMENTED BUT NOT DEPLOYED | Date/time-dependent failures found by the clock sweeps (no skips) | no product impact found (all failures were test fixtures); CI blocking only until green | Fixture corrections in ten test files plus the harness; 0 application defects. Codex to review the classification | Claude; Codex |

## Test-time determinism correction (owner approval 2026-12-23): what was done, what was found, what is open
Branch `claude/test-time-determinism`, built from the PR #159 head `18937215`. The unsafe attempt `e7a25d7d` is not on it. Test files and test harness only: no application code, migration, rule, clock override or database function was changed.

**Method.** `pinOrgLocalClock` (harness) changes only the test organization's `timezone` row to a fixed-offset `Etc/GMT` zone chosen from the real time, so the agency-local date is never a month end and the local time is mid-day (the 0146 file uses 09:00-15:00). The server still records the real clock. A wrong pin makes setup throw; nothing skips. `orgToday` follows the pinned zone. Thirteen test files that skipped or failed at boundaries use it (twelve in infra/aws, one in apps/sv-api). New file `same-day-boundaries-0146.db.test.ts` (13 tests) calls `ogevia.shift_same_day_arrival_ok` at explicit instants: LA midnight, month/year end, leap day, spring-forward (23 h day), fall-back (25 h day, both 01:30s), New York, Honolulu, Kolkata (+5:30), Auckland, plus two-shifts-same-day, other-day, cancelled-shift and "matched by the local date the shift starts". New `visit-month-allocation.db.test.ts` proves a visit's minutes follow the agency-local start date (two zones 26 hours apart).

**Month-allocation check (step 6).** `service_date = ogevia.organization_local_date(org, started_at)` (migrations 0006, 0013, 0014, 0042, 0050, 0146) uses the organization's timezone, and `authorization_month_usage` sums by `service_date` month. A visit that starts at 23:55 local on the last day belongs to that month; one that starts at 00:05 on the 1st belongs to the next. That matches the designed rule. No defect found.

**Results (PostgreSQL 16; CI uses 18, not run locally).**
- Real clock (22 Dec 2026 about 20:56 PT, which is 23 Dec 04:56 UTC), `pnpm test:all` on the tree as it stood after the first fix (before the later fixture fixes): PASS, none skipped (unit/static: 231 web files, 15 sv-api files, 104 infra files; infra DB 1769; sv-api DB 337).
- Faked clock, same shared offset on DB server and Node: infra DB 1769/1769 on `9818e7c7` at 23:30 PT 31 Dec 2026, 00:10 PT 1 Jan 2027, 12:00 PT 31 Dec, 01:50 PT 14 Mar 2027 (spring-forward), 01:55 PT 7 Nov 2027 (fall-back), 23:55 PT 29 Feb 2028 (leap), 13:00 PT 7 Jul 2027 and 10 Jul 2027. sv-api DB 337/337 on the final tree `c2981df5` at the same 8 instants, and at 12:00 or 13:00 PT on every day of 4-10 Jan 2027 and 5-11 Jul 2027. Failed 0, skipped 0 in every one of those runs. (The infra DB files did not change between `9818e7c7` and `c2981df5`.)
- Before the fixes, the same sweeps showed failures at every boundary instant: see TH-3 for the causes. All were fixtures. Three were real CI flakes on the real clock regardless of month end: a Monday/Wednesday series overlapping a same-day shift (about 2 days in 7), the sweep's care request overlapping that series (about 1 run in 14), and a hard-coded `-08:00` offset in `scheduling-enforcement` (would fail from February to October).

**Not done / open.**
- GitHub CI on this branch: see the PR for the actual run. Not claimed here.
- Independent Codex review: NOT done. I cannot invoke Codex; the review package is `CODEX_REVIEW_PACKAGE_TEST_TIME.md` in this folder.
- A scheduled CI job that runs the suite under a controlled clock (the earlier "Layer 3") was NOT built: the boundary coverage is the fixed-instant tests plus the pinned calendar. The faked-clock matrix was run from scripts kept outside the repository; it is a recorded procedure, not an automated job. Say if you want it as a job (it adds recurring CI cost).
- Not covered (UNKNOWN): 80 web unit test files use the current time without fake timers; a local PostgreSQL 18 run.
- The scheduled 04:15 PT rerun of the old PR #159 commit remains scheduled and becomes moot once the fix is on that branch.

## Owner acceptance script (only items that need your judgment or your hands)
Run on TEST build `f9d5fbc9`. Everything else is for automated or Codex verification.
1. **Billing numbers (judgment):** open Monthly Chain, Hours and Billing for December. Confirm the worked / billable / pending / approved words and figures make sense. Specifically explain a 7-minute visit showing 3 vs 4 billable, and 0.07 h = $2.13 (corrective register rows 26-27). The operator first runs `cloudshell/TEST_READONLY_BILLING_TRACE.sh` (read-only) so the answer comes from data, not code reading.
2. **Physical tag (hands):** one caregiver phone: tap an NFC sticker and scan a QR code to start and end a visit; confirm the same screen and the same result both ways, and that an anonymous tap shows nothing about a client.
3. **Real email (hands):** a real parent address receives a signing link and a reminder, in English and in Spanish; confirm it arrives and reads correctly (email delivery has never been accepted).
4. **Parent signature (hands):** a parent signs a completed visit on a phone; confirm the agency then sees it as signed.
5. **Spanish (judgment):** the qualified bilingual reviewer signs off the signing/attestation/care wording (gate G5).
6. **Names vs codes (decision):** choose NAM-03: names first everywhere office staff work, codes only where the HIPAA checklist requires them.
7. **Office totals (decision):** approve the office attribution rule (C5.3 / D4) so location totals cannot double count.
8. **Compliance enforcement (decision, one-way):** decide whether readiness enforcement (background check, CPR/TB hold) is switched ON in production.
9. **BAA and HIPAA (action):** confirm the AWS BAA and the HIPAA review sign-off.
10. **Merge and production (authorization):** approve or refuse merging #155 then #159, and the production migration plan, after items 1-9.
