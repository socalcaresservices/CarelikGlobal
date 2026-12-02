# Release night command sheet: Release 2 to production

> **This sheet was used on 2026-12-02 (see `RELEASE_NIGHT_RECORD.md`). Corrections learned on the night; where they differ from the text below, these win:**
> 1. **Pre-flight read:** `PRD_READONLY_SQL.sh` asks for `READ-PRODUCTION-LEDGER`, not `PRODUCTION-READ-PREFLIGHT`. `PRD_READONLY_SQL.sh PRD_OWNERSHIP_AUDIT.sql` lists objects not owned by `ogevia_owner`.
> 2. **Tools block (section 0):** run `mkdir -p /tmp/prdwork/bin` before `corepack enable`, set `COREPACK_HOME`, `XDG_CACHE_HOME` and `npm_config_cache` under `/tmp/prdwork`, and run `pnpm --version` from `/tmp/cg` (the CloudShell home disk is small).
> 3. **Snapshots are automatic:** paste the `snap` helper (`snap <max-age-minutes> && <command>`), which reuses a young manual snapshot or takes a fresh one. Use `snap 90` before the purge and `snap 1440` for the migrations, code, switches and web.
> 4. **Purge:** the shipped files were fixed three times on the night (no temporary objects; a failed dry run is a failure; a table the purge role cannot read is provably empty when its parent has no rows). Run with `OGEVIA_PURGE_SCOPE=each OGEVIA_PURGE_SKIP_BLOCKED=1`; protected records (reconciliations, skipped dates, CPR/TB and background-check history) are kept and counted. Always dry-run first and read the output before the real run.
> 5. **Migration 0123** needs `OGEVIA_ALIGN_OWNER=action_issue_rows` in production, because `ogevia.action_issue_rows` was created under the admin login (an explicit owner decision; it runs in the same transaction as 0123). No other migration needed it.
> 6. **Web prompt:** the confirmation text for `PUBLISH-PRODUCTION-WEB` says "every switch stays OFF"; that is stale once the switches step has run.
> 7. **Typed words are typed in full** (`PUBLISH-PRODUCTION-WEB`, not `UBLISH-...`); a wrong word stops the script before anything changes.

**This sheet was written before it was run. Do not start until (a) PR #125 is merged and I have verified the merged commit's CI and given you its full SHA, (b) you have typed the GO (GO_TEXT.md) back to me, and (c) the TEST batch (TEST_BATCH.md) passed.** You only run commands, type the confirmation words (never paste them), and tell me what printed. After every step: if the output matches "Expect", go on; if it differs, **stop, paste the whole output, do not retry**. Every step has its own undo (section R).

Conventions: `$REL` = the merged commit SHA I give you. `$TC` = the toolchain folder. Approval reference for the migrations, code, switches and web = `OWNER-GO-PRD-R2-2026-12-02` (write this once in section 0). The purge keeps its own reference `OWNER-GO-PRD-SHIFT-PURGE-2026-12-01`.

## 0. Set up CloudShell (once; stay in the same tab all night)
```bash
cd ~ && rm -rf /tmp/cg /tmp/prdwork && mkdir -p /tmp/prdwork && git clone -q https://github.com/socalcaresservices/CarelikGlobal.git /tmp/cg && cd /tmp/cg && export REL=<PASTE THE MERGED SHA HERE> && git checkout -q $REL && test "$(git rev-parse HEAD)" = "$REL" && echo "checked out $REL" && export TC=/tmp/cg/docs/releases/2026-11-20-test-plan/toolchain RN=/tmp/cg/docs/releases/2026-12-01-production-readiness/cleanup REPO=/tmp/cg OGEVIA_RELEASE_COMMIT=$REL OGEVIA_DEPLOY_APPROVAL=OWNER-GO-PRD-R2-2026-12-02 && echo "ready"
```
Expect: `checked out <your SHA>` then `ready`. Stop if the SHA differs from the one I gave you.

