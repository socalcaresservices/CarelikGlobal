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
