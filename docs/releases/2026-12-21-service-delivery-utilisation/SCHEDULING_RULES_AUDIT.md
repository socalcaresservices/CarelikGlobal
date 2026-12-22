# Scheduling rules audit — 2026-12-22 (integration branch, local only)

Method: read the migrations and the existing database tests, then probed the real functions with every pending migration applied (`infra/aws/db/test/scheduling-audit-probes.db.test.ts`). VERIFIED = a passing automated test against PostgreSQL 18 on this branch. Nothing here was run on AWS TEST.

| Rule | Today | Evidence |
|---|---|---|
| Caregiver cannot overlap herself (any client); back-to-back allowed | VERIFIED, server-side, under a per-caregiver advisory lock (no database exclusion constraint) | `shifts.db.test.ts`, `scheduling-audit-probes` |
| Concurrent assignment races | VERIFIED: parallel creates cannot both take the last authorised minutes or push a caregiver over the limit | `shifts.db.test.ts` (parallel create), `work-hour-limits.db.test.ts` (parallel starts/week), `wave1-pickup.db.test.ts` (two pickups, two confirms) |
| Daily 8 h / weekly 40 h | VERIFIED enforced for every path, no manager override — **but only for the agency whose slug is `socal-care-services`**; another agency enforces only a per-agency or per-caregiver limit set to "block" (default is report-only) | `work-hour-limits.db.test.ts`, 0053/0060 |
| Authorisation limit at scheduling | VERIFIED: reserved + used + new minutes may not exceed the monthly authorised minutes, per authorisation lineage and month | `shifts.db.test.ts`, `authorization*.db.test.ts` |
| Cancellation releases the reservation; call-out keeps the shift open with its reservation | VERIFIED | `scheduling-patterns.db.test.ts`, `shifts.db.test.ts` |
| Same-month make-up | VERIFIED: only for lost time (cancelled / called out / short), same calendar month, not longer than the time still owed, a make-up cannot be made up, no double count | `scheduling-patterns.db.test.ts` |
| Recurrence | VERIFIED: weekly days; every 1–4 weeks from an anchor; only/except Nth weekday of the month; excluded dates; local-time (DST) occurrences; preview shows what would be rejected | `shift-series.db.test.ts`, `scheduling-patterns.db.test.ts`, 0034/0035/0053/0131 |
| Duplicate shifts | **GAP FOUND**: the same client, service, time and caregiver (or two unassigned) could be created twice, each reserving authorised time. **FIXED in new migration 0152** (trigger refuses an identical scheduled shift; cancelled shifts do not count; existing rows untouched) | `scheduling-audit-probes.db.test.ts` |
| Client with several caregivers at the same time | ALLOWED BY DESIGN (0053: "several caregivers = several series"). Left unchanged | 0053 header |
| Caregiver qualification at assignment | Enforced by the readiness gate (compliance hold, background, CPR/TB, status). **Service approval check** exists but its switch defaults to OFF | 0040/0042, `caregiver-service-approvals.db.test.ts` |
| Matching / coverage recommendations from a client row | NOT BUILT (Care Match lists caregivers from a shift; no client-row recommendation) | earlier code audit |

## Owner decisions needed (nothing was assumed)
1. **Hour limits for other agencies.** Today only the agency with slug `socal-care-services` has the fixed 8 h / 40 h rule. Should every agency get an agency-level default (editable, report-only or blocking)?
2. **Service-approval check switch** (default OFF): turn on for new agencies?
3. **Two caregivers for one client at the same time** (two-person service): keep allowed (current), or require the office to mark it as a two-person service first?
4. **Exact-duplicate refusal (0152):** approve applying it to TEST with 0145–0151? It only blocks new identical shifts; existing duplicates are not changed (list them first with the query below).

```sql
-- existing exact duplicates (read-only), to review before 0152 is applied
select organization_id, client_id, service_id, caregiver_record_id, starts_at, ends_at, count(*)
from ogevia.shifts where status = 'scheduled'
group by 1,2,3,4,5,6 having count(*) > 1;
```

## Not built
Care Match recommendation from a client row (listing eligible caregivers with available hours, never auto-assigning). Not started because it depends on decision 1 (hour limits) and 2 (service approvals) for what counts as "eligible".
