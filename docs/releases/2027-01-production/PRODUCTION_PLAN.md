# Production plan: the January release (migrations 0170-0185, 0187, 0188)

Status: **RUN on 01/01/2027 UTC by the Owner, from `489c3a1f`.** Results: `RELEASE_RECORD.md`. This plan was written as PREPARED, NOT RUN; the steps below are kept as they were run.
Needs, in this order: the Owner's production GO (including the five switches and the two-table ownership change below), the merge of the release branch to `main` (Owner says "merge it"), then the Owner runs the steps in CloudShell.

Prepared by Session 2 on 01/01/2027 (UTC) at the Owner's instruction "Build Production prep". Tooling tests pass locally; no step has been exercised against AWS.

## Where Production is, and where this takes it

| | Today | After |
|---|---|---|
| Release commit | `88382526` | `REL` = the `main` commit after the merge |
| Database ledger | 168 rows, last 0169 | 186 rows, last 0188 |
| API routes | 415 (12/26 record; step `routes` reads the live number) | live number + 20 |
| Office limits | not present | present, OFF for every agency |

## What changes

| Part | Change |
|---|---|
| Database | 18 migrations, one per run, each in one transaction with its ledger row: 0170-0185, 0187, 0188. They add tables, columns and rules and write no row. **0186 (shift swap) is held** and the tools refuse it. |
| API | The Handler code accepted on TEST plus exactly **20 reviewed routes**. Any other change in the change set is refused and deleted. |
| Web | Built from `REL` and published after the routes exist. |
| Cost | One manual database snapshot (stored until removed). No new service. |

The 20 routes are the five January switches, turned on together by the `code` step. **This needs the Owner's approval as part of the GO:**

| Switch | Routes | What it opens |
|---|---|---|
| cprTbReceived | 1 | Mark a CPR or TB document as received |
| officeAccess | 4 | Who may view and edit which office (limits still OFF) |
| officeProfile | 6 | Main office, services per office, travel preference, receipt details |
| shiftExceptions | 6 | The Owner's one-shift exception and the override inside the shift save |
| assignmentRequests | 3 | A caregiver asks to change an assignment; the office decides |

**Two tables change owner in Production. This also needs the Owner's approval as part of the GO.** The read-only pre-flight on 01/01/2027 found that `ogevia.client_qr_cards` and `ogevia.missing_visit_reason_labels` are owned by the admin login (`ogevia_admin`), not by `ogevia_owner`, the role migrations run as. They were created by hand during earlier Production fixes (recorded 12/2026). Migration 0171 adds row rules to both and would be refused ("must be owner of table"). The `migrations` step therefore runs 0171 with `OGEVIA_ALIGN_TABLE_OWNER=tables`:

- It hands exactly these two tables to `ogevia_owner`, inside 0171's own transaction. If 0171 fails, the ownership change rolls back with it.
- It then gives the previous owner every right on the two tables back, so that owner's own functions (for example QR check-in and visit start, if they are among its functions) can still use them.
- **Guard:** a table is handed over only if its present owner can act as `ogevia_owner` (superuser, skips row rules, or a member of `ogevia_owner`). If it cannot and it owns functions that use the table, the run stops and nothing changes. The pre-flight now prints this verdict for each table in advance.
- After it, the two tables are owned as they are on TEST and in every database built from the repository. No row is read or changed.

**Office limits stay OFF at the release.** The officeAccess routes only make the page reachable. Limits are a per-agency setting the Owner turns on in the app, and only after reading and approving the G1 list (step `g1`).

## Evidence and limits

- VERIFIED: full local gate and GitHub checks passed on `397c6b80` (all 18 migrations, the release code).
- VERIFIED: the application code on TEST (`1fab7a0f`) and the release branch differ in one test file only (`git diff 1fab7a0f..HEAD -- apps packages infra/aws/lib`), so the TEST-accepted code is the release code.
- VERIFIED locally: the production tool's hand-over lists cover every existing function each migration changes, the pre-flight names every table the release changes, and the four read-only files write nothing (`prd-january-objects.db.test.ts`).
- RELAYED by the lead (not seen by Session 2): TEST ledger is 186 rows, last 0188; 0187 and 0188 accepted by the Owner on TEST.
- RELAYED by the lead (run by the Owner on Production, read-only, 01/01/2027, at `e46e6468`): ledger 168/0169, no January migration recorded; **two** of the 98 tables the release changes are not owned by `ogevia_owner` (`ogevia.client_qr_cards`, `ogevia.missing_visit_reason_labels`, owner `ogevia_admin`); functions to hand over as expected.
- VERIFIED locally (`prd-january-ownership.db.test.ts`): with the two tables owned by another login that is a member of `ogevia_owner`, 0171 is refused without the hand-over and changes nothing; with it, all 18 migrations apply, that login's own function still reads the table under 0171's forced row rules, and the 18 rollbacks run, with the earlier ownership restored on request. A table whose owner cannot act as `ogevia_owner` and has functions using it is refused, unchanged.
- UNKNOWN until `preflight` is run again from the new commit: the live attributes of `ogevia_admin` (section 4 of the pre-flight prints them with a verdict per table). The migration tool already requires that this login can switch to `ogevia_owner`; whether it also *acts as* `ogevia_owner` without switching is what the guard tests. If the verdict is "will STOP", 0171 will stop safely and the release cannot continue that night.
- INFERRED, not proven: the old API code works with the new database between the `migrations` and `code` steps. TEST applied 0181-0185, 0187 and 0188 under older code without a reported problem; there is no such record for 0170-0180. Run `migrations`, `code` and `web` back to back in a quiet window.
- NOT DONE: no rehearsal of these steps against a copy of Production.

## Before the release night (read-only; changes nothing)

