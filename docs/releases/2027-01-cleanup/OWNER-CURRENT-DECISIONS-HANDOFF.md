# OGEVIA — OWNER'S CURRENT DECISIONS AND EXECUTION HANDOFF
Date: 2026-12-28
Authority: Owner clarification, supersedes contradictory older tracker prose and mockups. This file is an instruction to synchronize existing work, not approval to deploy.

## On EVERY Claude Code session / branch
1. Read this file, STAGE_STATUS_AND_ACCEPTANCE_PROTOCOL.md, OGEVIA-CLEANUP.md (84 stable IDs), AUDIT-2026-12-28.md, relevant approved mockups and latest Owner PR #185 comments. If using a separate branch, fetch the PR branch first so it does not run on stale instructions.
2. Determine whether an Owner question is ALREADY ANSWERED before asking. Search these records; never repeat a question in new wording. Keep unanswered questions in a short dated decision log. For a genuine unanswerable blocker, ask ONCE, name the exact competing policies/options, recommend a safe course, and save the answer immediately to the same canonical log and the active tracker.
3. Correct canonical requirement *descriptions*, NOT only status notes, when newer decisions supersede them. Keep original wording in change history. Preserve all 84 requirement IDs and reconcile earlier 71-item `pack_1` when the original document is actually available. A missing crosswalk does not block other approved work.
4. Work through approved independent tasks without asking for priorities or permission again. Do not claim progress on separate branches is merged or verified until supported by commits and tests.

## APPROVED RULES — DO NOT REASK
- **Scheduling exceptions:** Owner ONLY; only eligible operational restrictions; ONE specific shift, written reason, identity, timestamp, covered rule and immutable audit. Do not delegate scheduling override to Admin/Manager. Never override mandatory background clearance, legal or payer restrictions, authorizations/billable limits or impossible concurrent care. Earlier E4 delegation wording is obsolete.
- **Background clearance:** approved/verified evidence before new work. Owner or Owner-delegated Admin/Manager can verify a valid background check; nobody may bypass missing clearance. No COR role.
- **CPR/TB:** received, uploaded pending verification, missing, rejected, expired and unverified are NOT approved merely because documented. No automatic release of scheduling hold. Owner/Admin can extend due dates; Manager may extend only when Owner specifically delegates. Due-date extension does NOT equal compliance approval or automatically waive mandatory requirements. Keep verification, extension and shift-specific exception distinct and audited. Correct active D2/D4/D10 wording.
- **Offices + roles:** RBAC AND office scope on server, including direct API, navigation, search, reports and exports. Owner all offices; staff only expressly authorized offices. Scheduler may read but NOT edit client or caregiver records in authorized offices, while retaining existing scheduling permissions. Caregiver one profile, potentially multiple approved offices and services. Family access only to related clients. View scope, edit permissions and caregiver work eligibility are separate.
- **Office selector:** ONE shared top-bar selector, no duplicate; All Offices means the user's authorized offices only; hide for one-office users. Filter appropriate pages consistently. Preferred counties, travel coverage and starting 40-mile radius are preferences, not automatic assignment blocks.
- **Service approval:** new manual, pickup, replacement and recurring assignments must verify caregiver service and office eligibility server-side. Existing questionable shifts listed for review without automatic removal.
- **C1/C3/S1/S3/S4/S5:** follow mockups at 1440x900 and 390px, except Owner security corrections. Preserve readable uncluttered UI, Save/unsaved state/persistence, office history and letterhead, service colors/counts, compliant Readiness labels/actions, full navigation and access.
- **Urgent fixes:** duplicate Office selector, Schedule loading errors, notification failures, pages incorrectly blocked. Restore legitimate access without weakening permissions.
- **Existing behavior:** preserve Sandata/CalEVV, original EVV punches, visit and signature records, authorizations, monthly billing-duration-only nearest-15-minute adjustment with management review/audit, payroll history, caregiver/client data, bilingual family/caregiver access, and history.
- **Hosted preview:** plan only, prefer safely isolated AWS TEST reuse with synthetic data; no paid infrastructure, shared TEST migrations, real staff restriction activation or Production changes without specific new Owner approvals.

