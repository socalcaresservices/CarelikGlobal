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
