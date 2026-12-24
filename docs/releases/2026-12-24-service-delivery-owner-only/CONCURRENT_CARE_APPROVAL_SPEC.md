# Concurrent Care approvals: specification, revision 2 (2026-12-24)

Revision 2 applies the Owner corrections of 2026-12-24 to revision 1 (reason list, 24-hour urgent review, billing classification instead of a payer checkbox, permission mapping verified in the repository, transition for services affected by 0154).
Part of the consolidated Service Delivery build (D1-D5). Stage 1 (database, API-level rules, permissions, tests) is implemented in migration `0161_concurrent_care_approvals.sql`; later stages are listed at the end.

## 1. Reasons (exact approved list)
Two-person physical assistance or transfer · Caregiver shift handover · Prevent a gap in care · Client safety or behavioral support · Additional assistance with activities of daily living · Emergency or unexpected circumstances · Other — specify reason (detail required).
Seeded per agency, never preselected, no training or shadowing reason by default. Agencies can add reasons, edit one (a new version supersedes the old; the old row and its text stay) and deactivate one (hidden from new approvals; historical approvals keep a snapshot of the text). Names are unique among active reasons.

## 2. Four things kept separate
| Concept | Rule |
|---|---|
| Operational approval | Management permits overlapping scheduling for one client and service. Needs no payer confirmation. |
| Authorization consumption | Unchanged. Each shift reserves its own authorized minutes. An operational approval does NOT make the second caregiver's time consume (or bill against) the payer authorization. |
| Billing eligibility | Three classifications on the approval: **Pending Billing Review** (default), **Additional caregiver time is nonbillable**, **Payer-authorized concurrent billing**. Only the last needs documented payer authorization or verified eligibility evidence (at least 10 characters, stored, audited) and the `billing.approve` permission. A checkbox alone never establishes eligibility. |
| Payroll and EVV | Actual EVV punches and compensable employee time are never read from, changed by or blocked by any approval object (tested: no punch, visit, payroll or billing function references them). |

## 3. Permissions (verified in the repository)
Existing grants read from migrations: `services.manage` = organization_owner only (0023); `shifts.manage` = owner, manager, scheduler (0026); `visits.manage`, `authorizations.update`, `billing.approve` = owner, manager (0002); `audit.read` = owner and manager (platform foundation). The role `organization_admin` holds almost no operational permission rows (only care requests and sign-in override).
Because Managers and Admins must approve operational overlaps without receiving agency-wide configuration or financial permissions, and no existing key expresses that, two narrow keys are added (a material decision; the alternative of granting `visits.manage` or `services.manage` would widen access):
| Function | Permission |
|---|---|
| Agency-level configuration (service setting On/Off, review threshold) | `services.manage` (existing, owner) |
| Custom reason management | `concurrent_care.reasons` (new: owner, administrator) |
| Client-specific operational approval, standing approvals, deactivation, urgent decisions | `concurrent_care.approve` (new: owner, administrator, manager) |
| Record an urgent overlap (documentation) | `concurrent_care.approve` or `shifts.manage` (scheduler may record, not decide) |
| Billing eligibility: payer-authorized classification | `billing.approve` (existing: owner, manager) plus evidence |
| Audit review | `audit.read` (existing) through the audit report |
The two keys are added to the web build's permission list before the migration is applied anywhere.

## 4. Approvals
Standing (effective date, review or expiration date within 12 months, maximum overlap minutes 1-1440), single (one date) and urgent. The agency setting stays the master gate: the setting must be On and an approval must cover the client, service, date and overlap length (otherwise the scheduling database trigger refuses with OGC09). Identical duplicates and a caregiver double-booked stay refused regardless.

## 5. Urgent safety overlaps
Documented with the reason, what happened and why advance approval was impractical; effective for that client and service the same day so care is never held up; billing defaults to Pending Billing Review. Review threshold: **24 hours by default, configurable per agency** (1-168 hours, `services.manage`, audited), separate from any incident-reporting deadline (not modeled here). The requester cannot decide their own overlap while another authorized manager exists. Overdue and outstanding items appear in the attention list for the Action needed queue; escalation never prevents recording actual worked time.
Immediate notification to authorized management: Stage 2 (the notification categories are restricted by the 0113 table constraint; it must be widened in a reviewed change).

## 6. Existing concurrent appointments (migration 0154)
Services that 0154 turned On get a **14-day transition window** (`concurrent_legacy_until`). In the window new overlaps are allowed without an approval but are marked **Approval Needed** and listed for management with the window end as the deadline; existing overlapping shifts are never cancelled or re-judged. After the window an approval is required. Nothing is grandfathered into concurrent billing: every overlap starts at Pending Billing Review.
The list of affected services and appointments is the `list_concurrent_care_attention` result (current and future scheduled overlaps without an approval).

## 7. Staged delivery on one branch, one TEST deployment
Stage 1 (done, tested locally): migration, rollback, permissions, 13 database tests covering all reason options, required fields, enforcement, urgent flow, permissions, billing classes, transition, audit and the payroll invariant.
Stage 2: API routes, screens (Settings > Services approvals panel and reasons editor; Action needed rows), immediate management notification, billing-review guard on Billing Ready for overlap visits, audit report labels.
Stage 3: the Planned Usage and Service Delivery redesign, split management/caregiver access, audit visibility, synthetic scenarios, reconciliation of the 80-hour example.
