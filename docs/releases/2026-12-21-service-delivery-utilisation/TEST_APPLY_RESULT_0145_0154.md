# AWS TEST: migrations 0145–0154 applied (2026-12-22, owner-run in CloudShell)

Database `ogevia_sv_test` (instance `ogevia-postgres`). Release tooling from `a45f86e3`; application code `42a9d72a` (approved integrated pin). Authorised by the owner on 2026-12-22 (apply window: snapshot and migrations only).

| Item | Result (from the owner's pasted CloudShell output) |
|---|---|
| Ledger before | 143 rows, latest 0144, nothing at 0145 or above |
| Snapshot used | `ogevia-test-pre-0145-202612221705` (available, manual, encrypted, from `ogevia-postgres`, 12 min old at start). Two older snapshots (`…221611`, `…221702`) from earlier attempts also exist; deleting them is a separate owner decision |
| 0145–0153 | each probed, applied with its ledger row in one transaction, and `VERIFIED` (object checks 0 failing) |
| 0154 | applied; the session dropped before the apply output finished. Ledger then showed 153 rows, latest 0154, and the `allows_concurrent_care` column present; `verify 0154` printed `VERIFIED` (2 checks, 0 failing) |
| Ledger after | 153 rows, latest 0154; 10 rows for 0145–0154 |
| Concurrent care | `RSP`: `allows_concurrent_care` = false. 0 audit rows from migration 0154: the three historical overlaps did not turn it On |

NOT done and NOT authorised yet: merging PR #158 and the PRs under it, deploying the web and API to TEST, enabling release switches, any production change, deleting snapshots, touching the three historical `scheduled` TEST shifts.
Rollback if needed: `TEST_PENDING_LEDGER.sh rollback <n>` newest first (with `OGEVIA_DEPLOY_APPROVAL`), or restore the snapshot above.
