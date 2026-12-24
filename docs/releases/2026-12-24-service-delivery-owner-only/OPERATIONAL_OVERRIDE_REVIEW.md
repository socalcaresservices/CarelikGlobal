# Operational override and continuity of care: consolidated review and design (revision 2)

Status: DESIGN FOR OWNER REVIEW. Nothing here is implemented, applied or deployed. No build starts until the Owner approves this design.
Sources: Owner directive 2026-12-24 and the Owner decisions of the same day (section 1). Three read-only inventories of the code (scheduling SQL; visits, authorizations, concurrent care and billing SQL; API, web and caregiver compliance), reading the latest definition of every function in migrations 0001-0088 (`mig/`) and pending 0103-0161 (`pend/`). This is a reading of code, not a test of a running system. Where something was not read it is listed in section 9.
Colour key: BLUE existing restriction · GREEN proposed change · RED mandatory, cannot be overridden · AMBER open decision.

## 1. Owner decisions incorporated

| # | Decision | Where it lands |
|---|---|---|
| O1 | Owner keeps comprehensive operational override authority | Section 4 (framework), every OVERRIDE row |
| O2 | 8 h/day and 40 h/week stay as configurable agency defaults with Owner override; nothing SoCal-specific is hard-coded in the product | Section 4.3; row S8 |
| O3 | Remove the 14-day limit on Owner overrides of concurrent care | Rows C1-C3 |
| O4 | Lawful care is not interrupted by scheduling, administrative, authorization or billing exceptions | Section 2.1 (D rows) |
| O5 | A secure way for caregivers to record care actually delivered when the normal workflow fails | Section 4.5 |
| O6 | Mandatory legal, safety, security and data-integrity protections stay | Section 3 (RED) |
| O7 | One override framework for the whole application, reusing existing permissions, approvals and audit; triggers recognise decisions | Section 4 |
| O8 | No SoCal policy hard-coded; each agency configures its own policies | Section 4.3 |
| O9 | Configurable delegated permissions for managers | Section 4.4 |
| O10 | Override on the affected screen; unresolved exceptions in Action Needed; no duplicate warnings or requests | Section 4.6 |
| O11 | Original EVV preserved; complete audit history | Section 4.2, RED R6 |
| O12 | An override never establishes payer authorization or billing eligibility | Section 4.7 |

## 2. Register of existing hard blocks

Columns: **Where enforced** (file:line of the latest definition) · **Disposition**: `MANDATORY` stays; `OVERRIDE` Owner (or delegated) override with reason; `CONFIGURABLE` agency policy (off / warn / block) plus Owner override; `KEEP` input or state validation, no business policy; `HAS` an override exists and is folded into the framework · **Correction**.
Consolidation: where one rule appears in several functions I list it once with every enforcement point. Rows are numbered for reference in sections 5-8.

### 2.1 Care delivery (visit start, punch, end, after-the-fact records)

