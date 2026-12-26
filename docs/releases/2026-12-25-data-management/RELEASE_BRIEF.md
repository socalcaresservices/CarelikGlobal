# Release brief: exceptions, caregiver employment, data management (0165-0167)

Status: IMPLEMENTED and tested locally. NOT deployed. No migration applied anywhere.

Scope: migrations 0165, 0166, 0167 (additive); 12 new routes (3 employment, 8 data management, 1 bulk-resolve under homeLabels); web screens; the scheduled sweep applies due employment changes. No new permission keys, no recurring cost.

Order: TEST first, owner acceptance, then production with the same tools (`PRD_PENDING_LEDGER.sh`, one migration per run, snapshot first).

TEST: run `TEST_DEPLOY_DATA_MANAGEMENT.sh` in CloudShell (needs OGEVIA_TEST_SNAPSHOT and OGEVIA_DEPLOY_APPROVAL).

Rollback: each migration has a down script; code and web roll back with `TEST_R2_N8_SWITCH.sh rollback-web` then `rollback-api`. Archived shifts and voided authorizations are restorable from Records history, so the data change itself is reversible.

Acceptance on TEST: resolve an exception and reload (stays resolved); bulk-resolve; set a caregiver Terminated with a last day and see future shifts go to call-out; reactivate; cancel, archive and restore a shift; void and restore an unused authorization; close and reactivate a client; open Records history.

Not verified: any deployed behaviour. 55:57 reconciliation, custom domain and PR #172 are separate.

## CloudShell storage (rollback references)
CloudShell home is about 1 GB; the rollback copies of the live web files fill it. `docs/releases/rollback-archive/ROLLBACK_ARCHIVE.sh` keeps compressed, verified copies in one private, versioned, encrypted S3 bucket. Modes: status (read-only), setup (needs approval), archive, archive-all, reclaim (the only mode that deletes, with a typed confirmation and a fresh verification). The deploy script now stops early below 400 MB free. Tested against a stand-in only; never run against AWS.
