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

## Owner decisions of 2026-12-22 and what was built (supersedes "decisions pending" above)

| # | Decision | Built | Evidence |
|---|---|---|---|
| 1 | My Schedule is the caregiver landing; four tabs unchanged | `AwsLanding` → `/my-shifts`; "today" card (visit in progress, else next shift today, else nothing) | `caregiver-landing.test.tsx`, updated `aws-app`/`wave1` tests |
| 2 | Four-tab caregiver profile | Already built (Overview, Readiness, Assignments & availability, Documents) in `care-team-page.tsx` | `caregiver-profile.test.tsx` |
| 3 | 8 h / 40 h kept for SoCal; other agencies configure their own | No code change needed: 0060 fixed policy applies only to org slug `socal-care-services`; others use `set_hour_limit` | `agency-hour-policy.db.test.ts` |
| 4 | Service approvals per agency; no silent enforcement | **0153**: Service checks cannot be turned On while any caregiver/service pair in use has no approval. Existing agencies are untouched (switch stays as set) | `scheduling-policy-0153-0154.db.test.ts` |
| 5 | Two caregivers at once only where rules permit | **0154**: per-service `allows_concurrent_care` (default Off, administrator, reason, audited). Overlap for one client and service is refused unless On; identical duplicates always refused (0152); a caregiver still cannot overlap themself; each shift reserves its own authorised minutes | same test file; Services page control: `services-concurrent-care.test.tsx` |
| 6 | 0152 | Implemented, rolled back, tested; **not applied** | `scheduling-audit-probes.db.test.ts` |

**Existing overlaps before applying 0154** (read-only; the trigger does not touch existing rows):
`select s1.id, s2.id from ogevia.shifts s1 join ogevia.shifts s2 on s1.organization_id = s2.organization_id and s1.client_id = s2.client_id and s1.service_id = s2.service_id and s1.id < s2.id and s1.status = 'scheduled' and s2.status = 'scheduled' and s1.starts_at < s2.ends_at and s1.ends_at > s2.starts_at;`
0154 handles this itself: any service that already has overlapping scheduled shifts that have NOT ended yet for one client starts with the setting On (audited; per service for the whole agency), so existing schedules and their recurrences keep working. Overlaps that have already ended do not count (corrected 2026-12-22 after the TEST read-only listing showed three past overlaps). Changing only the caregiver of a shift (replacement, pickup) is never re-judged by the overlap rule. The administrator can turn the setting Off.

Not built: onboarding step for service approvals. Organisations are created by the operator (no in-app sign-up path exists), so the proposal is an operator checklist line: "Review caregiver service approvals, then turn Service checks On" using the existing Service approvals page; 0153 enforces the order.