| ID | Block (purpose) | Where enforced | Disposition | Correction |
|---|---|---|---|---|
| D1 | No active authorization covers client and service: visit cannot start (bind visit to an authorization) | `start_ad_hoc_service_visit` mig/0050:309; `start_service_visit` pend/0146:189 | OVERRIDE (automatic flag, no approval needed to deliver care) | Start is allowed. Flag `authorization_missing`, no reservation, billable minutes held at zero, appears in Action Needed. |
| D2a | Another visit of this caregiver is still open (draft) (one live visit per caregiver) | same functions mig/0050:281, pend/0146:161; `record_punch` pend/0148:203 `open_visit_elsewhere` | KEEP (open worker time) | Message points to the existing `close_missed_service_visit`. |
| D2b | The previous visit is only awaiting signature and blocks the next start | same lines (status `awaiting_signature`) | OVERRIDE (automatic) | Never block on `awaiting_signature`; signature follow-up stays open (existing `defer_visit_signature` pend/0124:1071). |
| D3 | "Already booked." and readiness failures when a live visit row is inserted | trigger `new_live_visit_readiness_guard` mig/0044:56-84, `assert_ready_for_work` mig/0060:184, `readiness_checks` pend/0123:70 | OVERRIDE for scheduling overlap, availability, service approval, client requirement, onboarding, hours (all become flags). MANDATORY for active Care Team profile, caregiver Ready/Active, background (R1, R2); CPR/TB keeps its existing lift (R3) | Visit is recorded; each non-legal failure becomes a flag in Action Needed. |
| D4 | Client or service inactive at start (active records) | mig/0050:294-301; pend/0146:174-181 | OVERRIDE (automatic flag) for care in progress; tenant check stays | Allow care on a client or service deactivated mid-shift, with a flag. |
| D5 | Client and service not assigned to the caregiver (self-service privacy) | mig/0050:287; pend/0146:167 (managers exempt) | KEEP; add manager cover record | Manager records cover with a reason. |
| D6 | Punch outside the shift window (`too_early`, `window_closed`, `no_visit_in_window`) returns "not saved" | `record_punch` pend/0148:227-260 | OVERRIDE (automatic) | Offer the existing unscheduled path with a reason (`record_unscheduled_manual_start` pend/0150:8). Original punch kept. |
| D7 | Label or QR refusals (`label_revoked`, `address_not_current`, `not_assigned`, public "couldn't verify") | pend/0148:186-197 | MANDATORY (anti-enumeration, integrity) | None. Failed punch already enters the exception queue. |
| D8 | Visit end: `no_active_visit`, under one minute, already ended | `end_service_visit` mig/0082:75-83; pend/0148:271-282 | KEEP | None. |
| D9 | Visit over 24 h refused ("contact a manager") | mig/0082:83,165; mig/0083:212; pend/0146:630 | OVERRIDE | Owner-approved record over 24 h with a reason; actual times unchanged. |
| D10 | Corrected or recorded time overlaps another visit of the same caregiver | `close_missed_service_visit` mig/0082:179; `correct_service_visit` mig/0083:237; `record_missing_scheduled_visit` pend/0146:651,656 | KEEP (same worker, same time, two services is a time-record question) | Warning plus reason when the visits are for different services; refuse a true duplicate. |
| D11 | Recording delivered care: no authorization covers it | `record_missing_scheduled_visit` pend/0146:641; `record_outage_visit` mig/0028:173; `correct_service_visit` mig/0083:223; `review_late_visit_confirmation` mig/0082:484 | OVERRIDE (automatic) | Record as non-billable / billing review; never refuse the record of care. |
| D12 | Shift already recorded `no_service_delivered`, or reservation belongs to another authorization | pend/0146:636,637,644 | OVERRIDE | Owner re-decision with reason; history kept. |
| D13 | Running visit start cannot change; submitted visit locked; signed visit cannot be voided; server time in/out immutable | `decide_punch_correction` pend/0124:1293; `service_visits_guard_update` mig/0005:111-168; `void_service_visit` mig/0085:78,85 | MANDATORY (R6) | None; corrections keep the original. |
| D14 | Four-eyes: a requester cannot decide their own punch correction | pend/0124:1286 | CONFIGURABLE | Add the no-other-approver exemption already used in 0161. |

### 2.2 Scheduling and assignment

