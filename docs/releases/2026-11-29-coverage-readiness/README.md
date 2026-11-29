# Coverage Readiness (migration 0128, switch `coverageReadiness`)

Status: **implemented and tested locally; NOT deployed anywhere.** Production untouched.

## The problem, as found in TEST on 2026-11-29
An open shift inside the 48-hour alert window (11/30 09:00, Winchester) never alerted anyone, and nothing said why. Reading `cover_notify`:
* three conditions only **returned a state** that the 5-minute run merely **counted** (`address_incomplete`, `office_required`, `office_audience_off`), shown to nobody;
* "no caregiver can take it" (nobody assigned, nobody active, nobody in the office, everyone conflicted or opted out) left **no trace at all**: no alert row, no notification, no message;
* a shift that had already alerted is never alerted again (one alert per shift and start time), so retrying looked like "nothing happens".

## What it does
1. **Checks before the run.** For every open shift in the alert window that has not alerted yet, the same rules the sender uses are evaluated: service address (city and ZIP), coordinating office, the office's alert audience, and caregiver eligibility (assigned, app sign-in, Active/Ready, in the office, free of conflicts and hour limits, not opted out), plus agency-level switches (alerts off, email off) and a warning for eligible caregivers with no email.
2. **Records every problem, not just the first.** One row per shift and problem, with counts and field names only (no name, address, ZIP or contact). Rows clear automatically when fixed, alerted, or no longer needed; history is kept.
3. **Shows it.** New page **Coverage readiness** (Scheduling menu, with a count) and a red banner on the Schedule page: what is wrong, which shift and client code, what to do, a link to where. **Check now** reruns the scan immediately. CSV export.
4. **Daily exception report.** One report per agency per local day (from the chosen hour, default 7:00), always written in the app with a CSV download. Emailed to owners, managers and schedulers (from their staff profile) **only if the agency owner turns it on**, and only when something is open. The email carries counts, client codes, dates and what to fix, one link, no names or addresses.
5. **Never changes an alert.** It does not send, delay, suppress or alter any alert; the sender code is untouched (a test proves the same shift alerts the same people with or without a scan). A database without 0128 does not break the run.

## Plain-language problems the office will see
Open-shift alerts are off for the agency · Alert emails are off (in-app only) · The client's service address is missing a city or ZIP · No coordinating office is set for this shift · Alerts are switched off for this shift's office · No caregiver is assigned to this client and service · Caregivers are assigned, but none can take this shift (with the counts that explain it) · Every eligible caregiver has turned this alert off · Some eligible caregivers have no email address on file.

## Decisions for the owner
* The daily email defaults to **off**. Turn it on in Coverage readiness (owner only). It sends to staff profile addresses; the TEST email function only sends to its approved recipients.
* Roles: schedulers and managers (`shifts.manage`) see it; only the owner (`organization.update`) changes the report setting.
* Agencies with no alert settings row are not scanned (nothing to compare against); say if they should be flagged too.

## Rollout (TEST first, owner-run, same tooling)
Database: `TEST_PENDING_LEDGER.sh probe|apply|verify 0128` (fresh snapshot). Then `OGEVIA_SWITCH=coverageReadiness OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn OGEVIA_EXTRA_RECIPIENT=footietree@gmail.com,gegemails@yahoo.com bash $TC/TEST_R2_N8_SWITCH.sh` (4 routes, new Handler code; no IAM, no schedule, no variable). Rollback: switch off and redeploy, then `rollback 0128` (drops its four tables with their rows).
The new Handler code also changes the 5-minute run so that, once 0128 exists, it scans and writes the report. Before 0128 is applied the run behaves exactly as before.

## Evidence (local)
* `infra/aws/db/test/coverage-readiness-0128.db.test.ts` (15): each problem found and cleared when fixed; all problems at once; already-alerted shifts excluded; agency-off; roles and tenants; sender unchanged; daily report once; digest queue, claim, record, retry; rollback.
* `apps/sv-api/test/coverage-readiness.db.test.ts` (4): the routes through the real handler; the real sweep records the problem, sends no alert, emails only the digest (no address/name), once a day; a database without 0128 is not broken; digest wording.
* `apps/web/src/aws/coverage-readiness-page.test.tsx` (8): page, banner, menu count, Check now, reports and CSV, owner setting.
* Switch, gate and verification tooling tests (stage 8g, 0128 verify/rollback).
* **Not verified until run in TEST:** the real 5-minute run against the TEST database, real email delivery of the digest, and the screen on a phone.
