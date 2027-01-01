# Step 1: look first (January 2027 cleanup)

Read at commit `fc04eca`. Nothing was changed in any shared or production database. Findings come from the code unless marked "run". "Run" means run on a local database with synthetic data. No TEST or production record was read.

Queries: `step1/*.sql` (read-only). Each one ran without error on the local database with every pending migration applied. They have not been run on TEST or production, so there are no real lists yet.

## F1: why the Owner shows as Administrator (fixed)

One wrong label. `apps/web/src/aws/account-status.ts` showed `organization_owner` as "Administrator" on the Accounts page. The data was right. The label now reads "Owner" (test `account-status.test.ts`).

Related, not fixed (needs a migration): for a caregiver who also has an office role, Accounts shows "Caregiver" while the sidebar shows the office role.

## E3: what blocks a shift today, and who can override it

O Owner, A Administrator, M Manager, S Scheduler, C Coordinator. "Delegable" means the Owner always can, and can pass that family of override to A, M, S or C.

"Proposed" is my recommendation for the new rule. **You confirm this list.** Where unsure, it is "No".

| Block | Override today | Type | Proposed: overridable? |
|---|---|---|---|
| Background check not approved | None | Legal | No (your rule, D3) |
| No authorization, or past authorized hours | Delegable | Payer | No (your rule, E7) |
| CPR/TB missing, expired or rejected | O only; covers caregiver + document | Unsure: legal or payer | **Decided:** Owner can override, one shift, written reason |
| Not approved for the service | None (O approves the service) | Unsure: payer | **Decided:** Owner can override, one shift, written reason |
| Outside availability, or none given | O only; one shift, 30 minutes, single use | Operational | Yes |
| Caregiver already has a shift then | Delegable; covers the caregiver | Unsure: payer or EVV | No |
| Daily or weekly hour limit (block mode) | Delegable; covers the caregiver | Unsure: wage and hour | No |
| Client requirement (experience) not confirmed | Delegable; covers the client | Unsure | No |
| Client in preparation or service on hold | Delegable; covers the client | Unsure | No |
| Two caregivers at once, service not enabled | Delegable | Payer | No |
| Caregiver inactive or not Ready | None | Unsure | No |
| Onboarding incomplete | Per-item waiver by O, M | Operational | No new override; keep the waiver |
| Client already booked then (care request) | None | Operational | No |
| Shift over 12 hours | Any scheduler confirms | Operational | Keep as a confirmation |
| Data rules (length, past time, DST, inactive client or service, shift state, duplicates) | None | Operational | No |

Paths that put a caregiver on a shift: create, reassign, time change, pickup request then confirm, care request assignment, recurring series (create, change, extend, date decisions) and make-up. Care requests let a **Coordinator** put a caregiver on a shift.

Gaps found while reading:

- A delegated double-booking override is honored at create and assign, but not at pickup confirm, care request or recurring. A pickup can pass the request and fail at confirm.
- Recurring series ignore hour-limit and authorization overrides.
- Screens exist only for the authorization and double-booking overrides. The other families can only be recorded through the API.

## E8: who approves exceptions today (run: `role_permissions`)

| Exception | Roles today | Scheduler or Coordinator? |
|---|---|---|
| Early sign-in | O, A | No |
| Availability (override and requests) | O | No |
| Training waiver | O, M | No |
| Two at once: standing or single approval, and deciding urgent ones | O, A, M | No |
| Two at once: **urgent request** | O, A, M, **Scheduler** | **Yes.** It counts as cover until someone decides it |
| Any delegated override family | O, plus whoever O delegates to | **Possible**, including background verification |

**Question for you:** should a Scheduler keep the urgent two-caregiver request? My recommendation is yes: it is same-day cover and a manager still decides it. E4 will end Scheduler and Coordinator delegations either way.

## D7 conflict: visit start (report and ask)

A live visit start is refused for CPR/TB and background, and also for availability, service approval and client requirement (`start_service_visit` and `start_ad_hoc_service_visit` call the full readiness check). Your rule D7 says a block must never stop a visit that is already happening. A comment in migration 0162 also says only legal items should stop a live visit.

**Recommendation:** at visit start, stop checking all scheduling blocks and keep tenant, assignment and authorization checks. One thing to decide: should a caregiver with **no passed background check** still be refused at the start of a visit? I recommend yes, because D3 and D8 say they cannot work at all.

**Decided (2026-12-28):** visit start refuses only an inactive profile or a background check that is not approved. Built in migration 0170, tested locally, not applied. Consequence: once applied, a caregiver with no recorded approval cannot start a visit, even with the enforcement switch off.

## D5: the CPR date 11/14/2027

**Answered 2026-12-28** from a read-only TEST query: a manual CPR date extension recorded 2026-12-01, reason "test". The earlier analysis follows.

Not determined. No code or seed holds that date, and no code derives expiry from the upload date. The most likely source is a 365-day validity rule applied to an issue date of 11/14/2026. The other possibility is a maximum (365-day) extension made that day. It takes one read of the real record to know which. Nothing was changed.

## H7: what the outage backup contains (run: downloaded a synthetic pack)

- **Encrypted: no.** It is a plain, readable HTML file.
- **Offices: all.** There is no office filter.
- **Contains:** 14 days of schedule (client code, label, legal name, service, caregiver name and code, coverage), this month's authorized hours by client, active clients (code, label, city, legal name), caregivers (code, name, status, including applicants), blank paper visit forms and outage numbers.
- **Not included:** date of birth, street address, phone, payer or member IDs, rates.
- **Who today:** Owner and Manager. Each download is recorded with who and when.
- A repeated API call with the same request key returns fresh data without a new history row.

## F7: Staff and Read-only

Both have **no permissions at all**, so they are identical. Query `step1/F7-staff-readonly.sql` lists who holds them; it needs TEST or production.

## G1, D9, E1, E7: lists

Queries are ready. The real lists need a run on TEST. Office access does not exist for staff today (staff have no office field), so under G2 every staff member except the Owner sees nothing until offices are added. Add them before switching it on.

## Needed from you

1. Confirm the E3 table, especially CPR/TB and service approval.
2. The Scheduler question (E8) and the visit-start question (D7).
3. Someone with TEST database access to run `step1/*.sql` and the D5 lookup, or approval for how I get that access.