## EXECUTION + EVIDENCE
- Continue three work tracks: office/security/regressions; caregiver service eligibility; screen corrections. Integrate tested slices incrementally, resolving cross-branch conflicts.
- Targeted tests during work; full CI, database, end-to-end workflow, roles/office API denial, UI desktop/mobile and regression tests before release.
- No PASS from code or screenshot alone. Track code, functional, visual, deployment separately for each requirement.
- After each meaningful stage, update tracker and post PR #185: head SHA, branches integrated/not, changed requirement IDs, status counts totaling 84, verified tests, actual desktop/mobile screenshot diffs, TEST/production state, failures/blockers and next task.
- Do not turn waiting for a dependency into idle time if independent approved work remains.
- PR #185 draft; no shared TEST migration 0170 without mandated impact/Owner review; no Production deployment or enabling office restrictions for real staff before thorough TEST verification and explicit approval.

## IMMEDIATE NEXT STEP
Read this file and cross-check every working branch's state. Fix the contradictory canonical D2/D4/D10/E4 texts, preserve corrected Owner-only policy, fix core Schedule/access/notification issues, then integrate and test. Do not ask which screen, environment, permission or priority to tackle next; all are settled above.

## Dated updates
- **2026-12-28:** Owner approved changing the code so that an Owner CPR/TB extension no longer lifts a block, and a Manager extends only with Owner delegation (rows D2, D4). Status: in progress, not verified. No deployment or migration approval.

## DECISION LOG (append here; do not start another log)

Source for every entry unless stated: Owner PR #185 comment of 2026-12-28, https://github.com/socalcaresservices/CarelikGlobal/pull/185#issuecomment-8155309862, and the rules above.

