# Package for independent verification by Codex (directive section 30, Step 5)

**Independent verification has NOT occurred.** This file only prepares it. Do not mark any row "Independently reviewed" until Codex's written findings exist in the repository.

## Scope of this first review (governance and baseline only; no application code changed)

Branch `claude/governance-consolidation` (PR #154, draft). Base `main` `3ed29b8`.

| Review question | Where to look |
|---|---|
| Does the directive file match the owner's text? | `MASTER_DIRECTIVE.md` (compare with the owner's submission, 2026-12-15) |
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
