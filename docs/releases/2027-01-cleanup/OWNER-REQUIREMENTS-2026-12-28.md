<!-- Owner message of 2026-12-28, filed word for word. Supersedes conflicting lines in OGEVIA-CLEANUP.md. -->

# OGEVIA — JANUARY 2027 CLEANUP
## Consolidated Owner Requirements and Build Corrections

**Reference:** PR #185, the January Cleanup Pack, all approved desktop/mobile mockups, and previous Owner-approved Ogevia requirements.

**Objective:** Complete the cleanup of Ogevia without unnecessary rebuilding, additional clutter, loss of data, weakened compliance or disruption of existing workflows.

The following Owner decisions supersede conflicting instructions in the original cleanup package.

---

## 1. Scheduling blocks and exceptions

First audit every existing scheduling and visit-start restriction. Document its purpose, current behavior, responsible permission, release condition and whether it is legally or operationally overrideable.

Use three classifications:

**A. Non-overrideable hard blocks**
- Background clearance not approved.
- Caregiver inactive, terminated or not eligible to work.
- Missing required service qualification where approval cannot legally be waived.
- Any legally prohibited or payer-prohibited activity.

**B. Owner-controlled operational exceptions**
- Eligible daily or weekly work-hour restrictions.
- Operational scheduling conflicts where a legitimate, non-overlapping correction or authorized exception is possible.
- Other existing operational restrictions only when an override is legally permissible.

Owner is the only role that may authorize an operational scheduling override. Every override must be specific, time-limited, reasoned and audited.

An override must never create impossible overlapping service delivery, authorize billing beyond payer limits, or bypass mandatory clearance.

**C. Advisory warnings**
- Optional caregiver travel preferences.
- Approved assignments at another office.
- Outstanding signatures that do not prohibit future scheduling.
- Other nonblocking operational alerts.

Do not turn warnings into unnecessary restrictions.

## 2. CPR and TB requirements

- Missing, expired, rejected or unverified required CPR/TB documentation blocks scheduling by default.
- Owner and Admin may extend CPR/TB due dates.
- Manager may extend dates only with explicit Owner authorization.
- Owner may authorize Admin or Manager to update, review and approve CPR/TB records.
- A document being received does not automatically mean it is verified.
- A date extension must not automatically establish compliance. Determine whether the extension validly satisfies the applicable requirement before releasing a hold.
- Preserve original documents, verification history, dates, decisions and audit records.

Separate **document approval**, **due-date extension**, and **operational scheduling override** as distinct functions.

## 3. Background-check permissions

Preserve the existing background-check verification process.

- Owner retains approval and update authority.
- Owner may explicitly authorize Admin or Manager to update or approve a background-check record.
- Delegated actions must satisfy the same verification requirements and be attributable to the acting user.
- No one may override an unapproved mandatory background clearance to allow care.
- Do not automatically convert background-check approval authority into general scheduling override authority.

Remove COR from the proposed permissions matrix. Do not delete unrelated historical records or existing role data.

## 4. Multi-office management

Design for multiple offices without mixing their records.

- Owner: access to every agency office.
- Manager: access to all offices within assigned management scope, including multiple offices.
- Scheduler: access to assigned offices, or more offices when authorized.
- Other authorized staff: access based on assigned permissions.
- Caregiver: one profile, one primary office, and additional approved work locations.
- Client: clear responsible office.

Provide a prominent, compact Office selector with an authorized **All Offices** option.

Office selection must consistently filter schedules, caregivers, clients, reports and relevant operational data.

Differentiate:
1. Permission to view an office.
2. Permission to create or edit records at an office.
3. Caregiver eligibility to work at an office.

A caregiver approved for multiple offices must not require duplicate profiles. Office permissions must be enforced on the server, including direct links and exports.

Count hours correctly without duplication across offices.

## 5. January visual cleanup and mockups

The approved mockups are the primary visual acceptance standard.

Complete the caregiver profiles, People management, office settings, Services, planned usage and outage backup screens according to their references.

Required standards:
- Clean layout and effective use of screen space.
- Readable text, visible labels and consistent spacing.
- No unnecessary duplicate menus, panels, badges or controls.
- Consistent Save buttons and clear confirmation after successful persistence.
- Failed saves retain entered information.
- Unsaved-change warnings.
- No silent overwriting of another user's changes.
- Desktop and mobile responsiveness.
- Preserve existing functionality not shown in the mockups.

Do not substitute a different design merely because it is easier to implement.

Where a mockup conflicts with an approved permission or compliance rule, preserve the rule and document the necessary visual correction.

## 6. Preserve existing functionality

Do not break, delete or unnecessarily rebuild:

- Sandata / CalEVV integration.
- Original EVV clock-in and clock-out records.
- Visit records and verified signatures.
- Existing authorization rules and usage tracking.
- Billing-duration rounding and management approvals.
- Payroll data and history.
- Caregiver employment and compliance records.
- Client information.
- Family and Caregiver portals, including approved bilingual features.
- Scheduling recurrence and makeup shifts.
- NFC and QR workflows.
- Audit trails and historical records.
- Existing reports and calendar views.

No destructive migrations or unapproved production data changes.

## 7. Mandatory verification against the actual request

For all 84 requirements in the currently reported January tracker, including previously approved requirements and subsequent Owner corrections:

Provide:

| Requirement | Existing behavior | Implemented fix | Test evidence | Mockup match | Status |
|---|---|---|---|---|---|

Reconcile the 84-item tracker with the earlier 71-item package. Identify added, removed, superseded and duplicate requirements so nothing is silently lost.

For each screen provide:
- Original approved mockup.
- Actual Ogevia TEST screenshot.
- Side-by-side comparison.
- Material visual differences.
- Functional test result.
- Final PASS or FAIL.

Test desktop at 1440×900 and phone at 390px width, plus any additional widths necessary for responsive behavior.

Do not claim PASS from code inspection, documentation or mocked tests alone when live application verification is required.

## 8. Correct PR #185 before merging

Specifically review:

- Existing delegated override logic and unnecessary permissions.
- The distinction between background approval and scheduling overrides.
- Admin CPR/TB extension authority.
- Manager's Owner-delegated permissions.
- Whether received, pending-review or extended CPR/TB states incorrectly remove scheduling holds.
- All affected TEST migrations and permission keys.
- The pending list of caregivers who would become blocked following migration 0170.
- Visual mismatch against the approved mockups.

Do not apply migration 0170 until its impact on existing caregivers is documented and reviewed.

## 9. Execution and reporting

Proceed with ordinary, non-destructive development and verification in TEST.

Work in controlled sections, preserving the established application architecture. Avoid unnecessary redesigns or repeated rebuilds.

At every milestone report:

- Completed requirements and tests passed.
- Requirements still in progress.
- Failures and outstanding decisions.
- Screens matching mockups.
- Screens needing correction.
- Any compliance or regression issues.
- Current PR, commit and deployment status.

**Do not mark the January cleanup complete until the requested behavior and mockups both pass.**

Do not merge or deploy to production without Owner approval.

**Final objective:** An uncluttered, reliable, scalable Ogevia application that follows the Owner's specifications, retains working functionality and remains straightforward for staff, caregivers and families to use.
