# Ogevia master status and final build plan, 2026-11-28

Single source of truth for the work discussed with the owner. Built from: this Claude Code session, the repository (branch `claude/amazing-clarke-8b309z`, head `ef5b116e`), GitHub (PR states read 2026-11-28), and the production audit `docs/releases/2026-11-23-deployment-audit/AUDIT.md`.

**Limit, stated plainly:** a second Claude chat exists that this session cannot read. Anything that was only said there is not in this document. Paste that chat's key requests and I will add them as rows; nothing below is invented to fill the gap.

**Status words used (only these):** ✅ Built · ✅ Tested · ✅ Deployed (with the environment named) · 🔶 In Progress · ❌ Not Started. "Deployed" always names TEST or Production. "Tested" means automated tests pass (full gate `pnpm test:all` passed on `ef5b116e`, CI green on the PR). Nothing is "owner accepted" unless it says so.

## 0. Where the code and environments stand (verified 2026-11-28)

| Fact | Value |
|---|---|
| `main` | `cb3c8723` (PRs #123 stabilization and #126 Claude config merged). |
| Release Train 2 (PR #124, draft) | **Open, not merged.** |
| Release 2 integration (PR #125, draft, includes #124) | **Open, not merged.** Branch head `ef5b116e`, 127 commits ahead of `main`, all committed and pushed, CI green. |
| Production database | Last recorded: ledger 111 rows, migrations through **0112** (audit of 2026-11-23, web at `c7691b63`). **Migrations 0113 to 0126 are not in production.** Production state after 2026-11-23 is not re-verified by me. |
| Production switches (config) | `staffManagement, signInOverride, requestCleanup, offices, officeAssignments, assignmentHistory` ON. `bulkImport, staffDuplicates` OFF. **Every Release Train 2 and Release 2 switch is absent, so OFF.** |
| TEST database | Migrations through **0125** applied and verified (snapshot `ogevia-r2-pre-0124-202611280143`). **0126 not applied.** |
| TEST API | 330 routes. ON in TEST: staff management, sign-in override, bulk import, request cleanup, offices, office assignments, assignment history, notifications, open-shift SMS (**mock transport**), service location, readiness overrides, notification email (two approved recipients), **homeLabels, authorizationWorklist, signatureEmail**. OFF: staff duplicates, **serviceAddresses**. |
| TEST web | Commit `fd30dfce` (does **not** include the Home stickers page, the sticker-field validation, the address controls or the sign-in logging; those are in `ef5b116e`). |

## 1. Everything requested by the owner (this session's record)

1. NFC and QR visit verification (brief saved at `docs/releases/2026-11-23-nfc-qr-visits/OWNER_BRIEF.md`): built to merge later, synthetic pilot, Sandata stays the EVV system of record.
2. Master execution directive: finish #124 go-live (permanent Caregiver Holds menu entry); Authorization Worklist with CSV and Excel; exports (CSV, Excel, print); caregiver readiness; compliance package (retention policy, security, HIPAA and BAA checklists); emails and notifications; operations dashboards; multiple locations (offices); multi-agency foundations; NFC and QR as Release 2.
3. Signing-link emails for visits.
4. Deploy to TEST with synthetic data; owner runs the CloudShell steps.
5. Service address history: mark inactive or historical and keep history; one active visit-verification address; alternate between stickers (two-parent or different-parent homes); delete an address added by mistake.
6. Sticker assignment clarity (what the field accepts) and discoverability of register, print and generate.
7. NFC and QR must require Ogevia authentication, with six checks, no visit and no protected information on failure, a displayed reason, and logging in Visit Exceptions and Audit History.
8. What an unmapped address affects, and how to get a record under Checked out without signature.
9. This consolidation.

## 2. Master item status

Environment shown for "Deployed". "Acc" is owner acceptance on record.

| # | Item | Status | Environment | Acc | Note |
|---|---|---|---|---|---|
| 1 | Caregiver Holds permanent menu entry (#124 go-live) | ✅ Tested | TEST web includes it | no | Not merged; not in Production. |
| 2 | Authorization Worklist (0125) with CSV and Excel | ✅ Deployed | TEST | **yes** (page loads, missing and expired show, office filter, CSV, Excel) | Print preview and the other filters not reported. |
| 3 | Exports: CSV, Excel, print on Care Team, Documents, Holds, Worklist, Visit verification reports | ✅ Tested | TEST (web) | partly | Worklist CSV and Excel accepted; others not reported. |
| 4 | NFC and QR home labels (0124, 29 routes, switch `homeLabels`) | ✅ Deployed | TEST | **no real-phone result yet** | Labels, punches, exceptions, reports, corrections built and tested. |
| 5 | NFC time clock workflow on a real phone | 🔶 In Progress | TEST | no | Needs the owner's iPhone and Android test. |
| 6 | QR sticker sign-in flow (`/l` requires sign-in, resumes after) | ✅ Deployed | TEST | no | Same acceptance as row 5. |
| 7 | Signing now (finger on the phone) and signing later | ✅ Deployed | TEST | no | |
| 8 | Signing-link email (switch `signatureEmail`) | ✅ Deployed | TEST | **no inbox result yet** | Needs the delivery check to `footietree@gmail.com`. |
| 9 | Address history (0126): one current home address, alternate and historical, switch, delete if never used, history, refusal at a non-current sticker | ✅ Tested | not deployed | no | Built and tested on `ef5b116e`. TEST steps written; not run. |
| 10 | Home stickers menu and page, validated Sticker ID field | ✅ Tested | not deployed | no | In `ef5b116e`; ships with the 0126 deploy. |
| 11 | Stickers never anonymous: six checks, no visit, no client information, plain reason, logged in Visit Exceptions and Audit History | ✅ Tested | not deployed | no | In `ef5b116e` (0126). The database already enforced role, assignment, authorization and profile readiness; 0126 adds the logging and removes a client-code leak. |
| 12 | Single agency with multiple locations (offices, assignments, colours, history) | ✅ Deployed | **Production** (0110 to 0112) and TEST | yes (live) | |
| 13 | Notifications for cover shifts (in-app, email) | ✅ Deployed | TEST | no | Not in Production. |
| 14 | Branded invitation emails | ✅ Deployed | TEST (email function and branding) | no | Code on `main` (switch OFF) since #123; not in Production. Delivery of a branded invitation to an inbox is not on record. |
| 15 | Live SMS | 🔶 In Progress | TEST, **mock transport only** | no | Built with a mock; no live provider chosen or connected (external-provider decision). |
| 16 | Bulk import (0105, 0115) | ✅ Deployed | TEST | no | Production switch OFF, routes absent. |
| 17 | Duplicate staff merge (0106, 0116) | ✅ Tested | not deployed | no | Switch OFF in TEST and Production. |
| 18 | Admin override of a CPR or TB block (0123) | ✅ Deployed | TEST | no | |
| 19 | Operations readiness and caregiver readiness | ✅ Tested | TEST | no | Not in Production. |
| 20 | Multi-agency isolation (tenant and role, every route probed) | ✅ Tested | Production (existing design) | no | Isolation sweep passes (0 leaks, 321 routes plus the new ones). |
| 21 | Second-agency access (a real second agency using Ogevia) | ❌ Not Started | none | no | Needs owner decisions (contract, BAA, data rules). Isolation is tested; onboarding is not started. |
| 22 | Multi-agency architecture beyond isolation (agency set-up, branding per agency, per-agency settings) | 🔶 In Progress | partly Production | no | Per-agency branding and settings exist; no second-agency onboarding flow. |
| 23 | Retention policy **document** | ✅ Built | n/a | no | `docs/compliance/RETENTION_POLICY.md`. Not reviewed by counsel. |
| 24 | Retention policy **configuration and enforcement** | ❌ Not Started | none | no | The first step (read-only list of what would expire) is not built. |
| 25 | HIPAA and security review | 🔶 In Progress | n/a | no | Checklists written (`docs/compliance/`). No qualified reviewer has signed off. |
| 26 | AWS BAA verification | ❌ Not Started | n/a | no | An owner action in AWS (the agreement and its scope). No evidence on record. |
| 27 | Production readiness and go-live process | 🔶 In Progress | n/a | no | Process exists (`docs/TESTING_AND_RELEASE_PROCESS.md`); the completed checklist for this release does not. |

Items from earlier releases (offices, request cleanup, sorting, exports ordering, caregiver picker, shift drawer, error messages) are **live in Production** per the audit of 2026-11-23 and are not repeated here.

## 3. Everything completed in code
Rows 1 to 4, 6 to 11, 13 to 20, 23, and the TEST tooling (ledgered database script, stage scripts N1 to N8, gate, pins, mocked tests).

## 4. Everything committed
All of it: branch `claude/amazing-clarke-8b309z` at `ef5b116e`, pushed, 127 commits ahead of `main`.

## 5. Everything merged
To `main`: #123 (stabilization, dependency security, sorting completion, branded invitation code with its switch OFF) and #126 (Claude configuration). **Nothing from Release Train 2 or Release 2 is merged.**

## 6. Deployed to TEST
Rows 2, 4, 6, 7, 8, 12, 13, 14, 16, 18, plus the SMS mock (15). Migrations 0113 to 0125. **Not in TEST:** 0126 and everything in rows 9, 10, 11.

## 7. Deployed to Production
Only the earlier releases through migration 0112 (audit date 2026-11-23). **Nothing of Release Train 2 or Release 2.**

## 8. Outstanding (all ❌ or 🔶 rows above), in go-live order
1. Run the 0126 database step and the `serviceAddresses` deploy in TEST (RUNBOOK sections 1 and 2b).
2. Owner acceptance in TEST: real iPhone and Android taps (rows 5, 6), signing-link email delivery (row 8), address and sticker rows 13 to 22 of the RUNBOOK acceptance table.
3. Merge: close or retarget #124 and merge #125 as one release.
4. Production release checklist and owner GO (`docs/TESTING_AND_RELEASE_PROCESS.md`).
5. AWS BAA verification (row 26) and a qualified HIPAA and security review (row 25).
6. Decisions only the owner can make: live SMS provider (row 15), production email sender identity, which switches go ON in Production, second-agency onboarding (row 21).
7. Retention configuration (row 24), after the owner approves the policy.

## 9. Conflicts found
I cannot compare with the other chat. Conflicts found inside the repository and this session:
1. The audit of 2026-11-23 lists branded invitations and cover-shift notifications as NOT IMPLEMENTED; both were built afterwards (#123, #124). The audit is out of date on those two rows.
2. #125 contains all of #124. Merging both separately would produce two copies of the same work.
3. The Nov 15 go-live document is not in the repository (the audit says so), so its item meanings are the builder's reading.
4. Earlier in this session I wrote that opening a sticker link never writes anything. It now logs a **refused** tap (Visit Exceptions and Audit History) because you required attempts to be logged. A refused tap is not a clock-in; nothing else is written.

## 10. Assumptions I made that you did not explicitly request
1. One current address applies to **home** addresses only; community places are not limited.
2. Two inactive states: *alternate* (keeps its sticker, can return) and *historical* (sticker turned off). You asked for inactive or historical and alternating.
3. Switching which address is current is **manual**; no scheduled (for example every other week) switching.
4. A wrong address can be deleted **only if it never had a sticker**; its text is scrubbed from the history.
5. At the sticker of a non-current address an arrival is refused and a departure is never blocked.
6. Authorization Worklist defaults: "expiring" is 30 days, "nearly exhausted" is 85 percent.
7. Visit verification defaults: early checkout 30 minutes, overdue grace 30, material time change 5, signing session 600 seconds, location accuracy limit 100 m, address radius 150 m, one-minute "too soon" guard, 60-minute early arrival window (existing).
8. Sticker IDs are `OGL-` plus 8 characters without I, O, 0 or 1; the field accepts the ID or the sticker link, not the NFC chip serial.
9. A **Home stickers** menu entry and page, and wording on the sticker screens.
10. Retention policy, security, HIPAA and BAA checklist **contents** are my drafts, not legal or compliance advice.
11. I proposed raising the API Gateway route quota to 600 (you ran it).
12. All new switches are OFF in every environment by default.

## 11. Final Build Plan (only work already requested)

| Order | Work | Status now | Owner needed |
|---|---|---|---|
| 1 | 0126 database step and `serviceAddresses` deploy in TEST | ✅ Tested, ❌ not deployed | Run the CloudShell steps |
| 2 | Real-phone NFC and QR acceptance, signing-link inbox check, address and sticker rows | 🔶 In Progress | Test on devices |
| 3 | Fix whatever acceptance finds | ❌ Not Started | Send results |
| 4 | Single agency with multiple locations | ✅ Deployed (Production) | none |
| 5 | Second-agency access and multi-agency architecture | ❌ Not Started | Decisions: contract, BAA, data rules |
| 6 | Retention policy configuration | ❌ Not Started | Approve the policy first |
| 7 | HIPAA and security review | 🔶 In Progress | A qualified reviewer |
| 8 | AWS BAA verification | ❌ Not Started | Check the agreement in AWS |
| 9 | Branded invitation emails to Production | ✅ Deployed (TEST) | Confirm delivery, choose production sender |
| 10 | Live SMS | 🔶 In Progress | Choose provider and approve live use |
| 11 | NFC time clock and QR sign-in to Production | ✅ Deployed (TEST) | Acceptance, then GO |
| 12 | Merge #125 as one release; production checklist; owner GO | ❌ Not Started | GO |

## 12. If you approved production right now, what would still be missing?
1. **Nothing is merged.** #124 and #125 are open drafts; Production deploys from `main`.
2. **Production database:** migrations 0113 to 0126 are not applied (last recorded 0112). A production snapshot, rollback plan and the ledgered run are still to do.
3. **Release 2 has no owner acceptance:** no real-phone result, no signing-link email result; 0126 and its sticker and address screens have never run in TEST.
4. **Release checklist** for this release is not completed, and the TEST, pilot and acceptance phases of `docs/TESTING_AND_RELEASE_PROCESS.md` are open.
5. **Legal and security gates:** AWS BAA verification and the HIPAA and security review have no sign-off, and no real client data should move until they do.
6. **Owner decisions:** which switches turn ON in Production, the production email sender, and the live SMS provider (SMS must stay mock until then).
7. **Production's current state** since 2026-11-23 is not re-verified by me.

## 13. What exactly will be pushed to production in the next release
Proposed contents, **pending your decision** (nothing is final until you approve):
- **Code:** PR #125 as one release (it includes #124), merged to `main`.
- **Database (all additive, reversible, one ledgered run each, snapshot first):** migrations **0113 to 0126**.
- **Web:** one build including the Home stickers page, the address controls and the Authorization Worklist.
- **API:** the new routes arrive **switched OFF**. Which switches go ON is your decision, one at a time: notifications, open-shift SMS (mock only), service location, readiness overrides, homeLabels, authorizationWorklist, signatureEmail, serviceAddresses, bulkImport, staffDuplicates.
- **Not in the release:** live SMS, second-agency access, retention enforcement, anything not listed in section 1.
