# Production plan: PR #173 + PR #174 as ONE release (migrations 0165-0168)

Status: PREPARED. NOT RUN. Production is untouched. Needs: the owner's go, the merges (owner says "merge it"), then the owner runs the steps in CloudShell.
Scope is frozen at the accepted TEST build (application commit `ff237ada`, pin `PROPOSED_INTEGRATED_PINS_ff237ada.json`). Deferred to the next upgrade: Settings hub, terminology and visual polish, Monthly hours & billing layout.

## What changes in production
- Database (additive; one migration per run, each in one transaction with its ledger row; manual snapshot first): **0165, 0166, 0167, 0168**. Each has a tested down script.
- API: the Handler code accepted on TEST plus exactly **12 reviewed routes** (PR #173). **0168 and the cleanup add no route.** Any other change in the change set is refused.
- Web: published after the routes exist.
- No new recurring cost. The rollback archive bucket already exists.

## Merge order (needs the owner's "merge it" for each)
1. Merge PR #173 into `main` as a **merge commit** (not squash: PR #174 contains its commits).
2. Retarget PR #174 to `main`, check it is clean, merge as a **merge commit**. `REL` = the resulting `main` sha.

## Commands (CloudShell, one tab; type the confirmation words, never paste)
```bash
export REL=<main sha after both merges>
cd ~ && rm -rf /tmp/cg /tmp/prdwork && git clone -q https://github.com/socalcaresservices/CarelikGlobal.git /tmp/cg && cd /tmp/cg
git fetch -q origin claude/cleanup-usability
P=docs/releases/2026-12-26-cleanup/PRODUCTION_CLEANUP_RELEASE.sh
bash $P setup          # checks out REL; install Node 22.23.5 + pnpm exactly as section 0 of docs/releases/2026-12-01-production-readiness/RELEASE_NIGHT.md
python3 -I docs/releases/2026-12-21-service-delivery-utilisation/integrated_pins.py check --pins docs/releases/2026-12-21-service-delivery-utilisation/PROPOSED_INTEGRATED_PINS_ff237ada.json   # expect PINS OK
bash $P snapshot       # then run the export line it prints (OGEVIA_PRD_SNAPSHOT=...)
bash $P hash           # then export OGEVIA_EXPECT_JS_SHA256=...
bash $P migrations     # 0165, 0166, 0167, 0168: probe, apply, verify each; stops on the first failure
# read the live production route count NOW (API Gateway routes of Ogevia-prd-ServiceVerificationApi), then:
export OGEVIA_EXPECT_ROUTES=<that count>
bash $P code           # type DEPLOY-PRODUCTION-DATA-MANAGEMENT; expect count + 12
bash $P web
bash $P verify         # expect 401 on each listed route, and count + 12 routes
```
Then sign in to production and walk the short list below. Nothing is "verified in production" until you confirm it.

## Rollback (all prepared and tested in simulation)
- API and code: `OGEVIA_RELEASE_COMMIT=$REL bash infra/aws/scripts/production-r2-release.sh rollback-datamanagement` (type ROLLBACK-PRODUCTION-DATA-MANAGEMENT): removes the 12 routes, previous code returns.
- Web: `bash infra/aws/scripts/production-r2-release.sh rollback-web`.
- Database: additive, and the old code works with it. Down scripts, newest first: `PRD_PENDING_LEDGER.sh rollback 0168`, then 0167, 0166, 0165. 0168's down refuses if a manual billing adjustment already exists (never loses billing data).
- Last resort: restore the pre-release snapshot `OGEVIA_PRD_SNAPSHOT` (loses everything written since).

## Production checks after deploy (short, owner)
Action Needed opens; Billing review opens and a visit shows Scheduled / Actual / Eligible; a caregiver's employment status opens; Records history opens; one family link and one caregiver sign-in still work. No test data is created in production.

## The four unconfirmed items
| Item | Production blocker? | Why |
|---|---|---|
| Short-visit billing review | **No** (confirm on TEST first, ~2 minutes) | Server-enforced in 0168 and DB-tested: under 15 minutes needs a reason, never auto-approved, EVV and worked time untouched. |
| Schedule cancellation and archiving | **Owner verification, not a code blocker** | 0167 functions are DB-tested (reservations released, shifts with visits skipped, restore works) but not yet exercised on TEST by the owner. A failure here would block. |
| Records history and restoration | **Same** | Same 0167 functions. |
| Monthly hours & billing | **Cleared; layout deferred** | Reconciliation verified by DB test: billing more than worked adds a separate adjustment line, billing less leaves the delivered minutes counted, voiding returns the month to worked time, EVV untouched. The layout issue is cosmetic and deferred. |

## Unknowns (stated, not hidden)
- The production ledger and live route count are read by the scripts at run time (probe stops if 0164 is not the last migration).
- The first production run of these steps is the owner's; the sequence mirrors the one used for the earlier production releases.
