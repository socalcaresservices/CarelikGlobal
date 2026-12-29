# January cleanup: server, data and permission rows, verified against code

Base: `f4e65f94` plus the commits on `claude/january-verify-rows`. Local PostgreSQL 16, synthetic data only. Nothing was applied to a shared database or deployed. The tracker was not edited. Migrations 0176 and 0177 are on other branches and are not covered here.

Status words: PASS implemented and verified; BUILT awaiting validation (visual comparison, TEST run or release); PARTIAL incomplete; NOT STARTED.
A row that names a mockup (C, S) is at most BUILT: no visual comparison was made here.

## Runs

| Run | Result |
|---|---|
| Database suites, infra | 202 files, 1,992 tests pass (includes the 0174 fix) |
| Database suites, sv-api | 72 files, 375 tests pass (includes the 0174 fix) |
| `pnpm test` (before the fix) | web 2,062, sv-api 163, shared 120, ui 73, auth 157, infra unit 1,185 pass on the second run. The first run had one timeout in `service-delivery.test.tsx` under load (passes alone, 7/7) |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | pass (before the fix; infra typecheck repeated after it) |
| Release pin after the fix | `test/release-pins.test.ts` 10 of 11: `pendingMigrations differs from the pins`, because 0174 changed. **The Lead must regenerate the integrated pin.** |

Test files: `DT/` = `infra/aws/db/test/`, `AT/` = `apps/sv-api/test/`, `W/` = `apps/web/src/aws/`. `P` = `DT/january-protect-records.db.test.ts` (new).

## Defect found and fixed (D3, D8)

With the enforcement switch off (the default), `create_assignment` accepted a standing assignment for an active caregiver whose background check was **not approved**, which gives them access to the client. 0174 judged CPR/TB on standing assignments but left the background check on the switch. Fixed in `pending/migrations/0174_override_rules.sql` (two expressions, `v_scheduling` to `v_assigning`); test in `P`. It is a separate commit. A planned assignment (caregiver not yet Ready) still does not check the background when created; work approval requires an approved check.

## Rows

