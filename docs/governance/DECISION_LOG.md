# Decision log

Format: ID, date, decision, rationale, status. Only the owner moves a decision to APPROVED. Older decisions are not copied here; see `docs/product/SCHEDULING_AND_ACCOUNTS_DECISIONS.md`, `docs/aws/SECURITY_DECISIONS.md`, `docs/ux/REQUIREMENTS-TRACKER.md` (owner approvals logged in its change log) and each release's `DECISIONS_AND_RISKS.md`.

## Decisions awaiting the owner (recommendation first)

| ID | Question | Recommendation | Consequence if not decided |
|---|---|---|---|
| D-002 | Rename directive phases 0–9 to G0–G9 so they do not collide with AWS build phases? | Yes. | Ambiguous "Phase 2/3" in every status report. |
| D-003 | Mark `PRODUCT_CONSTITUTION.md`, `OGEVIA_OPERATING_RECORD.md`, `MASTER_STATUS_2026-11-28.md` historical/superseded? | Yes; keep text. | Stale "CareLik" and "Pilot launch ready" claims stay authoritative-looking. |
| D-004 | Classify `supabase/` as legacy reference (live system is AWS PostgreSQL)? | Yes, after you confirm no live Supabase project is still in use. | `CLAUDE.md` keeps pointing at the wrong database tree. |
| D-005 | Confirm the in-flight family-portal work (0135–0138) continues as G2 before G1 completes? | Yes: finish G2, run G1 minimums in parallel only for items it needs. | Built work idles; or is redone. |
| D-006 | Confirm Codex can read this repository and will perform Gate 7? Alternatively name another reviewer. | Confirm; give Codex `CODEX_REVIEW_PACKAGE.md`. | No independent review can happen; nothing can reach "Accepted". |
| D-007 | Approve adding register columns (directive s.5 fields) and normalising status words in the tracker? | Yes, as milestone M0 before M1. | Registers cannot satisfy section 5. |
| D-008 | Approve `CODEOWNERS` on governance files and a CI check that `CLAUDE.md`/`AGENTS.md` point to the index? | Yes. | Drift is possible. |
| D-009 | Approve pushing branch `claude/governance-consolidation` and updating draft PR #154? | Branch was already pushed on 2026-12-15 by an environment hook (docs only, draft PR, CI green); please confirm after the fact. | Governance stays unmerged. |
| D-010 | Close or label the roughly 30 stale draft PRs (#43–#122)? | Triage list first; you approve closes. | Risk of merging obsolete work. |
| D-011 | Which phase follows G0? G0 is the approved phase (directive s.30, adopted by D-001). | G2 completion plus M1 once Codex review of G0 is recorded. | No approved assignment after G0. |

## Decided

| ID | Date | Decision | Source |
|---|---|---|---|
| D-001 | 2026-12-16 | **ADOPTED**: `MASTER_DIRECTIVE.md` v1.0 (30 sections) is the master governance and development directive. It expands and consolidates the earlier 17-section directive and is intended to supersede earlier standalone governance and development directives, **without invalidating previously approved business requirements**. Adoption is **conditional**: see V1–V3 below. | Product Owner message, 2026-12-16 |
| D-012 | 2026-12-16 | **One active implementation session per workstream.** Every other session works read-only (review, report) unless the owner authorises it for a separate branch and scope. No session pushes to, rebases or force-pushes a branch another session is working on; the latest PR head is the review baseline. | Product Owner message, 2026-12-16 |
| D-000 | 2026-12-05 | Production family-portal sequence: option 1, apply 0135, 0136, 0137 in numeric order; 0138 not in that release. | `docs/releases/2026-12-05-production-sequence/PRODUCTION_SEQUENCE.md` |

## D-001 outstanding verification conditions

| # | Condition | Status | Who |
|---|---|---|---|
| V1 | `MASTER_DIRECTIVE.md` matches the owner's latest 30-section text word for word. The Claude sessions that built the repo files cannot see the original submission, so equivalence is **not verified**. Checked so far: 30 numbered sections plus the final principle and amendment log are present and contiguous; section 4, 21, 22, 26 and 30 content is consistent with how the other files cite them. If any difference is found, the owner's text prevails and the file is corrected through the amendment log, not a silent edit. | OPEN | Owner or Codex compares against the original |
| V2 | Independent review (Gate 7) of the governance package. | OPEN (D-006) | Codex |
| V3 | Supersession scope. Interim rule: governance and process provisions of earlier directives yield to the master directive on conflict (`README.md` authority order); the AWS directive's technical, security and financial rules stay in force; no approved business requirement is changed. The owner or Codex should name any specific earlier document or section to be marked SUPERSEDED. | OPEN | Owner, Codex |
