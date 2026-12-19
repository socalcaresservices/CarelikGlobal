# Ogevia Product Governance and Development Control — index

**This is the single entry point for governance.** Every AI agent (Claude Code, Codex, ChatGPT) and every human developer
starts here. `CLAUDE.md` and `AGENTS.md` carry the same short pointer to this file and nothing else that could drift.

**Status:** Master directive ADOPTED 2026-12-15 16:24 PST (2026-12-16 00:24 UTC) (D-001); V1 checked, V3 resolved, independent review (V2) open (`DECISION_LOG.md`).
Draft PR #154. Nothing here changes application behaviour. Source evidence for the V1 check: `evidence/ORIGINAL_SUBMISSION_2026-12-15.txt` (not a directive).

## 1. Authority order (highest wins; conflicts are resolved upward, never silently)
1. The owner's current explicit written instruction.
2. `docs/governance/MASTER_DIRECTIVE.md` — Master Governance & Development Directive v1.0 (30 sections; **ADOPTED**, D-001). It supersedes conflicting product-governance and development-process instructions. Approved AWS architecture, security, infrastructure and financial controls stay in force unless separately approved for amendment. Approved business requirements are not invalidated.
3. `docs/engineering/OGEVIA_AWS_MASTER_DIRECTIVE.md` — technical, security, financial and AWS rules (sections 0, 13, 16 are the
   standing rules, approval model and change-report format). Its architecture, security, infrastructure and financial controls stay in force unless the owner separately approves an amendment.
4. `docs/TESTING_AND_RELEASE_PROCESS.md` plus `docs/release-process/` — testing gates A–E and release control.
5. `docs/ux/REQUIREMENTS-TRACKER.md` — the **one** requirements register (see section 3).
6. `docs/security-review-checklist.md`, `docs/aws/SECURITY_DECISIONS.md`, `docs/product/SCHEDULING_AND_ACCOUNTS_DECISIONS.md` — decision records.
7. Everything else under `docs/` is evidence or history, not rules.

## 2. The master directive and the control records
`MASTER_DIRECTIVE.md` is the owner's text, unedited; reconciliation notes live in `RECONCILIATION.md`, never inside it. Directive phases
are called **G0–G9** to avoid colliding with the historical AWS build phases (D-002, proposed).

| Control record (directive s.4) | File |
|---|---|
| Directive | `MASTER_DIRECTIVE.md` |
| Requirements register | `docs/ux/REQUIREMENTS-TRACKER.md` (one register) |
| Current state inventory | `CURRENT_STATE_INVENTORY.md` |
| Project status / next action | `CURRENT_STATE.md` |
| Roadmap | `ROADMAP.md` |
| Decision log | `DECISION_LOG.md` |
| Defect register | `DEFECT_REGISTER.md` |
| Permissions matrix, security and compliance | `PERMISSIONS_AND_SECURITY.md`, `docs/compliance/*`, `docs/aws/SECURITY_DECISIONS.md` |
| Design standards | `docs/design-system.md`, `docs/ux/ogevia-redesign-spec.md` |
| Architecture | `docs/engineering/OGEVIA_AWS_MASTER_DIRECTIVE.md`, `docs/aws/*` |
| Testing | `ACCEPTANCE_STRATEGY.md`, `docs/TESTING_AND_RELEASE_PROCESS.md`, `docs/release-process/` |
| Releases | `docs/releases/` |
| Future enhancements | `FUTURE_ENHANCEMENTS.md` |
| Baseline reports | `RECONCILIATION.md` (Part 2: contradictions), `CLEANUP_REPORT.md`, `COMPETITIVE_GAP.md`, `CODEX_REVIEW_PACKAGE.md` (section H: baseline handover), `SECTION_REVIEW.md` (blue/green by section), `CHANGE_HISTORY.md` (all PRs, entry rule), `RELEASE_REGISTER.md` (what is recorded as deployed). The **one register** is the "Section register" in `docs/ux/REQUIREMENTS-TRACKER.md`; the other files are views or records, not trackers. |

## 3. One requirements register — no duplicate trackers
`docs/ux/REQUIREMENTS-TRACKER.md` stays the register (rules: DONE only with evidence; never delete a row; mark
SUPERSEDED with reason and date; "verified on demo" only after owner confirmation). Its scope extends from the UX redesign to
all product requirements. Other trackers are **not deleted**; each is read-only history until its rows are migrated:

| File | Disposition |
|---|---|
| `docs/releases/MASTER_STATUS_2026-11-28.md` | Snapshot as of `cb3c8723`; stale. Rows to migrate into the register. |
| `docs/releases/2026-11-20-go-live-items/TRACKER.md` | Per-release record; keep as evidence. |
| `docs/product/BUILD_GAP_LIST_2026-10-12.md`, `PENDING_RESTORATION.md`, `PILOT_SCOPE_RECONCILIATION.md`, `FEATURE_RECOVERY_INVENTORY.md` | Rows to migrate; then mark SUPERSEDED. |
| `docs/PRODUCT_CONSTITUTION.md` | CareLik/Supabase-era product definition; conflicts with the current product boundary. **Owner decision needed**: rewrite or mark superseded. |

Migration rule: every approved requirement is copied into the register with its source link before its origin file is marked
superseded. Nothing approved is dropped.

## 4. Enforcement
- Existing: CI (`.github/workflows/ci.yml`), PR template, `.claude/settings.local.json` deny list, owner approval for
  deploy, migration, IAM, push and merge.
- Proposed (not yet built, needs owner approval): `CODEOWNERS` on `docs/governance/`, `CLAUDE.md`, `AGENTS.md`; a CI check
  that those two files still point here.
- Implemented never means deployed. Report proposed / implemented / tested / deployed separately.

## 5. Continuity across ChatGPT, Claude Code and Codex
The repository is the only source of truth; chat history is not. Every session:
1. Reads this index, the register, and `CURRENT_STATE.md`.
2. Confirms branch and freshness (`git fetch origin main`, check HEAD).
3. Before ending, updates `CURRENT_STATE.md` (done, in progress, blocked, next step, decisions, evidence) and the register.
A decision made in any chat counts only once it is written in the repo with date and owner.

## 6. Session control (D-012)
One active implementation session per workstream. Name it in `CURRENT_STATE.md` (agent, branch, scope). Every other session is read-only:
it may review, comment and report, and may work only on a separate branch and scope the owner authorised. Never push to, rebase or
force-push a branch another session is using; review against the latest PR head and say which commit you reviewed. A session that finds
another session's changes records them (as this index does for `a2811b0`) rather than redoing or overwriting them.

## 7. Change control
Requirement → register row → feature test plan → build → gates A–E (`TESTING_AND_RELEASE_PROCESS.md`) → release checklist →
owner GO. Briefs and decisions are saved under `docs/releases/`.
