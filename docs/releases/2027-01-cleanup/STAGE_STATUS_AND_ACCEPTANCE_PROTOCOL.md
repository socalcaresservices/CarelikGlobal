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

## Current handoff (update in place)

_Last updated 2026-12-28, after integration._

- **Application commit:** `8cde8c4e` (both UI tracks merged, release pin regenerated) on `claude/nice-lovelace-3yc8gj`, PR #185 draft. Nothing applied to TEST or production; not deployed.
- **Checks on the integrated code:** typecheck, lint, build pass; web 2,019 tests pass; release pins 11/11. Database and API suites were not re-run for this UI-only merge (last local run on `08724f1a`: 1,902 and 358); CI runs them.
- **Screens:** C1, C3, S1, S3, S4, S5 captured at desktop and phone and sent to the Owner. None is PASS.
- **Fixed, local only:** People and Caregivers lists show "On hold" instead of "Ready", using the same server rule as the Readiness checklist (in migration 0170). On a server without 0170 (TEST today) the lists behave as before.
- **Remaining differences:** no header Office selector, Help button or Sample data pill; no travel radius or coverage; no office data for office staff; no service colors or per-office offering; no "Main" office; Readiness CPR/TB rows carry an extra Owner-exception action; dates shown MM/DD/YYYY.
- **Functional testing still open:** Readiness/Overview Save not clicked through in the running app; add person/office/service, invite and import not exercised live; office filtering not built.
- **Progress (84-row tracker):** per-row statuses not yet updated for this work; counts last recorded PASS 3, IN PROGRESS 13, BLOCKED 2, NOT STARTED 66. 71-item reconciliation open (`pack_1` not received).
- **Office access and selector (#5):** being built on a separate local branch `claude/january-office-access` (migration 0171, server-enforced, off until the Owner turns it on). Not integrated or verified.
- **Service approval (#5):** today a missing approval blocks only when the agency switches service checks on. A trial making it always block failed 39 database tests in 11 files, so it was not kept. Needs test fixtures updated and the violations list (`step1/E1-not-approved.sql`, read-only) reviewed against TEST before it is applied. Existing assignments are never changed.
- **Office selector preview findings:** two Office pickers on Caregivers (header and page filter); with limits on, a one-office scheduler sees "could not be loaded" on Schedule and "Notifications unavailable"; visits, billing, reports and some other pages are closed to anyone without every office. Scheduler has no client or caregiver list today, with limits on or off.
- **In progress (#8):** office fixes and Scheduler read-only (`claude/january-office-access`); service eligibility (`claude/january-service-gate`).
- **Next:** C1, C3, S4, S5, mobile checks, 84/71 tracker update; then Office selector with server enforcement; travel radius and coverage (local migration only); update tracker rows.

### Screens track handoff (claude/january-screens-2, 2026-12-28)

- C1, C3, S4 and S5 gaps built; local only; nothing pushed, applied or deployed. Migration 0172 is new and pending; switch `officeProfile` is off.
- PASS 3 | IN PROGRESS 71 | FAIL 0 | BLOCKED 2 | NOT STARTED 8 | TOTAL 84. No row passes a visual gate. Details: `OGEVIA-CLEANUP.md`, section 5.
- Before integration: merge with the office and service-gate branches (shared files), then regenerate the release pin (its one test fails on this branch).
- The office branch must give the six 0172 routes a record rule or leave them refused to office-limited staff.

