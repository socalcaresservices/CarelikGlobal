# Ogevia Product Governance and Development Control — index

**This is the single entry point for governance.** Every AI agent (Claude Code, Codex, ChatGPT) and every human developer
starts here. `CLAUDE.md` and `AGENTS.md` carry the same short pointer to this file and nothing else that could drift.

**Status:** DRAFT, awaiting owner review. Created 2026-12-15. The 17-section directive is **not yet incorporated**
(see section 2). Nothing here changes application behaviour.

## 1. Authority order (highest wins; conflicts are resolved upward, never silently)
1. The owner's current explicit written instruction.
2. `docs/governance/DIRECTIVE_17_SECTIONS.md` — Product Governance and Development Directive (**PENDING TEXT**).
3. `docs/engineering/OGEVIA_AWS_MASTER_DIRECTIVE.md` — technical, security, financial and AWS rules (sections 0, 13, 16 are the
   standing rules, approval model and change-report format). Where it conflicts with item 2, item 2 wins once incorporated.
4. `docs/TESTING_AND_RELEASE_PROCESS.md` plus `docs/release-process/` — testing gates A–E and release control.
5. `docs/ux/REQUIREMENTS-TRACKER.md` — the **one** requirements register (see section 3).
6. `docs/security-review-checklist.md`, `docs/aws/SECURITY_DECISIONS.md`, `docs/product/SCHEDULING_AND_ACCOUNTS_DECISIONS.md` — decision records.
7. Everything else under `docs/` is evidence or history, not rules.

## 2. The 17-section directive
`DIRECTIVE_17_SECTIONS.md` is a placeholder until the owner supplies the full text. It must be pasted **verbatim**, not
paraphrased. No agent may reconstruct it from memory. Until then, items 3–6 above govern, and this index is not "verified".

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

## 6. Change control
Requirement → register row → feature test plan → build → gates A–E (`TESTING_AND_RELEASE_PROCESS.md`) → release checklist →
owner GO. Briefs and decisions are saved under `docs/releases/`.
