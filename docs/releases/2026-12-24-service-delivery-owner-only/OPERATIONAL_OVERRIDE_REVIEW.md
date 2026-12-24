# Operational override and continuity of care: whole-application review and design

Status: REVIEW AND DESIGN. Nothing in this document is implemented, deployed or applied anywhere.
Directive: Owner, 2026-12-24 ("Operational override and continuity of care", 12 principles).
Method: three read-only inventories (scheduling SQL; service delivery, visits, authorizations, concurrent care and billing SQL; API, web and caregiver compliance), each reading the latest definition of every function (migrations 0001-0088 and pending 0103-0161). Line references are to those migrations (`mig/` released, `pend/` pending). The inventories are a reading of the code, not a test of a running system. Rows marked UNCLEAR are decisions for the Owner or counsel, not defects.

Colour key: BLUE = existing restriction and its purpose. GREEN = proposed change. RED = must not be overridable (with the reason). AMBER = needs an Owner decision.

## 0. What the review found, in six lines

1. There is no generic override. Existing overrides are narrow, one-purpose and append-only, each with a reason and an audit event: availability (one shift, 30 minutes, single use), CPR/TB credential (permanent until revoked), sign-in step, repeating-shift date decisions (availability only), visit review, concurrent care approvals. They are reusable patterns; none is a shared mechanism.
2. **Care delivery can be refused for administrative reasons.** Starting a visit is refused for: no active authorization, an unsigned previous visit, "already booked", client-experience and non-legal readiness items, and a punch outside the shift window. Recording delivered care after the fact is refused when no authorization covers it. These conflict with principles 2, 5 and 6.
3. **Scheduling blocks with no override at all:** missing or short authorization, a caregiver already booked, a client's mandatory experience requirement, a client service hold, the assignment rule on pickup, make-up limits, a care-request client overlap.
4. **Concurrent Care (my 0161) has a date cliff.** After `concurrent_legacy_until` (14 days) the database refuses an overlapping shift unless an approval already exists. That removes the Owner's route after the window, against principle 4.
5. **Rules live in triggers** on `shifts`, `service_visits` and `authorization_reservations`. An override must therefore be a recorded decision that the trigger itself can read. An API-only check would pass the function and fail in the trigger.
6. **The web app duplicates server blocks** by disabling submit buttons (`schedule-page.tsx:214`, `recurring-schedule.tsx:398`), failing closed even when the check is only loading or has errored.

## 1. The four eligibilities (principle 5)

| Eligibility | Question | Today | Proposed |
|---|---|---|---|
| Scheduling | May this person be put on this shift? | one gate (`readiness_checks`, triggers) mixes all reasons | warnings with Owner override; legal qualifications stay hard |
| Care delivery | May recorded care proceed and be recorded as it happened? | start functions and a trigger refuse for administrative reasons | never refused for administrative reasons; flags go to review |
| Management approval | Has the right person accepted the exception? | per-feature tables | one shared decision record (section 3) |
| Billing eligibility | May these minutes be billed? | review, billing-approval guards, 0161 class | unchanged guards; missing authorization or approval means non-billable or billing review |

## 2. BLUE / GREEN / RED, by area

### 2.1 Care delivery (highest priority)

| Ref | BLUE existing restriction (purpose) | GREEN proposal |
|---|---|---|
| D1 | `start_ad_hoc_service_visit` `mig/0050:309`, `start_service_visit` `pend/0146:189`: OGC09 "No active authorization covers this client and service" (binds a visit to an authorization) | Start is allowed. The visit is recorded with an `authorization_missing` flag, no reservation, billable minutes held at zero, and it appears in Review & Override. Principle 6. |
| D2 | same functions `mig/0050:281`, `pend/0146:161`: "Finish your current visit" also when the previous visit is only `awaiting_signature` (one open visit per caregiver) | Block only a truly open (draft) visit. An unsigned previous visit never blocks the next start; the signature follow-up stays open (existing `defer_visit_signature`). |
| D3 | `new_live_visit_readiness_guard` `mig/0044:56-84`: "Already booked." plus readiness failures at visit insert (fires for every actor) | Records the visit and raises a flag. Never refuses a live visit for a scheduling overlap, availability, service approval, client experience, onboarding or hours. Legal items stay (RED). |
| D4 | `record_punch` `pend/0148:227-260`: `too_early`, `window_closed`, `no_visit_in_window` return "not saved" | A failed window punch offers the existing unscheduled path with a reason (`record_unscheduled_manual_start`, `pend/0150`). The original punch and time are preserved. |
| D5 | `record_missing_scheduled_visit` `pend/0146:641`, `record_outage_visit` `mig/0028:173`, `correct_service_visit` `mig/0083:223`, `review_late_visit_confirmation` `mig/0082:484`: refused when no authorization covers the time or none remains | Record the delivered visit as non-billable / billing review. Never lose the record of care. |
| D6 | `end_service_visit` / `close_missed_service_visit`: visit over 24 h refused ("contact a manager") | Owner-approved record over 24 h with a reason. Actual times stay as recorded. |

