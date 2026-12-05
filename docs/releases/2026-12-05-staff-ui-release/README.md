# Staff screens release (2026-12-05): copy cover-shift text, right-side menu, visit labels

**Source:** owner request 2026-12-05 for PRs 120, 121, 122 and 139. **Status: PREPARED, NOT DEPLOYED, NOT MERGED.** Web-only. No database migration, no API route, no CDK or IAM change, no new recurring cost.

## 1. Decision per request

| PR | Decision | Why (evidence) |
|---|---|---|
| 121 Copy cover-shift text | **RELEASE** (this branch) | One menu action, no server call. Conflict with `main` (existing "Send open-shift alert" item) resolved by keeping both. PR 121 had no test; 5 added (`cover-shift-text.test.tsx`): text shape and no client name/code/service, clipboard refusal message, absent on a covered shift, absent after start, absent for a caregiver. Two of them fail when the "unfilled and future" rule is removed. |
| 139 Right-side menu | **RELEASE** | Navigation only: same destinations and permission conditions, regrouped (Clients, Caregivers, Scheduling, Approvals, Reports, Setup pinned last). Nav tests updated; screenshots reviewed (desktop menu on the right, phone drawer from the right). One constant (`MENU_SIDE` in `aws-shell.tsx`) moves it back. |
| 139 Visit labels | **RELEASE** | Chips One-time / Recurring / On-demand / Make-up from fields the server already returns, plus Hybrid. 3 tests. "Hybrid" is derived from the visits in the list being shown (a client with a recurring visit and another kind in that list); it is not a stored type and can change with the date window. |
| 139 Monthly repeat patterns | **STAYS IN TEST** | Needs pending migration 0135, which replaces two core recurrence functions in the production database; only local PostgreSQL 16 evidence (7 new DB tests), no CI on PostgreSQL 18, no TEST deployment. The web form change that offers the new options is held back too, so production never offers an option its database cannot honour. PR 139 stays open for this part. |
| 122 Open Shifts board + SMS | **NOT RELEASED; stays in TEST (unmerged)** | Built on a base from before Release 2. Merging it into current `main` gives **22 conflicts**, including `apps/sv-api/src/sms.ts` (added on both sides: `main` already has its own SMS worker from migration 0117, mock sender), `index.ts`, `schedule-page.tsx`, `pickup-requests.tsx`, the CDK API stack, the migration ledger pins and 7 database test files. Its migration is numbered 0086, which `main` uses for staff management (`main` is at 0134). It would add a second, competing open-shift/SMS implementation beside the live one (`/v1/open-shifts`, pick-up, `sms-settings`, `my-sms`). Releasing it is a port (renumber to 0136 or later, merge with 0117 and 0128, re-test), not a release. Automatic SMS stays off and the backlog stays on hold either way. |
| 120 Comparison tool | **STAYS IN TEST** | As instructed. Not touched. |

## 2. What staff can use after the web publish

- **Copy cover-shift text:** Schedule, an unfilled future shift, **More actions → Copy cover-shift text**. Paste into any texting app. Text: `Cover shift: <start> to <end>. Request in Ogevia: https://app.ogevia.com/my-shifts. Office approval required.` Caregivers request from My Schedule (existing pick-up flow); the office still confirms. No client identity, address or service in the text.
- **Right-side menu:** everyone. Same pages, new grouping.
- **Visit labels:** on shifts in Schedule (chip next to the service).

## 3. Deployed but turned off

**Nothing new.** All three released items are layout or an action with no server dependency, so there is nothing to gate: a switch for them would be a new feature, not a safety control. Existing switches from earlier releases are unchanged.

## 4. Where to turn optional things on later

| Item | Today | Where / how |
|---|---|---|
| Monthly repeat patterns | TEST only | Not available in production. Needs: TEST deployment of 0135 and acceptance, CI on PostgreSQL 18, then a database-migration release with its own GO. |
| Open Shifts board / coverage rounds (PR 122) | Not built into `main` | Needs a port plan first (section 1). |
| Automatic texting for open shifts | Mock sender only | Release switch `features.openShiftSms` (on, mock) plus the agency's SMS settings page. Live texting also needs the toll-free number request (drafted, not submitted) and a real sender; not part of this release. |
| Open-shift alert emails to caregivers | Switch on | Agency setting: Notifications settings (agency Administrator). Per-person preference: Notifications → Preferences. |
| Menu side | Right | `MENU_SIDE` in `apps/web/src/aws/aws-shell.tsx`; a change needs a web publish. |

## 5. Evidence (run 2026-12-05 on this branch, local, synthetic data)

- `pnpm lint` 6/6, `pnpm typecheck` 7/7, `pnpm build` 6/6.
- Web: 188 files, 1,638 tests pass. Infra: 99 files, 1,071 tests pass (release-pins guard re-pinned to application commit `87f95360`).
- NOT run: database suites (no database change), CI on PostgreSQL 18 (read it on the PR), a real phone, anything on production.
- Phone widths seen only in the PR 139 screenshots (Chromium emulation). **Owner check after publish, on a real phone:** open the Menu button (top right), open each group, confirm the page does not scroll sideways.

## 6. Owner steps (after you merge the PR and CI is green; I will give the merged SHA)

Same tooling as Release 2, web step only. Use a NEW approval reference, for example `OWNER-GO-PRD-STAFF-UI-2026-12-05` (you choose it; I do not treat anything else as a GO). Needs a manual snapshot under 24 hours old (the web step checks it).

1. CloudShell setup and tools: sections 0 and the tools block of `docs/releases/2026-12-01-production-readiness/RELEASE_NIGHT.md`, with `$REL` = the merged SHA and `OGEVIA_DEPLOY_APPROVAL` = your new reference.
2. Snapshot: section 1 of the same file (or reuse a manual snapshot under 24 hours old, exported as `OGEVIA_PRD_SNAPSHOT`).
3. `WORK=/tmp/prdwork/staffui bash /tmp/cg/infra/aws/scripts/production-r2-release.sh web` and type `PUBLISH-PRODUCTION-WEB`.
4. Smoke test: sign in, open Menu, open Schedule, open **More actions** on an unfilled future shift, paste the copied text somewhere private, confirm it holds only times and the link.

**Rollback (about a minute, nothing deleted):** `WORK=/tmp/prdwork/staffui bash /tmp/cg/infra/aws/scripts/production-r2-release.sh rollback-web`, type `ROLLBACK-PRODUCTION-WEB`.
