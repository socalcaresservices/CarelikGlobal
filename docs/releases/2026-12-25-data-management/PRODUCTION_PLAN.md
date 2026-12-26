# Production plan: exceptions, caregiver employment status, data management (0165-0167)

Status: PREPARED. NOT RUN. Needs, in this order, the owner's TEST acceptance, the merge of PR #173 (owner says "merge it"), and the production GO.

## What changes in production
- Database (additive, one migration per run, each in one transaction with its ledger row, manual snapshot first): 0165, 0166, 0167. Each has a tested down script.
- API (ONE reviewed change set, `production-r2-release.sh datamanagement`): the Handler code accepted on TEST plus exactly 12 routes. The plan refuses any other change: no switch, setting, IAM or schedule change; a change set outside that shape is deleted.
- Web (`web` step) after the routes exist. The scheduled sweep starts applying due employment changes with the new code (needs 0166 first, which is why the database goes first).
- No new recurring cost. The one-time rollback archive bucket already exists (TEST work).

## Sequence (all in CloudShell, owner-run; typed words are typed, never pasted)
1. Owner accepts TEST; owner says "merge it"; I merge PR #173 and give you the merged sha as `REL`.
2. `REL=<sha> bash PRODUCTION_DATA_MANAGEMENT.sh setup`, install tools (RELEASE_NIGHT section 0), pin check says PINS OK.
3. `snapshot`, then `export OGEVIA_PRD_SNAPSHOT=...`.
4. `migrations` (0165, 0166, 0167: probe, apply, verify each; stops on the first failure).
5. `hash` (TEST code hash), read the live production route count, then `code` (type DEPLOY-PRODUCTION-DATA-MANAGEMENT). Expect: live count + 12.
6. `web`, then `verify`, then the owner acceptance list (same as TEST, on production).

## Rollback
- API and code: `production-r2-release.sh rollback-datamanagement` (type ROLLBACK-PRODUCTION-DATA-MANAGEMENT) restores the captured template, removes the 12 routes, previous code returns.
- Database: additive; the old code keeps working with it. Down scripts exist for 0167, 0166, 0165 (newest first) if ever needed. Archived shifts and voided authorizations are restorable; nothing holding worked time, payroll, EVV, billing or signatures is deleted.
- Web: `rollback-web`.

## Risks and unknowns
- UNKNOWN until run: the production live route count and the live template (the plan checks both before changing anything).
- Production stays operational: migrations are additive and the old code works with them; the route change set is additive.
- Not covered: 55:57 reconciliation, custom domain, PR #172.
