# Ogevia January 2027 — Stage Gates, Status and No-Stall Protocol

**Owner directive (2026-12-28).** This is the durable operating instruction for Claude Code and for anyone (including ChatGPT) reviewing the cleanup. Read it together with `OGEVIA-CLEANUP.md`, approved mockup HTML/PNGs, `AUDIT-2026-12-28.md`, and the PR discussion. It does NOT authorize merging, database application to TEST/production, or production deployment.

## Non-negotiable acceptance principle

A requirement is **PASS** only if the change is implemented, its relevant behavior actually tested, and its visual rendering compared against the approved reference at applicable desktop/mobile sizes. Code existing, tests passing in isolation, or a mockup screenshot alone is not a PASS. For nonvisual requirements, mark visual acceptance N/A with an explanation. Never count a requirement more than once.

## Source of truth and completeness

1. Maintain the 84-row current master requirements tracker with stable IDs, and reconcile it by ID and meaning with the earlier 71-row package. For each earlier request, mark retained, expanded, superseded, merged (with destination ID), or missing. Never silently drop requirements.
2. Track every new Owner clarification as a numbered dated decision, the IDs it supersedes, its affected mockups, backend checks, and acceptance tests. Owner decisions supersede conflicting examples/mockups; explicitly annotate or revise those mockups.
3. Separate four independent states per ID: **code**, **functional validation**, **visual validation** (if applicable), **deployment**. Overall PASS requires all applicable gates.
4. Keep a single updated tracker in GitHub on the working branch. Do not rely on Claude conversation memory or ChatGPT conversation summaries as the only record.
5. Preserve Sandata/CalEVV, EVV punches, visit/signature records, authorizations, billing rounding/approval, payroll/history, agency office separation, family/caregiver access, and audit logs. Any regression is a FAIL, not a follow-up.

## Owner decisions which take precedence

- Owner alone has authority for permissible scheduling overrides, scoped to specific eligible shifts, with reasons and immutable audit entries. Nonwaivable legal/payer blocks and mandatory background clearance cannot be overridden.
- Background check approvals: Owner or explicitly Owner-delegated Admin/Manager, after valid verification; do not introduce a COR role. This delegated document authority does NOT create scheduling override authority.
- CPR/TB dates: Owner and Admin may extend; Manager only if explicitly authorized by Owner. An extension does not in itself prove compliance; distinguish received, pending verification, approved, and valid exception according to policy. Verify all release-of-hold behavior against applicable rules.
- Multi-office: separate read scope, edit scope, caregiver work eligibility; authorized staff may access multiple offices without mixing records or double-counting. A caregiver retains a single profile.
- Approved mockups govern visual layout, except where superseded by security/compliance decisions; do not silently substitute other layouts.

## Mandatory progress reports — no owner prompting required within an active Claude work session

Post a concise **stage-completion report** in the active PR after each meaningful completed work package, after any material blocker, and before requesting Owner acceptance. Do not spam per-file or per-test updates. A status request from the Owner takes priority and must be answered from fresh GitHub/CI evidence, not a previously reported status.

Report exactly:
- **Stage** and working PR/branch/commit; whether local/TEST/production actually changed.
- **Progress:** PASS / IN PROGRESS / FAIL / BLOCKED / NOT STARTED, summing to the current requirement count; mention reconciliation gap if unresolved.
- **Changes completed since previous report**, by requirement ID; what is tested vs only coded.
- **Visuals:** reference ID; actual desktop and phone screenshot artifact links; comparison/diff; PASS/FAIL and remaining differences. Say **NOT CAPTURED** when no real running-app screenshot exists. Never substitute reference designs for proof.
- **Tests:** targeted test totals, CI state, relevant regressions, and which suites remain unrun. Identify old/superseded tests updated and why.
- **Outstanding:** exact issues, severity, next independent work package, and true blockers. Do not say “waiting” without a verified external dependency.
- **Owner decision required:** only if unavoidable due to policy/security/product conflict; otherwise continue implementing approved scope.

