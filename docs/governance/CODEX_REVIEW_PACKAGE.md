# Package for independent verification by Codex (directive section 30, Step 5)

**Independent verification has NOT occurred.** This file only prepares it. Do not mark any row "Independently reviewed" until Codex's written findings exist in the repository.

## Scope of this first review (governance and baseline only; no application code changed)

Branch `claude/governance-consolidation` (PR #154, draft). Base `main` `3ed29b8`. **Review the latest PR head** (`git fetch origin claude/governance-consolidation`) and state the commit you reviewed.

| Review question | Where to look |
|---|---|
| Does the directive file match the owner's text word for word? (condition V1; **not yet verified by anyone**) | `MASTER_DIRECTIVE.md`; compare with the owner's original 30-section submission, then record the result in `DECISION_LOG.md` |
| Are the contradictions real, and is each resolution sound? | `RECONCILIATION.md` C1–C15 |
| Are the inventory claims supported? | `CURRENT_STATE_INVENTORY.md`; re-run `pnpm typecheck && pnpm lint && pnpm build && pnpm test` on the branch |
| Are the four findings real? Re-trace independently, do not rely on this summary | DEF-001: `apps/sv-api/src/routes.ts:481,1186-1199`, `0087`; DEF-002: `routes.ts:3397-3460,4400-4446`; DEF-003: `infra/aws/db/pending/migrations/0136_care_alerts_by_role.sql:24-26`, `0011`; DEF-004: `home-page.tsx:91`, `0132` |
| Is the permissions matrix right? Reconstruct from migrations, execute the SQL if you can | `PERMISSIONS_AND_SECURITY.md` section 1 |
| Are any claims missing a VERIFIED/INFERRED/UNKNOWN label or overstated? | all files |

## Proposed acceptance criteria for G0

1. Every governance file referenced from `README.md` exists and links resolve.
2. No approved requirement was deleted or reworded (diff of `REQUIREMENTS-TRACKER.md` is additions only).
3. Each defect has code evidence a reviewer can reproduce by reading.
4. All unknowns are labelled; no deployment claim lacks a record.
5. No application, infra, migration or workflow file differs from `main`.

## Known limits to disclose to the reviewer

No live environment access; PRD state after 2026-12-02 UNKNOWN; competitor data is search-summary level; the permission matrix was not executed; `pnpm test:all` (PostgreSQL suites) was not run in this session.

## A. Claude verification pass, 2026-12-16 (reviewing baseline `a2811b0`; not independent, Claude wrote or reviewed all of it)

**Verified by direct inspection**
- `CLAUDE.md` and `AGENTS.md` carry the same governance block pointing to `docs/governance/README.md`; every path cited in `docs/governance/*.md`, `CLAUDE.md`, `AGENTS.md` exists.
- No file outside `docs/governance/`, `CLAUDE.md`, `AGENTS.md`, `REQUIREMENTS-TRACKER.md` differs from `main`; CI green on `a2811b0` (`validate`, `postgres`, `harness`).
- Tracker: 17 lines added (G1–G8 and a note), 1 line "changed" (R59) that differs from `main` only in whitespace; `diff -w` shows 0 removed lines. No approved row lost or reworded.
- Counts: 162 `supabase/migrations`, 88 applied-series and 35 pending AWS migrations (0001–0088, 0103–0138), 573 test files, 35 open PRs.
- DEF-003 mechanism: `0136_care_alerts_by_role.sql:24-26` inserts staff notifications after `on conflict … do update` on every call, and `care_notifications` (0011) has no uniqueness on request/recipient/event. DEF-001 citations (`routes.ts:481` `note_my_sign_in`, `:1186` invitation route) exist.

**Deficiencies found (open unless noted)**
1. V1: the file cannot be shown to equal the owner's original; the header called it "verbatim" without a comparison. Fixed in wording only; the comparison is still needed.
2. `CURRENT_STATE.md` was stale (said the branch was unpushed; phase wording). Fixed 2026-12-16.
3. Directive status said PROPOSED in three places. Fixed (README, directive header and amendment log, `DECISION_LOG.md`).
4. `CLAUDE.md` said the AWS directive wins any conflict, which contradicted the README authority order. Clarified.
5. `RECONCILIATION.md` section 1 duplicates the README control-record map. Marked as a snapshot; README is authoritative.
6. `CLEANUP_REPORT.md` uses 🟦/🟩 markers; the directive (s.8) asks for a blue-and-green report. A coloured rendering has not been produced. OPEN, low priority.
7. `CURRENT_STATE_INVENTORY.md`: 16 infra tests (2 files) skipped locally are "not investigated"; CI `test:all` fails on skips, so the CI result is the better evidence. Codex to confirm.
8. Roles "Claude Duet" and "ChatGPT Dot" (directive s.3) cannot be verified from the repository; the competitive-gap "next step (Dot)" depends on them. Treat as owner-assigned.
9. Duplicate trackers still exist (`MASTER_STATUS_2026-11-28.md`, `BUILD_GAP_LIST`, `PENDING_RESTORATION`, `PILOT_SCOPE_RECONCILIATION`, `FEATURE_RECOVERY_INVENTORY`, `docs/audit/2026-11-27-gap-list.md`); row migration is not done (milestone M0). Nothing deleted.

**Still preliminary (not verified by anyone)**: the permissions matrix (not executed against a database); DEF-002 and DEF-004 (INFERRED disagreement, not reproduced); production state after 2026-12-02; all competitor rows.
