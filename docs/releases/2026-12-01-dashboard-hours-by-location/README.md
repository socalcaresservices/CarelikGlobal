# Dashboard hours by location (migration 0132)

**Status: built and tested locally. Not applied or deployed anywhere.** TEST only; production untouched.

**Request (owner, 2026-12-01):** the Dashboard hours cards were agency-wide; give them a Location choice like Reports.

**What it does.** The Dashboard gets a Location choice (All locations, each office, No office). The hours and money figures (Authorized, Worked, Available to schedule, Reserved with no visit record, Unused value, Missing rates) are cut on the server by the client's office. Rule (the same as every Office filter): ANY of the client's offices counts, primary or secondary; "No office" keeps clients with none; an office of another agency matches nothing; both choices at once return nothing. Needs action, Today's visits and Hours ending soon still show all locations, and a note says so.

**Database (0132).** `get_utilisation_overview(org, month, office, no_office)` is the one implementation; the existing two-argument function is now a wrapper that calls it with no location, so the whole-agency answer is unchanged. No table, no data, same gates (visits.read to read, billing.read for money). Rollback restores the 0079 function exactly.

**API.** `GET /v1/reports/utilisation` accepts `officeId=<uuid>` or `office=none` (both together: 422). Without either, the two-argument function is called exactly as before, so the route also works on a database without 0132.

**Web.** Location select on the Dashboard (kept in `?office=`), offered when the agency has offices.

**Tests.** `db/test/dashboard-office-0132.db.test.ts` (8: whole agency equals the wrapper; any-office rule; none; both; another agency's office; gates and money; privileges; rollback and re-apply), `apps/sv-api/test/dashboard-office.db.test.ts` (3), `needs-action-agree.test.tsx` (Location choice), `verify-pending-0124-0125.db.test.ts`, `test-r2-n8-switch.test.ts` (stage 8j).

**Not verified in TEST** until RUNBOOK 2i is run and the browser checks in `TEST_SCRIPTS.md` script 8 are done.