| Decision | Exact rule | Superseded wording | IDs | API / UI / permission / migration / test implications | Status |
|---|---|---|---|---|---|
| OD-1228-01 | No extension, whoever records it, releases a CPR/TB hold by itself. Only a verified document, or the Owner's one-shift exception, does | Earlier chat answer of 2026-12-28: the Owner's extension releases the hold; old D2, D4 | D2, D4, D10, E5 | 0170 `cpr_tb_waiver` and checks; blocks-0170.db.test.ts; Readiness and hold copy (screen copy updated on claude/january-screens-2) | Decided. 0170 still releases on the Owner's extension; change assigned to the service-gate track |
| OD-1228-02 | Scheduling exceptions are the Owner's only: one shift, written reason, person, time, rules covered, immutable audit. Never background, legal, payer, billable limits or overlapping care | Old E4 delegation | E4, E5, E6, S2, S3 | 0170 `can_override`, `set_override_delegation`; new exceptions must name the shift | Owner-only coded and tested locally; one-shift not built |
| OD-1228-03 | Background: verified by the Owner or an Owner-delegated Administrator or Manager; no one overrides a missing clearance; no COR role | Old D3 wording | D3, D8 | 0170 `owner_authorized('background_check')` | Coded and tested locally |
| OD-1228-04 | Owner and Administrator extend CPR/TB dates; a Manager only when the Owner delegates it | Old D4 | D4, F4 | 0170 extension delegation; People panel must show it | Server coded and tested; panel open |
| OD-1228-05 | RBAC and authorized offices, server-enforced everywhere; Schedulers read-only on client and caregiver records; one top-bar Office selector | - | G2 to G9, G13, A4 | 0171 (office branch), API wrapper, header control | Office branch; not integrated |
| OD-1228-06 | New assignments need caregiver service and office approval on every path; existing ones are listed, not removed | - | E1, E2 | 0170 service gate | Service check on service-gate branch; office part open |
| OD-1228-07 | Travel radius (40 miles to start), counties and coverage are preferences, not blocks | - | P4, P5 | 0172 (pending), switch `officeProfile` | Coded and tested locally |
| OD-1228-08 | The first sign-in waiver stays. It is Owner only and applies to the whole caregiver, an exception to the one-shift rule. It lifts no CPR/TB, background or service block. Source: Owner chat, "Keep sign in waiver" | Question raised in `override-review/RETIREMENT-PLAN.md` | E5 | No code change | Decided |
| OD-1228-09 | The Offices table counts caregivers only and the column is headed "Caregivers". Source: Owner chat, "Keep caregivers only" | Mockup S4 heading "People" | G7 | No code change; accepted difference from mockup S4 | Decided |
| OD-1228-10 | Review lists and reports show caregivers by name, not by caregiver ID. Real output stays private, never in the repository. Source: Owner chat, "do not use caregiver id: only names" | Lists by caregiver code | D9, E1 | Queries in `step1/` and `override-review/` | Decided |
| OD-1228-11 | No explanation or description is shown open on any page, section or tile. Each has an ⓘ help icon that holds it. Source: Owner chat, 2026-12-28, with a screenshot of Edit profile | Inline hint text; tips collected only in the header Help panel | A8 | InfoTip shows an ⓘ beside the heading; warnings and errors the person must act on stay visible as one short line | Decided |
| OD-1228-12 | Row E3 confirmed: the Owner may override five blocks, one shift, written reason: CPR/TB not verified; not approved for the service; outside availability; daily or weekly work-hour limit; client requirement not confirmed. Everything else listed in E3 stays blocked. Source: Owner chat, "Allow all five" | Proposed "No" for hour limit and client requirement in STEP-1-REPORT.md E3 | E3, E4 | 0174 and 0173 already enforce Owner only, one shift; screen for hour limit and client requirement to build | Decided |
| OD-1229-01 | Keep `/accounts` and `/settings/staff-types` as they are, with no redirect, until the People page covers what they do. Source: **relayed** by the UX session, which reports the Owner said this in its chat on 2026-12-29. The lead told the Owner; no objection recorded | F2 "Old links redirect" (deferred, not dropped) | F2 | No code change; F2 stays PARTIAL | Recorded as relayed |
| OD-1229-02 | Dates are written 12/29/2026 everywhere, the same on every screen. Source: Owner to the lead, 2026-12-29, "prefger 12/29/2026" | Mockup style "Nov 23, 2026" (accepted difference) | A8 | Web formatters and tests; month headings stay "December 2026" | Decided |

Screen wording chosen by the screens track to fit OD-1228-02 (not a new Owner decision): the holds report and chip that said "Admin Approved" now say "Owner exception".

**Owner, 2026-12-30 (to the lead):** only the training called "training" blocks new shifts; other required trainings do not ("thats okay"). E5 retirement approved for TEST. D9 report must carry names.

**Owner, 2026-12-30 (to the lead):** "yes, keep both pages" (F2): Accounts and Staff Types stay as their own pages; no redirect.

## EOR schedule-free visits (relayed by Session 2, 2026-12-30; not yet confirmed to the lead; nothing built)
Clarifies the existing EOR requirement (`hire_type` / `scheduling_mode`, migration 0030; D-U 2026-10-13). Not a new row in the 84-row tracker.
1. Eligible EOR caregivers start and stop visits with no scheduled shift, several a day. No schedule, unscheduled-visit explanation, routine approval or missed-shift monitoring.
2. Server enforces: 8 hours per caregiver per workday, 40 per workweek, the monthly client/service authorization and any stricter daily or weekly client limit; counted across all clients, services, visits and offices, and authorization use across all caregivers.
3. Before and during a visit compute the earliest limit and remind; block new visits when a limit is exhausted; never auto clock out, truncate or erase time worked; escalate overruns to management.
4. Verification pages show Authorized, Used, Available, Month, Service name and code. Caregiver screens show no internal daily or weekly restrictions.
5. Compliant signed and verified visits go through billing readiness automatically. Assignment, service eligibility, location, EVV, signature and duplicate safeguards stay. Monitor monthly utilization, not attendance. Direct Hire scheduling unchanged.
6. Later answer on run-over: "caregivers can end visits under 8 hours, if over 8 huours per caregiver they can not end it"; the office then adds the end date and time.

