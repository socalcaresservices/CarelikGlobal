# January cleanup: parallel work (Owner directive, 2026-12-29)

## Sessions and branches

| Role | Session | Branch | Pushes to |
|---|---|---|---|
| Lead integration engineer | backend and integration | `claude/january-ui-integration` (local worktree) | `claude/nice-lovelace-3yc8gj` (draft PR 185) |
| Visual and UX engineer | "January cleanup execution" | `claude/youthful-cori-1jojcw` | its own branch only |

Neither session deploys, applies a migration to a shared database or merges to `main`.

## Baseline

- Code baseline: `9b8c3be3` (both sessions start here).
- Next shared point: the shared-override push (in progress). The UX session merges it before touching the files it covers.

## Ownership

| Area | Owner |
|---|---|
| `infra/`, `supabase/`, `apps/sv-api/`, `apps/netlify-functions/`, `packages/auth`, `packages/shared` | Lead |
| Migrations and their rollbacks (one number sequence, next free after 0176) | Lead |
| Release pins, release switches, API contracts, `apps/web/src/lib/aws-api.ts` | Lead |
| Override, eligibility, office-access, geographic and multi-service logic, including `readiness/assignment-checks.tsx`, `readiness/shift-override*`, `schedule-page.tsx`, `recurring-schedule.tsx` | Lead |
| Layout and visual work on mockup screens S1, S2, S3, S6, S7, C9; styles; navigation; responsive behaviour; their web tests | UX |
| `packages/ui`, `apps/web/src/aws/ui/` | UX |
| Tracker `OGEVIA-CLEANUP.md` and the protocol file | Lead (UX sends row updates and commit SHAs) |

S2 and S3 changes that touch a Lead file wait for the override push. A file not listed: ask the Lead before editing.

## Interface contracts

- The web uses only existing API responses. A new or changed field is requested from the Lead, never assumed or mocked.
- A control backed by unapplied database work shows only when the server reports that the whole feature is available.
- Permissions are decided on the server; the web only hides what the server would refuse.
- OD-1228-11: no explanation shown open; it goes behind an info icon.
- Synthetic data only (the repository is public). Tests are never weakened or deleted.

## Integration

The Lead merges the UX branch, resolves conflicts, runs lint, typecheck, unit, database and build checks, regenerates the release pin and prepares one TEST release for the Owner's acceptance.

## Status words (tracker)

PASS implemented and verified; BUILT awaiting validation; PARTIAL incomplete; BLOCKED unresolved dependency; NOT STARTED. The existing "IN PROGRESS" rows are being split into BUILT and PARTIAL against the code.
