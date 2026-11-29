# Scheduling checks you can enforce, one-shift overrides, and explicit decisions for repeating shifts (migration 0131, switch `seriesDecisions`)

Status: **implemented and tested locally; NOT deployed.** Production untouched.

## What was already true (verified, not rebuilt)
The server already checks a caregiver against every shift on every path that puts a caregiver on one: create with a caregiver, assign an open shift ("Choose a caregiver"), change the caregiver, change the time, fill from an open-shift request, care-request assignment and repeating series. The checks are in the database (`check_shift_caregiver` and `assert_ready_for_work`), not in the screen. They **block only once the agency's readiness enforcement is active**; until then the same checks are shown as warnings ("Not blocking yet"). That is why the 9:00 to 11:00 PM shift saved in TEST: enforcement was not on. Hard stops always apply: overlap, the client's authorization, a missing or expired CPR/TB/background, and an enforced work-hour limit. The one-shift availability override (0047) was already there: only `availability.override` (the Administrator) may authorize it, a reason is required, it is for one caregiver, one client and one exact shift time, it is used once and expires in 30 minutes, it lifts the availability check only, and it is audited (authorized, used, linked to the shift) and shown on the shift.

## What this change adds
1. **Repeating shifts: an explicit decision per date (0131, `seriesDecisions`).** A date that fails only because the caregiver is outside approved availability is listed under "N repeating dates need a decision" on the Schedule page, grouped by series, and **nothing happens to it until someone chooses**: *save it unassigned* (find coverage later), *assign with an administrator override* (needs `availability.override` and a reason; recorded for that caregiver, client and exact date; every other check still applies), or *skip this date*. The server applies all the choices or none, refuses a choice it cannot carry out (the exact reason comes back), replays safely on retry, and records each decision append-only with who, when and why. Overlap, authorization, credential and work-hour failures are not decidable here: they stay hard stops.
2. **Save as an open shift.** When the chosen caregiver is blocked on Add shift, the button "Save as an open shift (no caregiver) instead" keeps the otherwise valid shift while coverage is found.
3. **Change time** now runs the same pre-check as Add shift and Assign (reason in the server's words, override for an authorized user) when the shift has a caregiver.
4. Everything else (create, assign, reassign, fill) already shows the exact server reason (for example "Outside approved hours." or "Availability not provided.") and the override control for an authorized user.

## Evidence (local)
* `infra/aws/db/test/scheduling-enforcement-0131.db.test.ts` (9): the 9 to 11 PM scenario with enforcement ON on create, assign, change caregiver and change time (refused, shift unchanged); saving unassigned; a shift inside approved hours assigned normally; override authorization refused for manager and scheduler, needs a reason, recorded (who, when, caregiver, client, shift), single use, shown on the shift; hard stops not lifted (overlap, client authorization, credentials, work-hour limit); series decisions (listing, all-or-nothing, scheduler cannot override, administrator override with reason, idempotent replay, tenants and roles); rollback.
* `apps/sv-api/test/scheduling-enforcement.db.test.ts` (2): the same through the real handler (422 not_ready with the exact words; 403 for a manager approving an override; the shift shows it).
* `apps/web/src/aws/series-decisions.test.tsx` (4) and one new Add shift test; the existing assignment-check and override tests still pass.
* **Not verified until run in TEST:** the real screens on a phone and desktop, and enforcement switched on in the TEST agency.

## Owner decisions
* **Switching enforcement on in TEST** is the owner's action (Care Team, Readiness, "Activate readiness checks", with a reason, after the report of affected future shifts). It affects every caregiver and shift in the agency: documents, availability and the other checks start blocking. For production this is a separate decision.
* The Manager and Scheduler cannot approve an override (Administrator only), by design of 0047. Say if Managers should.

## TEST steps
RUNBOOK 2h (database 0131, then the stage that deploys the two routes and the web build) and acceptance rows 49 to 60.
