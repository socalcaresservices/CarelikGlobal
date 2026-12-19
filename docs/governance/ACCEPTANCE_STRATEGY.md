# Acceptance-testing strategy (directive sections 24, 29; deliverable 9)

Builds on `docs/TESTING_AND_RELEASE_PROCESS.md` (Gates A–E) and `docs/release-process/ACCEPTANCE_TEST_CATALOG.md`; adds independent review and owner acceptance. No new test framework.

## Evidence ladder (a requirement advances one rung at a time; each rung is recorded separately)

1. **Built**: code on a branch.
2. **Tested**: `pnpm typecheck`, `lint`, `build`, `test`, and `pnpm test:all` (database, API, isolation sweep) pass in CI on the commit. Local-only runs are labelled local.
3. **TEST deployed**: ledger and route evidence from the release record.
4. **Independently reviewed**: Codex (or named reviewer) reads the diff against the register row's acceptance criteria, runs the tests itself, and writes findings under `docs/releases/<release>/INDEPENDENT_REVIEW.md`. Claude Code's own report never sets this rung.
5. **Owner accepted**: owner records acceptance on TEST (device, role, result).
6. **PRD deployed**: release record with approval reference, snapshot, post-deploy smoke.

## Required scenario classes per requirement (directive section 24)

Success, invalid input, failure/partial failure, permission restriction (each role plus cross-tenant), business rule (authorization limits, working-hour and availability rules, conflict prevention), data consistency (screens agree), mobile at 390 px (no horizontal scroll, 44 px targets), accessibility basics, regression, recovery (retry, refresh, network loss).

## Standing suites

| Suite | Where | Notes |
|---|---|---|
| Unit/component | `pnpm test` (auth 155, UI 73, API 151, web 1,681 at this session) | local run 2026-12-15 |
| Database and API against PostgreSQL 18 | `pnpm test:all`, CI `postgres` job | includes tenant-isolation sweep |
| Release scripts | `infra/aws` tests | doubles only; do not prove live behaviour |
| Real-phone | manual, owner/operator | iPhone and Android for NFC/QR, caregiver start/end, family link |
| Month-end reconciliation | NEW (M1): totals tie across Dashboard, Reports, Schedule for partial, cancelled, adjusted visits, changed authorizations, month and pay-period boundaries | satisfies directive section 18 |

## Failure reporting

Failed, skipped and unexecuted tests are listed in each milestone report. A test is never weakened to pass.

## Definition of done

Rungs 1–5 complete, material defects closed, documents updated; PRD tracked separately (directive section 29).
