# Design: date ranges, programme filter and office attribution (Dashboard → Utilisation)

Status: BUILT and AUTOMATED-TESTED on `claude/inspiring-pascal-m27iyc` (PR #156). Not DEPLOYED to TEST. Not ACCEPTED. No migration is needed for anything built here. Nothing in this document is applied.

## 1. Date ranges

| Range | How it is computed | Migration? |
|---|---|---|
| This month | the agency's current month, month to date | No |
| Last month | the previous calendar month | No |
| Last 3 / 6 / 12 months | the N COMPLETED months before the current one | No |
| Custom range | From month to To month, inclusive, swapped if reversed, capped at 24 months | No |

**Method (VERIFIED in code).** Each month is one call to the existing `GET /v1/reports/monthly-chain` (same query key as the single-month view, so the cache is shared). The per-client, per-service rows of every month are added in the browser by `clientRows`. Hours left and Over limit are worked out per authorization per month and never netted across months or authorizations (migration 0079 rule). A failed month makes every total "Unavailable" (never a smaller number) and switches the export off.

**Why whole months only (VERIFIED).** The authorization period is monthly, and the report computes Authorised, Reserved, Hours left and Over limit for that period on the server. A day range inside a month cannot be derived from these rows without prorating, and prorating would be an invented rule. So partial-month custom dates are NOT offered; the screen says so.

**Partial-month dates: what authoritative daily data exists (INFERRED, to confirm with the owner before building).** `GET /v1/visits` with `dateFrom`/`dateTo` returns individual visits, so Worked Hours and Verified Hours could be summed for any day range. Authorised, Billable (needs the reconciliation outcome per visit), Reserved, Hours left and Over limit have no daily record: the authorization is a monthly allowance. A partial-month view would therefore show Worked/Verified only, with the other columns marked "monthly only". That is a reduced report, not the same table, so it is not built until you decide it is wanted.

**If a full server-side range is ever required** (one request, any date, all columns): a new read-only report function over `authorizations`, `visits` and the reservation ledger with an explicit proration rule agreed by the owner. That is a migration (new function) and is design-only: it would need compatibility tests against the monthly report (a whole-month range must equal today's figures exactly), RLS review (organization_id on every table read), and rollback = drop the function (no data change). Not prepared further because no need is demonstrated.

## 2. Payer filter (was "Programme")

**Verified terminology (2026-12-21 correction B).** The field is `authorizations.payer`, free text required on entry ("Enter the payer", migration 0022), shown as "Program" in the authorization worklist. It is a PAYER as typed, not a controlled programme or funding-source list, so the filter is now labelled **Payer**. Internally the key is still `programme`; the address parameter is `?payer=`.

- A client/service with authorizations under different payers in one month is classed **Multiple payers**; it is never folded into one payer.
- If a payer is selected and payer data is unavailable (worklist not live or failed), NO totals are shown: cards read "Unavailable", the table is empty and the export is off, with the reason stated. Unfiltered totals are never shown as if filtered.

(Earlier text below describes the original design.)

## 2a. Programme filter (original design)

- **Definition.** Programme = the authorization's payer/programme (`authorizations.payer`, migrations 0004/0022). Client type is never substituted.
- **Source (VERIFIED).** The authorization worklist (`GET /v1/authorization-worklist`, pending migration 0125, behind a release switch) returns `program` per client/service/authorization for a month. The monthly report does not.
- **Behaviour built.** When the worklist is live and every month has loaded, the Programme filter lists the programmes found and "Not recorded". Rows with no mapped programme fall in "Not recorded". When the worklist is not live in this environment, the filter is replaced by a one-line explanation and changes nothing.
- **Known limit.** A client/service with two authorizations under different programmes in one month maps to one programme (the last row read). A faithful split needs the payer on the monthly report rows: add `payer` to the `monthly-chain` response (read-only column on an existing report function; migration design only, not prepared further).

## 3. Office attribution

Three different things, kept apart:

| Concept | Where it lives (VERIFIED from migrations 0110/0111/0113/0118/0132, all pending) | Used as a filter? |
|---|---|---|
| Client Primary Office | `client_offices`: 0..n offices per client, exactly one primary | YES. One value per client, so no hours are counted twice. "Unassigned" = no primary office. |
| Responsible Service/Shift Office | NOT RECORDED. Shifts have no office column. `shifts.coordinating_office_id` (0113) exists only for notification routing and is not a responsibility record. | NO. Shown as Unknown/Unassigned in the explanation; never guessed. |
| County of Service | `clients.service_county`, one per client (caregivers have many counties, used by Workforce only) | YES (County filter) |

**Historical-data limits.** Offices and counties are attributes as they are TODAY; no history of office changes is kept in the data read here. Filtering a past month by client primary office therefore uses the client's current primary office. The screen states the scope; no history is claimed.

**Schema change required to attribute hours to the responsible office** (design only, not applied): an office reference on the shift (or on the authorization/service delivery record) written at scheduling time, nullable, with no back-fill (history stays Unassigned). Compatibility: nullable column, no change to existing queries; tests: existing scheduling tests unchanged plus attribution-sums-to-total (the sum over offices plus Unassigned must equal the agency total, never more); rollback: drop the column. Needs the owner's rule for who the responsible office is (assigning office, caregiver's office, or client's primary).

**The Dashboard's own "Location" filter (`?office=`)** matches ANY of a client's offices (0132), so a client with two offices appears under both. It stays on the Operations/Financial tabs (unchanged); it is hidden on the Utilisation tab, which uses Client primary office instead. Listed in the cleanup proposal.

## 4. Historical unused hours

- The "Unused" figure for a completed month is a CURRENT calculation (hours left by the same report, recalculated now, including any later corrections). VERIFIED: no stored month-end snapshot exists in the repository (no table or job writes one).
- The screens say so: the Unused card and the Utilisation by month table say "current calculation, not a stored month-end snapshot".
- Corrections/adjustments after month-end are not itemised, because nothing records them as a separate series. A true month-end snapshot would need a scheduled job writing one row per authorization per month (new table, design only: append-only, no updates, `organization_id` + RLS, written on the first run after month end, never back-filled and labelled "captured on <date>"). Not prepared further until you want it.

## 5. Hours terms across a range (2026-12-21 correction A)

| Card / column | Meaning | Depends on range? |
|---|---|---|
| Currently available | hours left to schedule in the CURRENT month, same filters | No (current month is always read) |
| Historical unused | hours left at the end of each COMPLETED month in the range, added | Yes; "—" if no completed month |
| Scheduled / reserved in period | reserved in the selected months | Yes |
The table shows "Available now" only when the current month is in the range and "Historical unused" only when a completed month is. They are never added together.

## 6. What each office filter means

| Filter | Where | Meaning |
|---|---|---|
| Client primary office | Utilisation tab | the one primary office on the client; each client once |
| Location (any associated office) | Operations / Financial header | every office linked to the client; a two-office client counts under both |
| Responsible service/shift office | nowhere | not recorded; nothing attributed |
