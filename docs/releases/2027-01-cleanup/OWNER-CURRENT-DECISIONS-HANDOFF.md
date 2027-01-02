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

**Owner, direct to Session 2, 2026-12-31, landing after sign-in:** asked whether EOR means all EOR or only Flexible scheduling: "All EOR caregivers". Rule built: a Direct Hire caregiver lands on My Schedule; every EOR caregiver (Fixed or Flexible) lands on My clients; a caregiver whose hire type is not set lands on My clients, as before. Needs pending migration 0182 (one read-only function, the signed-in caregiver's own hire type; no table, column or row). No new route: the value is returned with the existing sign-in profile call.

**Owner, direct to Session 2, 2026-12-31, caregiver change requests:** asked whether to add three server routes and migration 0183: "Add three routes". Built:
- Migration 0183 (pending): table `assignment_change_requests` and four functions. A request changes no assignment, shift, visit, billing or payroll record; the office makes the change with Unassign / Reassign / Assign and marks the request completed.
- Three routes, behind a NEW deploy switch `features.assignmentRequests`, OFF in every environment: `GET /v1/assignment-change-requests`, `POST /v1/assignment-change-requests` (send, or answer the office's question), `POST /v1/assignment-change-requests/{requestId}/decision` (review, clarify, approve, decline, complete). Route total 437.
- Caregiver, under My clients, English and Spanish: the seven kinds, client (only their own assigned clients; none for "additional client"), requested date, reason, confidential comments, Submit request; "My requests" with status and the office's answer. A safety concern is urgent at once.
- Office, top of Action needed: "Caregiver requests", urgent first, with Start review, Request clarification, Approve (replacement caregiver, effective date), Decline, Mark completed, the shifts ahead with a link to the Schedule.
- TEST switch stage added by Session 2 at the lead's request (its disk is full): `OGEVIA_SWITCH=assignmentRequests`, stage9f, exactly three routes, verifies 0183, earlier switches kept (TEST_R2_N8_SWITCH.sh, diff_gate_rt2.py, tests). Not run against TEST. Until the Owner approves 0181-0183 and turning the switch on, the routes are not reachable on TEST and both screens stay hidden. The Action needed count badge does not include these requests. No push or email notice to the caregiver: the decision shows under My requests.

**Owner, direct to Session 2, 2026-12-31, TEST deploy:** after Session 2 named release `b9ae87b5`, migrations 0181-0183 on TEST and the `assignmentRequests` switch on TEST: "i approve deploy". TEST only. Passed to the lead, which issues the box; Session 2 deploys nothing. Screens were shown to the Owner first as screenshots from a local copy with synthetic data, not from TEST.

**Owner, direct to Session 2, 2026-12-31, declutter sweep:** asked whether to sweep every screen, English and Spanish, for the next release: "yes,". Done in application commit `bd840d06`: 94 live-app files read, 43 explanation-only texts moved behind the existing info icon, 2 duplicates removed, 21 screen files changed; errors, warnings, safety, legal and signature wording, labels and record facts unchanged. About 50 borderline lines (instructions needed to complete a step, consequence lines beside an action, "who can do this" lines) are left open; the Owner has been asked whether they stay open and has not answered. Web only; not on TEST; not seen in a browser.

**Owner, direct to Session 2 (earlier) and relayed again by the old lead 2026-12-31:** "clients only have 1 office at a time". A client can move between offices but holds one at any moment; caregivers can hold several. Already enforced by 0177. Test added: after a move, assignment history shows the earlier office as the before state and the new one as the after state.

**Relayed 2026-12-31, recorded as relayed, NOT heard by Session 2 from the Owner:**
- By the lead, CPR/TB date authority: "adminstrator, owner or anyone delegated an change". No code change; today it is Owner, Administrator and a Manager the Owner delegates.
- By the lead (from the old lead), CPR/TB checks: "i did not test, move on and complte as recommended". Covered by automated tests; the TEST walkthrough and the existing-extensions review were not run. Not Owner-tested.
- By the old lead: "Finish the six partials" (B8, D6, G5, G10, G11, I7); "Sign off B6, D9, P10"; G10 "Move it to release". Session 2 has made NO tracker edit for these and has not started D6, G5 or I7; it asked the Owner directly and waits for the answer. B8 and G11 were already Session 2's by the Owner's earlier "Take B8 and calendar".

**CI note, 2026-12-31:** the postgres check failed on `bf49bb12` on `coverage-readiness-0128.db.test.ts` because a random record id contained the digits of the ZIP the test forbids. The assertion now ignores record ids and still checks for the address.

**Tracker sign-off, 12/31/2026:** the lead reported the Owner's answer given to it directly, after it told the Owner that Session 2 wanted their own word: "sign them off, i agree". Session 2 made the edit at the lead's request (its disk is full): B6, D9 and P10 moved BUILT to PASS in OGEVIA-CLEANUP.md, each row attributed as given to the lead. Counts: PASS 72, BUILT 6, PARTIAL 6, of 84. The lead itself reads only the sign-off as unambiguous; G10's move to the release checklist and taking D6, G5 and I7 are NOT recorded or started and wait for the Owner's word.

**Owner, direct to Session 2, 12/31/2026:** asked "Should I move the G10 production step to the release checklist and take D6, G5 and I7?": "Do both". Done: the production office-assignment step is on the Production release checklist section of OGEVIA-CLEANUP.md as a required step; G10 stays PARTIAL for the TEST recount and the one client that had two offices. D6, G5 and I7 are now Session 2's. A migration or new route in them still needs the Owner's approval before it is applied or turned on.

**D6, 12/31/2026 (Session 2):** pending migration `0184_status_words` + rollback, registered in the TEST ledger tooling (needs 0183). It rewrites five phrases inside `ogevia.readiness_message` and writes no row. Not applied anywhere; applying it on TEST needs the Owner's approval. Not done: the "month shown as YYYY-MM" (not located); G5 and I7 not started.

**Owner, direct to Session 2, 12/31/2026:**
- D6 wording change: "Keep going approved".
- Declutter sweep, the lines left visible (instructions needed to finish a step, consequences, who can do it): "keep the borderline lines open". The sweep is complete as built.
- Shift suggestions: "SHIFTS SUGGESTION; GO only to those who are avalible for thar shift based oon avalibility of if we manually send a request", then "yes, build 1 to 3, i think 2 cover the manual, again owner should able to overide anthing". Built as pending migration `0185_cover_eligibility` + rollback: (1) an automatic open-shift alert reaches only a caregiver whose approved availability covers the shift (none on file = no automatic alert); (2) a manual send by the office skips that rule; (3) with office limits on, nobody is alerted about or shown on the Open shifts board a shift the office rule would refuse them for. The board does not filter by availability. Session 2 applied "override anything" to this rule only; the limits E4 lists as never overridable (authorization and billable limits, background clearance, legal and payer restrictions, overlapping care) are unchanged.
- Swap: "the agency may want to swap caregives if needed ... no hard stopds, we want to manage effu=iency", then "yes, build the swap, will the acommdate 2 or more swaps, triangulating , onetime swap, for effectiveness". Built as pending migration `0186_shift_swap` + rollback and one route, `POST /v1/shift-swaps`, behind `features.shiftSwap` (OFF everywhere): two to eight shifts in one action (a trade, a triangle, or a move onto an open shift), these dates only, all saved or none. Everyone is released before anyone is placed, so nobody is double-booked at any point and no overlap rule is overridden. Each placement still passes the existing change-caregiver checks, including the client's authorization.

**G5, 12/31/2026 (Session 2):** cover alerts and the Open shifts board now follow the office rule (0185). Staff list: no live exposure was found; an office-limited Manager is refused on the staff list today (only the Owner holds `staff.read`), so the earlier "partial" note described a risk that exists only if that permission is widened. Still open: preview warnings (hours, overlap) are computed inside the viewer's offices and can miss a shared caregiver's other-office shifts; saving checks everything. Nothing here is applied to any database or turned on anywhere.

**Owner, direct to Session 2, 12/31/2026 (later):**
- "Merge sign-in restyle": branch `claude/signin-look` (sign-in page look and wording, language switch, logo) merged into the Session 2 release branch. Release head `1586f32a`, app commit `17850dba`; full local gate passed on it.
- Asked "Record B8 as approved by you, and confirm 0184 and 0185 for TEST?" after the old lead relayed four approvals: "Confirm all four". That is: B8 approved (no two-tab TEST result was reported; recorded as approval, not as a test run); 0184 approved for TEST; G10, the Owner picks the office for the client that had two after the TEST recount; 0185 approved for TEST. TEST only. Not 0186, not the `shiftSwap` switch, not Production.
- Office on shift cards: the Owner's earlier rulings to Session 2 ("no dont need that , mno clutter", "we ll keep the cards as it") mean no office label is added to collapsed shift cards or calendar cells. This was not written here before.

**Relayed by the old lead, 12/31/2026 (not typed in Session 2):** the Owner approved 0181, 0182 and 0183 for TEST ("APPROVE"); "Close G11 as is"; and asked for D6 month wording, G5 preview warnings, G11 cell check and I7 paging to be completed ("OR LET ME KNOW WHAT TO DO"). The G11 close agrees with the Owner's direct rulings above.

**D6 month wording, 12/31/2026 (Session 2):** a month was shown as a number (like 2026-12) in eight places on screens. All now read in words. Web wording only, no migration; not on TEST.

**Tracker counts after this entry:** PASS 72 | BUILT 8 | PARTIAL 4 (B8 and G11 moved from PARTIAL to BUILT; neither is PASS, because their latest parts are not yet on TEST).

**Owner, direct to Session 2, 12/31/2026 (evening):**
- "Include month wording": the TEST release is `1fab7a0f` (app commit `b284e5c1`). Full local gate and GitHub checks passed on it.
- "turn the caregiver change-requests switch on for TEST": passed to the old lead verbatim for its TEST steps (`assignmentRequests`, stage9f). Session 2 turns nothing on.
- "start the G5 preview fix once the gate passes", "then build the I7 load test after G5".

**G5 preview warnings, 12/31/2026 (Session 2):** pending migration `0187_preview_shared_caregiver` + rollback, registered in the TEST ledger tooling (needs 0185; it does not need the swap, 0186). With office limits on, the recurring-shift preview, the readiness check and caregiver matching used to count only the shifts the person's offices can see, so a caregiver shared with another office looked free or under their hour limit until the save refused them. They now count every office and answer only "already booked" or "over the limit". No table, column or row changes. Tests: the gap is shown before the migration and closed after it; nothing from the other office is in the answer; infra database suite 2,064 and API database suite 402 pass. Not applied anywhere; not in TEST release `1fab7a0f`.

**Post-deploy check, 12/31/2026:** `TEST_POST_DEPLOY_CHECK.sh` section 3c now also probes the three change-request routes and the swap route (404 while off, 401 when the switch is named in `OGEVIA_SWITCHES_ON`). This is in the branch after `1fab7a0f`, not in that release's copy of the script.

**I7 load test, 12/31/2026 (Session 2):** `infra/aws/db/test/list-scale-i7.db.test.ts`. Synthetic data, local database, two weeks of shifts; it times the server's query for each long list, as the API runs it. Not the browser, not TEST.

| List | 70 caregivers / 60 clients | 320 caregivers / 250 clients |
|---|---|---|
| Caregivers | 0.2 s | 1.0 s |
| Clients | under 0.1 s | 0.1 s |
| Schedule, one month | 0.4 s | 2.4 s (4,480 shifts) |
| Readiness, every caregiver | 1.4 s | 6.7 s |
| Office limits ON, Manager limited to one office: caregivers | 9.2 s | 80 s |
| Same person: caregivers on hold | 4.3 s | 49 s |
| Same person: readiness | 9.6 s | 84 s |

The Owner and anyone who sees every office are not slowed by office limits. Cause of the limited-Manager times (read from the 0171 code, not yet proven by a fix): each per-caregiver check inside those lists works out the person's office scope again. Paging would not fix that. Not built: working the scope out once per request; paging.

**TEST release 1fab7a0f, 12/31/2026 (relayed by the old lead from the Owner's CloudShell output; not seen by Session 2):** code deployed (POST-DEPLOY CHECK OK); 0181, 0182, 0183, 0184 and 0185 applied (ledger 184 rows, last 0185); `assignmentRequests` switch on (POST-DEPLOY CHECK OK). 0186 and `shiftSwap` not included. Production unchanged.

**Relayed by the old lead, 12/31/2026 (typed by the Owner in the lead's session, not in Session 2):**
- "all tests passed" for five TEST checks on 1fab7a0f: core pages load; reactivate/rehire a caregiver (0181); caregiver landing on a phone (0182); assignment change request and office decision (0183); month shown in words (D6). Synthetic records; no screenshots.
- "Approve 0187 on demo" (TEST only). The lead reports the Owner started the 0187 block from `164ac7be` before that commit's checks had finished.
- "Keep I7 in January".

**Dated test fixed, 12/31/2026 (Session 2):** `apps/web/src/pages/schedule-page.test.tsx` had an authorization fixture ending 2026-12-31 and began failing on GitHub at the year end (the only failure on `164ac7be`: 2,134 other web tests, 2,064 infra database and 402 API database tests passed). The fixture period no longer depends on today's date. The test's checks are unchanged.

**Owner, direct to Session 2, 12/31/2026 (late):** asked "Build the fix for the slow lists under office limits now?": "Build the speed fix".

**Office scope speed fix (Session 2):** pending migration `0188_office_scope_once` + rollback, registered in the TEST ledger tooling (needs 0185). Profiling the slow caregiver list showed the four 0171 scope functions being run again for every inner statement (the caregiver scope 911 times for one list of 70). `ogevia_api.office_begin_read` now works the four answers out once and keeps them for the transaction; the functions return the kept answer while the signed-in person and the chosen office are unchanged, and otherwise calculate as before. No table, column or row changes; who sees what is unchanged.

| Manager limited to one office, limits on | Before | After |
|---|---|---|
| Caregivers, 70 / 60 | 9.2 s | 0.4 s |
| Caregivers on hold, 70 / 60 | 4.3 s | 0.3 s |
| Readiness, 70 / 60 | 9.6 s | 0.9 s |
| Caregivers, 320 / 250 | 80 s | 2.7 s |
| Readiness, 320 / 250 | 84 s | 5.0 s |

Tests: every list read by six kinds of person is identical before the migration, after it, after rollback and after applying again; choosing another office mid-read drops the kept answer; the application role cannot run the helpers. Infra database suite 2,074 pass. Local, synthetic, database time only. Not applied anywhere. Still open for I7: readiness is about 6 s for everyone at 320 caregivers; paging is not built.

**Year-end test fixes (Session 2):** two older tests assumed dates and failed at the year end (`schedule-page.test.tsx` fixture period; `caregiver-visit-hours-0178` fixture clock at a month boundary). Both are fixture changes only. Gate passed on `35dba99e` after them.

**TEST, 01/01/2027 UTC (relayed by the old lead; not typed in Session 2 and not seen by Session 2):** the Owner typed "Approve 0188 on demo" in the lead's session. From the Owner's pasted CloudShell output: 0187 and 0188 applied and verified on TEST from `397c6b80` (ledger 186 rows, last 0188; 184 / 0185 before). Database only: the code on TEST stays `1fab7a0f`, so the month-as-words fix is there but the post-deploy check's new 3c probes are not. Production unchanged. Not acceptance-tested. Gate: full local gate and GitHub checks passed on `397c6b80`.

**Owner, direct to Session 2, 01/01/2027 UTC:** "Approve 0188 on TEST".

**Relayed by the old lead, 01/01/2027 UTC (typed in the lead's session, not in Session 2):** on the two manual TEST checks for 0187 and 0188 the Owner typed "skip them for now, keep moving", then "theyare accepted". Recorded here as relayed: accepted on TEST without a manual test run; the evidence is the automated tests and the verified apply. The lead also asked Session 2 to build the Production release preparation (runbook, rollback, read-only G1 office list, G10 client offices) because its machine's disk is full. Session 2 has not started that: it is a change of assignment and waits for the Owner's own word.

**Owner, direct to Session 2, 01/01/2027 UTC:** asked "Should I build the Production release preparation (documents and read-only checks only)?": "Build Production prep".

**Production release preparation (Session 2, 01/01/2027 UTC). PREPARED, NOT RUN. Nothing was run against Production and nothing was deployed.**

| Piece | Where | What it is |
|---|---|---|
| Runbook | `docs/releases/2027-01-production/PRODUCTION_PLAN.md` | Steps, typed words, expected output, acceptance list, rollback, checklist section E |
| Wrapper | `docs/releases/2027-01-production/PRODUCTION_JANUARY_RELEASE.sh` | One script, one step per run, over the existing tools |
| Migrations | `PRD_PENDING_LEDGER.sh` (extended) | 0170-0185, 0187, 0188. 0186 is refused by name and stepped over by the order check |
| API | `production-r2-release.sh january` / `rollback-january` (new steps in the existing script) | TEST-accepted Handler code + exactly 20 reviewed routes; refuses if the shift-swap route exists on TEST or Production |
| Read-only checks | `PRD_JANUARY_PREFLIGHT.sql`, `PRD_JANUARY_COUNTS.sql`, `PRD_G1_OFFICE_GAIN_LOSS.sql`, `PRD_G10_CLIENT_OFFICES.sql`, run through `PRD_READONLY_SQL.sh` | Ledger and ownership; I1/I2 counts before and after; G1 list; G10 list (client codes, never client names) |

Decisions it leaves with the Owner: the production GO; the five switches going on together (cprTbReceived, officeAccess, officeProfile, shiftExceptions, assignmentRequests: 20 routes); the merge to `main`. Office limits stay OFF at the release.

Found while preparing: in Production, functions older than the releases are not owned by the role migrations run as. The January migrations change 136 such functions (81 in 0171 alone), many from inside do-blocks. The hand-over lists are derived by applying each migration to a copy, and the whole release (18 applies, then 18 rollbacks) is rehearsed locally under that ownership (`prd-january-objects`, `prd-january-ownership`). Not known until the read-only pre-flight runs on Production: whether the 98 tables the release changes are all owned by that role there.

**Relayed by the lead, 01/01/2027 UTC (typed by the Owner in the lead's session, not in Session 2's; recorded as relayed):**
- "all clients are temecula office for now" (G10: the Owner sets each client's office in the app; no script and no Production data change is requested).
- "i nwill extend them on the 1st, lets move on, i will not schdule any onr in the next 24 hrs, do not use this to hold back go live" (CPR/TB records: not a go-live blocker).

**Production pre-flight, relayed by the lead, 01/01/2027 UTC.** The Owner ran `PRD_JANUARY_PREFLIGHT.sql` on Production (read-only) at `e46e6468`: ledger 168/0169, no January migration recorded. Two tables the release changes are owned by `ogevia_admin`: `ogevia.client_qr_cards`, `ogevia.missing_visit_reason_labels`. 0171 would have been refused on them.

**Fix prepared by Session 2 (PREPARED, NOT RUN; nothing on Production):** `PRD_PENDING_LEDGER.sh` hands exactly these two tables to `ogevia_owner` inside 0171's own transaction when `OGEVIA_ALIGN_TABLE_OWNER=tables` is set (the wrapper sets it), gives the previous owner every right on them back, and refuses, changing nothing, if that owner cannot act as `ogevia_owner` while owning functions that use the table. The pre-flight now prints the verdict per table in advance. Rehearsed under that ownership: refusal without the hand-over, 18 applies, 18 rollbacks, optional restore of the earlier owner. **New decision for the Owner, part of the GO:** the owner of those two tables changes in Production.

**Owner, direct to Session 2, 01/01/2027 UTC:** "ask the lead to merge the release branch to main"; "yes, take over as my single session"; and "go" to the Production release as listed (18 migrations after a snapshot; two tables change owner inside 0171; API code accepted on TEST plus 20 routes with the five features on together and office limits off; website from `489c3a1f`).

**January release RELEASED to Production, 01/01/2027 UTC.** Run by the Owner in CloudShell from `489c3a1f`. Ledger 186/0188; 435 routes; record counts unchanged (audit events 715 to 725); shift swap held (404); office limits OFF. Full record: `docs/releases/2027-01-production/RELEASE_RECORD.md`. Owner acceptance in the app is recorded separately when the Owner reports it.

**Owner, direct to Session 2, 01/01/2027 UTC, after the Production release:** "i see it, all 4passed" (the four acceptance checks in the Production app).


**Owner, direct to Session 2, 01/01/2027 UTC:** "fix the four follow-ups from the release" (done, PR 198, merged by the Owner) and "yes, update the tracker with tonight's Production evidence" (tracker rows B8, D6, E2, G1, G5, G9, G10, G11, I1, I2, I7, I8 carry a dated Production note; I8 moved from BUILT to PASS; no other status changed).

**Owner, direct to Session 2, 01/01/2027 UTC, after the release:** "i approve all your recommendation" on ten listed decisions, and three notes of their own. Recorded:

| # | Decision | Result |
|---|---|---|
| 1 | Agency Documents page status words follow the rules sheet | Changed in the web app (D6); not on TEST or Production |
| 2 | Close G10 on the Production result | G10 PASS |
| 3 | Accept the matching Production counts for I2 | I2 PASS |
| 4 | A clearer place for "Manage shifts", picture first | Picture shown to the Owner; not built until the Owner approves it |
| 5 | Server paging (I7) | Deferred until near 60 to 70 caregivers |
| 6 | Shift swap (0186) | Parked; not approved for TEST or Production |
| 7 | Cover request to one chosen caregiver | Dropped for now |
| 8 | The old lead's draft PR 195 (pre-release blocked check) | Closed unmerged by Session 2 |
| 9 | Check whether the old Supabase screens can be reached | Checked, see below |
| 10 | Find out what "Background approvals and Respite approvals" means | Looked, see below |

Owner's own notes: office limits stay off until the Owner reads the gain and loss list; the Owner compares one month's billing totals with a figure from before the release; the database snapshot `ogevia-prd-january-202701010429` is to be removed "if not needed" (Session 2's advice: still the only restore point for the 18 migrations, keep it about two weeks; removing it is the Owner's CloudShell step).

Item 9, checked 01/01/2027 UTC from the public sites (no sign-in, no data read): `app.ogevia.com` and `demo.ogevia.com` are built with the Cognito provider only and contain no Supabase address, so the old screens cannot load there. `www.ogevia.com` is served by Netlify and is still the old build with a Supabase address in it. It talks to the old Supabase database, not the AWS Production database, so it cannot get around the January rules on AWS records. NOT KNOWN to Session 2: whether anyone can still sign in there and whether that database still holds real records.

Item 10, Session 2's reading (inferred, not confirmed by the Owner or the old lead): every caregiver needs a verified background check and an approval for each service they work, such as Respite, entered in Production on the caregiver's Readiness. Session 2 cannot see Production and does not know how many are entered. Anyone missing one appears on the Caregiver holds page or is refused at assignment.

**Owner, direct to Session 2, 01/01/2027 UTC:** "Build the button" (after seeing the picture): the "Manage shifts" text link on Schedule becomes a button beside Add shift named "Cancel or archive old shifts". It opens the same panel; no rule, route or server code changes. Web only; not on TEST or Production. And: "Keep it about snap shots for now": the snapshot `ogevia-prd-january-202701010429` is kept; nothing is removed.

**Owner, direct to Session 2, 01/01/2027 UTC:** "yes, redirect www.ogevia.com to app.ogevia.com", then "Add redirect to repo". Done by Session 2 with the Owner's approval:
- A redirect-only deploy was published to the Netlify project `carelikglobal` (the site behind `www.ogevia.com`). Checked from outside: `/`, `/schedule` and a link with a query all answer 302 to the same path on `app.ogevia.com`, which loads. AWS Production and `app.ogevia.com` were not touched.
- `netlify.toml` now carries the same rule for `www.ogevia.com` and `ogevia.com`, so a build from the repository keeps the forward. Not verified by a Netlify build: none has run since 10/14/2026.
- To undo in Netlify: project `carelikglobal`, Deploys, the deploy of 10/14/2026, Publish deploy.
- The old site's three payment functions no longer answer on `www`. The current app does not use them.
- The Owner stated there is no real client data in the old Supabase database and the subject is closed. The "Ogevia Candidate Hiring Demo" project is left alone (the deploy-preview settings in `netlify.toml` still point to it). The Owner may delete the paused "Carelik" project; nothing here needs it.

**Owner, direct to Session 2, 01/01/2027 to 01/02/2027 UTC:**
- "i see it the button": the "Cancel or archive old shifts" button is visible to the Owner on Production (`app.ogevia.com/schedule`). It and the Documents page wording reached TEST and Production with another session's web publish of commit `9883ff95` on 01/01/2027; Session 2 read both in the live files.
- "i dont have anymore to cancekl": the Owner has no old shifts left to cancel.
- "accept the release-night totals as the evidence": I1 is closed on the identical before and after totals from the release night.
Open in the tracker after this: D6 (built and live; the Owner has not reported looking at the page), the office rows that cannot be shown working while office limits are off (E2, G1, G5, G9), and I7 (paging deferred by the Owner).
