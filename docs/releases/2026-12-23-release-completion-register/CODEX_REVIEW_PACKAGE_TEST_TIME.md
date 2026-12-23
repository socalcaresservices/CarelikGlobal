# Codex review package: test-time determinism correction

Status: **review NOT done.** This package was prepared by Claude. No independent review has taken place, and nothing here may be read as one. The results below are Claude's own, produced on PostgreSQL 16; GitHub CI (PostgreSQL 18) is reported on the pull request.

Update the existing register (`RELEASE_COMPLETION_REGISTER.md`, rows TH-1..TH-3) with the review verdict. Do not create another register.

## What to review

- Repository `socalcaresservices/CarelikGlobal`, branch `claude/test-time-determinism`, based on PR #159 head `18937215`.
- Test code only: **no application code, migration, database function, rule or clock override was changed.** Check this first: `git diff --stat 18937215 HEAD -- . ':!docs'` must list only `*.test.ts` files and `infra/aws/db/test/harness.ts`.
- Code commits (oldest first): `16f7c002` (harness helper, skip removal, 0146 boundary tests), `38f30422` (reservation-lifecycle and utilisation-routes fixtures, `visit-month-allocation` test), `9818e7c7` (weekday, DST and midnight fixtures), `c2981df5` (sweep care-request overlap). Documentation commits follow them.
- The earlier local commit `e7a25d7d` is superseded and was never pushed. It failed 7 tests at 23:30 PT on 31 Dec.

Changed test files (20): `infra/aws/db/test/` harness.ts, same-day-time-change-0146, same-day-boundaries-0146 (new), visit-month-allocation (new), lineage-lock-race, owner-hours-rule, pending-hours-guards, review-reopen-accounting, reservation-lifecycle, hours-accounting, authorization-single-bucket, continuity, hire-type, started-shift-edit-0137, enforcement-matrix; `apps/sv-api/test/` review-corrections, utilisation-routes, tenant-isolation-sweep, shift-length, scheduling-enforcement.

## The design in one paragraph

`pinOrgLocalClock(db, orgId, options)` (harness) updates **only** `ogevia.organizations.timezone` for the test organization to a fixed-offset `Etc/GMT±N` zone (no daylight saving) chosen from the real current time, so the agency-local date is never a month end and the local time is mid-day. The server keeps recording the real clock. If no zone satisfies the options it throws. `orgToday(db)` follows the pinned zone. The 54 `skipUnlessSameMonth` / `ctx.skip()` calls are gone; setup throws if tomorrow is not in the same month. DST, midnight, month-end, year-end, leap-day and non-DST/half-hour zones are covered by fixed-instant tests that call `ogevia.shift_same_day_arrival_ok(shift, instant)` directly (`same-day-boundaries-0146`) and by the existing `hours-month-boundaries` tests.

## Questions for the reviewer

1. Does the pin weaken any assertion or remove coverage? (Diff each pinned file: only `beforeAll` setup, skip removal, and fixture dates/zones should differ.) In particular `continuity.db.test.ts`: `if (sameMonth) expect(a.reserved_minutes).toBe(120)` became unconditional.
2. Is the classification below right: every failure a test-fixture defect, none an application defect? It includes month-end accounting (financial logic).
3. Do the 13 expectations in `same-day-boundaries-0146` follow from the rule in `infra/aws/db/pending/migrations/0146_same_day_time_change.sql` (they were derived by hand from the rule, then compared with the code, not copied from output)?
4. Is the month-allocation rule as implemented the designed one: `service_date = ogevia.organization_local_date(org, started_at)`, and `authorization_month_usage` / reservations sum by the `service_date` month? A visit starting 23:55 local on the last day stays in that month, even if it ends after midnight.
5. Does the use of a fixed-offset zone hide a real DST defect that only a `America/Los_Angeles` run would show? (DST is covered by `hours-month-boundaries` and the boundaries file, which keep real zones.)

## Failure classification (all found with a faked clock; DB server and Node share one offset via libfaketime)

