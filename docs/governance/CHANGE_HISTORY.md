# Change history (directive requirement 6; one place, no second tracker)

Compiled 2026-12-19. Three layers, so nothing is overwritten and each change can be traced:

1. **Per requirement:** the `History` and `Impl ref` cells of each row in the section register (`docs/ux/REQUIREMENTS-TRACKER.md`, "Section register") and the dated change log in that file (2026-11-10 onward).
2. **Per pull request:** the ledger below, taken from GitHub's own record (REST API, read 2026-12-19). It lists all 153 PRs ever opened: 113 merged, 35 open, 5 closed unmerged. "Requirement IDs" and "Migrations" are only those that the PR title or body names; 71 of the 113 merged PRs name neither, so for them the requirement link is **not recorded** and is not guessed. A blank is a gap, not a statement that no requirement applies.
3. **Per release / deployment:** `docs/governance/RELEASE_REGISTER.md` (environment, commit, migrations, evidence level, owner acceptances).

**What this ledger does not contain:** for each PR the original behaviour, reason, files affected, test results, independent review and owner acceptance are not repeated here; they live in the PR itself (link below), the register row and the release record. Agent column is inferred from the branch prefix only (`claude/` = Claude Code, `codex/` = Codex); the repository does not record which agent wrote a commit on other branches. Before 2026-11-10 (when the tracker started) history is at PR level only. An accurate commit-level history needs full git history, which this shallow clone lacks.

## Entry rule for every future change

Add one line to the register row's `History` cell and one row below when the PR opens; fields: date requested, requirement ID, original behaviour, requested change, reason, files affected (PR link), agent or developer, commit/PR, test result (name, pass/fail, CI run), environment, independent review (reviewer, date, finding), owner acceptance, final result. Do not edit an earlier entry; add a dated correction.

## PR ledger (all 153; oldest first)

PR link pattern: `https://github.com/socalcaresservices/CarelikGlobal/pull/<number>`.

