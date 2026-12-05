# Started-shift change, sticker client name, care-request controls (2026-12-05)

> **SUPERSEDED (2026-12-05, same day): the started-shift migration on `main` is canonical.** While this branch was in review, PR 144 merged a second implementation of the same rule as `0137_started_shift_time_edit.sql` (same function, same rules; audit key `shift_already_started` instead of `changed_after_start`). Two competing 0137 files cannot both exist, so this branch's `0137_started_shift_change.sql`, its rollback, its database test and its menu test were REMOVED; `main`'s versions are the ones to test and release. Sections 1, 5 and 6 below describe the removed file and are kept as history. **TEST** recorded the removed file under the ledger name `0137_started_shift_change.sql`: it must be rolled back and `main`'s file applied before `verify 0137` can pass (see the release plan). `TEST_ACCEPTANCE_0137.sql` is kept and now checks `shift_already_started`.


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

## 6. PRODUCTION steps for 0137 (PREPARED, NOT RUN, NOT APPROVED FOR EXECUTION; owner approval 2026-12-05 was to PREPARE only)
**Blocker found while preparing (VERIFIED from `PRD_PENDING_LEDGER.sh`):** the Production tool applies strictly in numeric order and refuses a migration when any lower one (0113..N-1) is missing or any higher one is already recorded. Production was last attested at 0133/0134; **0135 (Family Portal) and 0136 (alerts by role) are not applied there and have their own unmet plan** (`docs/releases/2026-12-05-family-portal-production/PRODUCTION_PLAN.md`, TEST acceptance for 0135 is PARTIAL). So `probe 0137` on Production will stop with "lower migrations not applied yet: 0135 0136" (read-only, safe to run, changes nothing). 0137 itself needs only 0057 and is independent of 0135/0136.
**Decision needed from the owner (one of):**
1. **Apply in order (recommended):** run 0135 and 0136 under their existing plan first, then 0137 as the third step with the commands below. Nothing in the tool is weakened.
2. **Hold 0137** until that release. Until then a started shift can only be cancelled in Production; the TEST result stands.
3. Not recommended: change the Production tool to let 0137 skip the order rule. It would also make the tool refuse 0135/0136 afterwards (it refuses when a higher migration is recorded), so those two would need the same exception.

**Commands, to run only after 0135 and 0136 are recorded in Production and PR 143 is merged** (checkout = the merged release commit; use your own approval reference; each apply asks you to type `PRODUCTION-APPLY-0137`):
```bash
cd ~ && rm -rf /tmp/cg && git clone -q https://github.com/socalcaresservices/CarelikGlobal.git /tmp/cg && cd /tmp/cg && git checkout -q MERGED_SHA_HERE && git rev-parse HEAD
```
```bash
aws rds create-db-snapshot --db-instance-identifier ogevia-prod-postgres --db-snapshot-identifier ogevia-prd-pre0137-DATE_HERE --query 'DBSnapshot.Status' --output text && aws rds wait db-snapshot-available --db-snapshot-identifier ogevia-prd-pre0137-DATE_HERE && echo available
```
```bash
cd /tmp/cg && export REPO=/tmp/cg OGEVIA_DEPLOY_APPROVAL=YOUR_REFERENCE_HERE OGEVIA_PRD_SNAPSHOT=ogevia-prd-pre0137-DATE_HERE && TC=docs/releases/2026-11-20-test-plan/toolchain && bash $TC/PRD_PENDING_LEDGER.sh probe 0137
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0137
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh verify 0137
```
Rollback (about a minute, nothing else touched; function only, no data): `bash $TC/PRD_PENDING_LEDGER.sh rollback 0137` (type `PRODUCTION-ROLLBACK-0137`); restore point is the snapshot above.
**Web:** separate step and separate approval; publish only after 0137 is recorded in Production, from a commit whose web changes you have accepted (a publish from `main` also carries PR 140's unreleased public family pages).
