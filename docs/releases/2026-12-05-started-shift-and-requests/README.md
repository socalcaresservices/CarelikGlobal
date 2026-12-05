# Started-shift change, sticker client name, care-request controls (2026-12-05)

**Status: PREPARED. NOT MERGED, NOT APPLIED TO TEST OR PRODUCTION, NOT DEPLOYED.** Synthetic data only.

## 1. Change a shift that has started (migration 0137, pending)
- **Rule (owner, 2026-12-05):** start and end may be changed on a shift that has started if no visit exists for it; once a visit exists the change stays blocked; authorization, balance and audit checks stay.
- **Where:** `infra/aws/db/pending/migrations/0137_started_shift_change.sql` replaces only `ogevia_api.reschedule_shift` (0057 text + the rule). Rollback: `pending/rollback/0137_started_shift_change.down.sql` (the 0057 text).
- **Allowed:** shift not ended, no visit that is not voided/corrected, new END in the future (the new start may be earlier than now only for a shift that had already started; a shift that had not started still needs a future start).
- **Still refused (tested):** linked visit (409 "A visit is linked to this shift"), ended shift (409), new end in the past (422), balance short (409), plus unchanged: `shifts.manage` agency scope, reason 3-500 characters, DST-clear local times, 15 min to 24 h, 12 h confirm, current authorization, caregiver conflict check, locks, idempotency, reservation moved with the shift.
- **Audit:** `shift.rescheduled` after-state carries `changed_after_start`.
- **Web:** the schedule menu offers "Change time" for any editable shift (not ended, no visit) instead of only future ones. **Order matters:** apply 0137 before publishing this web change, otherwise the button would reach the old function and show its refusal.
- **Tests:** `apps/sv-api/test/started-shift-change.db.test.ts` 6/6 on local PostgreSQL 16; 4 of 6 fail with 0137 removed. Web `started-shift-menu.test.tsx` 3/3.
- **Wired for the supported tools (not run):** `TEST_PENDING_LEDGER.sh` / `PRD_PENDING_LEDGER.sh` accept 0137 (needs 0057), `VERIFY_PENDING.sql` has a 0137 check. NOT run: CI on PostgreSQL 18, the ledger scripts, the verify SQL against a database, TEST acceptance. Applying to TEST needs your explicit approval; Production needs its own.

## 2. Sticker check-in shows the client's name (PR 143, web only)
Reads the existing assigned-clients endpoint (names only for clients assigned to the caller).

## 3. Care requests: where are Approve and Reject? (investigation, VERIFIED from code)
**There is no Approve or Reject control for care requests in the product.** Not hidden: not built. `apps/web/src/aws/care-requests-page.tsx` has no such buttons; the API has no approve/reject route for care requests (`/v1/care-requests`, `/candidates`, `/offers`, `/assign`, `/matches`); the status list is requested, offering, accepted_pending_assignment, assigned, coverage_needed, client_cancelled, filled, closed. The flow is: **Open** a request row, **Send offer** to a matched caregiver (Matches card), the caregiver accepts or declines, then **Assign** appears on that caregiver's response (Responses card) and the office presses it. The office has no "reject a request" action; a family cancels, or the request is closed.

When even Open / Send offer / Assign are missing, the cause is one of (in the order to check):
1. **Row not opened.** The Matches and Responses cards show only after you press the button at the end of a request row.
2. **No caregiver has accepted yet.** Assign appears only on a response whose status is "available" (accepted). Until then the Responses card is empty.
3. **Request already resolved** (assigned, filled, closed, client_cancelled): the page shows "Nothing to ..." and no controls.
4. **Filter.** "Unresolved" hides closed ones; a status filter narrows further.
5. **Role.** The page needs `care_requests.read` (the "Requests" menu item); the server enforces who may offer and assign. Owner, Administrator, Manager and Scheduler have it.
6. Caregiver shift pick-up requests are a different list ("Caregiver requests for open shifts", Schedule): "Confirm assignment" and "Decline this request" show only when the list has a request and the viewer can manage shifts.

