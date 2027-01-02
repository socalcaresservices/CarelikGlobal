# Production restore test of `ogevia_prd`: PASS (2027-01-02 UTC)

Run by the Owner in AWS CloudShell with `infra/aws/slice/prd-restore-test.sh` (download address given pinned to commit `aa23acfd`). The result below is the block the Owner pasted into the session; Claude did not observe AWS directly. The full log is in the Owner's CloudShell: `~/ogevia-phase7/prd-restore-test-20270102T030059Z.log`.

```
Ogevia ogevia_prd restore test, 20270102T030059Z
source: ogevia-prod-postgres (database ogevia_prd); temporary copy: ogevia-restore-drill-202701020301; mode: run
approval reference: owner-restore-2027-01
PASS  source instance: ogevia-prod-postgres available, encrypted, private, deletion protection on, backups 7 days, latest restorable 2027-01-02T02:55:38+00:00
PASS  source ogevia_prd: exists, 186 migrations, latest 0188, last applied 79521s ago
PASS  temporary copy: ogevia-restore-drill-202701020301 available, private, encrypted with the source KMS key
PASS  time to restore: 5 min 12 s (RDS events; observed by this script: 20 min 10 s)
PASS  restore point: 2027-01-02 02:55:38 UTC
PASS  restored database: ogevia_prd is present on the restored copy
PASS  migration ledger: 186 migrations, latest 0188: versions and checksums identical to the source
PASS  counts to the restore point: identical: tables=179 routines=1026 organizations=2 clients=15 caregivers=21 authorizations=16 shifts=32 visits=7 corrections=1 audit_events=844
PASS  production access model: restored and source both ok (PUBLIC cannot connect; ogevia_prd_app unprivileged)
PASS  application login: ogevia_prd_app connects to the restored ogevia_prd with the production secret
PASS  cleanup: temporary copy gone, no retained backups, admin host groups original, ogevia-prod-postgres untouched
cleanup: complete
RESULT: PASS - gate A3 satisfied for restore point 2027-01-02 02:55:38 UTC
```

## Reading the numbers

- Plan on about 20 minutes until a restored copy is usable (the script's own observation), not the 5 minutes in the RDS events.
- The restore point was about 5 minutes before the run started.

## Not covered

Restoring signatures and documents (S3), restoring sign-in accounts (Cognito), and pointing the API at a restored database. This satisfies the Owner's 2026-10-08 restore-test condition only; other conditions before real client data are tracked separately.
