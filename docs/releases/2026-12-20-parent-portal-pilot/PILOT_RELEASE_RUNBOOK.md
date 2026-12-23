# Parent Portal controlled pilot: release runbook (PREPARED 2026-12-20; REVISION 2 2026-12-23; NOT RUN; NOT APPROVED)

**Nothing in this runbook is authorised to run.** Production is changed only after the owner records a GO reference and each typed confirmation below. Every statement about production comes from the two owner-run read-only checks of 2026-12-20 (`GO_LIVE_ASSESSMENT.md`, tracker). Implemented never means deployed.

**Production today (VERIFIED, read-only checks):** ledger 137 rows, newest 0138; API Handler code `yLdlADaA…` (2026-12-05), 358 routes; web build `3ee1b17d…` (= `main` application files); switches `careDecisions`, `homeLabels`, `notifications` ON; `familyAccess`, `familySigning`, `language` OFF; 5-minute NotifySweep ENABLED.
**Pilot adds:** migrations 0139 to 0144 (6), the Handler code of the release commit (Code only), 25 API routes (3 switches), the web build of the release commit.

## REVISION 2 (2026-12-23). Read this first: where it differs from the rest of this file, this block wins

**R1. The pilot candidate (VERIFIED today, repo and GitHub only).** Pilot content = `83b855d7`, the last pilot-only state of PR #155. Against the TEST-accepted pilot build `e5dba76` its non-test application, infra and package diff is empty; its migrations beyond `main` are exactly 0139 to 0144; it is 50 commits ahead and 0 behind `main` (`3ed29b87`); it merges into `main` without conflict; CI `harness`, `postgres`, `validate` all success. **PR #155 itself is no longer pilot-only:** its branch (`claude/family-portal-test`, head `39e2f3fb`) now also carries 0145 to 0154 (service delivery and later). Merging #155 as it stands would NOT be the pilot. **`REL` is the branch `claude/parent-portal-pilot-release` = `83b855d7` + one reviewed tooling commit (step P1).** At `83b855d7` alone the production pilot tooling does not exist (no `family` step and no 0144 attestation in `production-r2-release.sh`, no `PRD_PARENT_PORTAL_READ.sh`, no `G3_PART_B_CHECK.sh`, no 0139-0144 support in `PRD_PENDING_LEDGER.sh`, no runbook): those 23 files, none of them deployed, were added later on the dev lineage and are carried over unchanged.

