# Application cleanup and billing review (0168) — TEST release brief

Branch `claude/cleanup-usability` (draft PR #174, stacked on PR #173). Pin: `PROPOSED_INTEGRATED_PINS_ff237ada.json` (application commit `ff237ada`; 65 pending migrations 0103–0168; no new route; PR #173 keeps `f6c52759`).
**Status: implemented and tested locally. Not deployed. Nothing applied to any database.** TEST only; production is untouched.

## What this release is
- Migration **0168** (additive; rollback refuses if a manual billing adjustment exists): billing review adjustments, short-visit threshold 15 minutes, save-as-proposal, approve-with-adjustment, guard against an active approval with zero billable minutes.
- Handler code and web for the cleanup. **No new route** (stage `billingReview`, gate `stage8za`, code only).
- Needs PR #173's 0165–0167 already on TEST (they are).

## TEST commands (owner-run in CloudShell; production is never touched)
```bash
cd ~ && rm -rf /tmp/ogevia && git clone https://github.com/socalcaresservices/CarelikGlobal.git /tmp/ogevia && cd /tmp/ogevia
git fetch -q origin claude/cleanup-usability && git checkout -q --detach origin/claude/cleanup-usability
export OGEVIA_TEST_SNAPSHOT=<fresh RDS snapshot id of ogevia-postgres> OGEVIA_DEPLOY_APPROVAL=owner-cleanup-<date>
bash docs/releases/2026-12-26-cleanup/TEST_DEPLOY_CLEANUP.sh
```
The script: verifies the pin, probes and applies 0168 (one transaction with its ledger row), verifies it, deploys the code and web with the gate (`stage8za`: no route added), runs the post-deploy check, prints a status report. You type the confirmation words at its prompts. Rollback: `OGEVIA_SWITCH=billingReview bash $TC/TEST_R2_N8_SWITCH.sh rollback-web` then `rollback-api`; 0168 rolls back with `TEST_PENDING_LEDGER.sh rollback 0168` (refused if a manual adjustment exists).

## Acceptance checklist (TEST, https://demo.ogevia.com, synthetic data only)
1. Left menu: Action Needed is its own entry → `/action-needed`; tabs All / Urgent / Upcoming / Historical backlog / Later.
2. Settings: `/settings/action-needed`, `/settings/coverage-report`, `/settings/family-signing`.
3. Schedule → Manage shifts (always visible): filter by date range, client, caregiver, service, status, past/upcoming; select past shifts → "Service did not occur" / "Entered in error"; cancel/archive; restore from `/records-history`.
4. Care requests `/care-requests`: needs-action view first; alert badge → alerts labelled "request closed"; "Clear N for closed requests"; family link now on the client page.
5. Coverage readiness `/coverage-readiness`: problems or a one-line all-clear.
6. Visits & EVV `/service-verification/reports?view=exceptions`: one Export menu.
7. Billing review `/billing-review`: open a visit → Scheduled / Actual (EVV) / Eligible shown separately; adjust times; "Use scheduled duration"; a 1/4/7-minute visit is flagged and needs a reason; above the shift duration needs the override permission; Save changes then reopen (persists); Approve billing; audit shows original and adjusted; Monthly Chain column "Billing adjustments".
8. Caregiver employment: terminate with a last day (future dated too), confirm not assignable and sign-in suspended; reactivate.
9. Parent/Family and Caregiver portals: open the family link and caregiver app; confirm English/Spanish, signatures and mobile still work.

## Known gaps (not hidden)
- The care-request "8 vs 0" cause is unconfirmed (needs the query output). The three TEST approvals under 15 minutes need correcting through the void workflow.
- No unified Settings hub; no visual pass over the Parent/Family and Caregiver portals; Records history has no "who archived" column.
- CI may show the release-pin and two clock-dependent tests until the pin is regenerated at the final application commit.
