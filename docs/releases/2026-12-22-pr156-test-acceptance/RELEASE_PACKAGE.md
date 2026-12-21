# Ogevia TEST release package — PR #156 (web increment plus one additive API change, on top of PR #155)

PREPARED. NOT APPROVED. NOT RUN. Nothing here has been merged, deployed, migrated or pinned. Status words: BUILT / TESTED (automated) / DEPLOYED (TEST) / ACCEPTED. Today everything below is BUILT and TESTED only.

## 0. READINESS — four separate statements (revised 2026-12-22; supersedes the earlier "web-only, non-blocking" wording)

**This package does NOT mean the full Ogevia application is complete.** Four things are stated separately:

1. **Web-increment release readiness (PR #156 on TEST).** BUILT and AUTOMATED-TESTED locally (section 9). One correction to section 2: PR #156 is no longer purely web. `apps/sv-api/src/exports.ts` gained an additive, optional `serviceId` filter for the Monthly Calendar CSV (no migration, no new route, no switch). The web build alone sends `serviceId`; an API that has not been redeployed ignores it, so the server-made calendar CSV would list all services until the API is deployed. Deploying the API is an owner-approved step (CDK/Lambda), listed in the approval list below. Web deployment through `TEST_WEB_FIX.sh` is still independent and reversible.
2. **Completion of ALL approved functionality.** NOT COMPLETE. The authoritative five-way classification is the tracker block "2026-12-22 (FULL RECONCILIATION…)" in `docs/ux/REQUIREMENTS-TRACKER.md`. Class 3 (NOT FULLY IMPLEMENTED) still lists work that I am continuing, including items that need a migration (prepared, not applied): pickup-decline feedback, `/checkin` client name, overlap database backstop, `list_my_shifts`, document status precedence, office-recorded visit times, server-stored chart settings. Class 2 and class 4 rows are also open. Only class 5 (two owner deferrals) is excluded.
3. **Owner-controlled dependencies (ONE list).** (a) TEST migration-ledger output (`ledger-check-readonly.sh test`, no infrastructure change) and, if wanted, the security-group window; (b) approval to apply pending migrations 0103–0144 on TEST in order with `TEST_PENDING_LEDGER.sh`; (c) release-pin refresh, only after the scope is confirmed (`refresh-release-pins.sh`, prepared, not run; CI `postgres` stays red on the three pin tests until then, by design); (d) API deploy for the Calendar Service CSV filter; (e) web deploy to TEST; (f) one physical NFC tap (R52); (g) R57 / R58 release approvals; (h) policy decisions C4.2 and C4.3, C3.6, Location filter, G5 Spanish review; (i) R22 / R29 information.
4. **Final integrated TEST acceptance readiness.** NOT READY to request. It needs items 2 and 3 first; nothing is TEST-VERIFIED or ACCEPTED.

New since the first package (all BUILT and AUTOMATED-TESTED, none DEPLOYED): Monthly Calendar Service selector; R68 names; C2.6 corrected-time marker; C4.4 Find caregivers; header global search; Accounts redesign; Chart settings (one store, five chart types, ten palettes plus custom, contrast validation, Save Chart Settings); Agency branding layout. Browser check of these at 390 and 1280 px: `apps/web/e2e/new-screens-responsive.mjs`, 30 checks pass (local Chromium, synthetic data; not a real phone).

## 1. Source commit
- **Application commit (last change to application files, test files excluded):** `0d614750df96c26f3663f3e56f2b21148c777966` on `claude/inspiring-pascal-m27iyc`. Every later commit on the branch changes only documents, tests or the release-pin files.
- **Release commit** = the head of `claude/inspiring-pascal-m27iyc` after the owner-approved pin refresh (section 5). It is recorded in the READY report; deploy only that commit.

## 2. PR dependency chain and merge strategy (VERIFIED from GitHub, 2026-12-21)
| PR | Branch → base | State | Role |
|---|---|---|---|
| #154 | `claude/governance-consolidation` → `main` | open, draft | governance docs. **Never merge** (owner rule). Not part of this release. |
| #155 | `claude/family-portal-test` → `main` | open, draft, head `83b855d7`; CI green (harness, postgres, validate) | Parent Portal release candidate. Its application files equal the pinned TEST release `f47d3349`. |
| #156 | `claude/inspiring-pascal-m27iyc` → `claude/family-portal-test` | open, draft | isolated dev branch; contains all of #155 (head of #155 is an ancestor: VERIFIED with `git merge-base --is-ancestor`), plus its own commits (60 at the time of writing). |
- **TEST needs no merge.** The TEST scripts deploy a checked-out commit; the owner checks out the #156 release commit. `main` is untouched and PR #155 stays draft.
- **Later, for production only (not requested now):** the owner merges #155 with "Create a merge commit" (see `docs/releases/2026-12-20-parent-portal-pilot/G2_MERGE_READINESS_CHECK.md`), then retargets #156 to `main`. Do not squash #155, which would drop the pinned commits from `main`'s history.
- **What #156 changes relative to #155 (VERIFIED by diff):** 114 web files; no change under `apps/sv-api`, `packages/`, `infra/aws/lib`, `infra/aws/db`; no new migration; no new API route; no switch change. Also added: tooling and tests under `infra/aws/scripts` and `infra/aws/test`, and documents. **The TEST deployment is therefore web-only.**

## 3. Features included (BUILT, TESTED)
Manager Dashboard: unified Action Queue (one definition on Dashboard, Schedule, Action needed; every issue opens its record and the client calendar); Utilisation tab (full-month ranges, county, client primary office, service, status, payer; Currently available vs Historical unused vs Scheduled/reserved kept separate; terminology Worked / Verified / Billable / Billing-Approved); operations clean-up (duplicate hours cards and dollar chart removed; Financial tab for owners); People KPIs and Workforce on one county scope; caregiver office filter; compliance summary; eligibility/availability/capacity separation; Services and qualifications on the caregiver record; Reports reconciliation (Dashboard, Scheduling, Authorisations, Client utilisation, Action tier); exports record filters and definitions. Caregiver Portal and Parent Portal: Spanish and error-text corrections from #156 (see its commit list). Role views: manager sees no dollar amounts; owner with `billing.read` does.
Not changed, regression-tested: Schedule with client filter (primary client calendar), visit verification, authorisation and scheduling rules, Parent Portal signing, Client Management.

## 4. Migration dependencies (VERIFIED from code; TEST ledger state UNKNOWN)
No migration is required to deploy this release. Applied-in-production baseline is 0001–0138 (minus 0108). Features that need a pending migration, and what the page does without it:
| Feature | Needs (pending) | Route switch | Without it |
|---|---|---|---|
| County / office filters, Workforce office scope | 0110, 0111 (and 0113, 0118 for service county) | `offices`, `officeAssignments` (`/v1/people-facets`, `/v1/offices`) | filters show "Unavailable"; no zero totals, no unfiltered table |
| Payer filter, worklist reconciliation | 0125 | `authorizationWorklist` | payer filter blocked with an explanation; check marked unavailable |
| Dashboard hours by office | 0132 | none (two-argument fallback) | office filter falls back |
| Hours columns, document readiness, readiness | 0079, 0041, 0042 | none | already in production |
| Parent Portal / language | 0135–0144 | `familyAccess`, `familySigning`, `language` | as released with #155 (TEST already runs it) |
Check what TEST has (read-only): `bash infra/aws/slice/ledger-check-readonly.sh test`, or `TEST_PENDING_LEDGER.sh probe <nnnn>` per migration. If a needed migration is missing and the owner wants that feature on TEST, apply in numeric order using the existing tested helper with its prerequisites table: `docs/releases/2026-11-20-test-plan/toolchain/TEST_PENDING_LEDGER.sh probe|apply|verify|rollback <nnnn>` (needs `OGEVIA_DEPLOY_APPROVAL`, a fresh RDS snapshot of `ogevia-postgres`; each apply is one transaction recording version, file name and SHA-256; rollback runs the down script and removes the row atomically; roll back newest first). Switch turn-on uses the existing `TEST_H3_OFFICES.sh`, `TEST_H7_OFFICE_ASSIGNMENTS.sh`, `TEST_R2_N8_SWITCH.sh`; those redeploy API routes and need their own approval, so they are OUT of this web-only package.

## 5. Release-pin procedure (PREPARED; owner approval required to run)
- Cause (VERIFIED): `infra/aws/test/release-pins.test.ts` pins the application commit `f47d33497dff` of the earlier TEST release and fails when application files change. #156 changes 114 web files on purpose, so the CI `postgres` job fails on that one test (VERIFIED on `09016e10`, `3318cc29`, `1722af52`: the only failing assertion is "application files changed since the pinned commit"). All other tests in that job pass.
- Procedure: freeze application code at `0d614750…` (or a later application commit if one is made), then on the #156 branch only run `APP=<40-hex> bash docs/releases/2026-12-22-pr156-test-acceptance/refresh-release-pins.sh`. It refuses a wrong branch, a dirty tree or application changes after `APP`; regenerates `PINS_0109.json` and `PINS_0110.json` (only `applicationCommit` changes, every hash recomputed) and `PINNED` in the test; runs `release_pins.py check` and the pin test; leaves the three files uncommitted for review. DRY-RUN VERIFIED on a scratch worktree: `PINS OK`, 5 pin tests pass; the scratch copy was deleted.
- Never run it on PR #155 (its pin must stay `f47d3349` for the production pilot checks `G2`/`G3`).

## 6. Environment variables and release switches
- Web build for TEST is produced by the existing script `docs/releases/2026-11-20-test-plan/toolchain/TEST_WEB_FIX.sh` (calls `infra/aws/scripts/deploy-test-slice.sh web` with `VITE_APP_VERSION=<release commit>`; the bundle must show `VITE_APP_ENV:"test"`; `config.json` must be unchanged). No new variable is introduced by #156 (VERIFIED: `grep` of `VITE_*` use in changed files finds none new). Cognito and API URLs come from the TEST `config.json`.
- Switches: none changed. Required operator variables: `REPO`, `OGEVIA_RELEASE_COMMIT`, `WORK`, `OGEVIA_DEPLOY_APPROVAL` (6–64 characters `A-Za-z0-9._-`, chosen by the owner).
- API paths used by the new web code: 52 distinct `/v1/…` paths, all present in `apps/sv-api/src/routes.ts` (VERIFIED). Three sit behind switches (`offices`, `officeAssignments`, `authorizationWorklist`) and degrade with an explicit message when off (TESTED).

## 7. TEST deployment runbook (owner runs in AWS CloudShell, account 300094796789, us-west-2; I read each output)
0. Read-only: `OUT=$HOME/ogevia-inventory-$(date -u +%Y%m%dT%H%M%SZ) bash TEST_INVENTORY.sh` and `bash infra/aws/slice/ledger-check-readonly.sh test` (no resource or security-group change). Stop on any `STOP:` line.
1. Clone, check out the release commit; `python3 docs/releases/2026-11-20-test-plan/toolchain/release_pins.py check` must print `PINS OK`.
2. `REPO=<checkout> OGEVIA_RELEASE_COMMIT=<release commit> WORK=/tmp/webfix OGEVIA_DEPLOY_APPROVAL=<owner reference> bash docs/releases/2026-11-20-test-plan/toolchain/TEST_WEB_FIX.sh deploy` — captures the live TEST web files first (rollback reference), asks for a typed confirmation, uploads with no delete, invalidates CloudFront, then verifies the commit stamp, `built for TEST` and an unchanged `config.json`.
3. Acceptance: section 9 of this package (README checklist), signed in with synthetic TEST users only.

## 8. Rollback
- **Web (the only change):** same environment, `… TEST_WEB_FIX.sh rollback-web` (typed `ROLLBACK-TEST-WEB`) restores the captured pre-release `index.html` and assets; nothing is deleted; `config.json` untouched. Allow about a minute for CloudFront.
- **Database:** nothing to roll back (no migration in this package). If the owner separately applies a pending migration, use `TEST_PENDING_LEDGER.sh rollback <nnnn>`, newest first, after the fresh snapshot.
- Production is never touched by any command in this package.

## 9. Verification evidence (all LOCAL / automated; run on application commit `0d614750`; none of it proves the deployed TEST environment)
| Check | Result |
|---|---|
| `pnpm typecheck` | 7/7 tasks pass |
| `pnpm lint` | 6/6 tasks pass |
| Web unit/component/role/permission/scheduling/reconciliation tests (`apps/web`, vitest) | 216 files, 1864 tests pass |
| `@carelik/shared`, `auth`, `ui`, `sv-api` unit tests (`turbo test --force`) | 15/120, 10/155, 20/73, 13/151 files/tests pass |
| `apps/sv-api` API tests against a real local PostgreSQL 16 (`test:db`: tenant isolation sweep, permissions, scheduling, authorisation, visits, billing approval, family access) | 60 files, 319 tests pass |
| `infra/aws` database tests (`test:db`, PostgreSQL 16) | 161 files, 1620 tests pass |
| `infra/aws` unit tests | 101 of 102 files pass; the one failing file is `test/release-pins.test.ts` (3 tests): "application files changed since the pinned commit f47d33497dff" = the expected release-pin guard, section 5 |
| Headless Chromium, production bundle, synthetic data, 390 px and 1280 px (`reports-dashboard-responsive.mjs`) | 48 checks pass, 0 fail (Dashboard, Needs action, hours, Utilisation, Workforce, Reports; no sideways scroll; touch sizes; totals agree) |
| Headless Chromium Parent Portal at 390 px (`family-mobile.mjs`) | 0 failures |
| `readiness-mobile.mjs`, `aws-slice-smoke.mjs` | TIME OUT waiting for an element — **the same timeouts occur on the unmodified PR #155 build**, so these two scripts are stale against the accepted UI, not a #156 regression. Their areas are covered by the unit and DB suites above. Listed as a known limitation. |
| Environment | local DB tests run on PostgreSQL 16; CI runs PostgreSQL 18 (CI is the authoritative DB run). The CI-only TLS and `pg_dump` 18 steps were not reproduced locally. |
| Not done | real-device phone testing; deployed TEST behaviour; email/SMS delivery |
CI results on GitHub for the final commit are stated in the READY report.

## 10. Classification
| Item | Class |
|---|---|
| CI `postgres` red only on the release-pin test | **RELEASE BLOCKER for a green CI** — cleared by the pin refresh in section 5 (owner approval). Not a code defect. |
| TEST migration ledger not yet supplied | **not a blocker for deploying the web increment** (features degrade explicitly). Needed only to decide which filters will show data on TEST. |
| Real-device phone test; email/SMS delivery; deployed behaviour | **Open verification**, performed during TEST acceptance; not claimed. |
| C2.6 office-corrected times in the calendar | BUILT (web, from the existing correction record); office-RECORDED visit times still class 3 (needs a visit-source field) |
| Partial-month utilisation ranges (owner-deferred); payer per authorisation row; month-end snapshot; responsible-shift-office; training types beyond CPR/TB; server-side nav tier counts; pickup-decline feedback; `/checkin` client name; shift-overlap DB backstop; `list_my_shifts` | CLASS 3, not optional: partial-month ranges are the only owner-deferred item; the rest are approved work still to be built, with migration prepared and applied only on owner approval |
| Service-approval check default OFF (C4.3); per-agency 8/40 hour policy (C4.2) | owner business decisions; unchanged by this release |