| ID | Block | Where enforced | Disposition | Correction |
|---|---|---|---|---|
| S1 | No current authorization; monthly shortfall (also on pickup, call-out cover, reassign, care-request assign) | `create_shift` mig/0057:372,379; `reschedule_shift` pend/0137:69,81; `assign_care_request` pend/0140:150,154; `assert_shift_authorization_covered` mig/0063:106-118 via trigger `shifts_authorization` mig/0065:65-80; `public_create_care_request` pend/0139:24; series outcomes mig/0060:370 | OVERRIDE | Warn; Owner override saves the shift with no reservation and a billing-review flag. Pickup and call-out cover are never blocked by this. |
| S2 | Caregiver already has a shift at that time | `check_shift_caregiver` mig/0060:486; `confirm_shift_pickup` mig/0063:343; `assign_care_request` pend/0140:143 | OVERRIDE | Override with reason; overlapping time goes to review for billing. |
| S3 | Mandatory client experience not confirmed | triggers `shifts_client_requirements`, `assignments_client_requirements` mig/0044:5,49-53 | OVERRIDE; MANDATORY where the requirement is tagged a licensed skill (R9) | Override with reason; each requirement carries a "legal qualification" flag set by the agency. |
| S4 | Client in preparation, or service on hold | trigger `client_gate_reservation` mig/0074:172-186 | OVERRIDE; hold opened for safety or legal reason stays | Override with reason on ordinary holds. |
| S5 | Caregiver not Ready/Active | mig/0060:477; mig/0063:323; mig/0053:498 | MANDATORY (R1) | None. Route exists (`approve_caregiver_for_work` mig/0088:372). |
| S6 | CPR/TB currency, compliance hold | `readiness_checks` pend/0123; trigger `shifts_compliance_commit` mig/0055:607-657 | HAS (R3) | Keep `approve_readiness_override` pend/0123:409 as is; fold into the framework list. Nothing is cancelled by a hold. |
| S7 | Background clearance verified and approved | pend/0123; mig/0055:153; pend/0103:173 | MANDATORY (R2) pending counsel (AMBER A2) | None. |
| S8 | Daily and weekly hour limits; SoCal policy hard-coded, "no override" | `shifts_work_hours_guard` mig/0078:279-301; `effective_hour_limit` mig/0060:74; `agency_work_hour_policies` mig/0060 keyed to agency slug `socal-care-services` | CONFIGURABLE (O2, O8) | Replace the slug-specific policy with a per-agency setting: daily and weekly hours, mode off / warn / block, defaults 8 and 40, plus Owner override with reason. SoCal's values become that agency's own setting (data), not product code. |
| S9 | Availability not approved | `readiness_checks` availability; `authorize_availability_override` mig/0047:195 | HAS (one shift, 30 min, single use) | Fold into the framework: a recorded decision usable before, during or after; keep the existing audit events. |
| S10 | Service approval for caregiver (when agency turns it on) | `readiness_checks` service; `set_service_checks` pend/0153:8 | OVERRIDE | Override per shift with reason. |
| S11 | Onboarding checklist incomplete | `assignment_onboarding_gate` mig/0054:167-183 | OVERRIDE for agency checklist items (waive exists, mig/0054:617); MANDATORY for items flagged legal | Waive path shown in the shared panel. |
| S12 | Pickup: client and service not assigned to the caregiver | `pickup_open_shift` mig/0063:180-214; `confirm_shift_pickup` mig/0063:331 | OVERRIDE (office confirms with reason); caregiver's own request stays refused | Office override. |
| S13 | Make-up shifts: same month, hours owed | `schedule_makeup_shift` mig/0053:908-932 | OVERRIDE | Override with reason. |
| S14 | Care request already has a client visit at that time | `assign_care_request` pend/0140:146 | OVERRIDE | Warn plus override. |
| S15 | Care request intake limits (3-8 h, future, authorization, overlap); portal request over 8 h | `public_create_care_request` pend/0139:19-27; routes.ts:68-69,3781,4070 | CONFIGURABLE (intake policy) | Accept with a flag where authorization is the only reason. |
| S16 | Shift over 12 h needs confirmation (typo guard) | `enforce_shift_length` pend/0133:28,51; routes.ts:141-149 | HAS | Record the reason. |
| S17 | Series: "Some dates cannot be scheduled"; only availability outcomes decidable | `series_materialize` mig/0061:61; `decide_series_dates` pend/0131:74-101 | OVERRIDE | Extend date decisions to authorization, caregiver conflict, hours, client requirement. |
| S18 | Care-request shift must be managed on the Care Requests page | `lock_staff_shift` mig/0026:237 | OVERRIDE (routing) | Owner acts directly. |
| S19 | Client or service inactive when scheduling | `create_shift` mig/0057:361,365; `series_validate` mig/0053:487-491 | OVERRIDE (client inactive, Owner decision) | Override with reason; service retired stays blocked. |
| S20 | Shift already over: record as visit | `create_shift` mig/0057:357 | KEEP | Message points to "record visit". |
| S21 | Shift 15 min to 24 h; input completeness; DST ambiguity; series pattern validation; one-year cap | mig/0057:346,354; mig/0035:71,74; mig/0053:463-483 | KEEP (the one-year cap CONFIGURABLE) | None. |
| S22 | Exact duplicate shift | trigger `shifts_no_exact_duplicate` pend/0161:108 | MANDATORY (R8) | None. |
| S23 | Cancel/reschedule: a visit is linked; shift ended; assign with visit started; same caregiver; called out | `cancel_shift` mig/0026:389-392; `reschedule_shift` pend/0137:50,52; `assign_shift_caregiver` mig/0065:35-46; `record_shift_callout` mig/0026:281-319 | MANDATORY (R8) | None. |
| S24 | Assignment validity, duplicate assignment, end assignment with a visit in progress | `assert_valid_caregiver_assignment` mig/0025:76-113; `create_assignment` mig/0042:671-702; `end_assignment` mig/0024:212 | MANDATORY / KEEP | None. |
| S25 | Care-request decisions and offers: cannot close a request that still has a shift; offer integrity | pend/0160:22-33; pend/0158:48-54 | MANDATORY / KEEP | None. |
| S26 | Availability only by request and approval | `replace_my_availability` mig/0039:886; routes.ts:4623 | KEEP (workflow) | Admin path exists (`set_availability_direct`). |
| S27 | Set a per-visit location when the service disallows it | pend/0124:510-519 | KEEP | None. |

