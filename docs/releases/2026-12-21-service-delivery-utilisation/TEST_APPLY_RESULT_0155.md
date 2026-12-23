# AWS TEST: migration 0155 applied (2026-12-23, owner-run in CloudShell)

Database `ogevia_sv_test`. Tooling and migration file from commit `1cbeae687fdef52ce3ade2c67f9288057020c728` (the approved commit; the operator's check printed it before the probe). Authorised by the owner on 2026-12-23: TEST only.

| Item | Result (from the owner's pasted CloudShell output) |
|---|---|
| Probe | ledger 153 rows, latest 0154; 0155 absent; no prerequisites missing; object check absent: 2 checks, 0 failing |
| Snapshot | `ogevia-test-pre-0155-202612230156` (available, of `ogevia-postgres`, 4 min old at apply) |
| Apply | one transaction: DROP FUNCTION, CREATE FUNCTION, REVOKE, GRANT, CREATE FUNCTION, ledger INSERT 0 1; `APPLIED 0155` |
| Verify | ledger 154 rows, latest 0155; checksum of the checked-out file matches; object check present: 2 checks, 0 failing; `VERIFIED 0155` |

Not done: web/API deploy from this commit (the new Chain columns and the rounding reason field appear only after it), the read-only trace after apply (section D), any rounding policy (payer rule UNKNOWN), production. Until the new web build is deployed, approving a rounding adjustment from the old screen is refused for lack of a reason (no policy exists on TEST, so nothing is pending).
Rollback: `TEST_PENDING_LEDGER.sh rollback 0155` (logic only) or restore the snapshot above.
