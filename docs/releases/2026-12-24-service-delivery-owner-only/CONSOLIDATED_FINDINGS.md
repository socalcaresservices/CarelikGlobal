# Service Delivery and Planned Usage: consolidated review (2026-12-24)

Status: REVIEW ONLY. No application code changed, nothing deployed. Evidence = repository at `20ddd5a2` (identical to the deployed TEST build) and PR #163.
Labels: VERIFIED (read in code or SQL), INFERRED, UNKNOWN (needs TEST data or a database query).

## 1. Owner acceptance register (preserved, not retested)
PASS Owner accepted: Concurrent Care configuration; Scheduled versus Delivered report; Service Delivery and Planned Usage navigation under Reports; Planned Usage target-saving action displayed; existing production functionality.
BLOCKED: Same-day Time Change (no suitable record); Planned Usage target persistence after refresh (not independently confirmed).
UX FAIL: both screen layouts. OUTSTANDING: see section 8.

## 2. Existing functionality reused (VERIFIED)
- Pages: `planned-usage-page.tsx` (139 lines), `service-delivery-page.tsx` (94), models `planned-usage-model.ts`, `service-delivery-model.ts`. Reports hub, Visit review (`/visits/:id`), Schedule, Verification, Billing review, Action needed, Reporting (audit report) already exist.
- Data: `GET /v1/utilisation` (function `get_monthly_utilisation`, 0147) and `GET /v1/service-delivery` (0145). Browser never recomputes classification or projections.
- Existing chart preferences: `appearance/appearance-hooks.ts`, `dashboard-appearance.tsx`, `home-page.tsx` (reuse for chart style and saved preferences).
- Audit: `GET /v1/reports/audit?actionPrefix=` and the audit view in `reporting-page.tsx` (`/reporting`). The Concurrent Care change writes `service.concurrent_care_changed` and the time-change note writes `service_visit.time_change_noted` (VERIFIED in 0154 and 0146). INFERRED: they already appear in that report with prefix `service`; UNKNOWN until opened on TEST. So audit visibility may need a label and filter, not a new screen.

## 3. Defects (RED)
1. Time-change entry exists only inside a Service delivery row whose status is "Completed — Time changed" (`service-delivery-page.tsx:50`). With no such row it cannot be reached or tested. The visit page card is read-only and does not show who recorded the note.
2. Service delivery table: 9 fixed columns plus an inline form per row; the whole table scrolls horizontally (`overflow-x-auto`, no sticky client column). No KPIs, charts, grouped statuses, caregiver/client/office/scheduling-type filters, or links into Schedule, Verification or Approvals.
3. Planned usage page is the same pattern: permanent inputs per row, duplicated Planned Target column, monitoring settings inline (UX FAIL confirmed in code, 139 lines, no chart).
4. The Owner-only mode blocks Managers, office staff and the two caregiver functions (VERIFIED `service-delivery-pilot.ts`: `pilotAllows` accepts only `organization_owner`; caregiver class always refused).
5. `SERVICE_DELIVERY_ACCESS` is one setting for admin and caregiver classes: Managers cannot be enabled without enabling caregiver functions (decision D2 below).

## 4. Calculation reconciliation: the 80 h example (VERIFIED identities, UNKNOWN inputs)
- Projected 6:08 = used (8 min) + scheduled ahead (6 h). Projected % = 368 / 4,800 = 7.7 = 8% **of the planned target (80 h)**. Potential unused = 80:00 − 6:08 = 73:52. All consistent.
- Remaining 55:57 comes from the authorization-level summary, defined by `authorized = billable + rounding + pending + reserved + remaining` (0155 line 100). So 24:03 of the 80 h is already consumed or reserved. In-month only 8 min used and 6 h scheduled; about 17:55 is therefore reserved or used **outside this view** (other weeks, later months, or earlier periods of the same authorization). UNKNOWN which until a read-only query on TEST is run (prepared in the next step).
- Billable 4 min: UNKNOWN whether one visit or an aggregate. Under the approved policy a lone 4-minute visit is unbillable (rounds to 0), so a billable figure of 4 is either an aggregate of several visits (rounding is applied to total duration) or the screen is showing pre-rounding minutes. Needs the visit list and the rounding policy check before any change. No rule is changed to reconcile a report.