### 2.3 Concurrent Care (migration 0161)

| ID | Block | Where enforced | Disposition | Correction |
|---|---|---|---|---|
| C1 | Overlapping shift refused unless an approval exists; softened only until `concurrent_legacy_until` (+14 days) | trigger pend/0161:108-131 | OVERRIDE (O3) | No date cliff. An unapproved overlap is saved as `concurrent_approval_needed` at any time. Owner approves before, during or after, with back-dated coverage. |
| C2 | Approval limits: kind standing/single, at most 12 months, single = one date | `create_concurrent_care_approval` pend/0161:262-266 | OVERRIDE | Owner may back-date and cover past dates, with reason. |
| C3 | Billing decision is final | `set_concurrent_care_billing_class` pend/0161:344-370 | KEEP (decision never rewritten) | A new decision with reason may follow; moving to `payer_authorized` still needs `billing.approve` and payer evidence (O12). |
| C4 | Service does not allow concurrent care | trigger pend/0161:122; `set_service_concurrent_care` pend/0154:63 | CONFIGURABLE + OVERRIDE | Per-case Owner override as C1. |
| C5 | Billing guard: pending review cannot be approved; non-billable cannot be approved | `cc_billing_approval_guard` pend/0161:864-873 | MANDATORY (R5) | None. |
| C6 | Urgent overlap decided by another manager | `decide_urgent_concurrent_care` pend/0161:321-331 | CONFIGURABLE | Keep; no-other-approver exemption exists. |

### 2.4 Review, correction and billing