Tools for the code, switches and web steps (Node 22 and the installed dependencies; a few minutes):
```bash
cd /tmp/prdwork && case "$(uname -m)" in x86_64) A=x64;; aarch64) A=arm64;; esac && N=node-v22.23.5-linux-$A.tar.xz && curl -fsS https://nodejs.org/dist/v22.23.5/$N -o $N && curl -fsS https://nodejs.org/dist/v22.23.5/SHASUMS256.txt -o sums && grep " $N\$" sums | sha256sum --check - && tar -xJf $N && export PATH=/tmp/prdwork/${N%.tar.xz}/bin:$PATH && corepack enable --install-directory /tmp/prdwork/bin && export PATH=/tmp/prdwork/bin:$PATH && pnpm --version && cd /tmp/cg && pnpm install --frozen-lockfile --store-dir /tmp/prdwork/store >/tmp/prdwork/install.log 2>&1 && echo "dependencies installed" && git status --porcelain --untracked-files=no | wc -l
```
Expect: `node-v22.23.5-linux-...tar.xz: OK`, `9.15.4`, `dependencies installed`, then `0`. Stop on anything else.

## 1. Snapshot (manual; the purge needs it under 2 hours old, the migrations under 24)
```bash
export SNAP=ogevia-r2-prd-$(date -u +%Y%m%d%H%M) && aws rds create-db-snapshot --db-instance-identifier ogevia-prod-postgres --db-snapshot-identifier $SNAP --query 'DBSnapshot.Status' --output text && aws rds wait db-snapshot-available --db-snapshot-identifier $SNAP && aws rds describe-db-snapshots --db-snapshot-identifier $SNAP --query 'DBSnapshots[0].[DBSnapshotIdentifier,Status,Encrypted,SnapshotType]' --output text && export OGEVIA_PRD_SNAPSHOT=$SNAP
```
Expect: `creating`, then (after a few minutes) `<id>  available  True  manual`. **Write the id down; I record it.** Stop if the status is not `available`.

## 2. Pre-flight before the purge (read-only; type `PRODUCTION-READ-PREFLIGHT`)
```bash
bash $TC/PRD_READONLY_SQL.sh
```
Expect: rows 1 to 5 and `ADMIN HOST RESTORED`. Keep the output (shifts, open shifts, caregivers).

## 3. Purge test data (owner GO OWNER-GO-PRD-SHIFT-PURGE-2026-12-01)
Dry run first (changes nothing; type `PRODUCTION-DRYRUN-DELETE`):
```bash
OGEVIA_DEPLOY_APPROVAL=OWNER-GO-PRD-SHIFT-PURGE-2026-12-01 bash $RN/PRD_DELETE_SHIFTS.sh dry-run
```
Expect: the report, the masked caregiver list, the masked Cognito list, `DRY RUN COMPLETE: nothing was changed. Blockers found: none` (or `YES, listed above`), `ADMIN HOST RESTORED`.
- **Blockers found** (append-only tables such as documents, compliance holds, work approvals refuse deletes, and the script never disables them): stop and send me the output. Your choices are then (a) leave those inactive caregivers in place (set `OGEVIA_PURGE_SKIP_BLOCKED=1` on the next command; blocked caregivers are kept and listed), (b) tell me to change the plan. Nothing is deleted until you choose.
The real run (you see the list, then **type** `PRODUCTION-DELETE-SHIFTS`):
```bash
OGEVIA_DEPLOY_APPROVAL=OWNER-GO-PRD-SHIFT-PURGE-2026-12-01 bash $RN/PRD_DELETE_SHIFTS.sh run
```
Expect: the snapshot gate line, the lists, the typed prompt, then `COMMITTED`, Cognito lines, the after-report (`shifts | 0`, `open shifts | 0`), `RECORD: snapshot ...; approval ...; PRD_PURGE.sql sha256 ...`, `PURGE COMPLETE`, `ADMIN HOST RESTORED`. **Paste me the RECORD line.** If the script says `STOP: ... BLOCKERS`, nothing changed.

## 4. Pre-flight after the purge (read-only; type `PRODUCTION-READ-PREFLIGHT`)
```bash
bash $TC/PRD_READONLY_SQL.sh
```
Expect: `shifts | 0` and `open shifts (no caregiver) | 0` in row 5. Stop if not.

