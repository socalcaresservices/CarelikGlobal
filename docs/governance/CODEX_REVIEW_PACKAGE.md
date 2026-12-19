# Handover to Codex: independent verification of the governance package (directive section 30, Step 5)

**Independent verification has NOT occurred.** This file prepares it. Do not mark any row "Independently reviewed" until Codex's written findings exist in the repository. Claude wrote or reviewed everything below, so none of it is independent.

**What to review:** draft PR #154, branch `claude/governance-consolidation`, base `main` `3ed29b8`. Review the latest PR head (`git fetch origin claude/governance-consolidation`) and state the commit you reviewed. No application, infra, migration or workflow file differs from `main`; do not change any. Work read-only except for writing your findings (one new file or a PR review comment is enough; do not create further governance documents).

**What the owner decided (read first):** `DECISION_LOG.md`. D-001 adopts `MASTER_DIRECTIVE.md`; D-012 limits each workstream to one active implementation session; V3 says the directive supersedes conflicting product-governance and development-process instructions while approved AWS architecture, security, infrastructure and financial controls stay in force unless separately approved for amendment. The owner will not compare the 877-line file by hand.

## A. Review questions

| # | Question | Where to look |
|---|---|---|
| 1 | V1: does `MASTER_DIRECTIVE.md` match the owner's original? Repeat section B independently. | section B below |
| 2 | Are the contradictions C1–C15 real and each resolution sound? | `RECONCILIATION.md` |
| 3 | Does `CLAUDE.md` and `AGENTS.md` carry the same governance block, and does every path cited in `docs/governance/*.md` exist? | both files; README |
| 4 | Did any approved requirement get lost or reworded? Diff the register against `main`. | `docs/ux/REQUIREMENTS-TRACKER.md` (expect 17 added lines; the R59 line differs by whitespace only) |
| 5 | Re-trace the defects from code. Cause-in-code and "seen happening" are labelled separately. | `DEFECT_REGISTER.md` |
| 6 | Is the permissions matrix right? Reconstruct it from migrations and, if you can, execute the SQL. Claude did not execute it. | `PERMISSIONS_AND_SECURITY.md` section 1 |
| 7 | Are inventory and cleanup claims supported and labelled VERIFIED / INFERRED / UNKNOWN? | `CURRENT_STATE_INVENTORY.md`, `CLEANUP_REPORT.md`, `COMPETITIVE_GAP.md` (secondary sources only), `ROADMAP.md` |
| 8 | Run `pnpm install --frozen-lockfile && pnpm typecheck && pnpm lint && pnpm build && pnpm test` on the head, and `pnpm test:all` with a local PostgreSQL 18 and full git history if you can. | section C |

## B. V1 comparison method (already run once by Claude on 2026-12-15 PST; repeat it)

Inputs: the owner's original message, saved verbatim at `evidence/ORIGINAL_SUBMISSION_2026-12-15.txt` (header lines, then the message; it includes wrapper text before and after the directive; sha256 of the saved file when created: `5b3416502a8aba24def8afe9add40122a86b31aac85fbd9ce9ff6865ee8948fe`), and `MASTER_DIRECTIVE.md`.

```python
import re
o=open('docs/governance/evidence/ORIGINAL_SUBMISSION_2026-12-15.txt').read()
r=open('docs/governance/MASTER_DIRECTIVE.md').read()
a=o[o.index('1. EXECUTIVE MANDATE'):o.index('How to use this directive')]
b=r[r.index('## 1. EXECUTIVE MANDATE'):r.index('## Amendment log')]
w=lambda s:[x.strip('-').lower() for x in re.findall(r"[A-Za-z0-9£$%/&'\-]+",s.replace('⸻',' ').replace('’',"'")) if x.strip('-')]
print(len(w(a)),len(w(b)),w(a)==w(b))   # Claude's result: 3326 3326 True
```

Result recorded by Claude: identical. A stricter pass that keeps case and punctuation showed only formatting differences (rule lines, table bars and header rows, a full stop after "Gate N - name" and after the step titles in section 30, a colon after "Required deliverables"). Please also check by eye: the header block (version, date, product, owner, launch target, agents) against the repo header table, and that the 30 headings are in order and none is missing. The repo header says "Date 2026-12-15" and the original "December 15, 2026" (same date).

## C. Skipped infrastructure tests (investigated 2026-12-15)

