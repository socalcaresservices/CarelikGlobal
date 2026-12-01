# Production-readiness assessment (Release 2), 2026-12-01

**Verdict: NOT ready for production. Do not recommend a production release.** The code is built and its local suites and CI are green, but TEST acceptance is incomplete, and several owner decisions and release-process steps are open. Production was not touched at any point.

**Evidence basis.** Local full gate and CI on commit `0935e0a3` (before 0133): 1,621 web, 1,023 infra, 1,493 database and 275 API tests passed; lint, typecheck and build exit 0; CI `postgres`, `validate`, `harness` passed. After 0133: database 1,504 and API 279 passed (a second full gate on the 0133 head is recorded in the release notes). Local tests and CI support a release; they do not replace live TEST acceptance.

## True blockers (production cannot proceed until each is closed)
| # | Blocker | Why it is a blocker | Closed by |
|---|---|---|---|
| 1 | **TEST acceptance is not complete: only NFC (R52) is outstanding, pending hardware, per the owner's report of 2026-12-01 (scripts 1 to 6 and 8 and the long-shift validation reported passed, owner-reported, not itemised).** Earlier text of this row, kept for the record: **TEST acceptance is not complete.** Deployed to TEST but NOT verified: migrations 0127 to 0131 and stages (acceptance rows 29 to 60), the R49/R51 web build. NOT yet applied to TEST at all: 0132 (Dashboard hours by location) and 0133 (shift-length limit). NFC real-phone tap (R52) not run. Mailbox receipt (Yahoo/Gmail) not confirmed. | The owner's standing rule: no production recommendation until all TEST acceptance passes. Only the operator's live results count. | The operator runs `TEST_SCRIPTS.md` scripts 1 to 9 and the NFC device run and sends the evidence; every row marked from it. |
| 2 | **Release process not run.** `docs/TESTING_AND_RELEASE_PROCESS.md` requires phases C (pilot validation), D (user acceptance) and E (production approval), the completed release checklist (`docs/release-process/RELEASE_CHECKLIST_TEMPLATE.md`) and the owner's explicit GO. None of these exist for Release 2. | CLAUDE.md: no deployment proposal without the completed checklist. | Owner completes the checklist and gives the GO. |
| 3 | **AWS BAA / HIPAA security gate not confirmed** for production ePHI (`docs/compliance/` checklists are drafts; retention periods are left blank for the owner and counsel). | CLAUDE.md section 8: no production PHI until the BAA and security gate are confirmed. | Owner and counsel decisions; retention periods filled in. |
| 4 | **PR #125 is a draft** containing PR #124 and about 160 commits across migrations 0124 to 0133; nothing has been reviewed or merged. PR #124 can merge first and alone. | Production deploys from the merged mainline, not a draft branch. | Owner review and merge decision (and the two other-branch commits noted earlier, `bb0fab8d` and `6b009586`). |
| 5 | **Production rollout plan and rollback captures do not exist.** Production needs its own fresh snapshot, per-migration rollback reference and a production switch plan (all new switches OFF first). The TEST rollback captures for stages 8e and 8f are lost, so those two stages could not be restored from a capture in TEST. | A production change without a verified backup and rollback is a stop condition (CLAUDE.md red zone). | Build the production release record at E; take captures at release time. |

## Conditional blockers (blockers only if the capability is used in production)
- **Alert emails to real caregivers.** The SES account is in the sandbox and the TEST email function allows three addresses. Production email alerts need SES production access and the production sender decision. If email stays off at launch, this is not a blocker.
- **Live texting.** The open-shift SMS sender is a mock; a live provider is an owner decision. If texting stays off, not a blocker.
- **Readiness enforcement.** It affects every caregiver and shift. Activating it in production is a separate owner decision after the TEST run (script 2).

## Optional enhancements (not blockers; none should delay a release)
- Dashboard: the mockup's Availability chip and "View breakdown" links; per-service charts using the Reports chart system; a Line view (not honest for by-service data).
- Reports: the other Reports area (`/service-verification/reports`); filtered drill-down pages per total (the totals open their rows today).
- Policy options: Manager or Scheduler approval of availability and overrides; an office-level reviewer restriction (none exists; offices only identify and filter); enabling the daily Coverage Readiness digest email.
- Housekeeping: the 15 past never-started TEST shifts (32 h of them caregiver-less) and the tracked `__pycache__` file.

## Known limits to state at release (not blockers)
- The shift-length limit refuses an unconfirmed shift over 12 hours on every path. Care requests carry the same confirmation when staff assign them (deployed to TEST 2026-12-01, not yet verified there). The family portal still accepts a request of any length of at least 3 hours; limiting that is an owner decision.
- Dashboard hours by location filters the hours and money figures only; Needs action, Today's visits and Hours ending soon show all locations (the screen says so).
- Verified facts about the screens come from local tests and a local browser run with faked sign-in; only the operator's browser results count as verified in TEST.