| Row | Status | Evidence or exact missing item |
|---|---|---|
| B8 | NOT STARTED | No record version is sent or checked; office and county saves replace the whole set (last write wins). Other B rows are screen behaviour and were not reviewed here |
| D1 | BUILT | `DT/blocks-0170` (list's on-hold answer is the checklist's; hold opens with the switch off). Missing: compare each tab and the schedule in a running app; C1, C3 |
| D2 | BUILT | `DT/blocks-0170`, `DT/override-rules-0174` (standing), `DT/one-shift-exception-0173`. Missing: C3, C4, C7; TEST |
| D3 | BUILT | `DT/blocks-0170` (blocks with switch off; Owner or authorized Manager), `P` (Administrator needs authorization, name and date saved; standing assignment), `DT/one-shift-exception-0173` (no override). Missing: C7; release |
| D4 | BUILT | `DT/blocks-0170` (Manager only when authorized; Scheduler refused; no extension lifts a block), `W/care-team.test.tsx`. Missing: C3 Extend panel; release |
| D5 | PASS | Unchanged: Owner's TEST query in `override-review/`. Not re-run |
| D6 | PARTIAL | "Not cleared" appears nowhere in the web app; wording on other screens not compared with C7 |
| D7 | BUILT | `P` (clearance lost mid-visit: visit ends, recorded visits unchanged, new start refused), `DT/blocks-0170`, `DT/service-gate-0170`. Visit-start rule decided 2026-12-28 (`STEP-1-REPORT.md`). Missing: QR/NFC and label punch start paths tested end to end with a block; release |
| D8 | BUILT | `DT/blocks-0170` (cannot be set to not required; visit start refused), `P` (standing assignment). Missing: screens and C7 wording; release |
| D9 | PARTIAL | `DT/blocks-0170` (D9 list) passes. Missing: run `step1/D9-cpr-tb-blocked.sql` on TEST, show the Owner; the Compliance holds page marks expired or expiring CPR/TB shifts, not shown to mark every blocked shift for review |
| D10 | PARTIAL | `DT/blocks-0170`, `DT/office-profile-0172` (who and when; does not lift the block). Missing: not proven that a received document stays in Action Needed until verified; C3, C6 |
| E2 | BUILT | `DT/service-gate-0170` (manual, replacement, series, pickup, care request, standing, direct write), `DT/office-gaps-0175`, `AT/office-gaps`. Missing: C4; web screens for limited staff; TEST. Old Supabase screens write directly and are not covered |
| E6 | PASS | `P` (exception plus assignment: only the shift row changes; no approval, hours, visit, billing or history row added or changed; compliance answer same), `DT/one-shift-exception-0173` (another agency refused; next shift still blocked) |
| E7 | BUILT | `DT/override-rules-0174` (every path refused past or without authorization, even with earlier decisions). Missing: run `step1/E7-unbillable-shifts.sql` on TEST; C7 |
| F5 | BUILT | `DT/staff-duplicates-0093`, `DT/staff-merge-0116`, `AT/staff-duplicates`, `W/staff-duplicates.test.tsx`. Missing: S1 |
| F6 | BUILT | `DT/staff-management` (a type named like a powerful role grants nothing), `W/staff-pages.test.tsx`. Missing: S2 |
| F7 | PARTIAL | Roles tab lists six roles (`W/staff-pages.test.tsx`). Missing: list of Staff and Read-only holders from TEST (`step1/F7-staff-readonly.sql`); S3 |
| F8 | PASS | `DT/family-representatives-0140` (family sign-in has no membership and can never become staff; cannot reach another client), `AT/family-access-0140`, `W/family-app.test.tsx` |
| F9 | BUILT | `AT/bulk-import`, `AT/accounts`, `AT/caregiver-signin-admin`, `DT/staff-management`. Missing: password and code reset exercised against real sign-in on TEST; S1, S2 |
| G1 | PARTIAL | `step1/G1-offices.sql` lists people and clients with no or several offices. Missing: the before and after gain/loss list; TEST run |
| G2 | BUILT | `DT/office-access-0171`, `AT/office-access`. Missing: S2, S3; release |
| G3 | BUILT | `DT/office-access-0171` ("who can grant"; nobody changes their own). Missing: S2 |
| G4 | BUILT | `AT/tenant-isolation-sweep` (caregiver sees own only), family suites above. Missing: C1, C5, S3 |
| G5 | PARTIAL | Lists, direct ids, reads and exports are enforced (`AT/office-access`, `DT/office-access-0171`). Still not office-filtered (`OFFICE-ACCESS-0171-COVERAGE.md`): caregiver cover alerts, staff list (partial), care-alert staff, on-call list, preview warnings |
| G6 | BUILT | Header selector integrated (`W/office-access.test.tsx`; server narrowing in `DT/office-access-0171`). Missing: compare on all screens |
| G7 | PARTIAL | One Agency and offices page. Missing: other printed pages and multi-client reports use the agency address; S4 |
| G8 | BUILT | `DT/office-access-0171` (caregiver eligibility untouched by access; separate grants). Missing: S2 |
| G9 | BUILT | `DT/office-access-0171` (view and edit separate; Scheduler read-only), `AT/office-access`, `AT/tenant-isolation-sweep`. Missing: web screens for reopened Manager actions; S2 |
| G13 | BUILT | `DT/office-access-0171` (audited; application cannot edit history); latest plus "See all" in `W/office-access.tsx`. Missing: S2 |
| H5 | PARTIAL | Owner and Manager only, who and when saved and shown (`DT/continuity`, `W/continuity.test.tsx`). Missing: the pack has no office filter, so an office-limited Manager is refused instead of getting their offices; S7 |
| H6 | NOT STARTED | No Action Needed line. Home still shows the "Outage readiness" notice, which the row says must not be a Dashboard banner |
| H7 | PASS | Unchanged: `STEP-1-REPORT.md` (H7). Not re-run |
| H8 | BUILT | Route and Setup menu entry present; `AT/business-document-attachments`. Missing: S1 |
| I1 | BUILT | `P` (authorized and worked totals and every existing row unchanged by 0170-0175); billing, rounding and hours suites pass. Missing: before and after samples on TEST |
| I2 | BUILT | `P` (every existing row in every table unchanged, on synthetic data). Missing: record counts and samples on TEST before and after the release. Sandata was not exercised |
| I3 | PASS | `AT/tenant-isolation-sweep` (every route, with all pending migrations, including files and the backup pack), `DT/continuity`, `DT/office-access-0171`, `DT/one-shift-exception-0173` |
| I4 | BUILT | `packages/auth` suites, `apps/web/src/pages/login-page.test.tsx`, `W/aws-login-route-es.test.tsx`, `AT/caregiver-signin-admin`. Missing: real invitation and recovery on TEST |
| I5 | PARTIAL | `AT/office-assignments` (one profile, two offices). Missing: a test of payroll hours adding up across two offices and two services; C5 |
| I6 | BUILT | See Runs. Missing: regenerate the release pin, then repeat at the release commit |
| I7 | NOT STARTED | Caregiver and staff lists load everything; no load test |
| I8 | BUILT | `P` (0170-0175 delete or change no existing row and drop no column). Missing: holds only once the release is done as planned |

Counts (41 rows): PASS 5 (D5, E6, F8, H7, I3), BUILT 24, PARTIAL 9, NOT STARTED 3, BLOCKED 0.