## No-stall execution rules

- Work in independently testable slices; use separate branches/worktrees only when edits do not conflict. Complete the approved queue autonomously within the active session; do not ask which of the already-approved screens to build next.
- Targeted tests during coding; full integration, security, database and visual regression gates at milestones and before release. Do not skip required gates.
- Run a real local app with synthetic data for visual comparisons. Do not present an unreachable ephemeral localhost/cloud-container address as a usable Owner preview. Save evidence in a durable PR-accessible location; if preview access is unavailable, state limitation and provide screenshots.
- Fix the misleading Readiness enforcement wording and align actual backend behavior, then implement Readiness mockup. Continue Caregiver Overview, People, Roles, Offices, Services, and remaining referenced screens. Verify 1440x900 desktop and 390px phone widths.
- If blocked, report the exact dependency and proceed with independent approved tasks. Never promise asynchronous work or pretend that closing a session will continue running work.
- Preserve a minimal handoff in the tracker: last verified commit, current stage, test evidence, screenshots, next actionable tasks, and blockers. A new Claude or ChatGPT session must read it before claiming progress.

## Release gates

PR can be proposed for merge only after traceability, functional/visual acceptance, CI, and regression evidence exist and Owner authorizes it. TEST migration 0170 requires Owner review of affected caregivers/holds before apply. Production requires separate explicit Owner approval. Do not infer authorization from prior deployment decisions.

## ChatGPT review obligation

Whenever the Owner asks ChatGPT for status, ChatGPT should freshly inspect the GitHub PR, tracker/decision log, commits, CI and available visual evidence; distinguish self-reported progress from independently verified results. It must not claim to monitor or update continuously without an active automation/agent execution.

## Owner instructions log

- **2026-12-28, #1:** Show all six screens beside their mockups again when the new screens are finished.
- **2026-12-28, #2:** Always update this protocol. Update this log and the handoff below after every work package and every new Owner instruction, in the same work session.
- **2026-12-28, #3:** Add all updates to this protocol. Continue under stage verification; no further prioritization questions.
  - *Caregiver Overview (C1):* complete the header Office selector; add caregiver travel radius and travel coverage; keep multiple offices under one caregiver profile; match desktop and mobile mockups.
  - *Readiness (C3):* banner as simple as the approved design; document approval, due-date extension and Owner-only scheduling exception are separate actions; a scheduling exception is never labelled just "Approve"; status, service eligibility and holds agree with server rules; never show "No restriction" for an unapproved service without saying why it is not enforced; keep delegated document approval and all audit records.
  - *Remaining screens:* People, Roles, Offices, Services, in that order.
  - *Verification:* real desktop and phone captures against mockups; test Save, persistence, permissions, office filtering and server behaviour; PASS only when functional and visual both pass; keep the tracker current and record remaining differences; integrate UI branches into PR #185 by controlled review.
  - *Reporting:* commit, branch, tests, screenshots, unresolved issues, next actions. No production deployment without Owner approval.
