# Integrated release candidate: readiness for AWS TEST (0145–0154) — PREPARED, NOT APPROVED, NOTHING APPLIED

Branch `claude/ogevia-integration-candidate` (local only): PR #155 + #157 + #156 merged, plus the work below. Supersedes `TEST_APPLY_READINESS_0145_0149.md` for the integrated build (that file still governs 0145–0149 conditions 1–9).

## Migrations in this candidate (all in `infra/aws/db/pending`, each with a rollback)
| # | What | Class | Rollback loses data? |
|---|---|---|---|
| 0145–0149 | service delivery, same-day time change, utilisation, three ways in, assigned-clients next shift | additive (0145 replaces `list_missing_scheduled_visits`; 0148 replaces `record_punch`/`client_qr_checkin`) | 0146/0147/0148 tables: yes if used — snapshot first |
| 0150 | unscheduled manual start on the verified punch path | additive function | no |
| 0151 | caregiver sees her own pickup outcomes | additive read function | no |
| 0152 | refuses an exact duplicate scheduled shift | additive trigger (new/changed rows only) | no |
| 0153 | Service checks cannot be turned On while a caregiver/service pair in use has no approval (replaces `set_service_checks`) | function replacement; existing settings untouched | no |
| 0154 | per-service "two caregivers at once" setting (default Off; services that ALREADY have overlapping shifts start On, one audit row each); replaces the 0152 trigger with an overlap rule for new or moved shifts only (a caregiver replacement is not re-judged) | adds a column and two functions | the setting is lost on rollback |

Ledger tooling `TEST_PENDING_LEDGER.sh probe|apply|verify|rollback` and `VERIFY_PENDING.sql` cover 0145–0154 (NEED chain: 0150 needs 0148; 0151 needs 0063; 0152 needs 0026; 0153 needs 0040 and 0042; 0154 needs 0152). Automated: `verify-pending-0145-0149.db.test.ts` applies, verifies present, rolls back newest first, verifies absent.

## Checks run on this branch (local PostgreSQL 18, not TEST)
lint, typecheck, build pass; web 226 files / 1,936 tests; sv-api 13 files / 152 tests, sv-api DB (real API handler + real PostgreSQL) 63 files / 326 tests incl. the tenant-isolation sweep; infra/aws DB 174 files / 1,737 tests (2 clock-guarded tests skip before 04:00 Pacific; they were re-run after 04:00 and pass 11/11, 0 skipped); infra non-DB 1,114 pass and the 4 `release-pins` tests fail by design until a candidate pin is approved. Also run in a real Chromium against the real API and a local PostgreSQL (migrations through 0154, synthetic data) at 390 / 1280 / 1600 px: see `docs/ux/REQUIREMENTS-TRACKER.md`, final verification section.

## Conditions before anyone applies anything (owner-run, AWS)
1. Ledger shows 0139–0144 applied on TEST (`probe`). 2. TEST snapshot taken and its id recorded in `OGEVIA_TEST_SNAPSHOT`. 3. `OGEVIA_DEPLOY_APPROVAL` issued by the owner for this exact list. 4. Run the duplicate-shift query from `SCHEDULING_RULES_AUDIT.md` and review any rows (0152 does not touch them; 0154 grandfathers any service that already overlaps, so existing schedules keep working). 5. Apply 0145→0154 in order; `verify`; deploy API and web from the SAME commit; smoke. 6. Switch `homeLabels` stays OFF until the owner turns it on: every new route and the 0150/0151 web paths are gated by it, and with it OFF behaviour is unchanged (route-count pins 259/262 hold).

## Release pin (NOT done)
`release_pins.py generate --app-commit <sha>` works on this branch (dry run written to the scratchpad only, not committed). A real candidate pin is created only after the application commit is final, as a NEW pin file; existing pins (`PINS_0109.json`, `PINS_0110.json`, #155's `f47d33497dff`) are preserved, and the "older accepted TEST source" test must be rewritten as a synthetic drift case (the commit it names, `6cbab00`, is not an ancestor of any of these branches). Requires owner approval to change the accepted pin.

## Recovery
Newest-first rollback with `TEST_PENDING_LEDGER.sh rollback <mig>`, or restore the snapshot. The web and API deploy from one commit, so rolling the application back to the previous TEST commit is safe with the switch OFF.

## Not verified (cannot be from here)
Real-device NFC/QR/GPS behaviour; any behaviour on TEST; a browser run of the screens on TEST (it was run locally only); dependency audit/SAST.
