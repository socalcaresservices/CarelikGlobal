# Live-layer database run: known failures (2026-12-29)

`OGEVIA_TEST_WITH_LIVE=1 pnpm --filter @carelik/infra-aws test:db`: 40 failed, 1,974 passed (2,014).
The same files run with migrations 0170-0177 removed (0169, as TEST) fail with the same 40 test names: none is new, none is fixed.
So no regression from the January migrations. The older tests assume the ledger without the 0089-0102 layer. No test was changed.

- db/test/availability-rollback.db.test.ts > rollback 0039 keeps data > keeps today's approved hours as plain rows, archives requests and exceptions, and the migration can be re-applied
- db/test/integration-staff-readiness.db.test.ts > staff management (0086, 0087) and caregiver readiness (0088) on one database > the ledger holds all 88 migrations, in order, with the staff and readiness objects present
- db/test/isolated-ux-migrate.db.test.ts > uses the existing runner to apply UX files once with original checksums; a rerun is harmless and drift fails
- db/test/nfc-qr-visit-0124-baseline.db.test.ts > 0124 on the production baseline > the shift-aware start is absent here; one matching visit still clocks in, and a choice the baseline start cannot honour is refused with nothing clocked
- db/test/readiness-restore.db.test.ts > two rollbacks seconds apart: the first holds a service approval, the second holds none > a broken dependency fails the whole restore and leaves nothing half-restored
- db/test/readiness-restore.db.test.ts > two rollbacks seconds apart: the first holds a service approval, the second holds none > a database that never recorded a rollback attempt refuses (archives from a hand-run down script are not restorable by this script)
- db/test/readiness-restore.db.test.ts > two rollbacks seconds apart: the first holds a service approval, the second holds none > a rerun changes nothing; a restored record that was changed is never overwritten; the older attempt is still refused
- db/test/readiness-restore.db.test.ts > two rollbacks seconds apart: the first holds a service approval, the second holds none > a slot that held no records in the attempt must still be empty: a new approval is never mixed in, and nothing around it is restored
- db/test/readiness-restore.db.test.ts > two rollbacks seconds apart: the first holds a service approval, the second holds none > attempt 1 is recorded with a unique id and a complete manifest (zero-record slots included); the release is re-applied clean
- db/test/readiness-restore.db.test.ts > two rollbacks seconds apart: the first holds a service approval, the second holds none > attempt 2 (seconds later, same 10-minute window) holds NO service approval: its manifest records that slot with zero rows
- db/test/readiness-restore.db.test.ts > two rollbacks seconds apart: the first holds a service approval, the second holds none > refuses: no/invalid/unknown attempt, an older attempt, an incomplete manifest, a missing, changed or mixed-across-attempts archive; nothing is restored
- db/test/readiness-restore.db.test.ts > two rollbacks seconds apart: the first holds a service approval, the second holds none > restoring attempt 2 NEVER restores attempt 1's approval, though attempt 1 is only seconds older; enforcement stays off
- db/test/readiness-restore.db.test.ts > two rollbacks seconds apart: the first holds a service approval, the second holds none > the listing shows both attempts, newest first, with their archived and zero-record slots
- db/test/readiness-restore.db.test.ts > two rollbacks seconds apart: the first holds a service approval, the second holds none > the rollback runner refuses a target below 0039 and a target that is not applied
- db/test/readiness-review.db.test.ts > ZIP read permissions > returns current values only for authorised staff in the correct agency
- db/test/readiness-rollback.db.test.ts > readiness release rollback keeps data > archives approvals, rules, settings, overrides, experience and flags; the old functions work again; re-apply succeeds
- db/test/rollback-keeps-records.db.test.ts > rollbacks keep records > 0025 refuses while an invitation or a planned assignment exists; nothing changes
- db/test/rollback-keeps-records.db.test.ts > rollbacks keep records > 0026 refuses while a staff-scheduled shift exists; nothing changes
- db/test/rollback-keeps-records.db.test.ts > rollbacks keep records > 0029, 0028 and 0027 roll back cleanly when no rounding policy, outage record or continuity pack exists
- db/test/rollback-range.db.test.ts > the down scripts on populated (synthetic) data > 0050 (SAFE AUTOMATED) refuses while an agency visit rule exists
- db/test/rollback-range.db.test.ts > the down scripts on populated (synthetic) data > 0053 (SAFE AUTOMATED) refuses while an hour limit exists; the run stops cleanly there and can be repeated after the row is removed
- db/test/rollback-range.db.test.ts > the down scripts on populated (synthetic) data > 0054 (SAFE AUTOMATED) refuses while a caregiver is in a new stage
- db/test/rollback-range.db.test.ts > the down scripts on populated (synthetic) data > 0069 (BACKUP REQUIRED) does NOT refuse: it drops the export ledger together with its rows and keeps no copy
- db/test/rollback-range.db.test.ts > the range rollback runner > a second migrate after the rollback reproduces the 0088 schema (checksums and ledger agree)
- db/test/rollback-range.db.test.ts > the range rollback runner > accepts the correct set hash and reports it
- db/test/rollback-range.db.test.ts > the range rollback runner > refuses a target below 0047, an unapplied target, a malformed or wrong set hash, and a gap in the ledger, changing nothing
- db/test/rollback-range.db.test.ts > the range rollback runner > rolls 0088 down to 0047 and the schema equals a database that was only ever migrated to 0046 (functions, constraints, triggers, policies, privileges, table row counts)
- db/test/rollback-range.db.test.ts > the range rollback runner > rolls back only part of the range and leaves the ledger consistent
- db/test/rollback.db.test.ts > ROLLBACK scripts > round-trips an EMPTY database: down to zero, then up from zero again
- db/test/schema.db.test.ts > SCHEMA: migration chain > detects drift when an applied migration's checksum changes
- db/test/schema.db.test.ts > SCHEMA: migration chain > has every required table
- db/test/schema.db.test.ts > SCHEMA: migration chain > is idempotent: a second run applies nothing
- db/test/schema.db.test.ts > SCHEMA: migration chain > migrates a clean empty database to the full target from zero, in order
- db/test/upgrade-0046-to-0048.db.test.ts > upgrade from 0046 to 0048 on a populated database > changes no existing row; adds one permission and its owner grant; legacy overrides stay readable; the runner applies exactly 0047 and 0048
- db/test/upgrade-0049-to-0052.db.test.ts > upgrade from 0049 to 0052 on a populated database > changes no existing row; old visits stay readable with correct reasons; authorization position does not move; the runner applies exactly 0050, 0051, 0052, 0053, 0054, 0055 and 0056
- db/test/upgrade-0052-to-final.db.test.ts > 0052 -> final and back, on a populated database > has a rollback for every later migration, applies them all without changing a stored row, reads the old data through the new functions, rolls back keeping the data and applies again
- db/test/upgrade-0059-to-0064.db.test.ts > 0059 -> 0085 and back, on a populated database > applies 0060-0085 without changing a stored row, reads the old data through the new functions, and rolls back in reverse order keeping the data
- db/test/ux-ledger.db.test.ts > records checksums atomically, refuses reapply, and removes only rolled-back ledger rows
- db/test/ux-ledger.db.test.ts > the operator rollback handles a release stopped after only two files applied
- db/test/verification.db.test.ts > VERIFICATION scripts (read-only, as ogevia_readonly) > 01_schema_version.sql passes every check in a READ ONLY transaction
