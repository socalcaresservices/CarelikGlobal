# Release 0052 correction, round 2: right-side menu, monthly patterns, visit kinds

**Branch:** `claude/release-0052-correction` (from `main` 1e814eb) · **Date:** 2026-12-03 · **Environment:** development / test only · **Data:** synthetic only
**Status:** IMPLEMENTED and TESTED locally. **NOT deployed, NOT merged, NOT pushed.** No AWS, Supabase or Netlify change.

## 1. Requirements recovery (requested vs implemented vs deployed)
Recovered from: the repository (`docs/ux/REQUIREMENTS-TRACKER.md`, `docs/releases/*`, git history), the session list (titles and summaries only).
**Not accessible:** GitHub issues, PR review threads, other sessions' full transcripts, Drive/email, any deployed database or the live app.

| Request (2026-12-03) | Already on `main`? | This branch |
|---|---|---|
| Collapsible RIGHT-side menu; Clients, Caregivers, Scheduling, Approvals, Reports; setup at the bottom | Built 2026-10-15 (`419e69ad`), **replaced** on 2026-10-18 by a left menu with groups Staff / Operations / Settings (owner checklist G02 said "right-side menu is not the approved final design") | Right side again, five named areas, Setup pinned to the bottom, area colours. **Conflict recorded:** newest instruction wins; one constant (`MENU_SIDE` in `aws-shell.tsx`) moves it back |
| One-time, recurring, alternating weeks, weekdays, "every Saturday except the first" | Yes (0034, 0053) | unchanged |
| Monthly patterns | Only "nth / except nth weekday" | **New (0135, pending):** specific days of the month (1st and 15th), last weekday of the month |
| On-demand and hybrid visits | On-demand = care requests (exists); no label, no hybrid | **New (web only):** every shift shows One-time / Recurring / On-demand / Make-up; a client with a recurring schedule plus other visits shows Hybrid |
| Multiple caregivers, availability, conflicts, daily/weekly limits, cancel, reschedule, partial, make-up, authorization accounting, tenant isolation | Yes (0034/0053/0049/0052 + tests) | unchanged, re-run |
| Recruiting stages, checklist, progress, assignment block | Yes (0054, 0086, 0088; Recruiting board) | unchanged, verified in the running app |

## 2. What changed
- `apps/web/src/aws/aws-shell.tsx`, `nav-model.ts`: right-side menu, groups Dashboard / Clients / Caregivers / Scheduling / Approvals / Reports / Setup (My Work for caregivers), Setup pinned to the bottom, per-area colour from the existing `--og-area-*` tokens (contrast tests pass), mobile drawer opens from the right and the Menu button sits on the right. Every destination and permission condition is unchanged (items only moved: Staff, Staff Types, Roles, Agency Settings, Accounts, Offices... are under Setup; Recruiting, Documents, Caregiver holds under Caregivers; Billing, Visits to review, Outage records, Visit verification under Approvals; Reports overview and Visits under Reports). The "Reports" child link is now named **Overview**.
- `infra/aws/db/pending/migrations/0135_monthly_patterns.sql` (+ rollback that **refuses** while a series still uses a monthly key): replaces two functions; no table, no stored row.
- `recurring-format.ts`, `recurring-schedule.tsx`: "Only the last one of the month" and "Specific days of the month" in the repeat form; a day-of-month series reads "Monthly".
- `visit-kind.ts, visit-kind-chips.tsx` + `schedule-page.tsx`: visit-kind and Hybrid chips from fields the server already returns (`series_id`, `from_care_request`, `makeup_for_shift_id`).
- `infra/aws/local-harness/setup.ts`: applies 0135 and seeds two monthly series (harness only).

## 3. Tests
See section 5 for the exact results. New: `db/test/monthly-patterns-0135.db.test.ts` (7), `visit-kind.test.tsx` (3), 2 in `scheduling-patterns.test.tsx`. Updated nav tests (`nav`, `sidebar-home`, `route-map`, `attention-counts-badges`, `nav-caregiver-holds`, `aws-app`, `staff-pages`) to the new grouping and side.

## 4. Real-app run (local harness: real web build, real API handler, local PostgreSQL 16, synthetic data)
Screenshots in `screenshots/`. Menu on the right at 1366 px (`left 1110 → 1366`), drawer from the right at 390 px, no horizontal scroll on Home, Schedule, Recruiting, Clients at 390 px, monthly form present, preview ran against real authorization limits (Tanaka's authorization ends in 10 days, so later dates correctly read "No authorization"), Recurring chip on series shifts.

## 5. Results and limits
Run 2026-12-03 on this branch, local PostgreSQL 16, synthetic data:
- `pnpm lint` 6/6, `pnpm typecheck` 7/7, `pnpm build` 6/6 pass; `pnpm test`: shared 118, auth 155, ui 73, sv-api 151, **web 1,635 (187 files)**, infra 1,068 (96 files), all pass.
- Database suites run: shift-series 9, recurring-rejections 11, scheduling-enforcement-0131 9, scheduling-patterns 8, **monthly-patterns-0135 7**, onboarding 8, work-hour-limits 19, readiness-gate 19; sv-api `scheduling-onboarding` 3. All pass (90 + 3).
- NOT run: the full database suite (`pnpm test:all`), CI on PostgreSQL 18, a real phone, any deployed environment.

## 6. Not done / needs your decision
- Not deployed: a TEST deployment needs your GO (CLAUDE.md). Pending 0135 must ride the same operator path as 0103-0134.
- Menu side conflict (2026-10-18 left vs 2026-12-03 right): confirm right is final.
- "Hybrid" is derived from the visits shown in the list; it is not a stored type. If you want a stored visit type, that is a schema decision.
- The harness DB has only 0001-0107 plus 0135: routes for later pending migrations (offices, home labels, authorization worklist) return 500 there; unrelated to this change.
- Real-phone check not done (Chromium emulation only).
