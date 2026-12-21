# Integration trial: PR #155 + #156 + #157 (scratch merge, not pushed, not a release candidate)

Method: scratch worktree at PR #155 head `83b855d7`, merged PR #157 (`a42cde27`), then PR #156 (`46894e6c`).

| Item | Result |
|---|---|
| #155 + #157 | Merges cleanly (auto-merged `apps/sv-api/src/routes.ts`). |
| + #156 | One conflict: `apps/web/src/aws/client-qr.tsx`, imports only. Both imports (`currentFix` from #157, `useI18n` from #156) are needed; resolved by keeping both. |
| Web typecheck (merged) | Clean. |
| Web tests (merged) | 221 files: 220 pass, 1 fails (1901/1902). |
| The failure | `action-queue.test.tsx` "every client issue row also opens that client's own calendar…" (`issue-calendar` not found). Fails the same way on PR #156 alone, so it is NOT caused by the merge or by #157. CI `validate` on #156 passed, so the cause is INFERRED environment/date-dependent; UNKNOWN until investigated. |
| Not yet run on merged tree | lint, build, sv-api tests, DB suites, release-pin tests. |

Open for the release candidate: the older-accepted-TEST-source pin test uses commit `6cbab00`, which is on other branches and is not an ancestor of #155, #156, #157 or main, so the test cannot reach its "files changed" path locally. The fix must keep the guard strict (for example a fixture-based drift case) and is decided with the final candidate. No change made.