CloudShell, one tab, Oregon. Type the confirmation words; never paste them. A CloudShell restart clears `/tmp`: run `setup` again.

```bash
export REL=<main sha after the merge>
```
```bash
[ -d /tmp/cg/.git ] || git clone -q https://github.com/socalcaresservices/CarelikGlobal.git /tmp/cg; cd /tmp/cg && git fetch -q origin && git checkout -q $REL && P=docs/releases/2027-01-production/PRODUCTION_JANUARY_RELEASE.sh && bash $P setup
```
Expect `PINS OK` and `JANUARY-SETUP-DONE`.

```bash
bash $P audit
```
```bash
bash $P preflight
```
Type `READ-PRODUCTION-LEDGER` each time. Expect the ledger `168/0169`; under "TABLE NOT OWNED BY ogevia_owner" **exactly two rows** (`ogevia.client_qr_cards`, `ogevia.missing_visit_reason_labels`); and for both of them the verdict **`hand-over will proceed`** in the list that follows. Any other table, or a verdict that says STOP, means stop and report it. Function rows are expected: the `migrations` step hands each one to `ogevia_owner` inside that migration's own transaction (`OGEVIA_ALIGN_OWNER=functions`, as in every release since 0145). A table row means stop and report it.

```bash
bash $P g10
```
Private output: client codes and caregiver names. This is release checklist section E, row G10: every client needs exactly one office and every caregiver a primary office. Assign them in the app. The list must be empty before the release is called complete; it does not block the steps below.

## Release night

```bash
bash $P counts
```
Keep the output. These are the "before" numbers for I1 and I2.

```bash
bash $P snapshot
```
Run the `export OGEVIA_PRD_SNAPSHOT=...` line it prints.

```bash
bash $P hash
```
Run the `export OGEVIA_EXPECT_JS_SHA256=...` line it prints.

```bash
bash $P migrations
```
**CHANGES PRODUCTION.** For each migration type `PRODUCTION-APPLY-0170`, then `PRODUCTION-APPLY-0171`, and so on to 0188 (no 0186), then `PRODUCTION-READ-0188`. Expect `APPLIED` and `VERIFIED ... after apply.` for each, and `JANUARY-MIGRATIONS-DONE`. It stops at the first migration that is not applied and verified; a failed migration changed nothing. Resume with `FROM=<that migration> bash $P migrations` only once the cause is understood.

```bash
bash $P counts
```
Compare with the first output. Every number must be the same, except "audit events", which may only grow. A difference means stop before `code`.

```bash
bash $P routes
```
Run the `export OGEVIA_EXPECT_ROUTES=...` line it prints.

```bash
bash $P code
```
**CHANGES PRODUCTION.** Type `PRODUCTION-READ-0188`, then `DEPLOY-PRODUCTION-JANUARY`. Expect `PRODUCTION JANUARY RELEASE DEPLOYED` with the route count + 20.

```bash
bash $P web
```
**CHANGES PRODUCTION.** Type `PUBLISH-PRODUCTION-WEB`. Expect `PRODUCTION WEB PUBLISHED`. Keep the `BACKUP FOLDER` name.

```bash
bash $P verify
```
Expect 401 on each listed route, 404 on the held shift-swap route, and the route count + 20.

## Owner acceptance (app.ogevia.com; creates no test data)

1. Sign in works.
2. Caregivers, Clients and the Schedule open and show what they showed before.
3. Monthly hours & billing: one month's totals match what you noted before the release.
4. Office access opens and shows limits Off. Do not turn them on.
5. A caregiver's profile shows the office and travel details.
6. The shift swap action does not appear.

## After acceptance: office limits (separate Owner decision)

```bash
bash $P g1
```
Private output: staff names. It lists, office by office, who keeps sight and who would lose it with limits on, and ends with totals. Grant the offices people need (Office access, in the app), run it again, and turn limits on only when the list is what you intend. `0188` makes lists fast for staff limited to one office; that has not been measured on Production.

## Rollback

Roll back in this order, and only as far as needed. Most problems need only the first two.

| What | Command | Notes |
|---|---|---|
| Website | `bash $P rollback-web` | Type `ROLLBACK-PRODUCTION-WEB`. Same CloudShell session, or restore `WORK` from the backup folder in the release bucket. |
| API code and routes | `bash $P rollback-code` | Type `ROLLBACK-PRODUCTION-JANUARY`. Puts back the template captured just before `code`. If an agency has office limits ON, turn them OFF in the app first. |
| Database | `TO=<migration> bash $P rollback-migrations` | Newest first, one typed word each (`PRODUCTION-ROLLBACK-0188`, ...). **Deletes what people entered through the new features** (office access grants, exceptions, change requests, office profile details). 0171's rollback refuses while any agency has limits on. Prefer leaving the migrations in place: they are inert without the new code. The two tables stay with `ogevia_owner` after a rollback of 0171, which is safe (the previous owner keeps every right). To return them on purpose, run that one rollback as `OGEVIA_RESTORE_TABLE_OWNER=ogevia_admin TO=0171 bash $P rollback-migrations`. |
| Last resort | Restore the snapshot from step `snapshot` | Loses everything entered after the snapshot. Owner decision only. |

## Release checklist, section E (required; from the tracker)

| Row | Required step | Who | State |
|---|---|---|---|
| G10 | Every client has exactly one office and every caregiver a primary office in Production. `bash $P g10` must return no rows before the release is called complete. | Owner or office staff, in the app | Not started |
| G1 | Read and approve the office gain/loss list before turning office limits on. | Owner | After the release |
| I1, I2 | `counts` before and after the migrations; numbers unchanged. | Owner runs; record both outputs | Release night |

## Not in this release

- 0186 and the shift swap (not approved for TEST or Production).
- Turning office limits on.
- Paging of long lists (I7).