- **2026-12-28, #4:** Fix the "Ready" status on People, then the Office selector.
- **2026-12-28, #5:** Office selector only when more than one office; Owner/Admin grant office access; All Offices limited to authorized offices, server-enforced; block and report service-approval violations without changing records; view/edit/eligibility separate. Full text: `OWNER-REQUIREMENTS-2026-12-28-OFFICES-ELIGIBILITY.md`.
- **2026-12-28, #6:** Show the Owner the Office selector when it is ready.
- **2026-12-28, #7:** Show the Office selector. Preview sent from local commit `1b1c5eb6` (not integrated, not verified).
- **2026-12-28, #8 (PR #185 comment 8154876282, account `socalcaresservices`, Owner):** work order: one Office selector; fix Schedule/notification errors and wrongly closed pages; server-enforced service eligibility; office-scoped RBAC with Schedulers read-only on client and caregiver records; then C1, C3, S4, S5, mobile checks; protect Sandata/EVV/visits/authorizations/billing/payroll/portals/audit. TEST verification before production; do not activate office limits for real staff or deploy without explicit approval.
- **2026-12-28, #9 (chat):** Confirmed: Schedulers view but do not edit client and caregiver records in their offices. Sequence: fix errors, verify permissions (Owner, Admin, Manager, Scheduler, Caregiver, Family), finish visuals, validate in TEST, Owner release decision. **Provide a dev URL after each change.** Status: no environment currently runs these changes; publishing one needs Owner approval. Until then, report screenshots and say there is no URL.
- **2026-12-28, #10 (chat):** Plan a hosted clickable preview reusing AWS TEST, synthetic data, authenticated, no effect on TEST users or Production, costs first. No infrastructure, deployment or shared migration without approval of the specific plan. Keep building meanwhile. Plan: `PREVIEW-ENVIRONMENT-PLAN.md` (proposed; live AWS facts not checked).
- **2026-12-28, #11 (chat and PR #185):** `OWNER-CURRENT-DECISIONS-HANDOFF.md` (`0f08388c`) is the one authoritative decision log. D2, D4, D10, E4 corrected in `cc0faa13`. A CPR/TB extension does not lift a block; Manager extends only if the Owner delegates. Code does not yet match either point. Do not re-ask answered questions.
- **2026-12-28, #12 (chat):** Owner approved both code fixes: an Owner extension no longer lifts a CPR/TB block; a Manager extends only when delegated. In progress on the service-eligibility track; not verified. Not an approval to apply migrations or deploy.
- **2026-12-28, stage report, office access integrated (`94fe03b1`, local tests):** typecheck, lint, build pass; web 2029, shared 120, ui 73, auth 157, sv-api 163, release pins 11; database suites infra 1925, sv-api 364. Screens captured at 1440x900 and 390px (synthetic). Open: phone Caregivers table clips the Offices column; a limited Scheduler's Schedule still says "Agency-wide"; limited Managers lose assignments, documents, billing and service approvals; messages not office-filtered. 0171 unapplied to TEST/production; nothing deployed.
- **2026-12-28, #13 (chat):** Keep the current C1, C3, S4 and S5 design. (1) Replace caregiver-wide "Allow shifts" with a one-shift Owner exception with reason and immutable audit. (2) Separate sign-in, work approval and scheduling exceptions. (3) Enforce service approval server-side and drop "service checks are off" once verified. (4) Services strip: "Two-caregiver approvals · N pending · View approvals". (5) Verify counts, letterhead selection and Save persistence. (6) Check phone overflow and clipping. No TEST or Production change without approval.
- **2026-12-28, stage report, #13 (`b415ca9b`, local tests):** typecheck, lint, build pass; web 2046, sv-api 163, shared 120, ui 73, auth 157, infra unit 1185; database suites infra 1964, sv-api 365. (1) 0173 built, switch `shiftExceptions` off; database tests cover it, not clicked through in the browser. (2) "Approve by override" is now "Waive first sign-in". (3) 0170 refuses new assignments without approval; unapproved service shows "Blocks shifts" locally. Old Supabase screens still write directly. (4) Done. (5) Local, synthetic: office counts and Footietree counts match the database; letterhead follows the selected office; name, contact email, hire date, scheduling type, caregiver travel radius and agency radius persist after reload. Change office, county, coverage and status not exercised. (6) No clipping at 390px on C1, C3 tabs, S4, S5; phone column headings are hidden by design.
- **2026-12-28, #14 (chat):** Continue without delays: monitor CI, finish service eligibility and one-shift override rules, visual corrections and office-access gaps; state completed, tested, failed and pending. No TEST migration, staff restriction or Production deployment without approval.
- **2026-12-28, #15 (chat):** Review all caregiver-wide and client-wide overrides: read-only TEST list, flags, risks, retirement plan; no new ones; revoke nothing until the Owner approves. See `override-review/`.
- **2026-12-28, stage report, #14-15 (`2001d8b7` application, local tests):** typecheck, lint, build pass; web 2046, sv-api 163, shared 120, ui 73, auth 157, infra unit 1185; database suites infra 1987, sv-api 374. Completed: override rules (0174), office gaps (0175), visual corrections, override review query (local made-up data). Pending: TEST list (Owner runs it), screenshots of this build, tracker rows.
- **2026-12-28, #16 (chat):** "Keep sign in waiver." Recorded as OD-1228-08; tracker rows D2, D4, E2, E4, E5, E7, G5, G9, I6 updated with build `2001d8b7` evidence (no status change).
- **2026-12-28, #17 (chat):** "Keep caregivers only." The Offices column stays "Caregivers" (OD-1228-09).
- **2026-12-28, #18 (chat):** Owner ran the override query on TEST (ledger 0169): no caregiver-wide or client-wide override records; one running CPR date extension (reason "test"). D5 answered and PASS. Nothing changed on TEST.
- **2026-12-28, stage report (`b419dc0c`, local tests):** unsaved-changes notice, leave warning and save-failure wording on the caregiver name, contact email, hire date, hire type, home location and travel forms (B2, B5, B7 stay IN PROGRESS). web 2053, typecheck, lint, build, release pin 11 pass. Pending: other edit screens, combined save bar (C8), real-browser and mockup comparison, organization-switch and sign-out warnings untested.
- **2026-12-28, stage report (`dadfbb57`, local):** Edit profile is one form with one Save changes (B1, B6). web 2056, typecheck, lint, build pass; checked at 1440 and 390 px. C2/C8 compared, differences remain (screen table). Unused `travel-preference.tsx` left in place.

