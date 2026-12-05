# Production release plan: Family Portal (migration 0135), alerts by role (migration 0136) and the 2026-12-05 staff screen changes

**Status: PREPARED, NOT RUN, NOT APPROVED.** Nothing here has touched production. No step may run until the owner records a GO reference for the release (`CLAUDE.md`, `docs/TESTING_AND_RELEASE_PROCESS.md`). Each step is separately typed, verified and reversible.

## 1. What this release changes in production

| Part | What the user sees | Server or database change |
|---|---|---|
| Migration 0135 | Nothing by itself | New restricted table `client_family_links` (no grant to any role); column `care_requests.office_review_flag` (existing requests over 8 hours are flagged, never deleted); new functions for the family page; replaced request list/get/cancel/create functions; 8-hour limit (`Maximum request length is 8 hours.`). Additive; rollback file exists and was tested locally and in TEST. |
| Migration 0136 | Alerts go to every manager and scheduler (and administrators and owners), not only ticked recipients | Replaces only the recipient rule of two functions from 0135. Additive; rollback file exists and is tested locally. Needs 0135. |
| API code | Family page returns the client first name (client code when no first name is stored), agency, the 7-day coverage summary and the 14-day schedule; one permanent link per client; Authorization worklist returns client names | **No new route, no IAM, no schedule, no setting.** The new code also runs against a database without 0135 (savepoint, falls back to earlier behaviour). |
| Web | Family Portal page; staff **Care requests**: family link panel, status filter and plain-language statuses; **Authorization worklist** shows client names; **menu back on the left** | Static files only. |

The web publish also ships everything on `main` since the last production web publish (see section 6, UNKNOWN 3).

## 2. Evidence and unknowns (do not skip)

**VERIFIED (repository and owner-pasted records):**
- Release 2 went live in production on 2026-12-02: migrations 0113 to 0133, code, switches (`RELEASE_NIGHT_RECORD.md`).
- 0135 applied and verified in TEST on 2026-12-05 (17 checks, 0 failing); API and web (`familyPortal` stage, release `09cdbfd7`) published to TEST. TEST acceptance is **PARTIAL**: refusal text, coverage summary and first-name caregiver label seen. NOT VERIFIED: header name or client code, same link on repeat and Replace link, 48-hour highlight, staff over-8-hour flag, phone width.
- `PRD_PENDING_LEDGER.sh` now accepts 0135 (added with this plan; syntax-checked only, never run for 0135).

**UNKNOWN (read-only checks in step 1 settle them):**
1. The production ledger today. The tool applies **strictly in numeric order**: if 0134 is not recorded in production, 0135 is refused. `BOUNCE_HANDLING.md` says 0134 was deployed to production on 2026-12-02; the ledger must confirm it.
2. Production route count and Handler code sha now (the `code` step expects the live count).
3. Whether the production web already has the 2026-12-05 staff screens (right-side menu, cover-shift text, visit labels).
4. Which people hold manager or scheduler roles in the production agency (the alert-recipient question, section 7).

## 3. Preconditions (all must be true before step 2)
1. **TEST acceptance for the family page completed with evidence**, including the over-8-hour staff flag and phone width, on the exact commit going to production. Today the TEST build is `09cdbfd7`; this release is a newer commit, so publish it to TEST first (`OGEVIA_SWITCH=familyPortal`, RUNBOOK 2k) and record its `index.js` sha256 for the `code` step (`OGEVIA_EXPECT_JS_SHA256`).
2. PR merged; the production checkout is the merged commit; `release_pins.py check` prints PINS OK; CI green on that commit.
3. A manual production snapshot of `ogevia-prod-postgres`, available and under 24 hours old (`OGEVIA_PRD_SNAPSHOT`).
4. A GO reference from the owner (`OGEVIA_DEPLOY_APPROVAL`, 6 to 64 characters of A-Za-z0-9._-). I do not treat anything else as a GO.

## 4. Order (database first; the code is safe in either order, but the family page shows the new content only after 0135)

**Step 1: read-only.** `PRD_LEDGER_READ.sh` (ledger rows and newest version) and `PRD_PENDING_LEDGER.sh probe 0135`. Expected: 0135 rows 0, prerequisites 0060 and 0061 present, lower migrations missing none, newer applied 0, `VERIFY_PENDING 0135 (absent)` with 0 failing, `ADMIN HOST RESTORED`. Any other output: STOP and report.

**Step 2: snapshot.** `aws rds create-db-snapshot` on `ogevia-prod-postgres`, wait until available (RELEASE_NIGHT.md section 1).

**Step 3: database, two runs in numeric order (0135, then 0136, each with its own verify).**
```bash
OGEVIA_DEPLOY_APPROVAL=<GO reference> OGEVIA_PRD_SNAPSHOT=<snapshot id> OGEVIA_RELEASE_COMMIT=<merged sha> bash $TC/PRD_PENDING_LEDGER.sh apply 0135
bash $TC/PRD_PENDING_LEDGER.sh verify 0135
# then the same two commands for 0136 (type PRODUCTION-APPLY-0136); verify 0136 must show 0 failing
```
Type `PRODUCTION-APPLY-0135`. Expected: "APPLIED 0135 with its ledger row, in one transaction", then "VERIFIED 0135 ... 17 checks, 0 failing". Existing requests longer than 8 hours (if any) get the flag "Duration exceeds 8-hour policy": the apply prints how many; record the number.