## 5. Migrations 0113 to 0133 (one per run; each does the order check, the apply in one transaction with its ledger row, and the verification). Type `PRODUCTION-APPLY-<number>` each time.
Expect for each: `ledger (rows/last): ... prerequisites missing: none lower migrations missing: none newer applied: 0`, `VERIFY_PENDING <n> (absent): ... 0 failing`, `APPLIED <n> with its ledger row, in one transaction.`, `VERIFIED <n> after apply.`, `ADMIN HOST RESTORED`. **Any `STOP:` or `!!! POST-STATE CHECK FAILED`: stop and paste; do not run the next number.** Run in this order, one at a time:
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0113
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0114
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0115
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0116
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0117
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0118
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0119
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0120
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0121
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0122
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0123
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0124
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0125
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0126
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0127
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0128
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0129
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0130
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0131
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0132
```
```bash
bash $TC/PRD_PENDING_LEDGER.sh apply 0133
```
After 0133: **the old web build refuses an unconfirmed over-12-hour shift until step 8.** Check the ledger (type `PRODUCTION-READ-0133`):
```bash
bash $TC/PRD_PENDING_LEDGER.sh verify 0133
```
Expect: `VERIFIED 0133.` Then record the ledger: it should read 132 rows, newest 0133 (111 + 21).

## 6. Code with every switch still OFF
Get the code hash accepted on TEST (read-only), then run the step. The hash must come from the TEST Handler **after** the TEST batch passed:
```bash
FN=$(aws cloudformation list-stack-resources --stack-name Ogevia-prod-ServiceVerificationApi --query 'StackResourceSummaries[?ResourceType==`AWS::Lambda::Function` && starts_with(LogicalResourceId,`Handler`)].PhysicalResourceId' --output text) && curl -fsS "$(aws lambda get-function --function-name $FN --query Code.Location --output text)" -o /tmp/prdwork/test-handler.zip && export OGEVIA_EXPECT_JS_SHA256=$(unzip -p /tmp/prdwork/test-handler.zip index.js | sha256sum | cut -d' ' -f1) && echo "TEST code hash: $OGEVIA_EXPECT_JS_SHA256"
```
Expect: a 64-character hash. **Paste it to me; I record it.** Then (type `DEPLOY-PRODUCTION-CODE`):
```bash
export WORK=/tmp/prdwork/release OGEVIA_EXPECT_ROUTES=276 OGEVIA_LEDGER_ATTESTED=0133 && bash /tmp/cg/infra/aws/scripts/production-r2-release.sh code
```
Expect: `backup gate: manual snapshot ...`, `PASS: production template changes Handler Code only`, `PASS: rollback ZIP is the live production code; release code equals the code accepted on TEST`, `PRIVATE BACKUP SAVED`, the typed prompt, then `PASS: Handler Code update only`, `PASS: deployed production Handler matches the accepted code`, `PASS: 276 routes`, and the line `PRODUCTION CODE DEPLOYED ... Rollback: rollback-code`. If `OGEVIA_EXPECT_ROUTES` differs from the live count the script stops: use the live count from your B1 output.

## 7. All 15 switches ON in one reviewed change set (81 routes, the 5-minute run, one Cognito permission, three Handler variables). Type `ENABLE-PRODUCTION-RELEASE-2`.
The prompt names the new IAM permission in full; you approved it. First confirm the quota (must print 600):
```bash
aws service-quotas get-service-quota --service-code apigateway --quota-code L-65B5C802 --query Quota.Value --output text
```
```bash
bash /tmp/cg/infra/aws/scripts/production-r2-release.sh switches
```
Expect: `PASS: the switches-ON delta adds 81 routes ...`, `PASS: 357 routes`, `PRIVATE BACKUP SAVED`, the typed prompt, `PASS: the change set adds only routes, the 5-minute rule and its permission, and modifies only the identity policy and the Handler environment`, four `GET ... without a token: 401` lines, `PRODUCTION RELEASE 2 SWITCHES ON: 357 routes`. (357 = 276 + 81; if your live count is not 276, it is that count + 81.)

## 8. Publish the web (type `PUBLISH-PRODUCTION-WEB`)
```bash
bash /tmp/cg/infra/aws/scripts/production-r2-release.sh web
```
Expect: `PRIVATE WEB BACKUP SAVED`, the typed prompt, the web build/upload output, `PRODUCTION WEB PUBLISHED: https://... serves commit <REL>`. Allow a minute for CloudFront; if the script says it has not reached CloudFront yet, **do not republish**: wait a minute and tell me.