2026-12-29: OD-1228-11 (ⓘ help icons) implemented locally in apps/web AWS screens, not pushed or deployed. typecheck, lint and build pass; 12 web tests FAIL because they read the Help panel without opening it (or assert no inline ⓘ); updating them awaits Owner approval, so this is not release ready.

## Current handoff (update in place)

- **Owner override in the shift save (0176), 2026-12-29:** built on create, assign and time change; local tests only; unapplied, `shiftExceptions` off, nothing deployed. Release pin to be regenerated (pending 73, last 0176, routes 434).
_Last updated 2026-12-28, after instructions #14-15._

- **Application:** `2001d8b7` on `claude/nice-lovelace-3yc8gj`, PR #185 draft: migrations 0170-0175 integrated. Nothing applied to TEST or production; not deployed.
- **Progress (84 rows):** PASS 4 | IN PROGRESS 71 | FAIL 0 | BLOCKED 1 | NOT STARTED 8. No screen passes visual comparison.
- **Open, overrides:** TEST list read, no records to retire; first sign-in waiver stays caregiver-wide (OD-1228-08); no screen records hours or client-requirement overrides; E3 unconfirmed.
- **Open, office:** eligibility blocks apply only while office limits are on; several actions stay closed to limited staff (manual visit and punch writes, family access, agency settings).
- **Open, visual:** Help button, Sample data label.
- **Next:** remaining visual differences, 71-item crosswalk when `pack_1` arrives, preview after the Owner's AWS check.

### Screens track handoff (claude/january-screens-2, 2026-12-28)

- C1, C3, S4 and S5 gaps built; local only; nothing pushed, applied or deployed. Migration 0172 is new and pending; switch `officeProfile` is off.
- PASS 4 | IN PROGRESS 71 | FAIL 0 | BLOCKED 1 | NOT STARTED 8 | TOTAL 84. No row passes a visual gate. Details: `OGEVIA-CLEANUP.md`, section 5.
- Before integration: merge with the office and service-gate branches (shared files), then regenerate the release pin (its one test fails on this branch).
- The office branch must give the six 0172 routes a record rule or leave them refused to office-limited staff.