| ID | Block | Where enforced | Disposition | Correction |
|---|---|---|---|---|
| B1 | Billable minutes only when client signed or marked | `decide_visit_review` mig/0082:295; `visit_review_allowed` mig/0036:1082 | MANDATORY (R5) | None. `close_not_billable` stays available. |
| B2 | Only a Ready-for-Review visit can be approved; minutes within billable; one active approval | `approve_visit_for_billing` mig/0071:263-274 | MANDATORY | None. |
| B3 | Authorization lowered after confirmation: review required | mig/0071:267 | HAS (`resolve_visit_authorization_review` mig/0071:70) | List in the shared panel. |
| B4 | Over-limit billing on revoke or void rounding | `revoke_visit_review_decision` mig/0083:64; mig/0083:122 | OVERRIDE (reopen with minutes capped, never billable over limit) | Replace refusal with a capped reopen. |
| B5 | Late confirmation cannot be accepted when no authorized time remains | `review_late_visit_confirmation` mig/0082:484 | OVERRIDE | Accept the signature as evidence; visit stays non-billable (D11). |
| B6 | Approved billing cannot be corrected; rounding consistency; approvals append-only | mig/0019:90; mig/0029:132; mig/0155:168-188; mig/0019:64 | MANDATORY (R5) | None; `void_billing_approval` mig/0019:185 exists. |
| B7 | Authorization versions immutable; overlap of authorizations; amendment by new version | mig/0004:84-134; mig/0068:249-252; mig/0022:429 | MANDATORY (R10) | None. |
| B8 | Correction of a closed review needs revoke first; corrected time outside authorization period | `correct_service_visit` mig/0083:207,223 | HAS / OVERRIDE | Revoke exists; non-billable record via D11. |
| B9 | Signature integrity: attestation, stale hash, session validity, in-person rule, family signing | routes.ts:3833-3841,5356-5386; `open_signature_session` pend/0124:1022-1062; `family_sign_visit` pend/0142:113 | MANDATORY (R7) | None. |
| B10 | Reconciliation: no open reservation; note length | `reconcile_ended_shift` mig/0071:331 | MANDATORY | None. |

### 2.5 Caregiver readiness, access and API/web

| ID | Block | Where enforced | Disposition | Correction |
|---|---|---|---|---|
| Q1 | "Approve for work" needs background, sign-in, training | `approve_caregiver_for_work` mig/0088:372-410 | MANDATORY (background); OVERRIDE (training waive; sign-in override HAS pend/0103) | Show waive in the shared panel. |
| Q2 | Cannot verify one's own background check | `verify_background_check` mig/0055:909 | MANDATORY | None. |
| Q3 | Hire-date change needs administrator | `set_caregiver_hire_date` mig/0055:790 | CONFIGURABLE | Delegable permission. |
| Q4 | Marking inactive or removing access with a visit in progress; removing own access | mig/0088:908; pend/0127:340 | KEEP / MANDATORY | None. |
| Q5 | Invitation, identity and email integrity | mig/0121; pend/0127; routes.ts:5614,5751 | MANDATORY | None. |
| W1 | Submit buttons disabled while the readiness check loads, errors or blocks | schedule-page.tsx:214,216,305; recurring-schedule.tsx:248,263,398 | OVERRIDE | Remove client-side blocks. The server decides; never fail closed on a network error. |
| W2 | Service Delivery routes owner-only by configuration | handler.ts:104-119 `SERVICE_DELIVERY_ACCESS` | CONFIGURABLE | Review & Override works in every mode for permitted roles. |
| W3 | Misleading copy "cannot be scheduled or verified" | client-detail-page.tsx:158,431; service-location.tsx:66 | OVERRIDE (copy) | Reword: care continues; billing review. |
| W4 | Input hygiene, permissions, tenant and environment guards | routes.ts validators; handler.ts:92-99; config.ts:64-74; routes.ts:2189,592 | MANDATORY / KEEP | None. |

## 3. RED: not overridable, with the reason

