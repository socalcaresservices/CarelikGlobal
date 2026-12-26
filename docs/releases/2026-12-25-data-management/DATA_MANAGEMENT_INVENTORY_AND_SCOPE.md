# Permanent data management: inventory and release scope (proposal, not yet approved)

Owner requirements of 2026-12-25 (exception management, caregiver employment, permanent self-service data management) are one release. This file records what exists, what is missing,
and the scope proposed for that single release. Evidence is the route table (`apps/sv-api/src/routes.ts`) and whether the web app calls the route (`apps/web/src`). A route that exists and is
called by the web app is "EXISTS". "UI NOT VERIFIED" means nobody has clicked it on TEST yet. Nothing here is deployed.

## A. Built and tested locally in this branch (needs TEST)

| Item | State | Evidence |
|---|---|---|
| Resolved exception stays resolved (no regeneration for the same visit or shift); new conditions still flagged | IMPLEMENTED, TESTED LOCALLY | 0165; `exception-employment-0165-0166.db.test.ts` |
| Resolve / Dismiss / Not applicable with a required reason | IMPLEMENTED, TESTED LOCALLY | 0165, route, screen test |
| Bulk close of eligible exceptions (max 200, one reason, impact shown first, skipped counted) | IMPLEMENTED, TESTED LOCALLY | 0165, `POST /v1/visit-exceptions/bulk-resolve`, screen test |
| Date, status and kind filters on exceptions | EXISTS (date, status); kind filter added | screen |
| Employment status Active / Inactive / On leave / Resigned / Terminated, last day worked, effective date, reason, history | IMPLEMENTED, TESTED LOCALLY | 0166 |
| Visible "Manage employment status" on Overview > Employment (replaces the hidden Deactivate form) | IMPLEMENTED, TESTED LOCALLY | `care-team.test.tsx` |
| Future shifts handed to the existing call-out flow (needs coverage); assignments ended; sign-in suspended; scheduling, Care Match, CPR/TB holds stop (existing `inactive` gate) | IMPLEMENTED, TESTED LOCALLY | 0166 DB tests |
| Future effective date applied by the existing 15-minute scheduled run | IMPLEMENTED, TESTED LOCALLY (fake DB for the Lambda, real DB for the function) | `scheduled.test.ts`, DB test |
| Reactivation / rehire reuses Approve for work (same readiness rules); works for an override-approved caregiver who never signed in | IMPLEMENTED, TESTED LOCALLY | DB test |

Why Deactivate was not visible: it existed only inside a collapsed "Name and record" section at the bottom of Overview (`care-team-page.tsx`, `DeactivateForm`), shown only with `caregivers.manage`.
It was not removed and not a permission problem for the Owner; it was hard to find. It is replaced by the Employment row.

## B. Existing management actions across the application

| Area | Edit | Cancel / end | Void / non-billable | Deactivate / reactivate | Delete | Archive / restore | Bulk | Default view hides closed |
|---|---|---|---|---|---|---|---|---|
| Shifts | EXISTS (reschedule, caregiver change) | EXISTS single (`/shifts/{id}/cancel`) | n/a | n/a | MISSING | MISSING | MISSING | UI NOT VERIFIED |
| Recurring series | EXISTS (extend) | EXISTS end (`/shift-series/{id}/end`) | n/a | n/a | MISSING | MISSING | MISSING | UI NOT VERIFIED |
| Visits | correction request EXISTS | n/a | EXISTS `close` with `no_service`; review "not billable" EXISTS | n/a | not allowed (record of work) | n/a | MISSING | UI NOT VERIFIED |
| Billing approvals / rounding | n/a | n/a | EXISTS void (approval, adjustment) | n/a | not allowed | n/a | MISSING | UI NOT VERIFIED |
| Verification exceptions | n/a | n/a | n/a | n/a | not allowed (history) | closed = hidden from default | NOW EXISTS (0165) | EXISTS (default status filter) |
| Notifications | n/a | n/a | n/a | n/a | not allowed (append-only history) | MISSING (read only today) | partial (mark read) | UI NOT VERIFIED |
| Care requests | EXISTS | EXISTS Close (0159); family cancel | n/a | n/a | MISSING | MISSING (no reopen) | MISSING | UI NOT VERIFIED |
| Authorizations | amend EXISTS (versioned) | MISSING (no cancel or void of one entered in error) | n/a | n/a | MISSING | MISSING | n/a | UI NOT VERIFIED |
| Clients | EXISTS | n/a | n/a | EXISTS (`/clients/{id}/status`) | MISSING | MISSING | MISSING | UI NOT VERIFIED |
| Caregivers | EXISTS | assignments end EXISTS | n/a | NOW EXISTS (0166), replaces the hidden form | not allowed (history) | status filter NOW EXISTS | MISSING | EXISTS (Current filter) |
| Documents | versions EXISTS | request cancel EXISTS; type retire EXISTS | n/a | n/a | MISSING | MISSING | MISSING | UI NOT VERIFIED |
| Offices, services, home labels | EXISTS | n/a | n/a | EXISTS (retire / reactivate / deactivate) | service location delete EXISTS | n/a | n/a | UI NOT VERIFIED |

Findings that matter for the design:
- Physical deletion is mostly blocked by design. The reset on 2026-12-25 showed append-only guards (`user_notifications` history, `visit_exception_events`, series skipped dates) refuse deletes.
  So "delete an erroneous record" should mean cancel or archive (kept, hidden by default, restorable) for anything that has history, and a real delete only for a record that was never used.
- No bulk action exists anywhere except the new exception bulk close.
- There is no single "historical records" view.
- Permissions are role-based (`role_permissions`). Whether the Owner can edit which role may use each new action from the screen is NOT VERIFIED.

## C. Proposed scope of the one release (to confirm; nothing in C is built)

1. Shared management-action pattern (one component set, reused): required reason, impact summary before confirmation, audit entry, result summary, default views hide closed, a "Show history" toggle.
   Already followed by the exception bulk close and the employment screen.
2. Schedule: bulk cancel of selected shifts and bulk end of selected recurring series, each through the existing cancel and end functions (reservations released by them), with an impact count
   (minutes released, shifts skipped because a visit exists).
3. Authorizations: cancel an authorization entered in error, only when it has no visits, reservations or billing; otherwise amend (existing). Versioned, audited, restorable.
4. Notifications: hide (archive) and restore; the append-only history stays.
5. Clients and care requests: archive and restore on top of the existing status and Close actions; delete only for a record never used.
6. One accessible "Records history" page: cancelled shifts, voided visits, closed exceptions, former caregivers, deactivated clients, archived items, with date, status, client, caregiver, service filters.
7. Permissions: new action keys default to Owner and Administrator, configurable per role in the existing role-permission screen.
8. Counts: every action refreshes the dashboard, Needs action and reports (query invalidation) and the attention functions already exclude cancelled, voided and closed records (to be verified by tests).

## D. Decisions for the Owner

1. A draft (overdue) visit stays in "Needs action" until it is closed or voided, even after its exception is resolved. Resolving an exception is not closing a visit. Recommended.
2. On leave suspends app sign-in like the other non-working statuses. Recommended (return from leave goes through Approve for work).
3. Delete means cancel or archive (kept, hidden, restorable) for anything with history. A real delete only for records never used. Recommended, because of retention and the append-only guards.
4. Scope C items 2 to 8: approve as one release with the work already built, or limit this release to section A and schedule C afterwards.
