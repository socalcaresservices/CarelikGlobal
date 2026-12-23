# G9 — Production read-only dry-run of migration 0139 (PREPARED, NOT RUN, NOT APPROVED)

**Purpose:** prove, before release night, that production's database is ready for the Parent Portal migrations in strict order: `probe 0139` must return `PROBE OK`. Nothing is applied.
**Why now:** the 0139–0144 tooling has only ever been tested against TEST. This is its first read against production.

## What this touches (read before approving)
Same mechanism as the two earlier approved windows. `PRD_LEDGER_READ.sh` and `PRD_PENDING_LEDGER.sh probe` **temporarily attach the application security group (`sg-064ffce3bcbe8eb3b`) to the admin host `i-0ce8db2d7e5839dd5`**, open a tunnel to `ogevia-prod-postgres`, run in a `begin read only` transaction, and restore the host to its single admin group (`ADMIN HOST RESTORED`). So although the database is only read, **a production security-group attachment changes for a few minutes** (twice: once per script). `CLAUDE.md` requires explicit owner approval for that, and the earlier approvals named their own date and scope, so this needs a **fresh approval**.

Reads: ledger rows (version, name, checksum prefix) and object-existence checks from `VERIFY_PENDING.sql` for 0139. **No client, caregiver or family data is read. No row, table, function or setting is changed. No snapshot, no migration, no code, no switch.**
If the exit handler fails it prints `RESTORE FAILED` plus the one restore command:
`aws ec2 modify-instance-attribute --instance-id i-0ce8db2d7e5839dd5 --groups sg-00e01e2ca80442c1f`

## Approval wanted (owner)
> "I approve one read-only production access window on 2026-12-20 to read the migration ledger of `ogevia_prd` and to run the read-only probe of migration 0139. No other production action."

Date: if the window is another day, the sentence must name that day. Nothing below runs without it.

## Steps (AWS CloudShell, account 300094796789, us-west-2)

**1. Checkout** (fresh folder; this commit is the one the earlier approved window used, and the ledger tooling has not changed since):
```bash
git clone -q https://github.com/socalcaresservices/CarelikGlobal.git ogevia-g9 && cd ogevia-g9 && git fetch -q origin claude/inspiring-pascal-m27iyc && git checkout -q 2fa13536de97f5022dcefaade8a9662d87f3fd98 && git rev-parse HEAD && export TC=docs/releases/2026-11-20-test-plan/toolchain && echo ready
```
Expect `2fa13536de97f5022dcefaade8a9662d87f3fd98` then `ready`. Stop if the SHA differs. If CloudShell is out of space, use a new CloudShell session; do not delete anything in production.

**2. Ledger read** (type `READ-PRODUCTION-LEDGER` when asked):
```bash
bash $TC/PRD_LEDGER_READ.sh
```
Expect: `137 rows, newest version 0138`, checksums for 0135–0138 `0adbee2e9ca6`, `23da73e197b5`, `f0dccd1fda2f`, `79e99b20f273`, then `ADMIN HOST RESTORED`.

**3. Probe of 0139** (type `PRODUCTION-READ-0139` when asked; read-only):
```bash
bash $TC/PRD_PENDING_LEDGER.sh probe 0139
```
Expect, in order: `prerequisites missing: none` (0135, 0136, 0138 recorded), `lower migrations missing: none`, `newer applied: 0`, `0139 rows: 0`, `VERIFY_PENDING 0139 (absent): ... 0 failing`, `PROBE OK: 0139 can be applied next. Nothing was changed.`, `ADMIN HOST RESTORED`.

Paste both outputs. Nothing else (no passwords or tokens are printed).

## How I will read the result
| Output | Meaning | Next |
|---|---|---|
| Step 2 as expected and `PROBE OK` | 0139 can be the first migration on release night | **G9 closes** |
| Rows differ from 137/0138, or checksums differ | Production changed since 2026-12-20 read 1 | STOP; compare with repo before anything else |
| `prerequisites not recorded` / `lower migrations not applied` | order guard refused | STOP; report |
| `0139 is already recorded` / `objects already exist` | someone applied or partly created it | STOP; do not apply anything; report |
| `RESTORE FAILED` | admin host groups not restored | run the restore command above first, then report |
| Any other `STOP:` line | a guard refused (wrong account, RDS differs, groups differ) | report the line; do not retry blindly |

## Not covered
0140–0144 are not probed (each depends on the previous being applied; their order checks run on release night, one per run). This does not authorise the apply, the snapshot, the code step or the switches: those stay behind G1–G10 and the typed confirmations in the runbook.