## 9. Smoke test (about 20 minutes; do each, tell me pass/fail in one line)
| Who | Do this | Pass looks like |
|---|---|---|
| **You (owner)**, laptop | Sign in at https://app.ogevia.com; open Dashboard | the dashboard loads, "Needs action" and the hours cards show, no error banner |
| You | Dashboard > Location choice; Reports > Hours | the Location filter lists your offices; figures change with the choice |
| You | Care Team > a caregiver > Overview > App sign-in > Manage | Change invitation, Cancel invitation and Remove app access are offered; the "send verification" action will say email is not set up (expected until Launch 2) |
| You | Clients > open a client > Service address | adding or editing a client needs a city and a 5-digit ZIP (expected new rule) |
| **Office staff**, desktop | Schedule > Add shift for 12:00 to 22:00 | asks you to tick the long-shift box (over 12 hours); saves once ticked; a 2-hour shift saves with no box |
| Office staff | Authorization worklist; Visit verification; Operations readiness; Coverage readiness; Availability requests | each page opens; the worklist lists clients by authorization problem |
| Office staff | Care Team > Import from a file; Possible duplicates | the import drawer opens and previews before importing; Possible duplicates opens (empty is fine) |
| Office staff | Clients > a client > Visit verification > Home stickers: register one sticker | an ID like `OGL-XXXXXXXX` is created; copy the link |
| **Caregiver on a real phone** (a caregiver account you invited; keep it synthetic) | Open the app, sign in, My Shifts | "My Shifts" loads with no scroll sideways; nothing from other caregivers |
| Caregiver on the phone | Scan the sticker QR with the camera | opens Ogevia, asks to sign in, then Verify Visit; **no clock-in is recorded by the scan** |
| Caregiver on the phone | Tap an NFC tag **if you have one** | otherwise write "NFC not tested" and leave R52 pending |
| You | Dashboard again | no new alerts, and the 5-minute run created nothing (it sends nothing externally) |
Send me one line per row. I then mark each feature **verified live, deployed but disabled, or blocked** with this evidence.

## R. Rollback for each step (newest first; stop and tell me before you use any)
| If this stage is bad | Do this (type the word it asks for) | What it undoes / limits |
|---|---|---|
| 8 web | `bash /tmp/cg/infra/aws/scripts/production-r2-release.sh rollback-web` (`ROLLBACK-PRODUCTION-WEB`) | restores the old web files; nothing else |
| 7 switches | `bash /tmp/cg/infra/aws/scripts/production-r2-release.sh rollback-switches` (`ROLLBACK-PRODUCTION-SWITCHES`) | removes the 81 routes, the 5-minute run, the identity statement, three variables. **Does not undo** Cognito deletions, rows the new features wrote, or the migrations. Roll back the web first. |
| 6 code | `bash /tmp/cg/infra/aws/scripts/production-r2-release.sh rollback-code` (`ROLLBACK-PRODUCTION-CODE`) | the old Handler template and code |
| 5 a migration | `bash $TC/PRD_PENDING_LEDGER.sh rollback 0133` (and downward, newest first; `PRODUCTION-ROLLBACK-0133`) | removes the migration's objects. **0124's rollback drops 13 tables and their rows; 0113, 0117, 0123, 0128 and 0131 delete data; 0118 and 0126 rewrite rows and 0118's city fill is not reverted.** Use the snapshot instead if data matters. |
| 3 purge | **cannot be undone by a script**; restore from the snapshot (new instance, then an `ogevia_prd`-only swap; I give you the steps) | restoring discards everything written after the snapshot |
**Rule:** if anything looks wrong after step 5, do not run later steps; tell me. The safest recovery for data problems is the snapshot, not individual rollbacks.