### 2.2 Scheduling

| Ref | BLUE existing restriction (purpose) | GREEN proposal |
|---|---|---|
| S1 | `create_shift` `mig/0057:372`, `reschedule_shift` `pend/0137:69`, `assert_shift_authorization_covered` `mig/0063:106` via trigger `shifts_authorization` `mig/0065:76`: no authorization or shortfall (monthly cap; also blocks pickup, call-out cover and reassignment) | Warning plus Owner override with reason. The shift is saved with no reservation and a billing-review flag; care is not left unfilled. |
| S2 | `check_shift_caregiver` `mig/0060:486`: caregiver already has a shift at that time (double booking) | Warning plus Owner override with reason. Billing for the overlapping time goes to review. |
| S3 | trigger `shifts_client_requirements`, `mig/0044:5`: mandatory client experience not confirmed (always enforced) | Warning plus Owner override with reason (client safety match is an agency rule, not law). Licensed-skill requirements: see RED R9. |
| S4 | `client_gate`, `mig/0074:172`: client still in preparation, or service hold | Warning plus Owner override. A hold opened for a safety or legal reason keeps its own reason and stays RED. |
| S5 | `confirm_shift_pickup` `mig/0063:331`, `pickup_open_shift` `mig/0063:180-214`: "client and service are not assigned to you" | Office confirms a non-assigned caregiver with a reason. The caregiver's own request stays refused (privacy). |
| S6 | `schedule_makeup_shift` `mig/0053:924,932`: same-month and hours-owed limits | Owner override with reason. |
| S7 | `assign_care_request` `pend/0140:146`: client has a visit at that time | Warning plus Owner override. |
| S8 | `shifts_work_hours_guard` `mig/0078:301`; SoCal `agency_work_hour_policies` `mig/0060` (8 h/day, 40 h/week, "no manager override", Owner directive 2026-10-17) | **AMBER A1.** Owner override with reason is the proposal. See section 4. |
| S9 | `decide_series_dates` `pend/0131:74-101`: only availability outcomes are decidable | Extend to authorization, caregiver conflict and (if A1) hours. |
| S10 | availability override `mig/0047:195`: one shift, 30 minutes, single use, minted before the action | Allow a recorded decision before, during or after; keep the audit events. |
| S11 | `confirmLongShift` `pend/0133`: confirmation only, no reason | Record the reason. |
| S12 | `lock_staff_shift` `mig/0026:237`: a care-request shift must be managed on the Care Requests page | Let the Owner act directly. |
| S13 | `set_service_concurrent_care` `pend/0154:63`: service-level switch only | Per-case Owner override (section 2.3). |

### 2.3 Concurrent Care (my 0161)

| Ref | BLUE | GREEN |
|---|---|---|
| C1 | Trigger `pend/0161:108-131`: refuses an overlapping shift unless an approval exists; the 14-day window `concurrent_legacy_until` only softens it for 14 days | Remove the cliff. An overlapping shift is always saved as `concurrent_approval_needed` when no approval covers it. The Owner may approve before, during or after the service, with back-dated coverage. The window becomes informational. |
| C2 | `create_concurrent_care_approval` `pend/0161:262`: at most 12 months; single = one date | Allow Owner back-dating and past dates; keep the reason and evidence rules. |
| C3 | `set_concurrent_care_billing_class` `pend/0161:344`: a billing decision is final | **AMBER A3.** Owner may re-classify with a reason; the original stays in the record and a new approval is written (never a rewrite). |
| C4 | `decide_urgent_concurrent_care`: another manager must decide | Keep, with the existing no-other-approver exemption. Apply the same exemption to `decide_punch_correction` `pend/0124:1286`. |
| C5 | `cc_billing_approval_guard` `pend/0161:864` | Keep (RED R5). |

