# AWS TEST apply: condition check and recovery procedure (0145–0149)

Status: **NOT APPLIED. STOPPED at the first conditions this session cannot verify.** Production untouched. No infrastructure or access changed.

## Owner conditions
| # | Condition | State |
|---|---|---|
| 1 | PR #155 functionality deployed and verified in TEST | **BLOCKED / UNKNOWN.** This session has no AWS access (no AWS CLI, no TEST endpoint). PR #155 is frozen and unmerged. |
| 2 | 0139–0144 in the TEST ledger with expected checksums | **BLOCKED.** Needs a read-only ledger query in TEST (CloudShell, as in the earlier G9 windows). |
| 3 | No unresolved dependencies or version conflicts | **PARTIAL.** Migrations 0145–0149 assume 0139–0144 and numbering is contiguous on this branch; the full DB suite applies all pending files in order on PostgreSQL 18.7. Real TEST ledger not compared. |
| 4 | Committed, pushed, reviewed in the correct branch | **Committed locally only.** Not pushed (repo rule: push needs explicit approval) and not reviewed. Awaiting a clear "push `claude/service-delivery-utilisation`" and a reviewer. |
| 5 | Automated tests on the exact release commit | **VERIFIED on `90234e0`**: full DB suite on PostgreSQL 18.7, 160 files, 1651 tests, 0 failed. Re-run if any further commit is made. |
| 6 | Fresh, verified TEST snapshot | **BLOCKED.** Needs AWS access; to be taken and verified by the owner or in a CloudShell window. |
| 7 | App and API compatible with the new functions | **VERIFIED in code and tests.** Only one API call touches a replaced function with a changed shape: `/v1/checkin` (8-arg `client_qr_checkin`, updated), `/v1/label-punch`, `/v1/visit-punch` (`record_punch`, signature kept), `/v1/clients/assigned` (`select a.*`, extra column only), `list_missing_scheduled_visits` (same signature). The web build and tests pass. A released sv-api that predates this branch still works against the new database for every route except the old 4-argument QR check-in, so **the API and web must be released together with 0148**. A web-only package is not enough. |
| 8 | Recovery procedure | Below. |
| 9 | Target is TEST, not production | **Must be confirmed by the apply operator** (database name and endpoint) before running. |

If any of 1, 2, 4, 6 or 9 cannot be shown, the apply does not run.

## Recovery procedure
Roll back newest first, only on TEST, and only after taking a fresh snapshot.
1. **0149** (read function shape): always safe. `rollback/0149_assigned_clients_next_shift.down.sql`.
2. **0148**: refuses while any punch has a `channel` (every punch made after release). Options: (a) restore the pre-apply snapshot (loses TEST data created since); (b) export `visit_punches` (id, channel) to a file, set `channel = null` in a reviewed one-off, run the rollback, and re-apply after the fix. Rolling back also restores method-based eligibility and the 4-argument QR check-in, so the previous API build must be redeployed first or at the same time.
3. **0147**: refuses while utilisation settings or planned targets exist (agency-entered configuration). Export both tables, then delete rows, roll back, re-apply and re-import after the fix.
4. **0146**: refuses while `visit_time_change_notes` exist (append-only history). Export the table, then remove rows with the owner's decision (it is an audit-style record), roll back, re-import.
5. **0145**: no restriction.
Never roll back by hand-editing the ledger. Record the snapshot id, the exported files and the commit hash in the release notes. If a rollback is refused, stop and use the snapshot.

## What the operator runs once 1, 2, 4, 6 and 9 are shown
Snapshot → confirm ledger 0139–0144 → apply 0145→0149 in order → pending-migration verification → deploy API and web from the same commit → smoke checks (assigned clients, a manual punch preview, utilisation read) → owner acceptance on a phone.
