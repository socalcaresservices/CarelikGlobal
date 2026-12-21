# PR #156 — TEST acceptance preparation (isolated dev branch)

Status: PREPARATION ONLY. Nothing here has been applied, merged or deployed. PR #155 stays DRAFT / NOT FOR MERGE OR PRODUCTION. PR #156 is isolated; no production deployment is authorised.

Status words: BUILT = code exists on `claude/inspiring-pascal-m27iyc`. TESTED = automated tests pass in CI/locally. DEPLOYED = running on TEST. ACCEPTED = owner has accepted on TEST. **Everything below is BUILT and TESTED only.**

## 1. What is in scope (Manager Dashboard, Utilisation, Workforce, Reports)

| Feature | Needs migration? | Behaviour when data is missing |
|---|---|---|
| Hours terms (Worked / Verified / Billable / Billing-Approved), Dashboard hours cards, Currently available vs Historical unused | No (hours columns from 0079, already applied) | n/a |
| Utilisation ranges (full months), County, Service, Status filters | County filter needs pending 0110/0111 (`/v1/people-facets`) | County filter shows "Unavailable"; never zero or unfiltered |
| Client Primary Office filter, Location (any associated office) | Pending 0110/0111/0113/0118 | Same "Unavailable" state |
| Payer filter / Multiple payers | Pending 0125 (`/v1/authorization-worklist`) | Payer filter blocked with explanation; no combined payers |
| Workforce: caregiver office/county scope, eligibility separation, capacity, compliance summary | Offices need 0110/0111; compliance uses existing document readiness (0041) and holds | Blocked/"Unavailable" states; unknown documents never shown as compliant |
| Services and qualifications on caregiver record | No (existing readiness data) | Shows what is on record; "No other training records exist" |
| Reports reconciliation (Dashboard, Scheduling, Authorisations, Client utilisation, Action tier) | Worklist check needs 0125 | Check marked "unavailable" with reason |
| Action Queue single definition + client calendar links | No | n/a |

No migration is REQUIRED for any BUILT feature; features degrade explicitly. Whether pending migrations 0110–0132 exist on TEST is UNKNOWN until the ledger result is supplied.

## 2. Owner-controlled release actions (none taken)

1. **TEST migration ledger** — `bash infra/aws/slice/ledger-check-readonly.sh test` in CloudShell (read-only; see tracker D7). If it cannot reach RDS, the temporary security-group variant needs explicit approval; not requested.
2. **Migration apply order** (only after ledger result and approval): apply pending files in numeric order, each in its own transaction, using the existing release helpers referenced in `docs/releases/2026-11-20-test-plan/TEST_DEPLOYMENT_PLAN.md`. Skip any version the ledger shows applied. 0108 is intentionally absent in production.
3. **Release-pin refresh** — `test/release-pins.test.ts` fails by design ("application files changed since the pinned commit"). Refresh the pin only as part of an approved TEST deployment; it is not a defect.
4. **Deploy to TEST** — `cdk deploy` of the TEST ("prod"-named `Ogevia-prod-*`) stacks; owner-operated in CloudShell.

## 3. Rollback outline

- Application: redeploy the previous TEST commit (record it before deploying; rollback refs live in the owner's CloudShell home and are not touched by Claude Code).
- Database: the BUILT features add no schema. Pending migrations, if applied, follow each file's own down/rollback note; take a snapshot of `ogevia_sv_test` first. Destructive reversal needs owner approval.

## 4. TEST acceptance checklist by role (synthetic data only)

- **Owner** (billing.read): Dashboard shows Financial tab; Operations has only a pointer to it; Utilisation range presets, County, Primary office, Service, Status, Payer; cards agree with table and export; Reports → reconciliation shows agree/differ with links.
- **Manager**: no dollar amounts anywhere, no Financial tab; Action Queue tiers match on Dashboard/Schedule/Action needed; each issue opens the record and the client calendar; Workforce tab with county and caregiver office filters; overlap note present.
- **Scheduler**: scheduling controls; no Workforce tab without schedule permission; no financial fields.
- **Staff**: English-only interface; no manager-only screens.
- **Caregiver / Parent**: unchanged by PR #156 (Spanish remains required there); regression-check schedule, visit verification and signatures.
- Cross-checks: empty agency shows "—" not zero or sample names; a blocked filter never shows zero totals.
- Mobile (390 px) and desktop (1280 px): run `apps/web/e2e/reports-dashboard-responsive.mjs` against a preview build (automated Chromium, synthetic data). This is NOT real-device testing.

## 5. Not verified

DEPLOYED behaviour on TEST; real devices; the TEST migration ledger; email/SMS delivery; production. CI on PR #156 is expected to fail only `test/release-pins.test.ts`.