**R2. What the pilot ships and does not.** Ships: migrations 0139 to 0144; the pilot Handler code; 25 API routes (switches `familyAccess`, `familySigning`, `language`); the pilot web build. Already ON in production and unchanged: `careDecisions`, `homeLabels`, `notifications`. Not shipped (not in the pilot build): migrations 0145 to 0160, `serviceDelivery`, `parentPortalOffice` (the Parent Portal section of the Owner view that you accepted on TEST today is NOT in the pilot build; offices invite families from the Family access card of section 4), `closeRequest`, the caregiver Spanish menu and bottom-bar fix (PR #156), the Assign/Close fixes. Accepted limits stay as decided: the three G1 known issues; Codex P2 on 0142 and 0143 recorded as known limits unless the owner decides otherwise.

**R3. BLOCKER B1: the `code` step would ship the WRONG Handler (VERIFIED in `production-r2-release.py patch`).** `production-r2-release.sh code` copies the Handler asset from the live TEST stack template, not from `REL`. TEST now runs the superset Handler `525ba4f6...d2ab.zip` (built for migrations up to 0160). The pilot Handler is `78e3e16fe057acd3b66bca9b6dce8dda0e0c87454e3ed241f023f609d16f5043.zip` (synthesized today from `83b855d7` with `-c env=prd` and with `-c env=prod`: identical key, so the bundle does not depend on the environment). Running `code` today would put code written for migration 0160 on a production database at 0144, and `family` mode would then see a code difference and stop. Required, in this order:
- **P1 DONE (owner approved 2026-12-23):** branch `claude/parent-portal-pilot-release` (head in its draft PR to `main`): the 23 pilot tooling and doc files carried over unchanged from `claude/family-portal-test`, plus the pinned-asset change: `production-r2-release.sh code` takes `OGEVIA_HANDLER_ASSET_KEY` (shape-checked), re-synthesizes `REL` and stops unless it produces exactly that key (`handlerkey`), then patches only the Handler Code to that asset. Evidence: `production-r2-release` and `prd-pending-ledger-0139-0144` tests 32 pass (4 new); `G3_PART_B_CHECK.sh` re-based to compare deployed paths with `83b855d7` and prints all checks PASS; `release_pins.py check` prints PINS OK; no deployed file differs from `83b855d7`. `code` needs node 22 and installed dependencies in `REPO`, like `switches`.
- **P2 DONE 2026-12-23 (owner-run in CloudShell, account 300094796789; VERIFIED by the pasted output):** the pilot asset exists in the CDK assets bucket (646765 bytes) and its `index.js` sha256 is `a0a45eeecdad8c223946fe58d34b6355f37f9ad1d17521ca0697d77a9196d24d`. This is the value for `OGEVIA_EXPECT_JS_SHA256`. Original instruction kept below for the record. **P2 (owner, CloudShell, read-only):** confirm the pilot asset still exists in the CDK assets bucket and record its `index.js` hash (this becomes `OGEVIA_EXPECT_JS_SHA256`):
```bash
B=cdk-hnb659fds-assets-300094796789-us-west-2; K=78e3e16fe057acd3b66bca9b6dce8dda0e0c87454e3ed241f023f609d16f5043.zip; D=$(mktemp -d) && aws s3api head-object --bucket $B --key $K --query ContentLength --output text && aws s3 cp s3://$B/$K $D/h.zip --only-show-errors && unzip -p $D/h.zip index.js | sha256sum | cut -d' ' -f1
```
If `head-object` says Not Found, the pilot asset was cleaned up: rebuild is then a TEST-side step (publish the pilot Handler asset without changing TEST routes) and needs its own approval; report it and stop.

**R4. Gate state, corrected (evidence in the register `docs/releases/2026-12-23-release-completion-register/`).**
| Gate | State 2026-12-23 |
|---|---|
| G1 scope | DECIDED 2026-12-20: pilot only. R2 above is the exact content. |
| G2 merge | OPEN, owner action: merge the P1 branch into `main` with "Create a merge commit". `REL` = the merge commit. |
| G3 equality | OPEN, re-based: TEST no longer runs pilot code, so Part A (hash from TEST) is replaced by P2; Part B runs on `REL` against the P1 head. |
| G4 TEST checks | Parent Portal accepted by the owner on TEST 2026-12-23 (superset build); the pilot-only build was exercised on TEST 2026-12-20/21. The owner decides whether that suffices; no new test is requested. |
| G5 Spanish wording | **DECIDED 2026-12-23 (owner, in chat): pilot families are ENGLISH-ONLY** (option b). The reviewer sign-off stays required before Spanish signing, consent or email wording is offered to any family. Enforcement is OPERATIONAL, not technical (see R9). |
| G6 reminders | DECIDED: manual follow-up. |
| G7 email sender | OPEN, owner read (`PRD_EMAIL_CONFIG_CHECK.md`). |
| G8 families | OPEN, owner fills the sheet. |
| G9 ledger dry-run | OPEN, owner window (`G9_PRODUCTION_DRYRUN_WINDOW.md`); the PRD ledger tool covers 0139 to 0144 (test `prd-pending-ledger-0139-0144.test.ts`). |
| G10 GO reference | OPEN, owner signs after the others. |
| G11 (new) B1 | OPEN: P1 and P2 above. |
| BAA (M26) | UNVERIFIED: pilot families are real clients (PHI). The master directive forbids production PHI until the owner confirms the AWS BAA gate. |

**R9. English-only pilot: what keeps it English, and what does not (VERIFIED in code at `83b855d7`).** The `language` switch does not force English: the family Profile shows a language switch that works in the browser even when the API routes are off, and the first language comes from the invitation if the sender chose one, else from the browser (a Spanish browser starts in Spanish). A family member can therefore still reach Spanish, including the Spanish signing text, which the signing route accepts and stores with the signature. Controls for the pilot (no code change): (1) the office chooses **English** on every pilot invitation; (2) the G8 sheet records "English-only, no Spanish" per family and the office tells each family not to change the language; (3) first-family acceptance (section 4) includes checking the language is English before they sign; (4) the daily check in section 5 adds: any signature recorded with language `es` is raised to the owner (the signing record stores the language). Residual risk: a family that switches to Spanish can sign with wording no reviewer has signed. Optional hardening if the owner wants it: hide the family Profile language switch and fix family language to English for the pilot (a small web change that changes the pilot build, so it needs a new TEST run, a new pin and owner approval); not built.

**R5. Production baseline is the 2026-12-20 read.** Release night 3.1 must reproduce it exactly: ledger 137 rows newest 0138, 358 routes, Handler code `yLdlADaA...`, web `3ee1b17d`. Anything else: STOP, the plan below was written against a different state.

**R6. Section 3.4 below is replaced by:** set `OGEVIA_HANDLER_ASSET_KEY=78e3e16fe057acd3b66bca9b6dce8dda0e0c87454e3ed241f023f609d16f5043.zip` and `OGEVIA_EXPECT_JS_SHA256=a0a45eeecdad8c223946fe58d34b6355f37f9ad1d17521ca0697d77a9196d24d` (hash from P2), then run `production-r2-release.sh code` as written; do not read the hash from TEST.

**R7. Smoke tests after release night (read-only first, then owner):** 3.7 (`PRD_PARENT_PORTAL_READ.sh`: 383 routes, three switches ON, web = `REL`, NotifySweep ENABLED, the three family routes 401 without a token), then section 4 steps 1 to 4 for the first family only. Rollback readiness: the 3.2 snapshot plus section 6 (`rollback-family`, `rollback-web`, `rollback-code`, then database newest first); none of these has run in production yet, so the first live use is the first test: do not start without the snapshot id written down.

**R8. GO today is not possible:** P1, P2, G2, G3, G5 (or its decision), G7 to G10 and the BAA are all open and several are owner-only. Earliest honest GO: after those close; the release night itself is a single session once they do.

## 1. Gates before release night (all must be YES; none is done yet)
| # | Gate | Owner of the action | State |
|---|---|---|---|
| G1 | **DECIDED 2026-12-20 (owner): the pilot release is PR #155 only; the three known issues (Spanish bottom-bar clipping, English server text in the Spanish request-care banner, "Paper form" label for portal signatures) are ACCEPTED for the pilot** (head `a16b058d`). PR #156 (caregiver Spanish, mobile bottom-bar fix, Spanish server-error text, D1 label) is NOT in the pilot release and stays a draft for a later release. | Owner | DONE |
| G2 | PR #155 merged by the owner's approval; `REL` = the merge commit; CI green on it; `release_pins.py` prints PINS OK (the application files equal the pinned TEST release `f47d3349`, so no re-pin should be needed: VERIFIED earlier that the diff between the TEST build `e5dba76` and `a16b058` is empty in application, infra and migration paths) | Owner | OPEN — readiness checked: `G2_MERGE_READINESS_CHECK.md` (mergeable, CI green, main unmoved; owner merges) |
| G3 | TEST already runs the application code of #155 (web `e5dba76`, API live, migrations 0141 to 0144). Needed: confirm `REL`'s application files equal `e5dba76` (`git diff e5dba76 REL -- apps packages infra` empty) and record the TEST Handler `index.js` sha256 (command in 3.4). No TEST redeploy is needed if the diff is empty | Owner runs, I read | OPEN — checks prepared: `G3_CLOUDSHELL_CHECKS.md` (Part A runnable now; Part B after merge) |
| G4 | P1 checks pass on TEST at `REL`: phone check of the bottom bar (English and Spanish; **the clipping fix is in #156, so this build may still clip long Spanish labels: ACCEPTED by the owner 2026-12-20 as a known P1 for the pilot; record the phone result and do not treat clipping as a failure**); persistence of language across devices; revoked parent blocked; unauthorised sticker denied; parent NFC makes no clock-in; Family B (hours only) cannot sign | Owner | **DONE 2026-12-20: G4-1 to G4-6 all PASS (owner-reported, TEST build `e5dba76`; see `G4_TEST_CHECKLIST.md` and the tracker).** |
| G5 | Bilingual review of the Spanish signing, consent and email text recorded | Owner | OPEN — reviewer packet prepared: `G5_SPANISH_REVIEW_PACKET.md` (219 screen keys + reminder email); cover email drafted (`G5_REVIEWER_COVER_EMAIL.md`, not sent); awaiting qualified bilingual reviewer |
| G6 | **DECIDED 2026-12-20 (owner): no time-compressed reminder test; the pilot accepts MANUAL follow-up.** The 24 h and 48 h reminder emails remain unobserved and unverified (the initial notification passed in TEST). During the pilot the named office owner checks the agency follow-up report (unsigned visits) each working day and contacts families by hand; reminder email may be switched off in the signing settings so no unverified automatic reminder reaches a real family (owner to choose at pilot start). | Owner | DONE |
| G7 | Production read: email sender configured for notifications (UNKNOWN today) | Owner | OPEN — read-only check prepared: `PRD_EMAIL_CONFIG_CHECK.md` (needs owner approval to run) |
| G8 | Pilot families named; each has a stored client first name, a verified representative email, and a recorded relationship (section 2) | Owner | OPEN — blank sheet prepared: `G8_PILOT_FAMILY_PREPARATION_SHEET.md`; owner fills a private copy |
| G9 | `PRD_PENDING_LEDGER.sh` 0139-0144 dry-run: read-only `probe 0139` on production returns PROBE OK (needs a fresh approval for the access window) | Owner approves | OPEN — window instructions prepared: `G9_PRODUCTION_DRYRUN_WINDOW.md` (needs fresh owner approval) |
| G10 | Owner GO reference chosen, e.g. `OWNER-GO-PRD-PARENT-PORTAL-2026-12-DD` (6 to 64 characters of A-Za-z0-9._-) | Owner | OPEN — checklist prepared: `G10_OWNER_GO_CHECKLIST.md` (owner signs after G2–G9) |

## 2. Pilot families: preparation (office, before release night; no code)
1. Choose 2 to 3 real SoCal families. Never copy any TEST record into production.
2. For each client: legal **first name stored** (the portal shows it; without it the portal shows the client code), the representative's name, **email**, and **relationship** (six options).
3. Decide per person: may sign completed visits (separate tick; a relationship alone never allows it); may see authorised and remaining hours.
4. Do **not** send invitations until section 4 step 1 passes. Prepare the Spanish or English one-page guide (reviewed per G5).

## 3. Release night (owner in CloudShell, account 300094796789, us-west-2; I read each output; stop on any `STOP:` or unexpected line)
**3.0 Setup (stay in one tab).** Use section 0 of `docs/releases/2026-12-01-production-readiness/RELEASE_NIGHT.md` (clone, tools block with Node 22.23.5) with `REL` and `OGEVIA_DEPLOY_APPROVAL` set to the G10 reference. Expect `checked out <REL>` and `ready`.
```bash
export TC=/tmp/cg/docs/releases/2026-11-20-test-plan/toolchain REPO=/tmp/cg OGEVIA_RELEASE_COMMIT=$REL WORK=/tmp/prdwork/pilot
```

**3.1 Read-only baseline (changes nothing):**
```bash
bash $TC/PRD_LEDGER_READ.sh
```
Expect `137 rows, newest version 0138`, `ADMIN HOST RESTORED`. Anything else: STOP.
```bash
bash $TC/PRD_PARENT_PORTAL_READ.sh
```
Expect 358 routes, familyAccess/familySigning/language `off`, Handler code `yLdlADaA…`. Record the route count: it is `OGEVIA_EXPECT_ROUTES` below.

**3.2 Snapshot (manual, under 24 h):**
```bash
export SNAP=ogevia-prd-pilot-$(date -u +%Y%m%d%H%M) && aws rds create-db-snapshot --db-instance-identifier ogevia-prod-postgres --db-snapshot-identifier $SNAP --query 'DBSnapshot.Status' --output text && aws rds wait db-snapshot-available --db-snapshot-identifier $SNAP && export OGEVIA_PRD_SNAPSHOT=$SNAP && echo "snapshot=$SNAP"
```
Expect `creating`, then `snapshot=...`. Write the id down.

**3.3 Database, strictly in order, one migration per run** (each apply typed `PRODUCTION-APPLY-<number>`; stops on the first failure). Run **0139 alone first** and paste its output before continuing:
```bash
bash $TC/PRD_PENDING_LEDGER.sh probe 0139 && bash $TC/PRD_PENDING_LEDGER.sh apply 0139 && bash $TC/PRD_PENDING_LEDGER.sh verify 0139
```
Expect `PROBE OK`, `APPLIED 0139 ... in one transaction`, `VERIFIED 0139 ... 0 failing`. Then 0140 to 0144, same three commands each:
```bash
for m in 0140 0141 0142 0143 0144; do bash $TC/PRD_PENDING_LEDGER.sh probe $m && bash $TC/PRD_PENDING_LEDGER.sh apply $m && bash $TC/PRD_PENDING_LEDGER.sh verify $m || break; done
```
Then re-read: `bash $TC/PRD_LEDGER_READ.sh` must show `143 rows, newest version 0144`. (Old code runs against the new database safely until step 3.5: the migrations are additive.)

**3.4 Code only (no route change). REPLACED BY REVISION 2 R6: do not read the hash from TEST (TEST no longer runs the pilot Handler). The two commands below are the Dec 20 text, kept for history; they must not be run as written.**
```bash
FN=$(aws cloudformation list-stack-resources --stack-name Ogevia-prod-ServiceVerificationApi --query 'StackResourceSummaries[?ResourceType==`AWS::Lambda::Function` && starts_with(LogicalResourceId,`Handler`)].PhysicalResourceId' --output text) && curl -fsS "$(aws lambda get-function --function-name $FN --query Code.Location --output text)" -o /tmp/test-handler.zip && unzip -p /tmp/test-handler.zip index.js | sha256sum | cut -d' ' -f1
```
```bash
export OGEVIA_EXPECT_JS_SHA256=PASTE_THE_64_HEX_HERE OGEVIA_EXPECT_ROUTES=358 OGEVIA_LEDGER_ATTESTED=0144 && bash $REPO/infra/aws/scripts/production-r2-release.sh code
```
Type `DEPLOY-PRODUCTION-CODE`. Expect `PRODUCTION CODE DEPLOYED ... 358 routes unchanged ... TEST unchanged`, and the three family routes returning 404.

**3.5 Parent Portal switches (exactly 25 routes):**
```bash
export OGEVIA_EXPECT_ROUTES=358 OGEVIA_LEDGER_ATTESTED=0144 && bash $REPO/infra/aws/scripts/production-r2-release.sh family
```
Type `ENABLE-PRODUCTION-PARENT-PORTAL`. Expect `PRODUCTION PARENT PORTAL SWITCHES ON: 383 routes` and three `... without a token: 401` lines. (If the live count was re-read as something other than 358, use that number.)

**3.6 Web publish:**
```bash
bash $REPO/infra/aws/scripts/production-r2-release.sh web
```
Type `PUBLISH-PRODUCTION-WEB`. Expect `PRODUCTION WEB PUBLISHED ... serves commit <REL>`.

**3.7 Read-only confirmation:**
```bash
bash $TC/PRD_PARENT_PORTAL_READ.sh
```
Expect 383 routes, the three switches `ON`, web build = `REL`, NotifySweep ENABLED.

## 4. Pilot acceptance in production (owner; real accounts only after the owner says so; one family at a time)
1. Office: open the pilot client, Family access, **Send invitation** (relationship required; signing off by default). Expect the email; the family member signs in.
2. Family: sees only that client, correct first name, schedule, Request Care, Visit History; language selector works and is remembered.
3. Signing authority: a person without signing authority cannot sign; with authority signs one real completed visit chosen by the owner; the office sees "Confirmed by <name> (Parent): drawn signature" and Billing review marks it. Nothing is submitted or billed by this.
4. Access control: revoke the pilot parent; their next request is refused; re-grant if wanted.
5. Language: the family is in English before signing (R9). One notification and (if G6 allows) one reminder arrive; no duplicate for the same visit and person.
Record each result in the tracker as owner-reported, with the date and the family reference code (never names in the tracker).

## 5. Monitoring during the pilot (what exists; nothing new is built)
- Office: Family access card history (who changed what, never values); agency follow-up report; Billing review.
- AWS: Handler error logs and the notification run (5-minute). Alarms or a dashboard for the pilot **do not exist**; add only if the owner asks.
- Daily for the first week: a named office owner checks unsigned visits, bounced invitation emails (0134 handling) and any family message.

## 6. Disable and rollback (fastest first)
| Need | Action | Time | What stays |
|---|---|---|---|
| Stop one person | Remove or revoke their access in the app | Seconds | Their history |
| Stop reminder emails | Turn email off in the agency's signing settings | Seconds | Signatures, access |
| Stop the whole Parent Portal | `production-r2-release.sh rollback-family` (type `ROLLBACK-PRODUCTION-PARENT-PORTAL`) | Minutes | Code, database, all records |
| Put old web back | `rollback-web` | Minutes | Everything else |
| Put old Handler code back | `rollback-code` (type `ROLLBACK-PRODUCTION-CODE`), after `rollback-family` | Minutes | Database |
| Database | `PRD_PENDING_LEDGER.sh rollback <n>` newest first (0144 to 0139), each typed `PRODUCTION-ROLLBACK-<n>`; **drops data held by those migrations' tables** (family representatives, signing requests, reminder ledger, language choices); only on the owner's decision with the snapshot in hand | Minutes each | Earlier migrations |
Every `rollback-*` step must run from the same checkout (`REPO`, clean at `REL`) with the same `WORK` folder and the same CloudShell tab (or a copy of `WORK` restored from the private backup it printed); the captured templates live there.
Order if everything must go: `rollback-family`, `rollback-web`, `rollback-code`, then the database newest first.

## 7. Objective GO / NO-GO for the pilot
**GO only if all are true:** G1 to G10 closed with evidence; section 3.1 matches expectations; 3.2 snapshot available; every step in 3.3 to 3.7 printed its expected line; section 4 steps 1 to 4 pass for the first family before the second is invited.
**NO-GO / stop immediately if:** any `STOP:`; a verify with failing checks; a route count different from 358 before or 383 after; a cross-family or cross-client exposure of any kind (P0: run `rollback-family`, then investigate); a signature recorded for the wrong visit or person; duplicate signatures or notifications; the web or API serving a commit other than `REL`.

## 8. Approvals this runbook needs (none given)
Merge (G2); TEST redeploy of `REL` (G3); a fresh read-only production access window for G9; GO reference (G10); each typed word in section 3; real family invitations (section 4).