### 2.4 Review, correction and billing

Most of these are already reason-plus-audit routes (visit review, reconciliation, correction, void, amendment). Changes proposed: show them in the shared Review & Override list (read side), do not re-implement them. `revoke_visit_review_decision` / `void_billing_rounding_adjustment` over-limit blocks (`mig/0083:64,122`): reopen with minutes capped rather than refuse (billing stays capped, see RED R5).

### 2.5 Caregiver qualification and readiness

| Ref | BLUE | GREEN / RED |
|---|---|---|
| Q1 | caregiver status must be Ready/Active (`mig/0060:477`; `readiness_checks`) | RED R1 (approval for work). Route exists: `approve_caregiver_for_work`. |
| Q2 | background clearance verified-approved (`pend/0123`, `mig/0055:153`); `pend/0103:173` "there is no override" | RED R2, pending counsel. The migrations themselves call these "owner-defined rules, not verified legal requirements"; **AMBER A2**. |
| Q3 | CPR/TB currency (`pend/0123`); admin lift exists (`approve_readiness_override`, `caregivers.compliance.manage`, reason 5-500) | Keep as it is (already an Owner override). No widening until counsel confirms. |
| Q4 | service approval, onboarding checklist items, availability, "client requirements" | Operational: warning plus Owner override with reason. Onboarding items that are legal stay RED. |
| Q5 | compliance hold trigger `mig/0055:607` | Reads the same decisions as Q3. Nothing is cancelled, moved or ended by a hold (verified in the 0055 header). |

### 2.6 API and web

| Ref | BLUE | GREEN |
|---|---|---|
| W1 | `schedule-page.tsx:214,216,305`, `recurring-schedule.tsx:398` disable submit while the check is loading, errored or blocked | Remove the disable. The server is the single judge. Never fail closed on a network error. |
| W2 | `SERVICE_DELIVERY_ACCESS=owner` hides every Service Delivery route from managers (`handler.ts:104-119`) | Review & Override must work in `owner` mode for the Owner and in `management` / `all` for permitted roles. |
| W3 | Copy such as "Visits cannot be scheduled or verified until [an authorization] is added" (`client-detail-page.tsx:431`) | Reword: authorization missing is a billing and review matter, care continues. |
| W4 | family/care-portal requests limited to 8 h; 12 h shift confirmation; unsigned/ stale signature refusals | Keep (input hygiene and signature integrity). |

## 3. GREEN: the shared mechanism (reuse, no second workflow)

Principle: one **append-only decision record** modelled on the existing `caregiver_readiness_overrides` (issue key, reason, decided by/at, revocation), plus the immutable `audit_events` (`write_audit`, update/delete forbidden) that all current overrides already write. No existing override table is replaced; existing functions keep working and are added to the same list.

`operational_override_decisions` (proposed new migration 0162; name and columns are a proposal):
- `organization_id`, `kind` (e.g. `authorization_missing`, `caregiver_overlap`, `client_requirement`, `client_hold`, `hour_limit`, `concurrent_overlap`, `visit_flag`), subject keys (`client_id`, `caregiver_record_id`, `shift_id`, `visit_id` as applicable), `issue_key` (exact circumstances; a changed circumstance changes the key, so the warning returns only when it should: principle 12).
- `original_warning jsonb` (code, message, figures at the time), `decision` (`override` / `accept_review` / `decline`), `reason` (3-1000), `decided_by`, `decided_at`, revoke fields. Append-only trigger; never updated or deleted.
- Function `ogevia.override_active(org, kind, client, caregiver, shift, issue_key)` read by the triggers and by `readiness_checks`, so a decision is honoured in the same place the block was raised. `readiness_checks` already has a first-class `overridden` status to reuse.
- Writes: `ogevia_api.record_operational_override(...)` (permission check, `lock_caregiver`, idempotency, audit), one read function listing open exceptions for Action Needed.
- Permissions: one new key per family, granted to the Owner only by default (`operations.override.scheduling`, `.service_delivery`, `.concurrent_care` reuses `concurrent_care.approve`). **AMBER A4:** delegation to a manager is by role grant (existing model: `role_permissions`); a per-person delegation table does not exist and would be new.
- UI: one `ReviewOverridePanel` component (warning, what happens if overridden, reason, confirm), used on the schedule page, the repeating-shift decisions, Service Delivery, Action Needed and visit review. It replaces the availability-only panel (`readiness/assignment-checks.tsx`) and the series-decision dialog.
- Records are never rewritten. Original EVV, punches and times are untouched; an override changes only the flag and the billing hold.