**Step 4: code (no switch, no route).** `production-r2-release.sh code` with `OGEVIA_EXPECT_JS_SHA256` from the TEST capture of the same commit and `OGEVIA_EXPECT_ROUTES` set to the production count read in step 1. Expected: only the Handler code changes, route count unchanged.

**Step 5: web.** `production-r2-release.sh web`, type `PUBLISH-PRODUCTION-WEB`. Capture of the previous web is taken first.

**Step 6: smoke test in production (owner, synthetic or real client you choose):** open **Care requests**, **Client family link**, **Show family link** for one client, open it in a private window: the page shows the client's first name (or code), the agency, "Next 7 Days: X of Y", the schedule and the request form; a request over 8 hours is refused. Check the Authorization worklist shows names. Open the menu: it is on the left. Replace the link afterwards if you pasted it anywhere.

## 5. Stop conditions and rollback
Stop and report on: any gate not YES, a probe or verify with a failing check, a route count that differs, a snapshot older than 24 hours, any error you do not recognise. A stop leaves production as it was.

Rollback order: web (`rollback-web`), then code (`rollback-code`), then the database, newest first: `PRD_PENDING_LEDGER.sh rollback 0136` (typed `PRODUCTION-ROLLBACK-0136`; restores the old recipient rule), then `rollback 0135` (typed `PRODUCTION-ROLLBACK-0135`). **The database rollback drops the stored link tokens and the review flags** (every request and link stays; each administrator replaces a client's link once to show it again): a snapshot is required, and the flag counts recorded in step 3 are the reference. Archive every rollback reference off CloudShell with a checksum immediately (the earlier TEST captures were lost when `/tmp` was cleared).

## 6. Items from your 2026-12-05 list, and where each stands
| Item | Status |
|---|---|
| Client name instead of the client code | **Done in code:** the Authorization worklist API now adds `clientName` and the page shows it (code beside it only when two clients share a name; CSV has both columns). Tests: web and API pass locally. Other screens that already show names are unchanged. Anywhere else you still see a code, tell me the screen. NOT VERIFIED in TEST or production. |
| Menu back to the left | **Done in code** (one setting, `MENU_SIDE`). NOT VERIFIED on a device. |
| Family request page has no name | **Explained:** the production family page runs the old code, which has no name. After steps 3 to 5 it shows the client's first name, or the code when no first name is stored. NOT VERIFIED in production. |
| Care requests should show all statuses | **Done in code:** a plain-language status on every row (New request, Offered to caregivers, Caregiver available needs assignment, Assigned to <first name>, Filled, Closed, Cancelled by family) and a Status filter with a count for each state. NOT VERIFIED in a browser. |
| Alerts for everyone with manager or scheduler access | **Done in code (migration 0136 + panel text); see section 7.1.** NOT applied. |
| Unable to approve a care request | **Not diagnosed; see section 7.** |
| Report of every client's schedule | **Not built; see section 7.** |

## 7. Open points that need your answer or evidence
1. **Alert recipients: DONE in code (owner clarification, 2026-12-05).** Root cause (VERIFIED by a local control test): as soon as one person was ticked, only the ticked people were alerted; the manager rule applied only to an empty list, so one saved recipient silenced every other manager and scheduler. Migration 0136 alerts every active Owner, Administrator, Manager and Scheduler for new and cancelled requests; the Care requests panel now says so and lists them (nothing to tick). Seeing and acting on requests was already role based (`care_requests.read` and `care_requests.manage` for these roles, from migration 0011). Deploy order matters for the panel text: apply 0136 before the web. NOT applied to TEST or production; NOT VERIFIED outside local tests.
2. **Unable to approve.** The screenshot shows a request "Offering, 0 available, 1 waiting": the one caregiver (marked "sent") has not answered, and the matches list says nobody is eligible ("Availability not provided"). A request can be assigned only after a caregiver answers available, or by **Offer manually** and then the caregiver's answer. I need the exact message you get and which button you pressed to say whether this is the rule working or a defect.
3. **Per-client schedule report.** There is no report that lists every shift for each client. Please say whether you need a report (client, date range, caregiver, times, hours, export to CSV/Excel) or just the Schedule page filtered by client. A report is new work and I will scope it before building it.

## Addendum 2026-12-05: 0137, 0138 and the `careDecisions` route (PREPARED, NOT RUN, production untouched)
If the owner wants Approve/Reject and started-shift edits in the same production release, the order after 0135 and 0136 is: 0137, then 0138 (each: probe, snapshot, apply with its typed confirmation, verify), then code and web. 0138 also needs a new route (`POST /v1/care-requests/{requestId}/decision`, switch `careDecisions`, route count +1). **`production-r2-release.sh` now has a `decisions` step (and `rollback-decisions`) for the one route: it synthesizes the release commit with `careDecisions` off and on, requires the difference to be exactly one API route (`POST /v1/care-requests/{requestId}/decision`) and nothing else, applies it to the captured live production template, and runs a reviewed change set that must contain exactly that one added route. Needs `OGEVIA_LEDGER_ATTESTED=0138`, a fresh manual snapshot, typed `ENABLE-PRODUCTION-CARE-DECISIONS` (rollback: `ROLLBACK-PRODUCTION-CARE-DECISIONS`), and runs AFTER `code` and `switches`. Tested with synthetic templates (14 tests); NEVER run against production. `PRD_PENDING_LEDGER.sh` already accepts 0135 to 0138 (syntax-checked, not run).** Do this only after TEST acceptance (PROPOSAL.md section 4). Rollback order: web, code, then 0138, 0137, 0136, 0135 (0138 drops the decision columns).
