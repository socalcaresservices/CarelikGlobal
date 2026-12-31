# Verify Visit hours and limits review, 2026-12-30/31

Local only. Not merged, not deployed; migration 0178 is applied to no shared database. Synthetic data.

## Incorrect before
1. The 8 and 40 hour limits applied to scheduled shifts only; hours actually worked were not counted.
2. Starting a visit did not check whether any authorized hours were left.
3. The caregiver screens used their own figure ("Confirmed / Left to record", confirmed time only), unlike the office's Hours left.
4. Caregivers were shown rule and billing details (projected to exceed, billable minutes, variance reason).

## Changed
- `0178`: one calculation (`ogevia_api.get_visit_hours`, built on the office breakdown); new live visit refused with "You cannot start this visit. Call the office."; ending never refused, over-limit visits flagged (`over_limit` exception).
- Verify Visit and label screens show Authorized / Used / Available, an "End by" reminder within 30 minutes, "Call the office" when nothing is left. No new API route.
- Used = everything the office counts against the authorization (confirmed, pending, scheduled), so Used + Available = Authorized.
- Until 0178 is on a database, the screens look as before.

## Tested
Full gate passed (database 2,023 infra, 387 sv-api; unit suites; lint, typecheck, build). New: caregiver-visit-hours-0178, visit-hours (API), visit-hours (web). Screens checked locally at phone width: start, reminder, confirm, submitted, no hours.

## Not tested or not built
- Another caregiver's running visit on the same client (counted in code, no test); corrections and voids; office-closed visits; duplicate submissions (existing retry key only).
- QR/NFC label screen and Spanish not looked at; the other design states (can't sign, two clients, shift variants) not compared.
- The app keeps its layout; it was not restyled to the 16 designs.
- No client-specific daily or weekly authorization limit exists in the system, so none is enforced.
- The 8/40 block needs the agency's work-hour policy set to block; TEST's setting is not verified.
- A missing authorization still says "No active authorization covers this client and service".

## Open with the Owner
- Design screen "Office must close the visit" ("Call the office to end") against the Owner's decision to record the real end time and flag it. Built per the decision.
- The design asks no reason for an unscheduled visit; the app still does (existing review rule kept).

## Added 2026-12-31: EOR schedule-free (`0179`)
EOR Flexible caregivers: no reason asked, no routine review; over 8 / 40 / authorization still goes to the office. Others unchanged. Tests: eor-schedule-free-0179, visit-hours (API). Not covered: starting by QR/NFC label without a shift.

## TEST apply prepared 2026-12-31
The TEST tools accept `0178`/`0179` (object checks and both rollbacks tested: verify-pending-0178-0179). Steps and pre-check: `TEST-RUN-0178-0179.md`, `PRECHECK_0178.sql`. Applied to TEST 2026-12-31 (see TEST-RUN-0178-0179.md).
