# Server-side shift-length limit (migration 0133)

**Status: built and tested locally. Not applied or deployed anywhere.** TEST only; production untouched.

**Why.** The 12-hour confirmation on Add shift, Change time, make-up and repeating shifts existed only on the screen. A request sent straight to the API could reserve a 22-hour shift (found on TEST: shift 586aa2f3, 22 h 10 min). The server now enforces the same limit.

**Rule (identical to the screen).** A shift longer than 12 hours is refused unless the request confirms it. Length is wall-clock time in the agency's timezone (a 12-hour shift across a daylight-saving change is 12 hours); an end at or before the start means the next day (so 24 hours is the longest possible shift). 12 hours exactly is allowed.

**How it cannot be bypassed.** Triggers on `shifts` and `shift_series` fire on every insert, and on every update that writes a different start or end time, so create, change time, make-up, repeating shifts, care requests and direct writes are all covered, not only the routes. The API sets a transaction-local setting only when the request body says `confirmLongShift: true` (any other value, including false, a string or null, does not; a non-boolean is a 422 validation error). A confirmed long shift writes one audit row (`shift.long_confirmed` / `shift_series.long_confirmed`: who, when, minutes).

**What does not change.** Existing long shifts (for example the 17 h and 22 h shifts already in TEST) stay as they are; only a write of a different start or end time is checked. A repeating shift's occurrences are generated from a definition that was checked when it was created or changed, so generating them needs no further confirmation; changing one occurrence's time is checked.

**Care requests (added after the first deployment).** A family can submit a care request of any length of at least 3 hours, and staff assigning it creates the shift, so the guard applies there too. The Care Requests screen now shows the same notice and confirmation box for a request longer than 12 hours, and `POST /v1/care-requests/{id}/assign` accepts `confirmLongShift: true`. Tests: `db/test/shift-length-care-request-0133.db.test.ts` (assigning a 14-hour request is refused without the confirmation and works with it, one audit row), `care-request-long-shift.test.tsx` (2). **This part is not in the TEST deployment of 2026-12-01 (stage 8k); until the next web and API publish, assigning a care request longer than 12 hours in TEST is refused with the plain message.** Creating the request itself (the family portal) is still not limited to 12 hours; that is an owner decision.

**Error.** SQLSTATE `OGS12` maps to HTTP 422 `shift_too_long` with the message "This shift is longer than 12 hours. Check the times (for example AM and PM), then confirm the length to save it."

**Tests.** `db/test/shift-length-0133.db.test.ts` (11): 12 h allowed, 12 h 01 refused, next-day rule, SQLSTATE, confirmation and audit, Change time, existing long shifts untouched, daylight-saving wall-clock, repeating shifts, rollback, and the screen and database use the same 12-hour constant. `apps/sv-api/test/shift-length.db.test.ts` (4): the routes answer 422 `shift_too_long`, only an explicit `true` confirms, Change time and repeating shifts follow, audit. Screens: `schedule.test.tsx`, `long-shift-notice.test.tsx`. TEST tooling: `TEST_SHIFT_LENGTH_PROBE.sh` (a direct 22-hour insert is refused and rolled back) and `TEST_ACCEPTANCE_EVIDENCE.sh shiftlength`.

**Not verified in TEST** until RUNBOOK 2j is run and the acceptance test in `TEST_SCRIPTS.md` script 9 passes.
