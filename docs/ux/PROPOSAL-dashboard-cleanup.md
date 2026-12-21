# Proposal: Dashboard clean-up (review only: nothing has been moved or removed)

Goal: one clear Dashboard with one place for each figure. Existing Operations blocks stay exactly as they are until you accept a layout.

## What repeats today (VERIFIED from `home-page.tsx` and the tabs)

| Topic | Where it appears now | Problem |
|---|---|---|
| Hours available | Operations KPI tile ("Hours left"), `HoursSummaryCards`, "Hours and money to watch", Utilisation tab "Available" | four places, each with its own scope (month picker vs. Utilisation scope bar vs. Location) |
| Authorised / worked hours | `HoursSummaryCards`, hours-by-service table, Utilisation tab | same figures, different wording ("Worked" vs. "Worked Hours") |
| Money | Operations "money to watch" and the Financial tab | same dollar estimates twice |
| Action Needed counts | header/nav badges (per-area server counts), the Dashboard headline tiles, the Urgent/Upcoming/Backlog/Later line, Scheduling exceptions | four different numbers for "what needs me" |
| Filters | month picker, Location (any-office match), Utilisation scope bar | three filter systems |
| Reports | Utilisation by month (Trends), per-service tables on Operations, All reports hub | analysis on the landing page |

## Proposed layout (after acceptance)

| Tab | Contents | Change |
|---|---|---|
| **Operations** (default) | Needs action (one Urgent/Upcoming/Backlog/Later line with the headline count), Today's visits, Hours ending soon, three KPI tiles (Needs action, Today, Hours left from the Utilisation scope) | remove the duplicate hours summary cards and "Hours and money to watch"; each links to its home tab |
| **Utilisation** | scope bar, KPI cards, client table (already built) | the one home for authorised / worked / verified / billable / approved hours and Unused |
| **Workforce** | people KPIs, unfilled shifts, caregiver table | unchanged |
| **Financial** | money to watch, rates, billing readiness | receives the dollar figures now repeated on Operations |
| **Trends** | Utilisation by month | unchanged (Unused labelled as a current calculation) |
| All reports | link in the header | Dashboard keeps no analysis tables that already exist in Reports |

**Action Needed:** keep the four-tier line as the single definition. Nav badges stay as per-area counts (they answer "where"), labelled as such. Re-basing a badge on the Urgent tier would need server-side tier counts (a migration design, not prepared).

**Location filter:** replace the any-office match with Client primary office everywhere, or label it "any office". Needs your decision because it changes existing Operations figures for clients with two offices.

**Risk if accepted:** Tests that assert the Operations blocks (for example `sidebar-home.test.tsx`) would be updated with the move, not deleted. Nothing is removed before you accept.

## Status (2026-12-21, owner approved on the dev branch)
BUILT: Operations no longer shows the three "Hours summary" cards (duplicate of the Utilisation tab and of the two articles below them) or the dollar chart (now only on the Financial tab; Operations keeps a pointer). Every drill-down link that was kept still exists: `drill-available`, `drill-worked`; the dollar drill `drill-unused-value` lives on the Financial tab. Location is now labelled "any associated office". Needs-action rows gain a Client calendar link. Not changed: Operations KPI row, Today's visits, Hours ending soon, hours-by-service table, nav badges.
