# TEST readiness: application commit fd0ddaa8 (2026-12-22)

Status: **implemented and tested locally. Nothing is deployed, merged, migrated or switched on.** Deployment needs a separate approval of the pin below.

## What this commit set adds on top of the deployed 237550c7 (serviceDelivery OFF)
| Area | Change | Backend / schema change |
|---|---|---|
| Owner-only pilot | `SERVICE_DELIVERY_ACCESS=owner` (default): 8 administrative routes Owner-only, 2 caregiver routes closed. Still OFF everywhere | env var only; no migration |
| Visits & EVV | one workspace: Needs action, Visit records, Signatures, Corrections & audit | none (links the existing screens) |
| Status words | Scheduled, Needs coverage, Called out, Completed, Awaiting signature, In review, No visit recorded, Ready for Billing Review, Approved for Billing | none (labels over existing server states) |
| Spanish emails | invitation and reset emails by saved language; invite forms choose it; first sign-in adopts it | identity Lambda action `set_language`; **no new IAM** (needs `AdminUpdateUserAttributes`, already granted where `caregiverSignIn` is ON); no migration |
| Exports | one `ExportMenu` (CSV/Excel need `reports.export`; Print always); filters, row count, date on every file; billing review export | none |
| Findings 1-13, 15-25, 27, 32 | see `CORRECTIVE_ACTION_REGISTER.md` | none |

## Evidence (all LOCAL, VERIFIED on the commit set ending at fd0ddaa8)
| Check | Result |
|---|---|
| web vitest | 1,969 pass (229 files) |
| web typecheck / eslint / `pnpm lint`, `pnpm typecheck`, `pnpm build` | pass |
| sv-api non-DB / DB (PG18) | 159 / 337 pass (64 DB files) |
| packages/shared, packages/auth | 120, 156 pass |
| infra non-DB | 1,143 pass (the release-pins test passes with the new pin) |
| infra DB suites (PG18) | 1,738 pass (175 files), including the read-only trace query run against the current schema |
| GitHub CI on the PR head | **a2fb6c75 (previous head): validate, postgres, harness all success.** The new head has NOT run yet: it needs the branch pushed |
| Owner-only pilot preserved | `service-delivery-pilot.db.test.ts` unchanged and passing (Owner allowed; Manager, Scheduler, Caregiver, Parent-type refused; cross-agency refused; caregiver routes closed) |

## Not verified (cannot be seen from the development environment)
- The 3-versus-4 billable minutes and the $2.13 approval: **the TEST data has not been read.** Run `cloudshell/TEST_READONLY_BILLING_TRACE.sh <from> <to>`; it is read-only and prints visit numbers and dates only. The code-based explanation in the register (rows 26, 27) is INFERRED until then.
- Managed login honouring `lang` on the MFA/new-password pages; the real Spanish emails; the Visits & EVV workspace on a phone. All need the AWS TEST deployment.

## Pin
`PROPOSED_INTEGRATED_PINS_fd0ddaa8.json` (supersedes `35c8bddf` and `237550c7`). Application files and tool hashes are checked by `integrated_pins.py check` and `infra/aws/test/release-pins.test.ts`.
