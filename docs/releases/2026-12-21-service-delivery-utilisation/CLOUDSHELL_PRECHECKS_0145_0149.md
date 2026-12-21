# CloudShell: TEST ledger and snapshot checks before 0145–0149

Nothing here applies a migration, changes a security group, or touches production. Account 300094796789, region us-west-2, TEST instance `ogevia-postgres`, database `ogevia_sv_test`.
Access uses the existing reviewed helper `TEST_DB_SESSION.sh` (SSM port-forward through the admin host; the master credential stays in the shell's memory). **No security-group rule is opened** (unlike the old `ledger-recheck.sh` window).

## Run order
**Prerequisite:** PR #155 is merged and its functionality is deployed to TEST (owner condition 1). I cannot show that from here; Step 1 only proves the database side.

### Step 1 — ledger and prerequisites (READ-ONLY)
```bash
git clone -q https://github.com/socalcaresservices/CarelikGlobal.git ogevia-rel && cd ogevia-rel && git checkout -q PASTE_PR155_MERGE_COMMIT && cd ..
git clone -q --branch claude/service-delivery-utilisation https://github.com/socalcaresservices/CarelikGlobal.git ogevia-tool
bash ogevia-tool/docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/PRECHECK_0145_0149.sh ogevia-rel
```
Expect `PRECHECK OK: <n> checks, 0 failing. Nothing was changed.` The script computes the expected checksums from the 0139–0144 files **of the merge commit you give it** (not from a stored list), so it stays correct if PR #155's two open review items change 0142 or 0143 before merge.
It checks (all read-only, inside one rolled-back read-only transaction): database name is `ogevia_sv_test`; ledger rows 0139–0144 exist with those checksums; every migration file 0103–0144 in the release is in the ledger and the ledger has no extra row in that range; no duplicate versions; versions 0102/0124/0126/0133 recorded; the functions, tables and columns that 0145–0149 replace or extend are present with the expected signatures; **nothing from 0145–0149 exists yet**; and shows row counts of `visit_punches` and open shifts (no names, no PHI).
Any `FAIL` or `STOP`: paste the output and stop. Do not fix by hand.

### Step 2 — snapshot (one write call, only inside the approved apply window)
```bash
bash ogevia-tool/docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_SNAPSHOT.sh create
bash ogevia-tool/docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_SNAPSHOT.sh verify ogevia-test-pre-0145-YYYYMMDDHHMM
```
`create` makes `ogevia-test-pre-0145-<time>` of `ogevia-postgres` (costs storage until deleted), waits, then verifies. `verify` alone is read-only. It refuses a snapshot that is not available, not manual, not encrypted, not from `ogevia-postgres` (never `ogevia-prod-postgres`), or older than 24 hours.

## What I tested (and what not)
- VERIFIED locally: the SQL and runner syntax; the SQL against a PostgreSQL 18.7 database renamed `ogevia_sv_test`, built from this branch's migrations to 0138 plus the real 0139–0144 files from PR #155's head (`83b855d7`) with their real SHA-256: **all 48 checks pass**. After applying 0145–0149 to that copy, the 16 "absent" and replaced-function checks correctly fail. 0145–0149 also applied cleanly in order through plain `psql` on that copy.
- NOT tested: the real TEST ledger, `TEST_DB_SESSION.sh` against AWS, the snapshot script against RDS. The simulated ledger had 143 rows (0108 has no migration file); the real TEST ledger may differ and the check will say so.
- The apply tool `TEST_PENDING_LEDGER.sh` only knows 0113–0144. Applying 0145–0149 with the ledger row needs it (and `VERIFY_PENDING.sql`) extended for these five. That change belongs on top of PR #155 once it is merged (editing it now would conflict); I will prepare it then.