UNKNOWN: which of these applies to the screen you saw (no screenshot). If you want true Approve / Reject buttons for family-submitted requests, that is a new feature (a decision state, a server function with audit, and a notification to the family): say so and I will propose the design before building.

## 4. Verify Visit "does nothing" (NOT diagnosed)
`Start visit` is disabled until a client and a service are chosen, and, for a visit with no scheduled shift, until a reason is typed; the page's own refusal text appears only after pressing it. Please send the screen text or a screenshot. Schedule shows "Booked" until a visit exists for the shift, so it is consistent with no visit having started.

## 5. TEST application of 0137 and acceptance (owner approval 2026-12-05: TEST only; Production NOT approved)
CI on PR 143 head `ed4bd811`: validate, postgres (PostgreSQL 18) and harness all success. Approval reference: the owner's own (you choose it; nothing else counts).
```bash
# On a clean checkout of the PR 143 head (or its merge commit), in CloudShell with the TEST database variables:
export PGDATABASE=ogevia_sv_test OGEVIA_DEPLOY_APPROVAL=<your reference> OGEVIA_TEST_SNAPSHOT=<fresh available snapshot id of ogevia-postgres, under 24 h>
TC=docs/releases/2026-11-20-test-plan/toolchain
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh probe  0137
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh apply  0137
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh verify 0137
```
Expected: probe `prerequisites missing: none` and target absent; verify prints every line true (including "a started shift with no visit can be changed applied").
**Acceptance on TEST (database only; the TEST web is not republished, so use the API/SQL result, or publish the web change to TEST separately):** pick a TEST shift in progress (or create one starting now) with no visit and (1) change its end time: expect success and an audit row `shift.rescheduled` with `changed_after_start = true`; (2) clock a visit in for another shift and try to change that shift: expect "A visit is linked to this shift; it cannot be moved"; (3) try a new end time in the past: expect "The new end time is in the past"; (4) try a change that exceeds the authorized balance: expect the shortfall message. Rollback if anything fails: `... TEST_PENDING_LEDGER.sh rollback 0137`.

### 5a. TEST result so far
- **VERIFIED (owner's paste, 2026-12-05):** probe OK (ledger 134 rows, last 0135, prerequisites none, 0137 absent); apply recorded 0137; `verify 0137`: "recorded with the checksum of this checkout's file, object checks pass" (VERIFY_PENDING 0137 present: 2 checks, 0 failing). Restore point: snapshot `ogevia-test-pre0137-20261205`.
- **Acceptance script:** `TEST_ACCEPTANCE_0137.sql` (one transaction, ROLLED BACK, nothing saved). Tried locally against PostgreSQL 16 first: checks 1-4 PASS, check 5 skipped (no visit in the local data). Not yet run on TEST.

### 5b. TEST acceptance results (owner's paste of `TEST_ACCEPTANCE_0137.sql`, 2026-12-05; transaction rolled back, nothing saved)
| # | Check | Result | Label |
|---|---|---|---|
| 1 | Started shift, no visit: end time changed | saved | VERIFIED on TEST |
| 2 | Audit event records `changed_after_start` | true | VERIFIED on TEST |
| 3 | New end time in the past | refused: "The new end time is in the past" | VERIFIED on TEST |
| 4 | Shift that has ended | refused: "This shift has ended; record the visit instead" | VERIFIED on TEST |
| 5 | Shift with a linked visit | SKIPPED: TEST had no shift with a visit in that agency | UNKNOWN on TEST; VERIFIED only locally (`started-shift-change.db.test.ts`, 409 "A visit is linked to this shift") |
| 6 | Balance on a long started shift | accepted (authorization large enough) | INCONCLUSIVE on TEST; refusal VERIFIED only locally |

NOT verified on TEST: the web menu (TEST web is not republished with this change), a real phone, a real visit clock-in followed by a change attempt. Production: NOT applied, NOT approved.