| Ref | Restriction | Reason |
|---|---|---|
| R1 | Caregiver must be Ready/Active; active Care Team profile | Approval for work includes the background check; scheduling an unapproved worker. |
| R2 | Background clearance verified-approved; no self-verification | Worker qualification and separation of duties. AMBER A2: counsel to confirm the legal basis; the migrations call these agency rules. |
| R3 | CPR/TB: existing admin lift only (reason, audited), no widening | Credential currency. |
| R4 | Tenant isolation, permission checks, production pool and preview restrictions | Privacy and security. |
| R5 | Billing: client confirmation for billable minutes; payer evidence for payer-authorized concurrent billing; billing approval append-only; rounding; no billing over an authorization limit | Improper billing. An override can only make minutes non-billable or send them to review (O12). |
| R6 | EVV integrity: server time in/out, signed and submitted visits locked, running start immutable, corrections keep the original | Falsifying records. |
| R7 | Signature and attestation integrity | Evidence integrity. |
| R8 | Exact-duplicate shift, idempotency, reservation and reconciliation integrity, linked-visit cancel/move, started-shift edits | Data integrity and double reservation. |
| R9 | Client requirements the agency tags as a licensed skill or legal qualification | Qualification, set per requirement. |
| R10 | Authorization version history | Financial control. |
| R11 | Email suppression, identity and invitation integrity | Compliance and security. |

## 4. The framework (GREEN)

### 4.1 Principle
One append-only **decision record**, one **permission model**, one **panel**. Existing override tables and functions stay and are listed in the same Action Needed view; none is rewritten. No second approval workflow is created.

### 4.2 Decision record and audit
Modelled on `caregiver_readiness_overrides` (pend/0123:15-70) and the immutable `audit_events` / `write_audit` (mig/0005:246-309; update and delete forbidden by trigger).
- `operational_override_decisions` (proposal): organization, `kind`, subject keys (client, caregiver record, shift, visit), `issue_key` (exact circumstances), `original_warning jsonb` (code, message, figures), `decision` (override / accept_review / decline), `reason` (3-1000), `decided_by`, `decided_at`, revoke fields; append-only trigger.
- `ogevia.override_active(...)` read by the same triggers that raise the block and by `readiness_checks` (which already has an `overridden` state), so a recorded decision is honoured where the block is.
- Each decision also writes `audit_events` with owner, date, time, original warning and decision (principle 7). Original punches, times and EVV rows are never touched.

### 4.3 Configurable agency policy (O2, O8)
A per-agency policy table (hours daily/weekly with mode off / warn / block; override allowed; intake limits; one-year series cap) replaces `agency_work_hour_policies` keyed to a slug. Defaults 8 and 40. SoCal's current values are migrated as that agency's own data. No agency slug appears in product code.

### 4.4 Delegation (O9)
New override permission keys per family (scheduling, service delivery, concurrent care reuses `concurrent_care.approve`). The Owner holds all. Managers hold none by default. The Owner configures which roles hold which family through a small delegation setting (role, family, on/off, audited), because today permissions are fixed per role in `role_permissions` with no per-agency configuration. New permission keys must be added to `packages/shared/src/permissions.ts` before any migration that grants them is applied.

### 4.5 Caregiver "record care delivered" alternative (O5)
Reuse `record_unscheduled_manual_start` (pend/0150:8) and `record_missing_scheduled_visit` (pend/0146:611, today needs `visits.manage`). Add a caregiver-facing, signed-in route that records: client and service from the caregiver's own assignment, the times worked as stated, a reason the normal workflow failed, and the server time of submission. It creates a provisional visit in review, flagged `reported_by_caregiver`, non-billable until a manager reviews it; the failed punch or attempt (if any) is linked and kept. It never replaces an existing visit and cannot set billing eligibility. Needs a new route (route count changes).

### 4.6 Interface (O10)
One `ReviewOverridePanel`: warning, what happens if overridden, reason, confirm. Placed on the schedule page, repeating-shift decisions, Service Delivery, visit review and Action Needed, replacing the availability-only panel. Unresolved exceptions list in Action Needed (existing concurrent care section pattern). Duplicate suppression: a decision is keyed by `issue_key`, so the same warning does not return after an override unless the circumstances change; a second request for an open exception is refused as a duplicate (unique open key).