| Instant (agency time) | Failure | Cause | Class |
|---|---|---|---|
| 23:30 PT 31 Dec | 0146 file (7) | pinned zone's local date was 1 Jan; fixture authorization ended at the LA month end | fixture |
| 23:30 PT 31 Dec | reservation-lifecycle (5, and cascades), pending-hours-guards (1) | a shift "ahead" crossed local midnight into the next month's bucket (designed rule) | fixture |
| 23:30 PT 31 Dec | reservation-lifecycle, utilisation-routes | reservation date hard-coded in the LA zone; month taken from the UTC date | fixture |
| 00:10 PT 1 Jan | authorization-single-bucket, hours-accounting, owner-hours-rule, reservation-lifecycle, review-reopen-accounting (9) | a visit aged back by minutes started on 31 Dec, so its minutes are in December (designed rule) | fixture |
| 00:10 PT 1 Jan (Fri) | tenant-isolation-sweep setup | series on Mon/Wed overlapped the shift made on `today+3` (a Monday): 2 days in 7, also on the real clock | fixture |
| 14 Mar 2027 (Sun) | scheduling-enforcement, shift-length | hard-coded `-08:00` for a date in daylight time; series overlapping a same-day shift on Mon/Wed | fixture |
| 01:55 PT 7 Nov 2027 | hire-type, started-shift-edit-0137 | repeated local hour; the application correctly refuses the ambiguous time ("happens twice … Nothing was saved") | fixture |
| 23:55 PT 29 Feb 2028 | enforcement-matrix, hire-type | an "all week 00:00-23:59" availability window cannot cover a start at 23:55; a month computed in a zone other than the pinned one | fixture |
| 13:00 PT 7 Jul 2027 (Wed) | tenant-isolation-sweep (3) | care request "now + 5 days, 4 h" overlapped the sweep's Mon/Wed 13:00-15:00 series: about 1 run in 14 on the real clock | fixture |
| 00:10 PT 1 Jan | visit-month-allocation (new test) | assignment started on the LA date, a day after the local date in a UTC-12 zone | fixture (my new test) |

## Commands and results (Claude's own runs)

Environment: PostgreSQL 16 local clusters, `OGEVIA_TEST_DATABASE_URL` set, `libfaketime` preloaded into the database server and into Node with the same `FAKETIME='+Ns'` offset. Installed from the repo's vendored wheel.

```bash
# one instant, one package (run from the repo root, database under the same fake clock)
pnpm --filter @carelik/infra-aws test:db     # vitest run --config vitest.db.config.ts
pnpm --filter @carelik/sv-api test:db
# the CI command, real clock
pnpm test:all
```

| Run | infra DB | sv-api DB |
|---|---|---|
| 23:30 PT 31 Dec 2026; 00:10 PT 1 Jan 2027; 12:00 PT 31 Dec; 01:50 PT 14 Mar 2027; 01:55 PT 7 Nov 2027; 23:55 PT 29 Feb 2028; 13:00 PT 7 Jul 2027; 13:00 PT 10 Jul 2027 | 1769/1769 each, 0 failed, 0 skipped (commit `9818e7c7`) | 337/337 each, 0 failed, 0 skipped (commit `c2981df5`) |
| Every day 4-10 Jan 2027 and 5-11 Jul 2027 (12:00/13:00 PT) | not run | 337/337 each |
| Real clock, 22 Dec 2026 about 20:56 PT, tree after the first fix | 1769/1769 (`pnpm test:all` PASS, none skipped) | 337/337 |

The infra DB files did not change between `9818e7c7` and `c2981df5`, so the infra results stand for the final tree. Typecheck (`tsc --noEmit`) passes in both packages. `infra/aws/test/release-pins.test.ts` passes on the committed tree.

## Remaining risks

- PostgreSQL 18 was not available locally; CI uses 18.
- The faked-clock procedure is a manual script outside the repository, not an automated job.
- 80 web unit-test files use the current time without fake timers: not examined.
- Tests were fixed by anchoring dates and the org calendar. Only the reviewer can say whether a fixture correction hid a real defect; points 1 and 2 above exist for that.
