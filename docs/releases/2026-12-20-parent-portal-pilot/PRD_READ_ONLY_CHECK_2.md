# Production read-only check 2: API code, routes, switches, web build (PREPARED, NOT RUN, NOT APPROVED)

**Purpose:** close P0-5 of `GO_LIVE_ASSESSMENT.md`. Check 1 showed production's database already has 0135 to 0138. This check shows what code and web build production runs, which switches are on, and whether the 5-minute notification run exists.

## What it touches
`docs/releases/2026-11-20-test-plan/toolchain/PRD_PARENT_PORTAL_READ.sh` calls only AWS `describe-`, `get-` and `list-` APIs plus one public GET of the production site's own static files. **No database access, no security-group change, no tunnel, no secret read, no log or client data.** A static test (`infra/aws/test/prd-parent-portal-read.test.ts`, 3 tests) fails if a write, database, security-group or secret call is ever added. It stops at once if the account is not 300094796789 or a stack is not `Ogevia-prd-*`.

Because it is a different, smaller read than the first window (no security-group change), it still needs your explicit approval before it runs; the first approval covered only the ledger read and the 0135 probe.

## Approval wanted (owner)
> "I approve one read-only production check on 2026-12-20 using PRD_PARENT_PORTAL_READ.sh (AWS describe/get/list calls and a public fetch of the production site's static files). No other production action."

## Steps (AWS CloudShell, account 300094796789, us-west-2)
```bash
cd /tmp && rm -rf /tmp/cg && git clone -q https://github.com/socalcaresservices/CarelikGlobal.git /tmp/cg && cd /tmp/cg && git fetch -q origin claude/inspiring-pascal-m27iyc && git checkout -q claude/inspiring-pascal-m27iyc && git rev-parse HEAD && echo ready
```
```bash
bash docs/releases/2026-11-20-test-plan/toolchain/PRD_PARENT_PORTAL_READ.sh
```
Paste the whole output. It prints no secrets.

## How I will read it
| Output | Meaning |
|---|---|
| `production route count: N` | Compare with the TEST release's expected count to see which route groups production has |
| `familyAccess ON` / `familySigning off` etc. | Which Parent Portal switches production already has (inferred from one signature route each) |
| `language off` | 0144's routes are not deployed (expected: 0144 is not in the database) |
| `careDecisions ON/off` | Whether Approve/Reject is live; matters because 0138 is already in the database |
| Rules listing with a 5-minute schedule | The notification run exists, so reminders could run once 0143 is in |
| No 5-minute rule | The notification run does not exist: reminders cannot work until that is deployed (P1-4) |
| `web build version: VITE_APP_VERSION:"<sha>"` and env `prd`/`production` | The production web build; I compare it with `main` and PR #155 |
| Any `STOP:` line | Report it; do not retry |