### 4.7 Billing (O12)
An override sets flags and holds only. Billable minutes stay held at zero and the visit stays in review until the existing billing path (authorization, client confirmation, payer evidence, `billing.approve`) is satisfied. No override writes an authorization, a reservation, or a billing class of `payer_authorized`.

## 5. Affected modules and migrations

| Migration (proposed, with rollback each) | Content | Rows |
|---|---|---|
| 0162 Care delivery continuity and Concurrent Care without a date cliff | Replace start and punch functions and the live-visit trigger to flag instead of refuse; capped reopen; concurrent trigger always saves `concurrent_approval_needed`; back-dated approvals | D1-D6, D9-D12, B4, B5, C1-C4 |
| 0163 Override framework | decision table, `override_active`, record and list functions, delegation setting, new permissions, configurable agency policy (replaces the SoCal slug policy) | S8, O7-O9 |
| 0164 Scheduling overrides | triggers and functions read decisions: authorization, caregiver overlap, client requirement, hold, hours, pickup, make-up, care-request, series decisions | S1-S4, S10-S19 |

Code: `apps/sv-api` (new routes for decision write, exception list, caregiver record-delivered-care; error mapping), `packages/shared/permissions.ts`, web (`ReviewOverridePanel`, schedule page, recurring schedule, Action Needed, Service Delivery, client detail copy), infra (route registration, release pins and gate tooling, as for the 13 Service Delivery routes).

## 6. Regression risks

| Risk | Mitigation |
|---|---|
| A trigger honours an override that should not apply (wrong issue key) | Key includes subject and figures; decision only applies to the exact key; tests with changed circumstances |
| An override accidentally makes minutes billable | Billing guards unchanged (R5); tests assert held minutes and no billing class change |
| Flag-instead-of-refuse lets a legally unqualified worker start | R1-R3 stay hard; tests per legal item |
| Replacing hour-policy table changes SoCal behaviour | Migrate its values as data; test that the SoCal agency's enforced limits are identical before and after |
| Duplicate warnings or approvals | Unique open key; tests for repeat and retry |
| Concurrent decisions and retries | Idempotency keys and `lock_caregiver`; concurrency tests |
| Old signed and submitted visits | Existing guards untouched; tests on old data |
| New permission key breaks web parsing | Add to `permissions.ts` first; test |
| Route count change breaks release tooling | Update gate, pins and counts; existing tests cover this |
| Care-delivery changes alter live caregiver flows already in production | Section 8 |

## 7. Automated acceptance tests (failure-first)

Per rule: refused or flagged without a decision; allowed with a valid decision; decision stops applying when circumstances change; delegated manager allowed, non-delegated manager refused (403); Owner override records owner, time, original warning, reason in `audit_events`; decision append-only (update and delete refused); tenant isolation of decisions and lists; idempotent retry and concurrent decisions; original punches and times unchanged; billable minutes stay held and no billing class or authorization is created; billing guards still refuse (R5); legal items (R1-R3, R6) still refuse even with the Owner; visit start flags instead of refusing for D1-D4; unsigned previous visit does not block; caregiver record-delivered-care creates a provisional, non-billable, linked record; concurrent overlap saved as approval-needed after the old window date and approvable back-dated; hour policy per agency with default 8/40 and no slug in code; old signed visits; web: panel states (loading, error, empty, success), no client-side disable, copy; full DB, sv-api, web, infra suites, lint, typecheck, build.

## 8. Effect on the previously accepted production release