| PR | Date (merged, else opened) | State | Branch | Agent (from branch) | Title | Requirement IDs named | Migrations named | Merge or head commit |
|---|---|---|---|---|---|---|---|---|
| #1 | 2026-08-13 | CLOSED | `agent/ogevia-stabilization` | agent (branch prefix agent/) | Stabilize Ogevia routing and agency settings | — | — | `684201cc` |
| #2 | 2026-08-13 | CLOSED | `chatgpt/shift-verification-v2` | unspecified | Shift Verification v2: 4-step locked caregiver flow | — | — | `09a0e4ab` |
| #3 | 2026-08-14 | MERGED | `chatgpt/candidates-hiring-v1-build` | unspecified | Complete and secure Candidate/Hiring V1 | — | — | `9f307b3c` |
| #4 | 2026-08-14 | MERGED | `codex/fix-platform-admin-link` | Codex | Fix Platform Admin navigation from marketing site | — | — | `37bad309` |
| #5 | 2026-08-14 | MERGED | `codex/fix-demo-preview-routing` | Codex | Fix isolated demo preview routing | — | — | `246b2451` |
| #6 | 2026-08-14 | CLOSED | `codex/fix-client-shift-requests` | Codex | Fix client shift requests and workforce scheduling saves | — | — | `c91aaa6e` |
| #7 | 2026-08-16 | MERGED | `codex/mvp-stabilization-3pass` | Codex | Complete Ogevia MVP operational stabilization | — | — | `7d5e3aba` |
| #8 | 2026-08-17 | MERGED | `codex/streamlined-tenant-access` | Codex | Enforce streamlined tenant access and caregiver revocation | — | — | `e95a0af3` |
| #9 | 2026-08-18 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 0: reconcile git/production migrations, redact PII, add security review gate | — | — | `ede908ec` |
| #10 | 2026-08-18 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 1: close both P0 issues (org-status enforcement + scheduling cap/overlap bypass) | — | — | `106953b1` |
| #11 | 2026-08-20 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Close self-referential organizations.status bypass on caregiver reads | — | — | `574f58cc` |
| #12 | 2026-08-20 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 2: retire legacy caregiver_credentials table | — | — | `73d783dc` |
| #13 | 2026-08-20 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 2: repoint CareScore matcher onto workforce records | — | — | `eddc2975` |
| #14 | 2026-08-20 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 2: restore visit history and client assignments to Care Team detail | — | — | `1b55eed1` |
| #15 | 2026-08-20 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 2/3: naming pass, plus three missing Command Center signals | — | — | `4967c93a` |
| #16 | 2026-08-20 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 3: move Services management into Settings | — | — | `7d857590` |
| #17 | 2026-08-20 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 3: add incident types settings catalog | — | — | `2ed6b9ec` |
| #18 | 2026-08-20 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 3: add CSV export to credentials, authorizations, and incidents | — | — | `672d7b48` |
| #19 | 2026-08-20 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 3: add candidate pipeline funnel report | — | — | `30d82cb5` |
| #20 | 2026-08-20 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 3: add CSV export to the audit trail report | — | — | `63e74269` |
| #21 | 2026-08-20 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 3: add scheduled vs delivered hours report | — | — | `12314991` |
| #22 | 2026-08-20 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 3: surface uncovered schedules on the Schedule page | — | — | `9ab03434` |
| #23 | 2026-08-20 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 3: add exception visits report | — | — | `7032bbec` |
| #24 | 2026-08-20 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 4: wrap auth.uid() as (select auth.uid()) in 12 RLS policies | — | — | `6806737c` |
| #25 | 2026-08-20 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 4: add covering indexes for 80 unindexed foreign keys | — | — | `09df1049` |
| #26 | 2026-08-20 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 4: consolidate 29 multiple_permissive_policies findings | — | — | `79cae57f` |
| #27 | 2026-08-21 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 4: add the platform dashboard | — | — | `98912115` |
| #28 | 2026-08-21 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 4: add the Stripe billing portal | — | — | `6297df3b` |
| #29 | 2026-08-21 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 4: add the platform system health page | — | — | `3b6ff9ea` |
| #30 | 2026-08-21 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 4: bounded recurring scheduling + call-out/reassignment workflow | — | — | `b2f745fb` |
| #31 | 2026-08-21 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Stage 4: add a synthetic pilot organization fixture | — | — | `9939a072` |
| #32 | 2026-08-21 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Add caregiver_code, closing a tracking-ID gap with clients | — | — | `423c9256` |
| #33 | 2026-08-21 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Fix manual candidate creation and make Client ID visible everywhere | — | — | `3987a39c` |
| #34 | 2026-08-21 | MERGED | `claude/reassign-shift-no-login-fix` | Claude Code | Widen reassign_shift to accept caregivers without a login | — | — | `0e30cbe2` |
| #35 | 2026-08-21 | MERGED | `claude/update-candidate-hiring-prd` | Claude Code | Refresh Candidate Hiring PRD for the manual-entry and transfer fixes | — | — | `737f95af` |
| #36 | 2026-08-21 | MERGED | `claude/care-team-position-and-no-login-fixes` | Claude Code | Editable/consistent Position, plus two real no-login caregiver crashes found in E2E testing | — | — | `dc90ffe7` |
| #37 | 2026-08-22 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | CareScore-ranked scheduling, shift SMS notifications, and self-service shift claiming | — | — | `0b711125` |
| #38 | 2026-08-23 | MERGED | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Per-authorization billing rates and a Biller approve/submit workflow | — | — | `976564d6` |
| #39 | 2026-08-23 | MERGED | `claude/ogevia-connected-scheduling` | Claude Code | Stabilize scheduling: confirmed hours, eligibility, duplicate guard, real availability matching | — | — | `66dadd45` |
| #40 | 2026-08-23 | MERGED | `claude/client-address-fields` | Claude Code | Add structured address fields to the Add Client form | — | — | `6596c5db` |
| #41 | 2026-08-23 | MERGED | `claude/client-caregiver-workflow-repair` | Claude Code | Fix client/caregiver saves silently targeting the wrong organization | — | — | `8d094e4a` |
| #42 | 2026-08-24 | MERGED | `claude/fix-org-provider-persist-race` | Claude Code | Fix a race in the org-persist fix that could poison a new account's storage key | — | — | `1feb3729` |
| #43 | 2026-08-24 | OPEN | `claude/ogevia-readiness-audit-gk6wi9` | Claude Code | Implement subscriber-controlled support access workflow | — | — | `fc039073` |
| #44 | 2026-08-24 | MERGED | `codex/service-verification-v3` | Codex | Service Verification v3: assigned-client mobile flow and manager calendar | — | — | `09a08681` |
| #45 | 2026-08-25 | MERGED | `codex/role-aware-mobile-access` | Codex | Fix owner/manager landing, caregiver access, and mobile branding | — | — | `1a7b6edc` |
| #46 | 2026-08-25 | MERGED | `codex/manager-financial-boundary` | Codex | Separate manager financial access and simplify client records | — | — | `4ffa6f96` |
| #47 | 2026-08-25 | MERGED | `codex/scheduling-report-ux` | Codex | Simplify scheduling and operational reporting UX | — | — | `a8840481` |
| #48 | 2026-08-28 | MERGED | `fix/visit-verification-share-link` | unspecified (branch prefix fix/) | Expose a sendable Visit Verification link to agency staff | — | — | `58d9ccd0` |
| #49 | 2026-08-28 | MERGED | `fix/visit-link-on-schedule` | unspecified (branch prefix fix/) | Show the Visit Verification link directly on Schedule | — | — | `110ace02` |
| #50 | 2026-08-28 | MERGED | `docs/ogevia-operations-prd` | unspecified | Add Ogevia Operations PRD and document Visit Verification sharing | — | — | `d4173740` |
| #51 | 2026-10-02 | OPEN (draft) | `feature/reporting-acceptance-improvements` | unspecified (branch prefix feature/) | Reporting acceptance improvements: service-separated calendars and audit reports | — | 0010 | `4c972054` |
| #52 | 2026-10-02 | OPEN (draft) | `feature/care-request-availability` | unspecified (branch prefix feature/) | Care requests: self-service links, availability, assignment and coverage | — | 0011 | `10c38124` |
| #53 | 2026-10-02 | OPEN | `fix/matching-missing-data-credit` | unspecified (branch prefix fix/) | CareScore: missing caregiver data earns no match credit, and is named | — | — | `86164496` |
| #54 | 2026-10-02 | OPEN | `fix/caregiver-record-skills` | unspecified (branch prefix fix/) | Caregiver skills on the workforce record, so caregivers without a login can be matched on skills | — | — | `1b3af4cc` |
| #55 | 2026-10-02 | OPEN | `fix/overnight-availability` | unspecified (branch prefix fix/) | Overnight availability and requested shifts (e.g. 22:00–06:00) | — | — | `fb0adf7d` |
| #56 | 2026-10-02 | OPEN | `fix/utilization-breakdown` | unspecified (branch prefix fix/) | Client operations: month hours by source (requested, scheduled, worked, confirmed, billable, remaining, projec | — | — | `5f335be1` |
| #57 | 2026-10-02 | OPEN | `fix/incident-multiple-categories` | unspecified (branch prefix fix/) | Incidents can have more than one category | — | — | `f7fa11c5` |
| #58 | 2026-10-02 | OPEN | `fix/caregiver-services-areas` | unspecified (branch prefix fix/) | Record caregiver services and preferred cities; note them in CareScore matches | — | — | `c149a6fb` |
| #59 | 2026-10-03 | MERGED | `fix/link-visits-to-shifts` | unspecified (branch prefix fix/) | Link Service Verification visits to the scheduled shift they deliver | — | — | `0f4a5346` |
| #60 | 2026-10-03 | OPEN | `fix/aws-link-visits-to-shifts` | unspecified (branch prefix fix/) | AWS: link visits to their scheduled shift and release the reservation when signed | — | 0013 | `a8c4f504` |
| #61 | 2026-10-03 | MERGED | `fix/shift-based-visit-access` | unspecified (branch prefix fix/) | Let a caregiver clock in for a client they are scheduled to serve now | — | — | `466e5fe4` |
| #62 | 2026-10-03 | OPEN | `fix/aws-shift-based-visit-access` | unspecified (branch prefix fix/) | AWS: let a caregiver clock in for a client they are scheduled to serve now | — | 0013,0014 | `f5e6db67` |
| #63 | 2026-10-03 | MERGED | `fix/missed-clock-out-report` | unspecified (branch prefix fix/) | Report Center: list missed clock-outs and unconfirmed visits under Exceptions | — | — | `b8b6f5d4` |
| #64 | 2026-10-03 | OPEN | `fix/aws-missed-clock-out-report` | unspecified (branch prefix fix/) | AWS Report Center: list missed clock-outs and unconfirmed visits under Exceptions | — | 0013 | `e5c3ada4` |
| #65 | 2026-10-03 | MERGED | `fix/manager-close-missed-visit` | unspecified (branch prefix fix/) | Let a visit manager close a missed clock-out with the actual Time Out | — | — | `2ddd3225` |
| #66 | 2026-10-03 | OPEN | `fix/aws-manager-close-missed-visit` | unspecified (branch prefix fix/) | AWS: let a visit manager close a missed clock-out with the actual Time Out | — | 0015 | `adc20fda` |
| #67 | 2026-10-03 | OPEN | `fix/aws-remaining-hours` | unspecified (branch prefix fix/) | AWS monthly summary: remaining hours subtract scheduled (reserved) time | — | 0016 | `a9f3b65e` |
| #68 | 2026-10-07 | MERGED | `claude/phase3-cognito-auth` | Claude Code | AWS foundation: PostgreSQL Service Verification + Cognito auth (merge path for #51/#52) | — | 0001,0008,0009 | `4ed681ab` |
| #69 | 2026-10-07 | MERGED | `claude/visit-verification-redesign-bmzyh7` | Claude Code | docs: Add comprehensive pilot-to-production AWS deployment documentation | — | — | `4e20cd20` |
| #70 | 2026-10-07 | MERGED | `claude/prd-into-main` | Claude Code | Bring prd-database-path into main (merged with main's visit redesign) | — | 0013 | `a59a4b8b` |
| #71 | 2026-10-08 | OPEN | `claude/operating-record-correction` | Claude Code | docs: correct the operating record and add an environments page | — | — | `60f9b90e` |
| #72 | 2026-10-08 | OPEN | `claude/aws-go-live-runbook` | Claude Code | docs(aws): go-live runbook for switching app.ogevia.com to the AWS production build | — | — | `c9aab668` |
| #73 | 2026-10-08 | OPEN | `claude/phase7-prd-prep` | Claude Code | docs(aws): prepare Phase 7 fixes and the read-only check for the production deploy | — | — | `98d1c959` |
| #75 | 2026-10-09 | CLOSED | `claude/festive-keller-0iz16g` | Claude Code | Workflow navigation, Authorizations section on the client page, GET /v1/clients/{clientId} | — | — | `3d9c3c24` |
| #76 | 2026-10-10 | MERGED | `feature/caregiver-readiness` | unspecified (branch prefix feature/) | Caregiver readiness: complete manual assignment and administrator review | — | 0039,0041,0043 | `3052a4dd` |
| #77 | 2026-10-10 | MERGED | `review/pr76-followups` | unspecified | Review follow-ups to #76: manual care-request offers (0045), visit-start availability (0046), recovery-set res | — | 0038,0039,0041,0044,0045,0046 | `24eabe22` |
| #78 | 2026-10-11 | MERGED | `claude/zealous-johnson-yfhydv` | Claude Code | Availability override: one shift, one use (0047); account status and Admin enable/disable (0048) | — | 0039,0046,0047,0048 | `9169ad1b` |
| #79 | 2026-10-11 | MERGED | `claude/zealous-johnson-yfhydv` | Claude Code | test(web): give the cold first render time in two tests that failed on the slow production deploy shell | — | 0047,0048 | `1639cf65` |
| #80 | 2026-10-11 | MERGED | `claude/fix-rounding-midnight-test` | Claude Code | test(db): fix rounding-regression test that fails in the first 50 minutes after Los Angeles midnight | — | — | `0b7bc165` |
| #81 | 2026-10-11 | MERGED | `claude/fix-month-boundary-tests` | Claude Code | test(db): make three database tests independent of the month boundary | — | 0006,0018 | `a2d249b0` |
| #82 | 2026-10-11 | MERGED | `claude/fix-evening-next-scheduled-test` | Claude Code | test(db): keep the next-scheduled-service shifts on the local day near midnight | — | 0017 | `b9a6130e` |
| #83 | 2026-10-11 | MERGED | `claude/fix-client-detail-test-readiness` | Claude Code | test(web): wait for the loaded client before editing in the client-detail edit test | — | — | `32fc4ea6` |
| #84 | 2026-10-11 | MERGED | `claude/fix-dst-shifts-test` | Claude Code | test(db): pick a shift window that exists once in local time on daylight-saving days | — | 0035 | `44cd262b` |
| #85 | 2026-10-11 | MERGED | `claude/fix-dst-hire-outage-tests` | Claude Code | test(db): make the hire-type and outage tests independent of daylight-saving hours | — | 0035 | `7b3a1296` |
| #86 | 2026-10-11 | MERGED | `claude/record-deployment-decision-1639cf6` | Claude Code | docs(releases): record the owner decision to deploy 1639cf6 and the enforcement activation rule | — | 0047,0048 | `5e711d92` |
| #87 | 2026-10-14 | MERGED | `claude/determined-goodall-syvv7s` | Claude Code | Migrations 0049 to 0052 (F1 fix, Wave 1, single-bucket fix), release process, local harness and 0047-0049 depl | — | 0001,0044,0046,0047,0048,0049 | `63de403f` |
| #88 | 2026-10-14 | MERGED | `claude/fix-review-double-count` | Claude Code | Migration 0052: count a minute once for scheduled visits in review (D2) [stacked on #87] | — | 0049,0052 | `c1903b18` |
| #89 | 2026-10-14 | MERGED | `claude/ux-ui-simplification` | Claude Code | UI-only: readiness table, client List/Cards views, shorter copy with Details | — | — | `c320a36b` |
| #90 | 2026-10-14 | MERGED | `claude/post-merge-hotfix-safety` | Claude Code | docs: post-merge verification record, hotfix-base rule, smoke.py pre-pilot task | — | 0047,0050,0052 | `0d63fd9d` |
| #91 | 2026-10-14 | MERGED | `claude/wave1-release-checklist` | Claude Code | docs: Wave 1 release checklist (Phase A complete, B partial, C-F open) | — | 0047,0049,0050,0052 | `b46bd409` |
| #92 | 2026-10-14 | MERGED | `claude/smoke-unscheduled` | Claude Code | test(smoke): start unscheduled visits with a reason and expect administrator review (0050) | — | 0050 | `17480ddd` |
| #93 | 2026-10-14 | MERGED | `claude/smoke-seed-availability` | Claude Code | test(smoke): assert the availability approval rule instead of writing availability directly | — | 0039 | `484135df` |
| #94 | 2026-10-14 | MERGED | `claude/pilot-readiness-closure` | Claude Code | Pilot readiness closure: tests, smoke updates, read-only preflight, pilot procedure docs | — | 0047,0049,0052 | `12b5d4b3` |
| #95 | 2026-10-14 | MERGED | `claude/owner-sheet-main` | Claude Code | docs: owner action sheet now references main (PR #94 merged) | — | — | `9d710eb2` |
| #96 | 2026-10-14 | MERGED | `claude/docs-pushed-status` | Claude Code | docs: record that the pilot-readiness work was merged to main (PR #94, #95) | — | — | `b8bbecfd` |
| #97 | 2026-10-14 | MERGED | `claude/preflight-lambda-discovery` | Claude Code | fix(preflight): find the API handler Lambda by logical id; clear error instead of IndexError | — | — | `d82fefcd` |
| #98 | 2026-10-15 | OPEN | `claude/phase-c-0052-approval` | Claude Code | docs: record the owner's Phase C statement for Release 0052 (pilot/test only) | — | 0052 | `d125a7ff` |
| #99 | 2026-10-16 | OPEN | `claude/determined-ptolemy-1fhyet` | Claude Code | TEST web release: always label TEST, TEST-only release script with guards, rollback and tests | — | 0026,0036,0037,0046,0052 | `ab229688` |
| #100 | 2026-10-18 | OPEN (draft) | `claude/ogevia-rc-3159e52` | Claude Code | DO NOT MERGE: Ogevia release candidate 3159e52 (migrations 0053-0077), CI gate for TEST | — | 0033,0041,0052,0053,0076,0077 | `4eb2082b` |
| #101 | 2026-10-18 | OPEN (draft) | `claude/ogevia-operator-3159e52` | Claude Code | DO NOT MERGE: operator review package for candidate 3159e52 (TEST migration wrapper, procedure, snapshot-resto | — | 0053,0077 | `75c1ace9` |
| #102 | 2026-10-25 | MERGED | `claude/custom-domains-prd-4f4488c` | Claude Code | feat(infra): permanent hostnames as code (merge into main, with the validated CI fixes) | — | — | `466f8ac9` |
| #103 | 2026-10-23 | OPEN (draft) | `claude/custom-domains-pilot-e80b770` | Claude Code | DRAFT reference: permanent hostnames on the pilot baseline e80b770 (do not merge) | — | — | `8e139f44` |
| #104 | 2026-10-23 | OPEN | `claude/production-no-demo-data` | Claude Code | feat(db): clear linked test records of retained inactive clients (never bypasses a protection); seeds refuse n | — | — | `8aeb6f3b` |
| #105 | 2026-10-25 | OPEN (draft) | `claude/review-lineage-lock-race-test-fix` | Claude Code | DRAFT (CI validation only, do not merge): lineage-lock-race test expects the 0085 no-op for a repeated void | — | 0082,0085 | `e66cceac` |
| #106 | 2026-10-26 | CLOSED | `claude/redesign-review-nav-ui` | Claude Code | Staff management and redesigned navigation: TEST-accepted code, production enablement and production operator  | — | 0001,0085,0086 | `2c1df479` |
| #107 | 2026-10-28 | OPEN (draft) | `claude/magical-lovelace-9y5ras` | Claude Code | DRAFT (CI validation only, do not merge): staff invitation acceptance fix (0087: M-1, L-1, L-2, L-3) on the re | — | 0001,0085,0086,0087 | `272ce9e3` |
| #108 | 2026-11-10 | OPEN (draft) | `claude/ogevia-ux-audit-redesign-w36cov` | Claude Code | DRAFT: Reconcile accepted TEST features with UX redesign and isolated release | R6 | 0001,0102,0103,0107 | `c08814f9` |
| #109 | 2026-11-15 | OPEN (draft) | `claude/keen-hawking-e9o2jg` | Claude Code | Enable the sign-in override for production: two-route release (DEPLOYED and ACCEPTED 2026-11-15) | — | 0103,0108 | `a2b75e18` |
| #110 | 2026-11-15 | OPEN (draft) | `claude/peaceful-clarke-uw8l1h` | Claude Code | Add save-to-phone help to the public care request page | — | — | `e98825cb` |
| #111 | 2026-11-18 | MERGED | `claude/ogevia-app-icon-link-preview` | Claude Code | Add Ogevia app icon and link preview | — | — | `76e2b8ad` |
| #112 | 2026-11-18 | MERGED | `claude/dashboard-caregiver-names-palettes` | Claude Code | Dashboard: caregiver names on document rows; Primary and Ogevia chart colors | R32,R33 | — | `3fb6a6d7` |
| #113 | 2026-11-21 | MERGED | `claude/ops-fixes-requests-documents-sorting` | Claude Code | Care requests, document request cancel, client calendar and table sorting (0109 pending, switch off) | R34,R35,R36,R37,R38 | 0108,0109 | `2b07ae43` |
| #114 | 2026-11-20 | MERGED | `claude/sharp-mendel-sy1p24` | Claude Code | Go-live items 1-10: exports, picker, drawer, refreshes, filtering, home, mobile, refusals | — | — | `96dd96a4` |
| #115 | 2026-11-20 | MERGED | `claude/sharp-mendel-sy1p24` | Claude Code | DEV validation plan and sign-off checklist for PR #113 at 96dd96a | — | 0109 | `784c3b60` |
| #116 | 2026-11-20 | MERGED | `claude/sharp-mendel-sy1p24` | Claude Code | TEST deployment plan for PR #113 at 96dd96a (prepared, not run) | — | 0107,0109 | `88426e8c` |
| #117 | 2026-11-20 | MERGED | `claude/sharp-mendel-sy1p24` | Claude Code | TEST release toolchain for 0109, pins at 88426e8, and the GO/NO-GO report (not run against AWS) | — | 0107,0109 | `cf719ce3` |
| #118 | 2026-11-20 | MERGED | `claude/sharp-mendel-sy1p24` | Claude Code | Operator handoff for the TEST release (Phase H1 ready, Phase H2 gated) | — | 0109 | `33a805e3` |
| #119 | 2026-11-20 | MERGED | `claude/sharp-mendel-sy1p24` | Claude Code | Fix a CI race in the candidate availability test | — | — | `ef90a2a4` |
| #120 | 2026-11-20 | OPEN (draft) | `claude/sharp-mendel-sy1p24` | Claude Code | Phase H2a: read-only TEST comparison before any deployment | — | 0102,0109 | `b49ed3b0` |
| #121 | 2026-11-22 | OPEN (draft) | `codex/cover-shift-text` | Codex | Add copyable cover-shift texts in Ogevia | — | — | `de7b9887` |
| #122 | 2026-11-23 | OPEN (draft) | `claude/magical-rubin-d40thi` | Claude Code | Open Shifts board and automatic SMS (migration 0086; SMS off, mock transport) | — | 0085,0086 | `cbceb5f7` |
| #123 | 2026-11-23 | MERGED | `stabilization/main-reconciliation` | unspecified | Stabilization: reconcile main with production lineage, sorting completion, dependency security, branded invita | — | 0108 | `698ae23b` |
| #124 | 2026-12-02 | MERGED | `feature-completion-phase-2` | unspecified | Release Train 2: notifications, branded invitations, bulk import, staff merge, operations readiness (all behin | — | 0113,0114,0115,0116 | `926303b6` |
| #125 | 2026-12-02 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Release 2 integration: PR #124 + NFC/QR (0124) + Authorization Worklist (0125) + exports + compliance package  | — | 0120,0124,0125 | `24d861b8` |
| #126 | 2026-11-28 | MERGED | `chore/claude-config` | unspecified | Shorten CLAUDE.md, move full directive to docs, fix Claude permissions | — | — | `cb3c8723` |
| #127 | 2026-12-02 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Release 2 production release record and the tooling fixed on release night | R2 | 0123 | `75aba1d8` |
| #128 | 2026-12-02 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Email bounce and complaint handling (0134, Launch 2 section 2.4) + SES/HIPAA records | — | 0134 | `bfd93142` |
| #129 | 2026-12-02 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Record TEST evidence for email bounce handling | — | 0134 | `eb5ab257` |
| #130 | 2026-12-02 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Prepare the production email stage (not run) | — | — | `cc999457` |
| #131 | 2026-12-02 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Fix production email script: ON synthesis ignored the email settings | — | 0134 | `e76deb82` |
| #132 | 2026-12-02 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Record production email stage evidence | — | 0134 | `39cb334c` |
| #133 | 2026-12-02 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Prepare production open-recipients step (not run) | — | — | `4bc25969` |
| #134 | 2026-12-02 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Open step: accept the API policy's dependent re-evaluation | — | — | `6aa1987a` |
| #135 | 2026-12-02 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Record production open-recipients evidence | — | — | `37e22a9f` |
| #136 | 2026-12-03 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Prepare SES alarm actions step (not run) | — | — | `0b54afc4` |
| #137 | 2026-12-03 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Alarms planner: tolerate the GO-reference stamp tag on live alarms | — | — | `1e814ebd` |
| #138 | 2026-12-05 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Staff screens release: copy cover-shift text, right-side menu, visit labels (web only) + SES alarm evidence | — | 0135 | `da3b42e6` |
| #139 | 2026-12-03 | OPEN (draft) | `claude/release-0052-correction` | Claude Code | Right-side menu, monthly repeat patterns, visit-kind labels (dev/test only) | — | 0052,0135 | `f43c3346` |
| #140 | 2026-12-05 | MERGED | `claude/zealous-bardeen-jnncqs` | Claude Code | Family Portal: permanent link, schedule and coverage, 8-hour request limit | R54 | 0119,0120,0121,0122,0123,0135 | `348fab4c` |
| #141 | 2026-12-05 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Fix NFC sticker link opening Home (address shapes) + browser-level tests | R52 | — | `d1bd2402` |
| #142 | 2026-12-05 | MERGED | `claude/zealous-bardeen-jnncqs` | Claude Code | Staff follow-ups: alerts by role (0136), client names on worklist, menu left, request status filter, productio | — | 0011,0135,0136 | `ea6fd46c` |
| #143 | 2026-12-05 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Sticker check-in shows the client's name; 0137 TEST acceptance script | — | 0137 | `77555d38` |
| #144 | 2026-12-05 | MERGED | `claude/zealous-bardeen-jnncqs` | Claude Code | Client schedule report; care request Approve/Reject (0138); started-shift time edits (0137) | — | 0137,0138 | `779947fd` |
| #145 | 2026-12-05 | MERGED | `claude/zealous-bardeen-jnncqs` | Claude Code | TEST stage for Approve/Reject (careDecisions) + runbook step 13 (prepared, not run) | — | — | `e34f8a75` |
| #146 | 2026-12-05 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Production code gate: allow the reviewed SNS invoke-permission dependent | — | 0135,0136,0137 | `f7a56bc1` |
| #147 | 2026-12-05 | MERGED | `claude/zealous-bardeen-jnncqs` | Claude Code | Production release script: careDecisions step (one added route) + rollback, tested (not run) | — | 0135,0137,0138 | `88e39877` |
| #148 | 2026-12-05 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Production code gate: allow the SNS subscription dependent; list all unreviewed at once | — | 0135,0137 | `fd21fe19` |
| #149 | 2026-12-05 | MERGED | `claude/amazing-clarke-8b309z` | Claude Code | Production code gate: allow the NotifySweep rule and invoke permission | — | — | `9166762a` |
| #150 | 2026-12-05 | MERGED | `claude/zealous-bardeen-jnncqs` | Claude Code | Runbook: TEST deployment record 0135-0138 + careDecisions (docs only) | — | 0135,0138 | `89f00029` |
| #151 | 2026-12-05 | MERGED | `claude/zealous-bardeen-jnncqs` | Claude Code | Runbook: stage 8q rollback capture missing (docs only) | — | — | `3ed29b87` |
| #152 | 2026-12-05 | OPEN (draft) | `claude/zealous-bardeen-jnncqs` | Claude Code | Production plan for 0138 and careDecisions (docs, prepared not run) | — | 0138 | `ef597be9` |
| #153 | 2026-12-05 | OPEN (draft) | `claude/release-0135-addon-test-1796512607` | Claude Code | Release 0135 add-on (TEST only): plan and R62 report names | R62 | 0135 | `61084fc5` |
| #154 | 2026-12-15 | OPEN (draft) | `claude/governance-consolidation` | Claude Code | docs: governance index, handoff, and aligned CLAUDE.md/AGENTS.md (draft, incomplete) | — | — | `93f0aa6d` |
