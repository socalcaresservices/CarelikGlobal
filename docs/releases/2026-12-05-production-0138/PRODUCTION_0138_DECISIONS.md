# Production: care request Approve / Reject (migration 0138 and the `careDecisions` route)

Status 2026-12-05: **PREPARED. NOT RUN in Production.** TEST has had 0138 and the route since 2026-12-05 (verified at database level; screen acceptance owner-reported). Production is at ledger 0137, commit `3ee1b17d` web, API code same as TEST.

## What is in it (three parts, one release)
1. **Migration 0138 (database).** Additive. Adds four columns to `care_requests` (`decision` approved/rejected, `decided_at`, `decided_by`, `decision_reason` 3 to 300 characters) and one table check (a rejection must have a reason). Adds one function, `ogevia_api.decide_care_request`, which checks permission, locks the row, checks the status, writes a request event, an audit event and a family notification row. Drops and recreates three read functions so they also return the decision: `public_list_care_requests`, `public_get_care_request` (the reason is returned only for a rejected request), `list_care_requests`. Grants stay with `ogevia_app` only. No existing row changes; no data is deleted. Existing requests have decision = null.
2. **One API route (switch `careDecisions`):** `POST /v1/care-requests/{requestId}/decision`, staff sign-in required. The Handler code that serves it is ALREADY in Production (the Production Handler hash equals TEST's). Only the route is missing, so the step adds exactly one API Gateway route and changes nothing else (reviewed change set must be exactly one added route).
3. **Web: nothing to publish.** The Production web already contains the buttons, shown only when the request list carries the 0138 `decision` key. After 0138 is applied the buttons appear by themselves.

## What it does for users
Owner, Administrator, Manager and Scheduler see **Approve** and **Reject** on New requests and on "Caregiver available, needs assignment". Approve = the agency accepts and will work on coverage; it assigns nobody and reserves no authorized time. Reject needs a reason, closes the request, and the family page shows "Not approved" with that reason as written. A request already offered or assigned shows neither button.

## Order matters
1. 0138 (database), then immediately 2. the route. Between them the buttons are visible but pressing one answers a plain "not available in this environment yet" (nothing breaks, nothing is saved). Do the two back to back.

## Steps (each typed; every gate runs before the typed word; a STOP changes nothing)
Setup is the same tab as the earlier Production work (`TC`, `REPO`, `OGEVIA_RELEASE_COMMIT=3ee1b17dbcf6adddb2306cb15cdc44601ec03559`, `OGEVIA_DEPLOY_APPROVAL`, Node and web dependencies). The route step synthesizes the CDK app, so it needs the dependencies in `REPO`.
1. Snapshot (manual, under 24 hours): `aws rds create-db-snapshot --db-instance-identifier ogevia-prod-postgres --db-snapshot-identifier ogevia-prd-dec-<yyyymmddhhmm>`; wait; `export OGEVIA_PRD_SNAPSHOT=<id>`.
2. `bash $TC/PRD_PENDING_LEDGER.sh probe 0138` (expect prerequisites none, lower missing none, newer applied 0, 0138 rows 0, 0 failing, ADMIN HOST RESTORED).
3. `bash $TC/PRD_PENDING_LEDGER.sh apply 0138`, type `PRODUCTION-APPLY-0138`; then `verify 0138` (expect 6 checks, 0 failing).
4. Route: `export WORK=/tmp/prdwork/decisions OGEVIA_EXPECT_ROUTES=357 OGEVIA_LEDGER_ATTESTED=0138` then `bash infra/aws/scripts/production-r2-release.sh decisions`. Expect `PASS: the switch adds exactly one API route`, then type `ENABLE-PRODUCTION-CARE-DECISIONS`; it ends `PRODUCTION careDecisions ON: 358 routes`, and an unsigned POST to the route answers 401.
5. Save the rollback folder and `decisions-before.tgz` off `/tmp` at once; record path and sha256.

## Smoke test (10 minutes, one synthetic request)
(a) A New request shows Approve and Reject; Approve it: reads "Approved, finding coverage"; family page shows Approved. (b) Reject another with a reason: closes; family page shows "Not approved" and the reason; no Cancel button. (c) An offered request shows neither button. Use test data only; no real family's request.

## Risks and rollback
- **Rejecting a real family's request is visible to them immediately.** Staff should be told before the buttons appear.
- 0138 drops and recreates three read functions (a few milliseconds each, inside one transaction with the ledger row). A failure rolls the whole migration back.
- Rollback order: `production-r2-release.sh rollback-decisions` (typed `ROLLBACK-PRODUCTION-CARE-DECISIONS`), then `PRD_PENDING_LEDGER.sh rollback 0138` (typed `PRODUCTION-ROLLBACK-0138`; restores the 0135 functions and DROPS the decision columns, so decisions recorded since are lost; the audit trail keeps them). The snapshot is the restore point.
- The `decisions` step has been tested only on synthetic templates and on the TEST publish path; it has never run against Production.
