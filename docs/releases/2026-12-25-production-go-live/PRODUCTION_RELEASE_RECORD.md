# Production release record — 2026-12-25

Environment naming (from `infra/aws/lib/config.ts`): `prd` = PRODUCTION (database `ogevia_prd`, instance `ogevia-prod-postgres`, stacks `Ogevia-prd-*`); `prod` = TEST (`demo.ogevia.com`). AWS account 300094796789, us-west-2.
Evidence labels: **VERIFIED** = read from output the Owner pasted from CloudShell or from CI/GitHub; **OWNER-REPORTED** = stated by the Owner, no itemised record; **UNKNOWN** = not checked.
The assistant has no AWS access; every production command was run by the Owner in CloudShell.

## 1. What went live
Owner authorization: "PROCEED TO PRODUCTION" and "FINAL OWNER DIRECTIVE — GO LIVE NOW" (2026-12-25): full production release of the Owner-accepted build including migrations 0161–0164.
Scope: Consolidated Service Delivery, Planned Usage, Concurrent Care approvals, operational overrides / continuity of care (tracker rows SD-1 … SD-9 and the override rows).

| Item | Result | Evidence |
|---|---|---|
| PR #164 squash-merged to `main` | `e84d439f11a0cac000b703f11c3a2c2ed8f76ec4` | VERIFIED (GitHub) |
| Pre-change snapshot | `ogevia-prd-golive-202612250317`, manual, available | VERIFIED (CloudShell output) |
| Migrations 0161–0164 | applied; ledger 163 rows, last 0164; 0164 verified (`OGEVIA_ALIGN_OWNER=functions`) | VERIFIED |
| Code step | passed, 386 routes | VERIFIED |
| Routes step (serviceDelivery) | +17 routes, 403 total; independent template count 403 | VERIFIED |
| Access step | `SERVICE_DELIVERY_ACCESS` changed from `owner` to `all`; routes unchanged at 403 | VERIFIED |
| Web | published from `92660dac` to the production CloudFront origin `https://d3l4psdkokkvnb.cloudfront.net` | VERIFIED (publish output). Custom domain: UNKNOWN |
| Anonymous access | 401 on every checked route (a printed "97" was a flaw in the assistant's verify command: `describe-stack-resources` caps at 100 resources; not a defect) | VERIFIED |
| Owner smoke list (Schedule, Action Needed, Authorizations load; utilization view; Care exceptions section; override and work-hour settings; caregiver sign-in with "Record care I delivered"; Sandata workflow unchanged) | passed | OWNER-REPORTED ("I signed in, the smoke list passed") |

Deployed-from note: the squash merge removed `fac4654b` from `main`, so the release pin check failed on `main`. The steps ran from `d315ec6f` (identical files to `main`) and branch `claude/golive-sd-fix` at `92660dac`. `git diff e84d439f 92660dac` shows only two release-tooling files (`infra/aws/scripts/production-r2-release.py`, `infra/aws/test/production-r2-release.test.ts`): no application, package, database or CDK-library change (VERIFIED). The tooling fix (accept the reviewed SNS subscription dependent of the Handler ARN in change-set checks) and a pin at `e84d439f` reached `main` later in #167.

Rollbacks available (not used): `rollback-web`, `rollback-sdaccess`, `rollback-servicedelivery`, `rollback-code`; database restore from the snapshot above.

## 2. One-time scheduling reset — SoCal Care Services only
Owner request 2026-12-25: SoCal Care Services used paper scheduling and Sandata for real operations; existing Ogevia schedules were obsolete. Start with a clean calendar.
Approval reference `OWNER-GO-PRD-SCHED-RESET-2026-12-25`; backup `ogevia-prd-schedreset-202612252109` (manual, available, 6 minutes old at run); `SCHED_RESET.sql` sha256 `c18f5dc5ec76f63bc8edf2966ba947483515ae0255ee9febe598890d44027d26`; ran as one transaction and printed `COMMITTED` (VERIFIED, Owner-pasted output). Run from `afd20fdd` (`main`).

| | Before | After |
|---|---|---|
| Shifts | 84 | 14 |
| …with a genuine dependency (visit, care report, reconciliation) | 10 | 10 (kept) |
| Recurring series (active) | 4 (4) | 4 (0): all ended |
| Held authorization reservations | 75 (23,340 min) | 3 (450 min) |
| Shift issue states (action list) | 42 | 7 |
| Clients / caregivers / current authorizations | 12 / 18 / 12 | 12 / 18 / 12 |
| Service visits / minutes worked / billing approvals | 7 / 2,110 / 1 | 7 / 2,110 / 1 |
| Audit events | 666 | 666 |

Result: 70 shifts deleted; 4 shifts cancelled and kept because append-only history guards refused the delete (1 notification history, 3 missed-visit exception history); no guard disabled. All 4 series ended (3 own kept shifts; the fourth hit a permission limit on `missing_visit_reason_labels`). 0 active series and 0 orphaned reservations after. Amendment-impact and override-decision records naming a shift: 0.
Read-only listing afterwards (VERIFIED): the 14 remaining shifts are dated 5–19 December 2026 (the visible rows); **0 future active shifts**. Owner confirmed: "January calendar is empty" (OWNER-REPORTED).
Care requests tied to a shift: 0 at the time, so no parent request was affected.

## 3. Tooling and tests merged to `main` after go-live
#167 `94b0daf5` (release tooling + reset tooling), #168 `afd20fdd` (reset deletes per shift; history-guarded shifts cancelled), #169 `782fb3b7` (read-only `list` mode), #170 `5874f0aa` (0161 DB tests no longer depend on the time of day; 19/19 pass with the clock pinned at seven times). No application code, migration or deployment in #167–#170 (VERIFIED from the diffs).

## 4. Open items (not done)
- 55:57 reconciliation: source UNKNOWN; needs one read-only query on the TEST database.
- Custom domain for the production CloudFront URL: UNKNOWN.
- Ten other DB test files use `current_date`; not examined for the evening failure.
- The 14 remaining shifts hold real visit records and history; deleting them would need a separate Owner decision.
