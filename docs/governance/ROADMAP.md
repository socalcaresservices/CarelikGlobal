# Prioritised 2027 development roadmap (directive sections 22 and 30; deliverables 7, 11, 12)

**Status: PROPOSED. Nothing here is approved until the owner records it in `DECISION_LOG.md`.** Phase names G0–G9 are the directive's phases 0–9 (renamed to avoid collision with the historical AWS build phases; D-002). Dates are not committed: no velocity or capacity data exists to support them, and none are invented.

## 1. Sequence

| Phase | Focus | State | Exit evidence |
|---|---|---|---|
| G0 | Governance and baseline audit | **In progress** (this branch; not independently reviewed, not owner-approved) | Owner approves D-001..D-006; Codex review recorded |
| G1 | Shared foundations: auth, permissions matrix, security gaps, design standards | Not started | Matrix approved; idle log-off and admin MFA verified; register fields added |
| G2 | Parent and family portal | **Partly built ahead of schedule** (0135–0138); TEST only per record | Six 0135 acceptance checks run; duplicate-alert fix; owner-accepted on a phone |
| G3 | Caregiver portal | Partly built (sign-in tools, NFC) | Live sign-in and email verified; real-phone NFC passed |
| G4 | Staff and scheduler | Largely built; needs acceptance | Dashboard/hours consolidation (DEF-004) |
| G5 | Management portal | Not started as a distinct scope | Role boundaries approved |
| G6 | Owner portal and financial administration | Not started | Owner role scope, financial views approved |
| G7 | Subscription and multi-agency readiness | Not started | Onboarding, export/cancellation, support process |
| G8 | EVV reconciliation and integration readiness | Not started; demand-gated | Evidence that duplicate entry hurts a pilot agency |
| G9 | Independent acceptance, pilot, launch | Not started | Section 29 met for every launch requirement |

Parent-first is preserved: G2 precedes the other portals. Because G2 work already exists, the practical order is: finish G1's minimum, then close G2.

## 2. Recommended first development milestone: M1 "Close the known gaps in what is already built"

Scope (all from verified findings; no new features):
1. DEF-003: remove duplicate staff alerts on retried care requests (before 0136 reaches PRD).
2. DEF-001: stale-invitation list in Care Team, and a live invitation/sign-in check on a synthetic caregiver.
3. DEF-004: label and align hours figures across Dashboard, Reports and Schedule, with a month-end reconciliation test.
4. DEF-002 (minimum): one server-side document status per caregiver and type, used by all four screens.
5. Record acceptance results in the register and testing records.

Acceptance: each item has measurable criteria in the register (G-rows), `pnpm typecheck/lint/build/test` and the database suites pass, Codex reviews the diff against those criteria, and the owner accepts. Release to TEST only until the owner approves PRD.
Why first: these are the defects most likely to cost office time during the pilot, they are small, and DEF-003 is cheapest to fix before the migration is applied to PRD. Estimates are not given (no basis).

## 3. Dependencies and risks

| Risk | Effect | Mitigation |
|---|---|---|
| PRD state after 2026-12-02 unknown | Wrong baseline | Owner or operator runs the read-only ledger check (`PRD_LEDGER_READ.sh`) and pastes output |
| One operator (owner) runs every release step in CloudShell | Release bottleneck and error risk (typing slips are recorded) | Keep scripted gates; no new manual steps |
| SES production access, BAA, counsel review are external | Block real client data and email | Owner starts requests now |
| Independent reviewer capacity unknown | Gate 7 cannot complete | Confirm Codex repo access (D-006) |
| 30+ stale PRs | Confusion, accidental merge | Triage (owner approval to close) |
| Single-AZ database, no WAF, no restore drill | Reliability/recovery for paying customers | G1/G7 items |

## 4. What remains before commercial launch (2027), assessed honestly

**Readiness today: pilot-stage for one agency, not subscription-ready.** Evidence: 1 agency, 11 clients and 16 caregiver records at the 2026-12-02 release; one operator runs deployments; no second agency has been onboarded.

| Gap | Class | Source |
|---|---|---|
| Second-agency onboarding, agency registration, per-agency configuration, subscription administration, cancellation and export | BUILD (G7) | MASTER_STATUS rows 21, 22; directive s.20 |
| Customer BAA, counsel classification, HIPAA officer and risk analysis | Owner/counsel | `docs/compliance/*` |
| Retention periods and enforcement | Owner decision then BUILD | `RETENTION_POLICY.md` |
| Production email (SES access, bounce handling) | Owner action plus deploy | RELEASE_NIGHT_RECORD |
| Idle log-off, break-glass, restore drill, admin MFA proof, alarms, penetration test | FIX/BUILD (G1/G7) | `PHASE7_SECURITY_REVIEW.md`, security checklist |
| Real-phone acceptance (NFC, caregiver, family portal) | Verification | MASTER_STATUS rows 5–8 |
| Live SMS provider (paid) | Owner decision (cost) | row 15 |
| Data import (bulk import built, TEST/prod switch state) and export | Verify | 0105/0115, R11 |
| Pricing, support process, training material, demo environment | Commercial | `docs/product/PRICING_PROPOSAL.md` (proposal only) |
| Platform choice | Recommendation: **keep the responsive web app**; evaluate an installable PWA only if phone testing shows a need (NFC link opening is the case to watch); native apps are not justified by evidence | analysis |
| Demand and willingness to pay | Unknown; no customer evidence in the repository | UNKNOWN |

## 5. Approved vs proposed

Approved (existing records): the owner's earlier decisions in the AWS directive, tracker rows marked accepted, and `docs/releases/2026-12-05-production-sequence` option 1. Everything in this file is proposed.
