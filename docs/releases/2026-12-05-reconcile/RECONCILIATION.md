# Reconciliation of Production's live state (read-only; R60)

Date 2026-12-05. Source: operator output pasted into the working session (CloudShell, account 300094796789). I could not run anything against AWS myself. Nothing in this record changed Production.

## The conflict
- Report A (earlier plans, `docs/releases/2026-12-05-production-sequence/PRODUCTION_SEQUENCE.md`, `docs/releases/2026-12-05-family-portal-production/PRODUCTION_PLAN.md`): 0135, 0136, 0137 are NOT applied in Production and must be applied in order.
- Report B (operator output): they are applied.

## Verified live state (VERIFIED from operator output, not re-run by me)
| Fact | Evidence |
|---|---|
| Production ledger | `PRD_PENDING_LEDGER.sh probe 0135`: "ledger (rows/last): 136/0137   0135 rows: 1   prerequisites missing: none   lower migrations missing: none   newer applied: 2" then "STOP: 0135 is already recorded" (read-only, nothing changed) |
| 0135 | `verify`: 17 checks, 0 failing |
| 0136 | `verify`: 2 checks, 0 failing |
| 0137 | `verify`: 2 checks, 0 failing |
| 0138 | NOT in Production (ledger last is 0137) |
| API code | The production Handler's index.js sha256 is `ca1f4f77196692b85b2e9fbabf59c7feb4be4e1a68b55af6d549cceb028e2f90`, equal to the TEST Handler's. The `code` step refused with "production is already on this code". The live production template has 357 routes. |
| Web | Before today's publish the production bundle was `index-CgN0uK-D.js` (it did not contain the string `3ee1b17d`). The operator then ran `production-r2-release.sh web`; its own output ended "PRODUCTION WEB PUBLISHED ... serves commit 3ee1b17dbcf6adddb2306cb15cdc44601ec03559". The commit of the older web build is UNKNOWN (the rollback backup `web-before.tgz` holds it). |

Conclusion: Report B is correct. Report A was written before those migrations were applied and is out of date. When and by whom 0135 to 0137 were applied in Production is UNKNOWN from this evidence (the ledger rows carry the times; a read-only query of `ogevia_meta.schema_migrations` would show them).

## Rule applied
A migration already recorded is never re-applied: the ledger tool stops with "already recorded". No migration was applied in Production in this work.

## Still unknown (read-only checks, if wanted)
1. Which Release 2 switches are ON in Production (357 routes is consistent with them being on; not confirmed).
2. The old web build's commit (extract `web-before.tgz`).
3. The apply times of 0135 to 0137 (ledger rows).