**Owner, direct to the lead, 2026-12-30:** "Let them record the real end time and flag it", answering whether a caregiver over 8 hours should be able to record the real end time, flagged for the office. This **replaces item 6**: the caregiver signs out with the real time, the visit is held for the office and management is alerted. Working assumptions offered with the question and not objected to: the same at 40 hours or the authorization; "over 8 hours" is the day's total across visits and clients; eligible means `eor` with `flexible`.

**Open when relayed (now answered above):** whether the blocked End attempt time is recorded as office evidence; whether "over 8 hours" is the workday total or one visit; whether the no-sign-out rule also applies at 40 hours or the authorization; which caregivers are "eligible" (assumed `eor` with `flexible`). Item 6 also has to be reconciled with "never erase time worked".

**Owner, direct to the lead, 2026-12-31:** "apply" the three new EOR rules: visit any time with no scheduled shift; skip the typed reason and routine office review; stay within the same 8, 40 and authorized hours. Built on the branch as `0179` (eligible = `eor` with `flexible`; over-limit visits still go to the office; Direct Hire's reason and review unchanged). Not on TEST or production. Applying `0178`/`0179` anywhere needs the Owner's approval. Still undecided: whether the `0178` start block also applies to Direct Hire (it does as built).

## Open questions

None recorded that stop work. The Owner still has to confirm the E3 list of blocks (row E3, BLOCKED).

**Owner, direct to the lead, 2026-12-31:** "approved to apply". Read by the lead as: apply `0178` and `0179` to **TEST** as built (the start block covers Direct Hire too). Not Production. Steps: `docs/releases/2027-01-verify-visit/TEST-RUN-0178-0179.md`. Applied to TEST 2026-12-31 (see TEST-RUN-0178-0179.md).

**Owner, direct to the lead, 2026-12-31:** "remove the allow one shift. management will assign shift or stop the extend if they need to block, blocks are not an effective way", with a TEST screenshot of an extended CPR/TB date still reading "Blocks shifts". Read by the lead as: an active CPR/TB extension allows work until its date; "Stop extension" blocks again; "Allow one shift" is removed; the background check is unchanged. This replaces the 2026-12-28 rule that an extension lifts no block (D2) and the one-shift exception for new cases (E4, E5). Built as `0180`. Not on TEST or production.


**Owner, direct to the lead, 2026-12-31:** "Build the mock" (third mock). A caregiver lands on **My clients** (replaces the 2026-12-22 My Schedule landing): the names of assigned clients; a tap opens the assignment. No "unscheduled visit" path and no EOR wording on screen. Status colors: teal to start, light blue in progress, red to end, each with words. Submitted shows Worked, Confirmed, Billable, Billing and the three hour figures, then Done. Built on the branch; not on TEST or production. Open: the server list still includes a client with a shift booked today and no assignment (rule of migration 0149); hiding it needs a database change and would stop a cover caregiver starting that shift.

**Owner, direct to Session 2, 2026-12-31 (rule first relayed by the lead, then confirmed by the Owner):** "a client can never be in 2 office or location, but a caregiver can". On G10: "in the test enviroment the clients data is not completed, in production all clients and caregivers will be assined office location. g10 is not an agreement not to assign an office". Read as: one office per client is a rule with no exceptions; a caregiver may have several; clients without an office on TEST are incomplete test data, and every client and caregiver gets an office in production. This replaces the earlier reading that some clients "may stay without an office for now" as an accepted state. No TEST data was changed; the one TEST client that had two offices on 2026-12-30 still needs a recount and the Owner's choice of office.

**Owner, direct to Session 2, 2026-12-31 (access back after removal):** asked whether Approve for work should also switch a rehired caregiver's sign-in back on: "Keep separate, prompt". Approve for work and the Administrator's Accounts > Enable stay two switches; the caregiver page says which one is off. Built in `20901225` (no migration). Not changed: Accounts > Enable on a caregiver who is only Inactive restores app access while the record stays inactive.

**Owner, direct to Session 2, 2026-12-31 (reinstatement):** "an inactive caregiver who needs to be reinsstated, should be reactivat within 30 days sign a resinding back to work doc, after 30days, need to reapply, new application signed and all old docs still in use, checke doff agin and activaated with new date". Then, to four questions: "30 days from thier last offical day. it coveres terminated, resigned, upload the doc after they have signed. new date can restat the 30days."
Built as migration `0181_caregiver_reinstatement` (pending, not applied anywhere) plus the Reactivate / rehire form:
- Counted from the last day worked recorded with the resignation or termination. Day 30 is still "within".
- Within 30 days: the signed return-to-work form is uploaded (an ordinary staff document of the new type "Return to work form"); the hire date stays.
- After 30 days: the new signed application is uploaded ("Employment application"), every readiness item and document on file is checked off again on the form, and a new hire date is entered. The earlier date stays in the audit event and the reinstatement record. An open CPR/TB hold is released so the new date starts the period again.
- The rule sits on the one switch (the record leaving Inactive), so Reactivate / rehire, Approve for work and the older status call all obey it.
- Session 2's readings, told to the Owner and not yet answered: "last official day" = last day worked; a caregiver who is only Inactive or On leave comes back as before. "Uploaded" means a copy that is not rejected; it does not wait for a second person's review. A new hire date needs the Administrator permission that changing a recorded hire date already needs.

**TEST state, 2026-12-31 12:20 UTC (reported by the lead; Session 2 has no TEST access and did not check it):** the Owner ran the deploy box for release `8847db96df4717e98d4260a12c2cf51a7c07ff22` (application commit `20901225`). demo.ogevia.com and the CloudFront address serve it (read by the lead from the live bundle). Migration 0180 is applied and verified (ledger 179 rows, last 0180, from the Owner's pasted output). The lead did not see the POST-DEPLOY CHECK line. 0181 is not applied anywhere.

**Owner's TEST validation on `8847db96`, 2026-12-31 (given to the lead, relayed to Session 2):** "Extended CPR or TB: does Assign save?: yes its saved"; "client calendar: with one client chosen, do finished visits and Billable hours show; yes we use that for billing". Both passed. The My clients list and the assignment view showed on TEST in the Owner's screenshots.

**Relayed by the lead 2026-12-31, NOT started, waiting for the Owner's word in Session 2:** (a) "unable to reassign or remove a client who is assigned to a caregiver" and "able to end client but its still listed and should be removed or hidden": separate Unassign and Reassign actions, and an ended client leaves Current assignments; (b) caregiver "Request change" under My clients with management approval in Action Needed (would need migration 0182 and new routes, to be proposed first); (c) landing after sign-in: "yes, Direct Hire on My Schedule and EOR on My clients".

**Owner, direct to Session 2, 2026-12-31:** asked which of the relayed assignment work to take first: "Unassign Reassign first". Built (web only, no migration, no new route): Unassign and Reassign are two visible buttons on each assignment, on the client page and the caregiver page; "Relationship" keeps its own control. Reassign saves the new caregiver's assignment first, then unassigns the earlier one the day before. An assignment whose last day is today leaves the current list and shows under ended assignments as "Ends today" (the caregiver keeps access until the day ends). Not built: "Edit assignment" (no server call exists to change an assignment's dates or service), and moving already scheduled shifts on Reassign. The landing by hire type and the caregiver change requests are still waiting for the Owner's word.