- Production is at release commit 20ddd5a2 with ledger 0160, 386 routes, serviceDelivery OFF. Nothing in this design changes production until a later release is approved by the Owner.
- **INFERRED, not verified:** several blocks changed here live in functions already applied in production (0044, 0050, 0060, 0123, 0146, 0148, 0150). A release containing 0162-0164 would change live behaviour for care delivery and scheduling even with serviceDelivery OFF. The release plan must therefore state this explicitly and the Owner accepts it as a behaviour change; I will verify which of these paths are reachable in production before that release.
- Migration 0161 (Concurrent Care) is not in production; changing its date-cliff behaviour reopens nothing accepted. Earlier Owner passes (Concurrent Care configuration, Scheduled vs Delivered, Service Delivery and Planned Usage) are not retested except where a rule above touches them; no previously accepted function is removed.
- TEST currently has 0161 and the concurrentCare code at `f7101c4e` with acceptance in progress. 0162-0164 would be a second TEST deployment (database apply, then code), run by the Owner in CloudShell.

## 9. Minimum manual Owner acceptance

1. Schedule a shift with no authorization: warning on the same screen, override with reason, shift saved with a billing-review flag; same warning does not return on that shift.
2. Start a visit as a caregiver for a client with no authorization: the visit starts; it appears in Action Needed as non-billable.
3. Concurrent overlap: create it after the old window date; it saves as approval needed; approve it back-dated; billing stays held.
4. As a manager without delegation: override is refused; after the Owner delegates the family, it is allowed; both are in the audit history.
5. Caregiver "record care delivered": submit, then review it as a manager; confirm it is provisional and non-billable.
6. Hour limit: change the agency's limit setting; schedule over it; warning, override with reason.
7. Try to approve billing for an overridden visit: refused until the billing requirements are met.

Not verified and not read: the function that releases client service holds, the 0138/0159/0160 care-request functions, `set_visit_rule`, and whether `start_service_visit` (pend/0146:106, created inside a conditional block) or `start_ad_hoc_service_visit` is the live start path (both carry the same blocks and both will be changed).

## 10. Open decisions

| ID | Question | Recommendation |
|---|---|---|
| A2 | Is background clearance a legal requirement for this work? | Keep RED until counsel confirms. |
| A5 | Approve this design, including the three migrations and the new routes (decision write, exception list, caregiver delivered-care record)? | Approve. |

## Implementation register (2026-12-24, local and scratch-Postgres evidence only; nothing deployed to TEST or production)
IMPLEMENTED and tested against scratch Postgres: 0162 care continuity (flags instead of blocks, care reports that are never billable, no date cliff on concurrent care); 0163 one override framework (permission `overrides.manage`, delegation, append-only decisions, versioned work-hour policy, worker requirement rules, clearance missing versus documentation missing, legal items refused); 0164 scheduling overrides (shortfall saves the shift with no reservation, caregiver overlap, hours, client requirement, client hold, concurrent care). API: 4 routes. Web: care exceptions and owner settings in Action Needed, override panel on the schedule form (authorization shortfall, caregiver overlap), caregiver "Record care I delivered".
NOT COVERED BY TESTS: client_requirement and client_hold overrides; care-request overlap and series paths; the override panel on the recurring-schedule screen; the hours override has no screen control yet (use the API/owner decision); Spanish text for the new caregiver screen beyond its link. The web client-side disable at `recurring-schedule.tsx` is unchanged. Client status copy ("Inactive and discharged clients cannot be scheduled or visited") is unchanged.
NOT DONE: TEST deployment (owner-run, see TEST_SEQUENCE_CONSOLIDATED.md); PRD ledger needs 0161-0164 before any production release.

## TEST status (2026-12-24)
Deployed to TEST at commit 27632465: migrations 0162-0164 recorded (ledger 163 rows, last 0164), 4 new routes, new Handler code and web, POST-DEPLOY CHECK OK (owner output). Owner reported "accepted results" for acceptance rows 13-20; the message did not itemize rows. Production is unchanged and has no release approval. The production ledger tooling (PRD_PENDING_LEDGER.sh) still needs 0161-0164 before any production release.
