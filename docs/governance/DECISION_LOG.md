# Decision log

One consolidated log. Only the owner moves a decision to APPROVED. Older decisions are not copied here; see `docs/product/SCHEDULING_AND_ACCOUNTS_DECISIONS.md`, `docs/aws/SECURITY_DECISIONS.md`, `docs/ux/REQUIREMENTS-TRACKER.md` (owner approvals logged in its change log) and each release's `DECISIONS_AND_RISKS.md`.

Times: Pacific time (PST, UTC-8) is inferred as the owner's local zone from the owner's commit timestamps (`-0800`) and is unconfirmed; the UTC time is the server-recorded fact.

## Decisions awaiting the owner

| ID | What you are asked to approve | My recommendation | If you say no / do nothing | Risk |
|---|---|---|---|---|
| D-002 | Call the new directive's phases **G0–G9**, so they are not confused with the old AWS build phases 0–8. | Yes. | Every status report says "Phase 2" and nobody knows which one. | Low |
| D-003 | Mark three old documents as **historical** (`PRODUCT_CONSTITUTION.md`, `OGEVIA_OPERATING_RECORD.md`, `MASTER_STATUS_2026-11-28.md`). Text is kept, nothing is deleted. | Yes. | Old "CareLik" and "Pilot launch ready" claims keep looking current. | Low |
| D-004 | Treat the `supabase/` folder as **legacy reference** (the live system is AWS PostgreSQL). Nothing is cancelled or deleted. | Yes, once you confirm no live Supabase project is still in use. | `CLAUDE.md` keeps pointing at the wrong database folder. | Medium if a Supabase project is still live |
| D-005 | Let the **family-portal work already built** (migrations 0135–0138) continue as phase G2, with only the minimum security groundwork (G1) done first. | Yes. | Built work sits idle or is redone. | Medium: portal work runs ahead of the shared security foundation |
| D-006 | Confirm **Codex** can read this repository and will do the independent review (Gate 7); or name another reviewer. | Confirm, and give Codex `CODEX_REVIEW_PACKAGE.md`. | No independent review, so nothing can reach "Accepted" or move on to application work. | High (blocks everything after governance) |
| D-007 | Add the directive's extra columns to the one requirements register and use one controlled set of status words (milestone M0). Move rows from the old trackers into it. No row is deleted. | Yes. | The register cannot meet directive section 5; duplicate trackers remain. | Low (additive) |
| D-008 | Add a **CODEOWNERS** file for governance files and a CI check that `CLAUDE.md` and `AGENTS.md` still point to the governance index. I need your GitHub login for CODEOWNERS. | Yes. | Governance can drift unnoticed. | Low |
| D-009 | Accept, after the fact, that branch `claude/governance-consolidation` was pushed and draft PR #154 opened on 2026-12-15 (docs only, CI green, not merged). | Yes. | Nothing changes; the PR stays a draft. | Low |
| D-010 | Let me prepare a list of the ~30 old draft PRs (#43–#122) to **close or label as history**. I would not close any without your approval of the list. | Yes, list first. | Risk of someone merging obsolete work by accident. | Medium (a closed PR hides unmerged work, but its branch is kept and can be reopened) |
| D-011 | After G0 closes, move to **G2 completion plus milestone M1** (see D-013). G0 is the only approved phase today. | Yes, once Codex's review is recorded. | No approved assignment after G0. | Medium |
| D-013 | Approve **milestone M1** scope, TEST environment only: (1) stop duplicate staff alerts on retried care requests, (2) list of stale caregiver invitations, (3) label and align hours figures on Dashboard, Reports and Schedule, (4) one document status per caregiver and type. Application changes start only after G0 closes. | Yes. | Known office-time problems stay open. | Medium (touches live-pilot features; TEST first, owner accepts before production) |
| D-014 | Approve the **section register** added to `docs/ux/REQUIREMENTS-TRACKER.md` (187 rows, ten stage columns, sections A to F) as the single register, and the proposed priorities marked "proposed" in it. | Yes, then correct priorities you disagree with. | The register stays a baseline draft; priorities remain proposals. | Low |
| D-015 | Ask the operator to run the **read-only** production and TEST ledger scripts and paste the output into `RELEASE_REGISTER.md`, so the live state after 2026-12-03 is no longer UNKNOWN. | Yes. Read-only; needed before the baseline can be called verified. | Baseline stays record-based. | Low |
| D-016 | Require PR #139's migration to be **renumbered** before any merge (DEF-009). | Yes. | Two migrations numbered 0135. | Medium |
| D-017 | Supply the **AWS BAA** artifact (the pilot document says active; no evidence in the repository) and settle the other flagged contradictions: document-expiry reminders, mark-submitted ledger priority, sticker radius vs "no GPS", Offices acceptance, R57/R58 TEST status, R7(d) auto-create. See `RECONCILIATION.md` Part 2. | Yes. | Contradictions stay open and rows stay "NOT VERIFIED". | Medium |
| D-018 | Parent-portal questions (`SECTION_REVIEW.md` A.5, Q1 to Q8): which of the 12 green actions go first, link expiry, parent notifications, status wording. | Answer Q1 to Q8; I recommend security items first. | Section A cannot move from review to implementation. | Medium |

## Decided

| ID | Date and time | Decision | Source |
|---|---|---|---|
| D-001 | 2026-12-15 16:24 PST (2026-12-16 00:24 UTC) | **ADOPTED**: `MASTER_DIRECTIVE.md` v1.0 (30 sections) is the master governance and development directive. It expands and consolidates the earlier 17-section directive. It supersedes conflicting product-governance and development-process instructions. **Existing approved AWS architecture, security, infrastructure and financial controls stay in force unless separately reviewed and approved for amendment.** Previously approved business requirements are not invalidated. Conditions V1–V3 below. | Product Owner messages, 2026-12-15 16:24 PST (V3 wording confirmed 16:28 PST) |
| D-012 | 2026-12-15 16:24 PST (2026-12-16 00:24 UTC) | **One active implementation session per workstream.** Every other session works read-only unless the owner authorises it on a separate branch and scope. No session pushes to, rebases or force-pushes a branch another session is using; the latest PR head is the review baseline. | Product Owner message, same time |
| D-000 | 2026-12-05 | Production family-portal sequence: option 1, apply 0135, 0136, 0137 in numeric order; 0138 not in that release. | `docs/releases/2026-12-05-production-sequence/PRODUCTION_SEQUENCE.md` |

## D-001 conditions

| # | Condition | Status |
|---|---|---|
| V1 | The repo file matches the owner's original word for word. | **CHECKED by Claude on 2026-12-15 (PST); needs Codex to repeat.** The owner's original (message of 2026-12-15 11:42 PST) was recovered from the session log and saved as evidence. Sections 1–30 and the final principle: 3,326 words each, identical ignoring only formatting (rule lines, table bars, a full stop after each "Gate N - name", a colon after "Required deliverables"). The owner does not need to compare anything. Method and command: `CODEX_REVIEW_PACKAGE.md` section B. |
| V2 | Independent review (Gate 7) of the governance package. | OPEN, depends on D-006 (Codex). |
| V3 | What is superseded. | **RESOLVED by the owner**: the master directive supersedes conflicting product-governance and development-process instructions; existing approved AWS architecture, security, infrastructure and financial controls remain in force unless separately reviewed and approved for amendment. |
