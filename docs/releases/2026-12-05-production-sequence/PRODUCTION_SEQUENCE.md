# Production sequence: 0135, 0136, 0137 (prepared 2026-12-05)

> **SUPERSEDED in part (2026-12-05, see `docs/releases/2026-12-05-reconcile/RECONCILIATION.md`):** Production already has 0135, 0136 and 0137 applied and verified, and runs the TEST API code; the web was published at `3ee1b17d`. Do NOT re-apply them. Only the parts that were not yet done remain.

Owner direction 2026-12-05: Option 1 (apply in numeric order, ordering rule kept, no exception for 0137), 0135 then 0136 then 0137, following `docs/releases/2026-12-05-family-portal-production/PRODUCTION_PLAN.md`. **0138 (Approve/Reject) is NOT part of this release.**
`REL` = the merged commit SHA that contains PR 143 (I give it to you). Approval references: TEST steps `OWNER-GO-TEST-0137-2026-12-05`; Production steps a reference YOU choose (suggested `OWNER-GO-PRD-FAMILY-2026-12-05`). Placeholders in CAPITALS must be replaced; never type `<` or `>`.

## Go / no-go today: NO-GO (what is left, in order)
| # | Gate | State |
|---|---|---|
| 1 | PR 143 merged, CI green on the merged commit | PR open; CI on its head was still running at the time of writing |
| 2 | TEST: `main`'s 0137 applied, verified, acceptance run | my 0137 rolled back (VERIFIED); main's 0137 NOT yet applied (needs `REL`) |
| 3 | TEST: the release commit published with the `familyPortal` stage; the six 0135 acceptance checks | NOT run (TEST web is `09cdbfd7`, older) |
| 4 | R1 (Approve/Reject buttons shown without 0138) | **RESOLVED in PR 143 by option (a)**: the buttons are offered only when the request list carries the 0138 `decision` key; test fails without the gate, 33/33 care tests pass |
After 1-3 pass and R1 is decided: **GO** for Production in the order of Part B.

## Production risks (named, with a recommendation)
- **R1 (RESOLVED by option (a), 2026-12-05; kept for the record): Approve/Reject buttons would have appeared in Production but failed.** The web on `main` (PR 144) shows Approve and Reject on New and "Caregiver available" requests whatever the database holds (`canDecide` in `care-requests-page.tsx`). Production will not have 0138 or the `careDecisions` route, so pressing them would show "not available". Options: (a) **recommended for speed and safety:** I make a small web change that shows those buttons only when the server's request list carries the decision field (it exists only after 0138), re-test, and it goes in the same merge window; (b) release 0138 and the `careDecisions` switch with this release (extra database step, a route and its TEST acceptance, more risk); (c) publish the web anyway and tell staff not to use the buttons.
- **R2: the Production `code` step was written for Release 2** (`production-r2-release.sh`, it requires `OGEVIA_LEDGER_ATTESTED=0133` and asserts the code equals the code accepted on TEST). Production is already past Release 2 (357 routes, switches on), so its template-diff gate may refuse this commit. Every gate runs BEFORE the typed confirmation, so a refusal changes nothing; if it refuses I adapt the gate and we re-run. The database steps do not depend on it.
- **R3: `main` already carries PR 140 (public family pages) and PR 144/145 web.** A web publish ships all of it. The Family Portal plan accepts this for the family pages; R1 covers the rest.
- **R4: 0135 flags existing care requests over 8 hours** ("Duration exceeds 8-hour policy"); the apply prints how many; record it. Rollback of 0135 drops the stored link tokens (a snapshot is required, and is taken in B2).

