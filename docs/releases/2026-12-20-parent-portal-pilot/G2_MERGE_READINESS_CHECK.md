# G2 — Merge readiness check for PR #155 (read 2026-12-20; merge NOT done, NOT approved)

PR: https://github.com/socalcaresservices/CarelikGlobal/pull/155 · head `claude/family-portal-test` @ `a16b058d` · base `main` @ `3ed29b87`.
**Merge is the owner's action.** Merging changes `main` only: it deploys nothing and applies no migration. G2 closes when the merge commit (`REL`) is green and `release_pins.py` prints PINS OK.

## Facts (VERIFIED from GitHub, today)
| Check | Result |
|---|---|
| State | open, **draft**, not merged; title still says "(DRAFT, NOT FOR MERGE OR PRODUCTION)" |
| Mergeable | `mergeable: true`, state `clean` (no conflicts) |
| `main` moved since the PR base? | **No**: `main` = `3ed29b87` = the PR's base. 0 commits behind, 45 ahead. The merged tree will equal the head tree exactly |
| CI on `a16b058d` | `validate` success, `postgres` success, `harness` success |
| Branch protection on `main` | none (a merge will not be blocked or require review by rule) |
| Size | 45 commits, 68 files, +5828 / −63: `infra/aws` 27, `apps/web` 21, `docs/releases` 9, `apps/sv-api` 7, `packages/shared` 3, tracker 1. Six new migrations 0139–0144, all additive; no change to `package.json`, lockfile, `.github` or env files |
| TEST vs head | TEST build `e5dba76` is an ancestor of head; application/infra/migration diff vs head is empty (one test file differs) |
| Pin guard | `f47d3349` is **not** in `main`'s history but is in the PR's. After a **merge commit** it is, and CI on the head already passed `release_pins` |
| Automated review | Codex found no major issues on `49218c96` and earlier; its P1/P2 comments on 0140 were addressed (reply on the PR) |

## Findings to weigh before merging
1. **BLUE — 22 commits / 28 non-test files (+1853/−150) came after the last Codex review (`49218c96`).** They include `signing-attestation.ts` (shared), stack/config changes and the rollback/helper scripts. They are covered by CI, the TEST deployment and the owner's TEST acceptance, but have **no independent code review**. GREEN: either accept that explicitly (the owner already accepted TEST evidence for them), or ask Codex/another reviewer to re-run on `a16b058d` first. My recommendation: request one more automated review pass (no cost to the pilot timeline beyond minutes) and merge if it finds nothing major. The decision is the owner's.
2. **BLUE — the draft banner.** Title and body say "NOT FOR MERGE OR PRODUCTION". GREEN: retitle to the pilot wording when marking ready (suggestion below) so history does not mislead.
3. **BLUE — merging puts 0139–0144 into `main`'s pending-migration folder.** That folder is "pending", not auto-applied (the runner does not load it). Verified in the repo design notes; applying remains a typed, per-migration production step. Confirm this once more on the merge commit with `PRD_PENDING_LEDGER.sh` in release night 3.1, not by trusting this note.

## Owner steps (nothing here is automatic)
1. (Recommended) Request an automated re-review of `a16b058d`; read any P1.
2. In the PR: edit the title to `Parent & Family Portal pilot release: signing, reminders, English/Spanish`; **Ready for review**.
3. **Merge method: "Create a merge commit"** (not squash, not rebase). Reason: keeps `e5dba76` and the pin `f47d3349` in `main`'s history so the G3 diff and `release_pins` keep working. **Do not delete the branch until G3 and release night are done.**
4. Send me the merge commit id (`REL`).

## After the merge (I do; read-only)
- CI on `REL`: all three checks green (`gh api repos/socalcaresservices/CarelikGlobal/commits/<REL>/check-runs`).
- `git diff a16b058d REL --stat` is empty (merge did not alter the tree); `git merge-base --is-ancestor f47d3349 REL` true; `git merge-base --is-ancestor e5dba76 REL` true.
- `release_pins.py` prints PINS OK on `REL`.
- Record `REL` in the tracker and runbook; then G3 Part B uses it.

## What I will not do
Mark the PR ready, merge it, retitle it, or delete the branch. PR #156 stays draft and out of this release.

## Stop conditions
Any red check on `REL`; a non-empty diff between `a16b058d` and `REL`; `release_pins.py` failing on `REL` → G2 stays OPEN; I report the exact line.

---
## UPDATE 2026-12-21 (read-only re-check; supersedes the head and review facts above)
- **PR #155 head moved from `a16b058d` to `83b855d7`** (5 commits pushed by another Claude session after my check): a rollback fix in the TEST helper script `TEST_PARENT_PORTAL.sh`, a test, and tracker/runbook text. **Application files, `infra/aws/lib`, packages and migrations are unchanged versus the TEST build `e5dba76`** (VERIFIED: the non-test diff `e5dba76..83b855d` is empty). CI on `83b855d7`: validate, postgres, harness all success.
- **Codex re-review of `a16b058d` returned (2026-12-20 22:39): no P1; three P2:**
  1. TEST helper `TEST_PARENT_PORTAL.sh` rolled back the wrong capture when two switches were deployed. **Already fixed** in `d39bf46` (part of the new head). TEST tooling only; not production.
  2. Migration 0142: an unsigned visit aged 91–120 days (or beyond the 100-row cap) is counted and reminded but missing from the family's history list, so a "sign" link could show nothing. **Open.** Pilot relevance: only if a pilot client has unsigned completed visits older than 90 days. UNKNOWN; the office can check the family's visit list before inviting.
  3. Migration 0143: the reminder sweep takes the first 500 signers each run and never advances. **Open.** Irrelevant at 2–3 pilot families; matters beyond 500 signers.
  Fixing 2 or 3 changes a migration that TEST has already run: it needs a new migration or an edited 0142/0143, a TEST re-apply and re-acceptance. **Recommendation:** merge for the pilot with these two P2 recorded as known limits (owner decision), and schedule the fix before the pilot grows. The owner decides; I have changed nothing.
- G3 Part B script now expects `83b855d7` as the PR head (updated; it will say so if the merge commit's tree differs).
- **Branch hygiene:** commits are being pushed to both `claude/family-portal-test` and `claude/inspiring-pascal-m27iyc` by another session, including a merge of #155 into this dev branch. Re-read the head before merging; `REL` must be checked by `G3_PART_B_CHECK.sh`, not assumed.
