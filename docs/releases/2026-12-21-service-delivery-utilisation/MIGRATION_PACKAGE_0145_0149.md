# Migration package 0145–0149 (PREPARED, NOT APPLIED, approval requested)

Target if approved: AWS TEST database only, after PR #155 (0139–0144) lands there. Nothing here has touched any AWS or Supabase database. Production is out of scope.
Branch: `claude/service-delivery-utilisation` (local, not pushed). Files: `infra/aws/db/pending/migrations/` and `pending/rollback/`.

| # | Purpose | Tables | Functions | Existing records |
|---|---|---|---|---|
| 0145 | Service delivery classification (completed, time changed, partial, possible missed, held, etc.) | none | adds `ogevia.service_delivery_rows`, `ogevia_api.list_service_delivery`; replaces `list_missing_scheduled_visits` | None changed. Read-only classification. |
| 0146 | Same-day time change ("Completed — Time changed") | NEW `visit_time_change_notes` (append-only) + index | adds `shift_same_day_arrival_ok`, `record_visit_time_change`, `list_visit_time_change_notes`; replaces `start_service_visit`, `preview_home_label`, `record_punch`, 6-arg `record_missing_scheduled_visit` | None changed. Same-day early/late arrivals are now accepted for the only open shift that local day. |
| 0147 | Utilisation settings and monthly projection | NEW `utilisation_settings` (defaults: checkpoints 10/15/20/25, at-risk 85%, behind-pace 15% — PROPOSED, owner to confirm) | adds `get/save_utilisation_settings`, `get_monthly_utilisation` (wraps existing hours accounting) | None changed. |
| 0148 | NFC, QR and manual share one workflow | `visit_punches` gains nullable `channel` | `record_punch` (10-arg keeps signature; new 11-arg wrapper), `preview_home_label`, `client_qr_checkin` (4-arg replaced by 8-arg); eligibility no longer depends on the method; adds `locationBasis` | Existing punches keep `channel` null. Existing visits unchanged. Behaviour change: method no longer decides eligibility. |
| 0149 | Visit screen gets the next shift id | none | `list_assigned_visit_clients` gains one output column | None changed. |

Not touched: authorizations, billing approvals, signed or confirmed visits, storage, IAM, infrastructure, release switches (all stay as they are; the verified manual path only runs when `homeLabels` is already ON).

## Rollback (each tested)
Roll back newest first: 0149, 0148, 0147, 0146, 0145. 0148 refuses while any punch has a channel; 0146 refuses while time-change notes exist. After a refusal, data must be kept or exported first (needs a separate decision). Taking a database backup/snapshot before applying is recommended.

## Test evidence
PostgreSQL 18.7 full DB suite 160 files / 1645 tests, 0 failed (local cluster, not the CI workflow). New tests: 0145 (18), 0146 (11), 0147 (13), 0148 (29 + 10), 0149 (3), including rollback and re-apply. Web 1692 and API 151 tests pass; typecheck, lint, build clean. Not tested: real devices, applying to the actual TEST database.

## Apply order and checks (when approved)
1. Confirm 0139–0144 present in TEST. 2. Snapshot. 3. Apply 0145→0149 in order with the repo's pending-migration tooling. 4. Run the VERIFY_PENDING check and a read-only function list. 5. Release switches unchanged; acceptance on a real phone afterwards.

## Decisions for the owner
- Confirm or change the 0147 utilisation defaults.
- Approve applying 0145–0149 to AWS TEST (separate yes), after PR #155 lands.
- Unscheduled manual start stays on the old path for now.