- **What:** `pnpm test` in a shallow checkout reports 16 skipped tests in 2 files (`infra/aws/test/release-pins.test.ts`, 8 tests; `operator-prd-tarball.test.ts`, 8 tests).
- **Cause (VERIFIED):** both tests skip when specific old commits are not in the git history (`e5f24f9c…` and `730b601…`). A shallow clone lacks them.
- **Test of the cause (VERIFIED):** after fetching those commits and enough history (1,451 commits), the same two files ran: **16 passed, 0 skipped**. With only the commits fetched but no ancestry, 4 failed with "HEAD does not contain the pinned application commit", which is the shallow-clone effect, not an application fault.
- **CI (VERIFIED from workflow):** the `validate` job uses a depth-1 checkout and `pnpm test`, so those 16 tests skip there and a skip is not a failure. The `postgres` job uses full history (`fetch-depth: 0`) and `pnpm test:all`, which fails on any skipped test, so its green result on the head means they ran. Codex should confirm by reading the `postgres` job log.
- **Effect on governance acceptance:** none. **Effect on application readiness:** none found; no hidden failure. Two cautions: (1) the `validate` job gives a false sense of coverage for these 16 tests, so cite `postgres` as the evidence; (2) four database test files skip some tests on the last day of a month (`skipUnlessSameMonth` date guard); `test:all` would then fail on a skip. This is INFERRED from reading the code, not run, and next occurs 2026-12-31.
- Not run by Claude: the PostgreSQL database suites (`test:all`), no database was available.

## D. Verified versus preliminary

**Verified by Claude (re-run it):** file and path integrity; no non-governance file differs from `main`; tracker lost nothing; migration, test-file and PR counts (162 legacy, 88 + 35 AWS, 573 test files, 35 open PRs); DEF-001/003/007/008 causes as stated in `DEFECT_REGISTER.md`; the V1 comparison; the skipped-test cause.

**Preliminary or unverified:** permissions matrix (not executed); DEF-002 and DEF-004 as live problems (design risks only); DEF-005 on a phone; production state after 2026-12-02; competitor rows (search summaries only); `RECONCILIATION.md` C13 (the roles named in directive section 3 cannot be verified from the repo).

**Corrections already made during this review:** adoption status and dates (D-001), stale `CURRENT_STATE.md`, authority wording in `CLAUDE.md`, defect wording (verified vs not reproduced, DEF-008's non-contradiction withdrawn), skipped-test note in the inventory.

## E. Proposed acceptance criteria for G0

1. Every file referenced from `README.md` exists and links resolve.
2. No approved requirement was deleted or reworded.
3. Each defect has code evidence a reviewer can reproduce by reading, with "seen happening" labelled honestly.
4. All unknowns are labelled; no deployment claim lacks a record.
5. No application, infra, migration or workflow file differs from `main`.
6. V1 repeated independently with the same result.
7. Codex findings written to the repository, then the owner records G0 closed.

## F. Known limits

No live environment access (no AWS credentials); production state after 2026-12-02 unknown; competitor data is search-summary level; PostgreSQL suites not run by Claude; the Pacific timezone for the owner is inferred from commit offsets.

## H. Baseline handover for independent verification (added 2026-12-19)

**What to review:** branch `claude/governance-consolidation`, draft PR #154, commit **0acf2ce (record: the commit before the one that wrote this SHA)** (the baseline commit; `main` is `3ed29b8`). Docs only. **Independent verification has NOT been done**: every register row has INDEP = N or ?.

**Files:** `docs/ux/REQUIREMENTS-TRACKER.md` (Section register, 187 rows), `docs/governance/{RELEASE_REGISTER,CHANGE_HISTORY,SECTION_REVIEW,RECONCILIATION (Part 2),CURRENT_STATE_INVENTORY (Part 2),DEFECT_REGISTER (DEF-009),ROADMAP (section 6),DECISION_LOG (D-014..D-018)}.md`.

**Checks to run (each should be reproducible with git and the repository only):**
1. `git diff main..HEAD --stat` shows only `docs/`, `CLAUDE.md`, `AGENTS.md`; nothing under `apps/ packages/ infra/ supabase/ .github/`.
2. `git diff main..HEAD -- docs/ux/REQUIREMENTS-TRACKER.md` has no removed lines except the original last line's missing newline; rows R1 to R59 and G1 to G8 intact.
3. Spot-check at least 20 register rows (include all P0 rows and every row with PRD = Y): does the cited file, migration or record exist and say what the row says? Report mismatches by row ID.
4. Confirm the 0135 collision: `0135_family_portal.sql` on `main`; `0135_monthly_patterns.sql` on branch `claude/release-0052-correction` (PR #139).
5. Confirm production's last recorded migration is 0134 and the ledger count 133 against `docs/releases/**` (`RELEASE_REGISTER.md`).
6. Confirm PR counts in `CHANGE_HISTORY.md` (153 PRs: 113 merged, 35 open, 5 closed unmerged) with the GitHub API.
7. Re-run `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm test` and, with PostgreSQL and full history, `pnpm test:all`.
8. For the P0 rows only: independently test the code paths named in the row's "Tests/evidence" column and record INDEP = Y or N with evidence.

**Acceptance criteria for the baseline:** every feature has one traceable row; nothing deleted; each contradiction in `RECONCILIATION.md` Part 2 is either resolved with evidence or still flagged; no row claims deployment without a cited record; checks 1 to 7 pass; findings are recorded in `DECISION_LOG.md` under D-006.

**Known limits:** no live environment was read; stage letters were derived from record text and only spot-checked by the author; BG- rows are "built" from migration existence only; competitor data is secondary-level; the legacy Supabase build is unclassified (D-004).

