# Concurrent Care approvals: requirements and implementation spec (part of the consolidated Service Delivery build)

Owner requirements 2026-12-24 (addition to D1-D5; all earlier acceptance results unchanged). One build, no standalone module: extends the existing service setting (0154), audit, permissions and Settings > Services screen.
Status: SPEC. Nothing implemented or deployed.

## Four things kept separate (never derived from each other)
| Concept | What it is | Where it lives | Effect of concurrent care approval |
|---|---|---|---|
| Operational approval | Management permits overlapping scheduling for a client and service | new approval record | Allows the overlapping shift to be scheduled |
| Authorization consumption | Each shift reserves its own authorized minutes (existing rule) | existing reservations | Unchanged: overlap uses double minutes and cannot exceed the limit |
| Billing eligibility | Payer rules; human billing approval | existing billing states | None. Overlap lands in **Pending Billing Review**; billing approval stays a separate human action |
| Payroll obligation | Actual compensable employee time | existing punches and payroll | None. Pending Billing Review never blocks recording or paying actual time. Invariant, tested |

## Data model (one migration, additive, rollback-able)
- `concurrent_care_reasons`: organization_id, id, label, description, active, created_by/at, deactivated_by/at. System-seeded starter set per agency is **offered but never preselected** (Safety or supervision need, Two-person assist, Behavioral support, Training or shadowing, Transition between caregivers, Other: describe). Labels are edited by creating a new version row (old row kept with its text); deactivation hides it from new approvals only. Historical approvals keep a snapshot of the reason text.
- `concurrent_care_approvals`: organization_id, client_id, service_id, reason_id plus reason_text_snapshot (required, no default), kind (`standing` | `single` | `urgent_retrospective`), effective_from (required), review_or_expires_on (required for standing), max_overlap_minutes (required for standing; positive), status (`active` | `expired` | `deactivated` | `pending_retro_approval` | `retro_approved` | `retro_rejected`), requested_by/at, approved_by/at, note, supersedes_id. No row is ever updated in place except status and approver fields; edits create a new row linked by `supersedes_id`.
- The 0154 agency-wide service setting stays the master gate: the setting must be On **and** an approval must cover the client, service, date and overlap length. If the setting is Off, nothing is allowed (existing behavior). Existing services that 0154 turned On keep working until a review date is set (transitional, flagged in the UI as "approval needed").
- Overlap enforcement (extends the 0154 trigger): a scheduled overlapping shift is allowed only when an `active` or `retro_approved` approval covers it, with overlap minutes <= max_overlap_minutes and the shift date inside [effective_from, review_or_expires_on). `urgent_retrospective` rows allow the shift immediately but mark the shift and the visit "Pending management approval".
- Billing safeguard: overlapping shifts and their visits are tagged `billing_review = pending_concurrent_review`; Billing Ready requires a human billing decision on that tag. Punches, worked minutes and payroll reads ignore the tag.

## Permissions (existing system, no parallel one)
- Manage reasons and the agency setting: `services.manage` (Owner and authorized management).
- Create standing or single approvals: `services.manage` or `schedule.manage` where the agency already grants it (confirm exact permission names against the roles screen at build time).
- Retrospective approve or reject: `services.manage` and never the same person as the requester when two or more eligible people exist.
- Everyone else, caregivers and Parent/Family: no access.

## Required-field rules (server enforced, mirrored in the form)
- No reason preselected: the select starts on "Choose a reason" and Save is disabled until chosen; server refuses a missing reason (error code OGV22 pattern).
- Standing approval requires effective date, review or expiration date (after effective date, not more than 12 months out unless the Owner confirms), and maximum overlap minutes.
- Urgent safety overlap: caller documents what happened, who was affected, why advance approval was impractical (all required); submission starts a retrospective review that appears in Action needed; unapproved items older than 2 business days are flagged.
- Reason create, edit, deactivate: label 3 to 80 characters, unique among active reasons in the agency.

## Audit
Every create, edit, deactivation, approval, rejection, expiration and retrospective decision writes an audit row: who, when, why, previous and new values. Viewable in the existing audit report (`/reporting`, actionPrefix `concurrent_care.`) and on the Settings > Services panel as "History". Reason text is snapshotted so later edits never rewrite history.

## Test matrix (automated, database plus API plus UI)
1. Every seeded reason option can be selected and saved; a custom agency reason can be added, edited (new version), deactivated; the deactivated reason is hidden from new approvals but old approvals still show its original text.
2. Required fields: missing reason, missing effective date, missing review date, missing or zero maximum overlap, review before effective, each refused with a clear message; no default reason in the form (UI test asserts the placeholder is selected and Save disabled).
3. Enforcement: overlap refused with setting Off; refused with setting On but no approval; refused with an expired approval; refused beyond max overlap minutes; allowed inside the approval; identical duplicate shifts and same-caregiver double booking still refused; different service unaffected.
4. Authorization: two overlapping shifts consume double minutes; the shift that would exceed the authorization is refused.
5. Permissions: caregiver, Parent/Family and office staff without `services.manage` cannot create, edit, approve or deactivate; cross-tenant and cross-office attempts return the standard not-found.
6. Urgent retrospective: shift allowed, marked pending; approve and reject paths; requester cannot self-approve when others exist; the reminder or flag after 2 business days.
7. Audit rows exist with previous and new values for each action above and appear in the audit report filter.
8. Billing safeguards: tagged visits cannot become Billing Ready without a human billing decision; billing approval does not change shifts or approvals.
9. Payroll invariant: with an overlap in Pending Billing Review, the punch, worked minutes and payroll reads are identical to a non-overlapping visit.
10. Regression: existing 0154 tests, existing schedule tests, and the Owner-accepted Concurrent Care configuration behavior.

## Open items needing the Owner (defaults chosen so the build does not stall)
- Starter reason list above (editable per agency): default as listed.
- Retrospective approval window: default 2 business days before it is flagged (not blocked).
- Whether a payer-authorization attestation is also required on each approval: default **yes**, a required checkbox "I have confirmed the payer allows overlapping services for this client", stored with the approval. It records management's confirmation; it does not establish payer eligibility (consistent with D3).