## 5. Concurrent Care enforcement (VERIFIED in migration 0154; programmatic evidence still to run)
- Overlap for the same client and the same service is refused when the setting is Off; identical duplicate shifts are always refused; same caregiver double booking unchanged (0152 rule); different service at the same time is unaffected.
- Each overlapping shift reserves its own authorized minutes, so two caregivers consume double the minutes and cannot exceed the authorization.
- No code reads the setting in punch, payroll or billing logic (grep). Billing and payer authorization for simultaneous services are therefore NOT established by the setting. Decision D3: add a client-level authorization check or approval before overlap is allowed, and keep concurrent billing a separate human-approved decision.
- Evidence plan: database tests against the local test database for the five behaviors, plus a TEST scenario.

## 6. Duplicated functionality found
- Planned Usage and Service Delivery both repeat client, service, month and status filters and each carries its own editing forms; the Schedule and Verification pages already own schedule edits and visit corrections. Proposal: Service Delivery links to those workflows (no new editing system).
- A Planned Usage tab exists inside the client detail (`utilisation-tab.tsx`, `client-utilisation*.tsx`) as well as the new page: keep one data model, link between them.
- `/reports/utilisation` (0020) overlaps the new utilisation view for dollar figures: leave as is, label the difference.

## 7. Proposed design (see mockup file `SERVICE_DELIVERY_PLANNED_USAGE_MOCKUP.html`)
Planned Usage: KPI row (Authorized, Planned, Verified, Projected utilization, Clients needing attention), planned-versus-actual-versus-projected chart (two separate percentages: authorization utilization and plan achievement), compact table (Client, Service, Authorized, Planned, Scheduled, Verified, Remaining, Projected bar with hours and %, Status, Actions), sticky client column, row expansion for worked, billable, expected progress, pace, unused, reconciliation, exceptions; one Edit Plan action opening an inline panel; Monitoring Settings collapsed.
Service Delivery: KPI row with stated denominators, charts (scheduled vs delivered, status breakdown, client and caregiver trends), compact table with grouped statuses (Needs Attention, Needs Review, Pending Verification, Completed, Upcoming, Closed), action menu linking to Schedule, Visit review, Approvals; filters for range (day, week, month, custom), client, caregiver, service, office, scheduling type, status. Flexible EOR without fixed schedule and legitimate same-day changes are never "missed" (server classification kept).

## 8. Outstanding and blockers
- Server-side: per-role access for the 13 routes (DONE in the consolidated build: `management` mode; caregiver routes follow `all`) using existing permissions (`visits.read`, `visits.manage`, `services.manage`); keep Owner-only as the fail-closed default; independent switches for management and caregiver classes (needs code, decision D2).
- Caregiver pickup decisions and unscheduled visits: TEST validation not started; need synthetic scenarios (section 9).
- Remaining CI for PR #163: `harness` passed; `validate` and `postgres` running at the time of writing.
- Genuine blocker: none for design. Synthetic TEST data needs an owner-authorized write to the TEST database (decision D4).

## 9. Owner decisions needed (recommendation first)
- D1 Approve the two-screen design above as one build. Recommended: yes.
- D2 Split access into management and caregiver switches using existing permissions. Recommended: yes (small config + handler change).
- D3 Concurrent care: require client-level authorization confirmation before overlap. Recommended: yes, with billing left untouched.
- D4 Allow me to prepare a synthetic-data seed script for TEST (labelled records, no notifications, one command each way to add and remove). Recommended: yes; you run it in CloudShell.
- D5 Consolidation of PR #163: keep it as the release tooling only (do not extend); build the redesign in a separate branch and one TEST deployment; one production release at the end.