## 4. RED: not overridable, with the reason

| Ref | Restriction | Why it cannot be overridden |
|---|---|---|
| R1 | Caregiver must be Ready/Active (approved for work) | It is the approval step that includes the background check. Overriding it would schedule an unapproved worker. |
| R2 | Background clearance verified and approved; a person cannot verify their own check (`mig/0055:909`) | Worker qualification and separation of duties. Counsel to confirm the legal basis (A2). |
| R3 | CPR/TB: no widening beyond the existing documented admin lift | Credential currency; the current lift already exists and is audited. |
| R4 | Tenant isolation (`organization_id`), permissions, active profile and tenant checks, `previewRepresentative` read-only, production pool restrictions | Privacy and security. |
| R5 | Billing guards: billable minutes only when the client signed or marked (`visit_review_allowed`), payer evidence for payer-authorized concurrent billing, billing approval append-only, rounding rules, no billing over an authorization limit, approvals immutable | Improper billing and false claims. An Owner decision can set non-billable or billing review, never billable without the evidence. |
| R6 | Original EVV record: server time in/out immutable; a signed visit cannot be voided, only corrected; a submitted visit is locked, only corrected; a running visit's start cannot be edited | Falsifying records. Corrections keep the original. |
| R7 | Signature integrity: attestation required, stale revision hash refused, signing session valid, family and client signing rules | Evidence integrity. |
| R8 | Exact-duplicate shift guard, idempotency keys, reservation integrity (`reconcile_ended_shift`, shift with a linked visit cannot be cancelled or moved, started shift edits, end-assignment while a visit is in progress) | Prevents double reservation and data corruption. |
| R9 | A client requirement that is a **licensed skill** or a legal qualification | Treated as qualification; tagged per client requirement (data), so the Owner can classify each one. |
| R10 | Authorization versions immutable, amendments by new version | Financial control and audit. |
| R11 | Suppressed email addresses, identity and invitation integrity | Compliance and security. |

## 5. Decisions needed (AMBER)

| ID | Question | Recommendation |
|---|---|---|
| A1 | SoCal 8 h/day and 40 h/week limits are "no override" by your 2026-10-17 directive. Allow an Owner override with a reason? | Yes, a reasoned and audited Owner override; the override changes scheduling only and does not change how time is paid. Have counsel confirm overtime obligations; I cannot give legal advice. |
| A2 | Is the background check a legal requirement for this work? The migrations call it an agency rule. | Keep RED until counsel says otherwise. |
| A3 | May the Owner re-classify a final concurrent billing decision? | Yes by a new decision with a reason; the original is kept and nothing is rewritten. |
| A4 | Delegation to managers: by role grant (existing) or per person (new table)? | Role grant, Owner-only by default. |

## 6. Plan, order and what it touches

1. **Phase 1, care delivery and Concurrent Care cliff** (principles 2, 3, 4, 6, 9): D1-D3, D5, C1, C2. New migration 0162 replaces the functions and triggers. No new route.
2. **Phase 2, shared decision record and scheduling overrides** (principles 1, 5, 7, 8, 12): S1-S13. New permission key(s) (mirror in `packages/shared/src/permissions.ts` BEFORE the migration is applied anywhere) and new routes for the decision write and the exception list. New routes change the route count and need the release tooling and pin to be updated (as for the 13 Service Delivery routes).
3. **Phase 3, Review & Override interface** (principle 11): one panel, W1-W3, Action Needed section.
4. Tests (failure-first): per rule, with and without a decision; a decision does not reappear until the circumstances change; manager without the permission is refused; original punch and times unchanged; tenant isolation; concurrent decisions and retries; the trigger honours a decision; old signed visits unchanged; billing stays held. Full DB, API, web, infra suites. TEST apply and deploy are run by the Owner in CloudShell; production only with explicit Owner approval.

Not verified: the inventories were read from code. `start_service_visit` (`pend/0146:106`) is created only inside a conditional block, so the live start path may be `start_ad_hoc_service_visit`; both carry the same blocks and both will be changed. The function releasing client service holds, the 0138/0159/0160 care-request functions and `set_visit_rule` were not read.
