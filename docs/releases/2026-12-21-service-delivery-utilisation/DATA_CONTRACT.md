# Service delivery and utilisation: data contract for the dashboard

Status: PROPOSED, TEST only. Migrations 0145–0147 are committed on `claude/service-delivery-utilisation` (base `3ed29b87`) and are NOT applied to any database.
Ownership: this branch owns the calculations below. The dashboard owner reads them and must not recompute them.
Numbering: 0145–0147 assume PR #155 (0139–0144) lands first.

| Need | Read this | Notes |
|---|---|---|
| Per-shift classification (completed, time changed, partial, possible missed, start not verified, flexible/no alert …) | `ogevia_api.list_service_delivery(org, from, to, client, service, caregiver, status, attention_only)` (0145) | `needs_attention` and `alert_eligible` are computed here. Flexible (EOR) caregivers have `alert_eligible = false`. |
| Missed-visit list | `ogevia_api.list_missing_scheduled_visits` (same signature, now reads 0145) | Same classification, never a second rule. |
| Monthly utilisation per client and service | `ogevia_api.get_monthly_utilisation(org, month_start, as_of, client, service)` (0147) | Minutes come from `list_monthly_service_summary` (0079). Adds pace, projection, checkpoints, `service_model` (direct_fixed / eor_flexible / mixed / unassigned), `status`, `attention_reasons`. |
| Agency thresholds and checkpoint days | `get_utilisation_settings`, `save_utilisation_settings` (0147) | Defaults Day 10/15/20/25, 85%, 15% are proposals, not payer rules. |
| Client-requested time change evidence | `ogevia_api.list_visit_time_change_notes(org, visit)` (0146) | Evidence only; proves nothing about client approval. |

Rules the dashboard must keep: show names, not codes (the functions return `client_id` and `client_code`; name lookup stays with the dashboard); show "Action Needed" only where `needs_attention`; keep reserved, verified, pending and billable separate; never infer a missed shift from a missing schedule; used time excludes reserved time; no carry-over is assumed.
Direct Hire coverage view = `list_service_delivery`. EOR monthly view = `get_monthly_utilisation` where `service_model = 'eor_flexible'`. All Clients = `get_monthly_utilisation` unfiltered.


## Update 2026-12-21 (owner decision 1: planned usage)
`get_monthly_utilisation` now keeps seven measures apart: `authorized_minutes`, `planned_minutes` (+ `plan_pattern`, `has_planned_target`), `scheduled_ahead_minutes` / `needs_reconciliation_minutes`, `worked_minutes` (billable + rounding + pending), `verified_delivered_minutes` (billable + rounding), `billable_minutes`, `hours_left_minutes`. `used_minutes` no longer exists.
- `at_risk`: projected month-end delivery below the agency's at-risk % of the PLANNED target (a plan above the authorization is capped at the authorization).
- `behind_pace`: worked time more than the agency's behind-pace % below `expected_by_now_minutes` (calendar share, or the shift-schedule share when the plan's pattern is `scheduled`).
- No planned target: status `no_planned_target`; `expected_by_now_minutes` and `pace_gap_minutes` are null; show `hours_left_minutes` and `projected_unused_minutes` (potential unused capacity); never classify behind or at risk. `over_authorization`, `projected_over` and `month_closed` still apply because they compare with the authorization maximum.
- Targets are set with `save_utilisation_plan(org, client, service, planned_minutes, pattern)` (`clients.manage`, audited; null or 0 clears). Thresholds and checkpoints stay `save_utilisation_settings` (`organization.update`, agency administrators).
- All advisory: the functions are read-only apart from the settings and plan saves, and never create shifts, change authorizations, contact families or touch billing.
- No API routes exist yet for utilisation or delivery classification; adding them changes the API route set and needs the owner's OK.


## One model (integration branch, 2026-12-22)
- **Planned-usage screens and follow-ups** read ONLY `GET /v1/utilisation` (database function `get_monthly_utilisation`, 0147), which is built on the same 0079 single-bucket accounting as the monthly-chain report. Measures: authorised (maximum), planned target, scheduled/reserved, worked, verified delivered, billable, authorised remaining. Billing-approved hours are NOT part of this read and are never shown by it.
- **Dashboard > Utilisation client table (#156)** stays on the monthly-chain report. It is not changed. Where both appear for the same client and month, verified-delivered must equal the chain's verified figure; the numeric cross-check now exists (`utilisation-chain-crosscheck.db.test.ts`): authorised, worked, billable, scheduled/reserved and needs-reconciliation are identical in both.
- **Status words** come only from the server (`status`, `attentionReasons`). The browser never recomputes at-risk or behind-pace. With no planned target the status is `no_planned_target`: remaining authorised time and potential unused capacity are shown and the client is never called behind.
- Routes (feature switch `homeLabels`, same as 0148): `GET /v1/utilisation` (visits.read), `POST /v1/utilisation/settings` (organization.update), `POST /v1/utilisation/plans` (clients.manage). All tenant and permission checks are in the database functions.
- **Two "left" measures (0079, by design, now pinned by test):** the monthly-chain report's *remaining* = authorised − billable − adjustments − reserved, so work still awaiting confirmation is NOT yet consumed. Planned usage's *hours left* (shown as "Available" on the client calendar line) also holds work awaiting confirmation. They differ by exactly the pending minutes. Every screen must say which one it shows; the Dashboard client table (#156) uses the chain's remaining.
