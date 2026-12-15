# Decision log

Format: ID, date, decision, rationale, status. Only the owner moves a decision to APPROVED. Older decisions are not copied here; see `docs/product/SCHEDULING_AND_ACCOUNTS_DECISIONS.md`, `docs/aws/SECURITY_DECISIONS.md`, `docs/ux/REQUIREMENTS-TRACKER.md` (owner approvals logged in its change log) and each release's `DECISIONS_AND_RISKS.md`.

## Decisions awaiting the owner (recommendation first)

| ID | Question | Recommendation | Consequence if not decided |
|---|---|---|---|
| D-001 | Adopt `MASTER_DIRECTIVE.md` v1.0 as the governing product directive (authority item 2 in `README.md`)? | Adopt. | Agents keep working from the older, partly contradictory records. |
| D-002 | Rename directive phases 0–9 to G0–G9 so they do not collide with AWS build phases? | Yes. | Ambiguous "Phase 2/3" in every status report. |
| D-003 | Mark `PRODUCT_CONSTITUTION.md`, `OGEVIA_OPERATING_RECORD.md`, `MASTER_STATUS_2026-11-28.md` historical/superseded? | Yes; keep text. | Stale "CareLik" and "Pilot launch ready" claims stay authoritative-looking. |
| D-004 | Classify `supabase/` as legacy reference (live system is AWS PostgreSQL)? | Yes, after you confirm no live Supabase project is still in use. | `CLAUDE.md` keeps pointing at the wrong database tree. |
| D-005 | Confirm the in-flight family-portal work (0135–0138) continues as G2 before G1 completes? | Yes: finish G2, run G1 minimums in parallel only for items it needs. | Built work idles; or is redone. |
| D-006 | Confirm Codex can read this repository and will perform Gate 7? Alternatively name another reviewer. | Confirm; give Codex `CODEX_REVIEW_PACKAGE.md`. | No independent review can happen; nothing can reach "Accepted". |
| D-007 | Approve adding register columns (directive s.5 fields) and normalising status words in the tracker? | Yes, as milestone M0 before M1. | Registers cannot satisfy section 5. |
| D-008 | Approve `CODEOWNERS` on governance files and a CI check that `CLAUDE.md`/`AGENTS.md` point to the index? | Yes. | Drift is possible. |
| D-009 | Approve pushing branch `claude/governance-consolidation` and updating draft PR #154? | Yes (docs only). | Nothing is in GitHub. |
| D-010 | Close or label the roughly 30 stale draft PRs (#43–#122)? | Triage list first; you approve closes. | Risk of merging obsolete work. |
| D-011 | Which Phase is "approved" now (CURRENT_STATE says UNKNOWN)? | G0 until D-001 approved, then G2 completion plus M1. | Agents cannot "continue from the next approved assignment". |

## Decided

| ID | Date | Decision | Source |
|---|---|---|---|
| D-000 | 2026-12-05 | Production family-portal sequence: option 1, apply 0135, 0136, 0137 in numeric order; 0138 not in that release. | `docs/releases/2026-12-05-production-sequence/PRODUCTION_SEQUENCE.md` |
