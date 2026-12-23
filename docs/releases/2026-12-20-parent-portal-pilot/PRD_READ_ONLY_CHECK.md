# Production read-only check for the Parent Portal pilot (PREPARED, NOT RUN, NOT APPROVED)

**Purpose:** settle P0-3 of `GO_LIVE_ASSESSMENT.md`: which migrations production has today, and whether 0135 is next in strict order. **It reads the migration ledger only** (version, name, checksum prefix). No client, caregiver or family data is read; no database row is changed.

## What this touches (read this before approving)
Both scripts open a **temporary production access window**: the application security group is attached to the admin host `i-0ce8db2d7e5839dd5`, a tunnel opens to `ogevia-prod-postgres`, the read runs in a `begin read only` transaction, and an exit handler restores the admin host to its one group (`ADMIN HOST RESTORED`). So although the database is only read, **a production security-group attachment changes for a few minutes.** The repository rule (`CLAUDE.md`) requires explicit owner approval for security-group changes. The earlier approval (2026-12-01, "read the ledger") named that date; this check needs a **fresh approval from the owner**.

If the exit handler fails it prints `RESTORE FAILED` and the one command to run:
`aws ec2 modify-instance-attribute --instance-id i-0ce8db2d7e5839dd5 --groups sg-00e01e2ca80442c1f`

## Approval wanted (owner)
> "I approve one read-only production access window on 2026-12-20 to read the migration ledger of `ogevia_prd` and to run the read-only probe of migration 0135. No other production action."

Nothing below runs without that sentence (or an equivalent) from the owner.

## Steps (AWS CloudShell, production account 300094796789, region us-west-2)

**1. Checkout (CloudShell disk is small, use /tmp):**
```bash
cd /tmp && rm -rf /tmp/cg && git clone -q https://github.com/socalcaresservices/CarelikGlobal.git /tmp/cg && cd /tmp/cg && git fetch -q origin claude/inspiring-pascal-m27iyc && git checkout -q 2fa13536de97f5022dcefaade8a9662d87f3fd98 && git rev-parse HEAD && export TC=docs/releases/2026-11-20-test-plan/toolchain && echo ready
```
Expect: `2fa13536de97f5022dcefaade8a9662d87f3fd98` then `ready`. Stop if the SHA differs. (This is a draft-branch checkout used only to read; it is not a release commit.)

**2. Ledger read** (type `READ-PRODUCTION-LEDGER` when asked):
```bash
bash $TC/PRD_LEDGER_READ.sh
```
Expect: a list of `version | name | checksum prefix`, then `N rows, newest version 0nnn`, then `ADMIN HOST RESTORED`.

**3. Probe of 0135** (type `PRODUCTION-READ-0135` when asked; still read-only):
```bash
bash $TC/PRD_PENDING_LEDGER.sh probe 0135
```
Expect, in this order: `prerequisites missing: none`, `lower migrations missing: none`, `newer applied: 0`, `0135 rows: 0`, `VERIFY_PENDING 0135 (absent): ... 0 failing`, `PROBE OK: 0135 can be applied next. Nothing was changed.`, `ADMIN HOST RESTORED`.

Paste both outputs back. Do not paste anything else (no passwords or tokens; none are printed).

## How I will read the result
| Output | Meaning | Next |
|---|---|---|
| Newest version `0134`, probe OK | Production is where the 2026-12-05 plan assumed | P0-3 closed; the database step can follow the 0135 to 0144 sequence, after the other gates |
| Newest version below `0134` | Earlier release steps are missing | STOP; the pilot needs a larger release; report to owner |
| Newest version `0135` or higher | Some Parent Portal migrations are already applied (UNKNOWN history) | STOP; compare checksums with this checkout before anything else |
| `lower migrations missing: 0nnn` or `newer applied` not 0 | Ledger has a gap or is ahead | STOP; report |
| `RESTORE FAILED` | Admin host groups not restored | Run the restore command above first, then report |
| Any other `STOP:` line | A guard refused (wrong account, RDS differs, groups differ) | Report the line; do not retry blindly |

## What this does NOT do
No migration is applied. No snapshot is taken (that comes only with an apply). No code, web or switch change. No family account is touched. TEST is untouched.