## Part A: finish TEST (after PR 143 is merged; you run, I read the output)
A1. Setup on TEST (use `REL`):
```bash
cd ~ && rm -rf /tmp/cg && git clone -q https://github.com/socalcaresservices/CarelikGlobal.git /tmp/cg && cd /tmp/cg && git checkout -q REL_SHA_HERE && git rev-parse HEAD
```
A2. Fresh TEST snapshot, then 0137 from `main`'s file:
```bash
export OGEVIA_TEST_SNAPSHOT=ogevia-test-pre0137b-20261205 && aws rds create-db-snapshot --db-instance-identifier ogevia-postgres --db-snapshot-identifier $OGEVIA_TEST_SNAPSHOT --query 'DBSnapshot.Status' --output text && aws rds wait db-snapshot-available --db-snapshot-identifier $OGEVIA_TEST_SNAPSHOT && echo available
```
```bash
cd /tmp/cg && export PGDATABASE=ogevia_sv_test OGEVIA_DEPLOY_APPROVAL=OWNER-GO-TEST-0137-2026-12-05 REPO=/tmp/cg OGEVIA_RELEASE_COMMIT=$(git rev-parse HEAD) OGEVIA_APP_BASE=$(jq -r .applicationCommit docs/releases/2026-11-20-test-plan/toolchain/PINS_0109.json) && TC=docs/releases/2026-11-20-test-plan/toolchain && bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh probe 0137
```
```bash
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh apply 0137
```
```bash
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh verify 0137
```
A3. Acceptance for 0137 (rolled back, saves nothing):
```bash
bash $TC/TEST_DB_SESSION.sh psql -X -A -F ' | ' -f docs/releases/2026-12-05-started-shift-and-requests/TEST_ACCEPTANCE_0137.sql
```
A4. Publish the release commit to TEST (stage `familyPortal`: re-checks 0123 and 0135 in the ledger, gates both assemblies against the live TEST template, typed `DEPLOY-TEST-familyPortal`). `OGEVIA_SWITCHES_ON` must list exactly the switches ON in TEST today (the last stage output shows them; a wrong list stops at the gate before anything changes). Replace the two capitalised values:
```bash
cd /tmp/cg && export WORK=/tmp/r2work && mkdir -p $WORK && OGEVIA_SWITCH=familyPortal OGEVIA_SWITCHES_ON=SWITCHES_ON_IN_TEST_HERE OGEVIA_EXTRA_RECIPIENT=APPROVED_TEST_EMAIL_HERE bash $TC/TEST_R2_N8_SWITCH.sh
```
Then record the TEST Handler hash (needed in B4):
```bash
FN=$(aws cloudformation list-stack-resources --stack-name Ogevia-prod-ServiceVerificationApi --query 'StackResourceSummaries[?ResourceType==`AWS::Lambda::Function` && starts_with(LogicalResourceId,`Handler`)].PhysicalResourceId' --output text) && curl -fsS "$(aws lambda get-function --function-name $FN --query Code.Location --output text)" -o /tmp/test-handler.zip && unzip -p /tmp/test-handler.zip index.js | sha256sum | cut -d' ' -f1
```
A5. The six 0135 acceptance checks (synthetic data; `RUNBOOK.md` section 2k): (1) first name only, no last name in page or `GET /v1/public/care-portals/{token}`; (2) no stored name: the client code; (3) "Show family link" twice = same link, "Replace link" invalidates the old; (4) a visit within 48 hours with no caregiver is first and highlighted, a covered visit says "Covered by <first name>"; (5) a request over 8 hours is refused ("Maximum request length is 8 hours."), an existing one shows "Duration exceeds 8-hour policy" to staff only; (6) 390 px phone width: no sideways scroll, message and highlight visible. Paste a one-line pass/fail for each.

## Part B: Production (only after Part A passes and R1 is decided; each step typed; stop on any gate that is not as expected)
B0. Setup: section 0 of `docs/releases/2026-12-01-production-readiness/RELEASE_NIGHT.md` with `REL` and your Production reference (clone, `git checkout $REL`, tools block with Node 22.23.5, `mkdir -p /tmp/prdwork/bin` first).
B1. Read-only: the ledger and the live route count, then the probe (expect `prerequisites missing: none`, `lower migrations missing: none`, `newer applied: 0`, `0135 rows: 0`, `VERIFY_PENDING 0135 (absent) ... 0 failing`, `ADMIN HOST RESTORED`):
```bash
bash $TC/PRD_LEDGER_READ.sh
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh probe 0135
```
B2. Snapshot (manual, under 24 h):
```bash
export SNAP=ogevia-prd-fam-$(date -u +%Y%m%d%H%M) && aws rds create-db-snapshot --db-instance-identifier ogevia-prod-postgres --db-snapshot-identifier $SNAP --query 'DBSnapshot.Status' --output text && aws rds wait db-snapshot-available --db-snapshot-identifier $SNAP && export OGEVIA_PRD_SNAPSHOT=$SNAP && echo "snapshot=$SNAP"
```
B3. Database, strictly in order, each apply typed `PRODUCTION-APPLY-<number>`; each verify must end `VERIFIED ... 0 failing`; if any step stops, STOP and paste it (production stays as it was):
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0135
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh verify 0135
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0136
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh verify 0136
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh probe 0137
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0137
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh verify 0137
```
(0137 here is `0137_started_shift_time_edit.sql` from `main`; the Production tool checks its name and checksum.) Record the "over 8 hours" count that 0135 prints.
B4. Code (R2 applies): `OGEVIA_EXPECT_JS_SHA256` = the TEST hash from A4, `OGEVIA_EXPECT_ROUTES` = the live count from B1, typed `DEPLOY-PRODUCTION-CODE`:
```bash
export WORK=/tmp/prdwork/release OGEVIA_EXPECT_JS_SHA256=TEST_HASH_HERE OGEVIA_EXPECT_ROUTES=LIVE_ROUTE_COUNT_HERE OGEVIA_LEDGER_ATTESTED=0133 && bash infra/aws/scripts/production-r2-release.sh code
```
B5. Web (after R1 is resolved), typed `PUBLISH-PRODUCTION-WEB`; a snapshot under 24 h and the same variables:
```bash
bash infra/aws/scripts/production-r2-release.sh web
```
B6. Smoke test (about 15 minutes): Care requests -> Show family link for one client -> open it in a private window (first name or code, agency, "Next 7 Days", the schedule, the 8-hour refusal); Authorization worklist shows names; Schedule: a shift in progress with no visit offers **Change time**; a sticker check-in screen shows the client's name. Paste pass/fail per line.
Rollback (reverse order; each typed): `rollback-web`, `rollback-code`, then `PRD_PENDING_LEDGER.sh rollback 0137`, `rollback 0136`, `rollback 0135` (0135's rollback drops the stored link tokens and review flags; the B2 snapshot is the restore point). Archive each rollback reference off CloudShell.
