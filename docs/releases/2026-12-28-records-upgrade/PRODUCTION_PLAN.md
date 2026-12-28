# Production plan: All settings, Monthly hours layout, Records history (migration 0169)

Status: RUN 2026-12-28 (UTC). 0169 applied and verified on production (ledger 168 rows, last 0169); website `88382526925e07dff8c1b1994d6604b64e11db8f` published; web backup folder `records-202612280322`. Owner acceptance on production: PASSED, 2026-12-28 ("All four checks passed"). Release closed. Release commit: `88382526925e07dff8c1b1994d6604b64e11db8f`.

## What changes
| Part | Change |
|---|---|
| Database | 0169 only. Replaces one read function (`list_records_history`) to add the staff name. No table, column, permission or data change. |
| Website | All settings page, Monthly hours & billing layout, Records history "By" column and client names. |
| API / code | None. No `cdk deploy`, no route change. |
| Cost | One manual database snapshot (stored until removed). No new service. |

The sign-in fixes already live on production are also in this commit. Cancelled shifts that were never archived still show a dash under "By".

## Before starting
- Evidence: 0169 applied and verified on TEST; demo serves `d42feab`, whose application code is the same as the release commit; owner confirmed client names there. The owner also checked All settings and Monthly hours & billing on demo ("Both look right", 2026-12-28).
- CloudShell home is full. Nothing has to be cleared: every command below works under `/tmp`.
- One CloudShell tab (Oregon). A CloudShell restart clears `/tmp`: run step 1 again.
- Old website and new database work together, and the other way round, so a pause between steps 2 and 3 is safe.

## Step 1: get the release (changes nothing)
```bash
mkdir -p /tmp/prdwork/bin && cd /tmp/prdwork && export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 COREPACK_HOME=/tmp/prdwork/corepack XDG_CACHE_HOME=/tmp/prdwork/cache npm_config_cache=/tmp/prdwork/npm && N=node-v22.23.5-linux-x64.tar.xz && curl -fsSO https://nodejs.org/dist/v22.23.5/$N && curl -fsS https://nodejs.org/dist/v22.23.5/SHASUMS256.txt | grep " $N\$" | sha256sum --check - && tar -xJf $N && export PATH=/tmp/prdwork/${N%.tar.xz}/bin:$PATH && corepack enable --install-directory /tmp/prdwork/bin && export PATH=/tmp/prdwork/bin:$PATH && { [ -d /tmp/cg-88382526/.git ] || git clone -q https://github.com/socalcaresservices/CarelikGlobal.git /tmp/cg-88382526; } && cd /tmp/cg-88382526 && git checkout -q 88382526925e07dff8c1b1994d6604b64e11db8f && pnpm install --frozen-lockfile --store-dir /tmp/prdwork/store >/tmp/prdwork/install.log 2>&1 && python3 -I docs/releases/2026-12-21-service-delivery-utilisation/integrated_pins.py check --pins docs/releases/2026-12-21-service-delivery-utilisation/PROPOSED_INTEGRATED_PINS_0222ea93.json && echo PRD-STEP-1-DONE
```
Expect `PINS OK` and `PRD-STEP-1-DONE`.

## Step 2: database (CHANGES PRODUCTION)
```bash
cd /tmp/cg-88382526 && export OGEVIA_PRD_SNAPSHOT=ogevia-prd-records-$(date -u +%Y%m%d%H%M) OGEVIA_DEPLOY_APPROVAL=owner-go-prd-records OGEVIA_ALIGN_OWNER=functions && aws rds create-db-snapshot --region us-west-2 --db-instance-identifier ogevia-prod-postgres --db-snapshot-identifier $OGEVIA_PRD_SNAPSHOT --query DBSnapshot.Status --output text && aws rds wait db-snapshot-available --region us-west-2 --db-snapshot-identifier $OGEVIA_PRD_SNAPSHOT && P=docs/releases/2026-11-20-test-plan/toolchain/PRD_PENDING_LEDGER.sh && bash $P probe 0169 && bash $P apply 0169 && bash $P verify 0169 && echo PRD-STEP-2-DONE
```
Type when asked: `PRODUCTION-READ-0169`, then `PRODUCTION-APPLY-0169`, then `PRODUCTION-READ-0169`.
Expect `PROBE OK`, `APPLIED 0169`, `VERIFIED 0169`, `ADMIN HOST RESTORED`. The probe stops, changing nothing, if production is not exactly at 0168. `POST-STATE CHECK FAILED` anywhere means do not run step 3.

## Step 3: website (CHANGES PRODUCTION)
```bash
cd /tmp/cg-88382526 && export PATH=/tmp/prdwork/node-v22.23.5-linux-x64/bin:/tmp/prdwork/bin:$PATH COREPACK_HOME=/tmp/prdwork/corepack XDG_CACHE_HOME=/tmp/prdwork/cache npm_config_cache=/tmp/prdwork/npm && export OGEVIA_PRD_SNAPSHOT=$(aws rds describe-db-snapshots --region us-west-2 --db-instance-identifier ogevia-prod-postgres --snapshot-type manual --query "sort_by(DBSnapshots[?starts_with(DBSnapshotIdentifier,'ogevia-prd-records-')],&SnapshotCreateTime)[-1].DBSnapshotIdentifier" --output text) && export OGEVIA_DEPLOY_APPROVAL=owner-go-prd-records OGEVIA_RELEASE_COMMIT=$(git rev-parse HEAD) REPO=/tmp/cg-88382526 WORK=/tmp/prdwork/records-$(date -u +%Y%m%d%H%M) && echo "BACKUP FOLDER: ${WORK##*/}" && bash infra/aws/scripts/production-r2-release.sh web && echo PRD-STEP-3-DONE
```
Type `PUBLISH-PRODUCTION-WEB`. Expect `PRODUCTION WEB PUBLISHED` and `PRD-STEP-3-DONE`. Keep the `BACKUP FOLDER` name.

## Owner acceptance (app.ogevia.com, no test data created)
1. Sign in works.
2. All settings opens from the menu and its links open.
3. Monthly hours & billing opens, and one month's totals match what you saw before the release (note them first).
4. Records history shows client names, and "By" shows a staff name on an archived shift.

## Rollback
- Website, same CloudShell session: run step 3's line with `rollback-web` in place of `web` and `WORK` set to `/tmp/prdwork/<BACKUP FOLDER>` (type `ROLLBACK-PRODUCTION-WEB`).
- Website, after a CloudShell restart: the backup is at `s3://cdk-hnb659fds-assets-300094796789-us-west-2/ogevia-production-release/<BACKUP FOLDER>/web-before.tgz`. Run step 1, extract it into `/tmp/prdwork/<BACKUP FOLDER>/`, then roll back as above.
- Database (rarely needed; the old website ignores the new field): `PRD_PENDING_LEDGER.sh rollback 0169` with `OGEVIA_DEPLOY_APPROVAL` set (type `PRODUCTION-ROLLBACK-0169`).

## Not verified
- Nothing outstanding from the acceptance list.
