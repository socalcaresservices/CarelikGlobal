# Care request Approve / Reject, started-shift time edits, and the Verify Visit report (owner request 2026-12-05)

Status: **PROPOSED AND IMPLEMENTED LOCALLY. NOT APPLIED to TEST or production. NOT DEPLOYED.** Nothing in this document has been seen on a screen.

## 1. Care request Approve / Reject

### Why the buttons were missing (VERIFIED by reading the code)
They were never built. There was no route, no database function and no screen for them. The only staff actions were Offer (to a caregiver) and Assign (shown only after a caregiver answered Available). It was not a permissions, filtering or display problem.

### Rules (from the owner)
| | Approve | Reject |
|---|---|---|
| Who | Owner, Administrator, Manager, Scheduler (`care_requests.manage`) | same |
| Shown on | New request; Caregiver available, needs assignment | same |
| Meaning | The agency accepts the request and will work on coverage. Assigns nobody. Reserves no authorized time. | A reason is required, is stored, and is shown to the family as written. The request closes. |

Decisions I made where the request was silent (change any of them):
1. **No new status value.** The existing status column and every rule that reads it are untouched; a separate `decision` (approved / rejected) sits beside it. Reason: adding an enum value would mean editing every function that lists open statuses.
2. **Approved looks like a status.** A New request that is approved reads "Approved, finding coverage" (staff list, filter, family page). Once offered or available it keeps its own status label and adds "(approved)".
3. **One reason, shown to the family.** The Reject box says so in plain words ("Reason (shown to the family)"). There is no separate internal note. If you want one, that is a small addition.
4. **An approved request can still be rejected** while it is New request or Caregiver available. A rejected request cannot be approved again.
5. **Cannot approve a request whose time has passed.** Reject is still allowed.
6. Repeating the same decision (double tap) changes nothing.

### Status transitions
```
requested ──Approve──► requested + approved ──Offer──► offering ──caregiver Available──► accepted_pending_assignment ──Assign──► assigned
accepted_pending_assignment ──Approve──► accepted_pending_assignment + approved
requested | accepted_pending_assignment (approved or not) ──Reject(reason)──► closed + rejected      (waiting offers cancelled)
any other status: Approve and Reject refused (409); nothing changes
```

### Database (migration 0138, pending)
- `care_requests`: `decision`, `decided_at`, `decided_by`, `decision_reason` (3 to 300 characters; a rejection must have one).
- `ogevia_api.decide_care_request(org, request, 'approved'|'rejected', reason)`: permission check, row lock, status check, event row in `care_request_events`, audit event, family notification row.
- Dropped and recreated with the decision added: `public_list_care_requests`, `public_get_care_request` (reason returned only for a rejected request), `list_care_requests` (staff).
- Rollback `0138_care_request_decision.down.sql` restores the 0135 functions and drops the columns. Decisions recorded since are lost; the audit trail keeps them.

### API
- One new route: `POST /v1/care-requests/{requestId}/decision`, body `{organizationId, decision: "approve"|"reject", reason?}`. JWT only, behind a new release switch `features.careDecisions` (OFF in every environment). Before 0138 is applied it answers 409 `not_available`.
- The existing staff and family list routes return the new fields with no change to the route.

### Screens
- Staff **Care requests**: Approve and Reject buttons on each qualifying row, a Reject form (reason required), confirmation or error message, status filter gains "Approved, finding coverage" and "Rejected", a rejected request shows the reason.
- **Family page**: "Approved" with "The agency accepted your request and is finding a caregiver"; "Not approved" with the reason as written; no Cancel button on a closed request.

### Tests (all local, synthetic data)
- DB: 11 tests (`infra/aws/db/test/care-request-decision-0138.db.test.ts`): who may, every refused status, reason rules, no assignment or reservation made, idempotent repeat, audit and event rows, family view, other agency, toolchain verification, rollback.
- API: 5 tests including the route before 0138 is applied. Web: 8 new tests. Infra: switch test (route off everywhere; one route when on).

## 2. Edit the times of a started shift (migration 0137, pending)

- Before: "This shift has started; record the visit instead." refused every time change once the start time had passed.
- Now: authorized staff (the same permission as before) may change start and end while **no visit exists** for the shift. A visit still freezes it (the check runs under the shift row lock that visit start also takes, so a start at the same moment cannot slip past).
- Kept unchanged: current authorization must cover the date; monthly balance re-checked against everything else reserved; caregiver work limits and readiness re-checked; the reservation moves with the shift; reason required; audit row (now also records `shift_already_started`).
- My choices: a started shift may be given an earlier start, but the **new end must be in the future**; a shift that has already ended with no visit stays closed ("record the visit instead"). A shift that has not started keeps the old rule.
- Screen: Change time appears on started shifts that have no visit (it was hidden once the start passed).
- Tests: 7 DB tests (control refusal first, then allowed, reservation and audit, past-end refused, balance refused, visit freezes it, caregiver refused, rollback) and 1 web test.

## 3. NFC, Verify Visit: Start visit does nothing (OPEN: cause not confirmed)

What I verified in the code:
- The Start button does call `POST /v1/visits` and the page catches failures and shows them in a red banner.
- That banner is at the **top** of a long page; the button is at the bottom. On a phone a refusal could be off screen, which matches "no visible error". Fixed: a new error now scrolls into view.
- The server links a visit to the booked shift only when the start is within the early-arrival window before the shift and before its end, and the shift has not been called out. Outside that window the visit needs a reason ("not on your schedule"); the shift stays Booked. Other refusals: no authorization for the date, readiness (CPR/TB) not current, caregiver profile not active, another visit not finished.
- The sticker page itself (`/l`) is a separate page ("Visit check-in") from the Verify Visit page. If you reach **Verify Visit** after sign-in, the sticker link may have been dropped during sign-in and the NFC flow never ran. I cannot tell which from here.

What I cannot see: the actual response. To finish this I need one of: (a) a photo of the whole page right after pressing Start (scroll to the top), (b) the browser console and network response for `POST /v1/visits`, or (c) a read-only TEST query for that caregiver's shift window and any visit. I have not run anything against TEST.

## 4. Release steps (each needs your approval; nothing started)

1. Merge the code (PR).
2. TEST: apply 0136, 0137, 0138 one at a time with the ledger tool (snapshot first, typed confirmation each); verify each; add the `careDecisions` publish stage (route count +1) to the TEST switch script and gate, which is not written yet; publish; run the acceptance below.
3. Production: only after TEST acceptance and your approval: the same order, then code and web. The production plan for 0135/0136 (`docs/releases/2026-12-05-family-portal-production/PRODUCTION_PLAN.md`) needs 0137 and 0138 added.
4. **Deploy order matters:** the web build shows Approve/Reject on every qualifying row; until 0138 and the switch are live they answer "not available in this environment yet", never a silent failure. Change time on a started shift is refused by the old rule until 0137 is applied.

### TEST acceptance (owner steps, after release to TEST)
1. Care requests: a New request shows Approve and Reject; Approve it; it reads "Approved, finding coverage"; the family page shows Approved.
2. A second request: Reject with a reason; it closes; the family page shows Not approved and the reason, no Cancel button.
3. A request that has been offered shows neither button.
4. Schedule: Change time on a started shift with no visit works; with a visit it is not offered.

## Open decisions for the owner
- Keep one reason shown to the family, or add a separate internal note?
- Should a rejected request be reopenable? (Today it is final.)
- Started shift with no visit that has already ended: stay closed (current) or allow correction?
