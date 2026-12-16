# Competitive gap analysis (directive section 9; deliverable 6)

Research date 2026-12-15. **Method limit, stated plainly:** the research agent's page fetches of official vendor and DHCS sites failed (blocked hosts), so every row below comes from web-search result summaries, not from reading the official pages. Treat as SECONDARY. "UNVERIFIED" means no source was found. Re-run after allowing the vendor hosts (`axiscare.com`, `alayacare.com`, `shiftcare.com`, `www.hhaexchange.com`, `info.wellsky.com`, `www.caresmartz360.com`, `www.dhcs.ca.gov`) and confirm pricing and California EVV status with each vendor. Nothing here is a basis for pricing or marketing claims.

## Competitors

| Vendor | Portal | EVV / Sandata | Authorizations | Billing / payroll | Price | Sources |
|---|---|---|---|---|---|---|
| WellSky Personal Care | "Family Room": schedules, notes, billing; unlimited family logins; pay or split bills | Phone/app clock-in; claims integration with HHAeXchange, Sandata and others "where states allow"; California status UNVERIFIED | UNVERIFIED | Billing visible in portal; payroll UNVERIFIED | not public | info.wellsky.com (Family Room PDF, EVV landing page); wellsky.com/?p=49584 |
| AxisCare | Client and Family Portal: calendars, billing, visit details | GPS clock-in described; California/Sandata UNVERIFIED | UNVERIFIED | Billing and EVV listed; payroll UNVERIFIED | not public (third-party figures conflict) | axiscare.com/overview; capterra.com/p/135068 |
| AlayaCare | UNVERIFIED | Vendor claims CalEVV-ready Sandata files and aggregator transmission; no certification listing found | UNVERIFIED | UNVERIFIED | not public | alayacare.com/best-medicaid-evv/california |
| HHAeXchange | UNVERIFIED | Major EVV vendor/aggregator in many states; California status UNVERIFIED | Authorization-driven scheduling and plan data (buyers' guide; Illinois guidance) | EVV plus pre-billing review; payroll speed claimed | not public | hhaexchange.com/solutions/providers/features; Illinois HFS FAQ |
| ShiftCare | Family Access Portal (Australian pricing page) | Advertises Sandata transmission for California; certification UNVERIFIED | UNVERIFIED | Timesheet-to-payroll sync (review); US billing UNVERIFIED | AU per-user tiers; US not public | shiftcare.com/us/california-evv-software-for-home-care; shiftcare.com/au/pricing |
| CareSmartz360 | Described as standard (third-party review) | EVV module claimed with "40+/45+" states; California UNVERIFIED | UNVERIFIED | UNVERIFIED | not public (third-party figures implausible) | Microsoft marketplace listing; capterra.com/p/147660 |

Caregiver matching evidence was found only for CareSmartz360 (preferences, availability, proximity, skills: marketplace listing). Authorization tracking was the least-evidenced capability across all six; only HHAeXchange has a source.

## California EVV context (needs owner or counsel confirmation)

- Federal rule requires EVV for Medi-Cal personal care and home health services with an in-home visit; CalEVV (state vendor Sandata, free to agencies, also the aggregator) went live 2022-01-01 for personal care and 2023-01-01 for home health. Agencies may use an "alternate" EVV system certified with Sandata. Source: DHCS EVV pages and implementation letter (via search summaries).
- **Whether Ogevia's services (Regional Center respite, IHSS-adjacent) fall under that EVV scope is a legal question not settled here.** Newer DDS alternate-EVV guidance dated 2025-12-01 exists and was not read. Do not claim EVV compliance or replacement (directive section 16).

## Analysis (my reasoning, not fact)

**What competitors appear to do better:** mature multi-state EVV integrations (WellSky, HHAeXchange), family portals with bill payment, documented proximity/skill matching (CareSmartz360), built-in billing and payroll, brand recognition and review volume.

**What Ogevia does well (VERIFIED in code or records):** authorization reservation tied to scheduling; strict separation of scheduled, delivered, confirmed and billable states; human billing approval; tenant isolation tested in CI; admin tools for caregiver sign-in; refusing unauthenticated NFC punches with logged exceptions.

**Opportunities:** (1) authorization-first scheduling for California funders with warnings *before* a shift is created; (2) a family portal that shows authorization use and remaining hours, which the sourced competitor portals do not state; (3) small-agency simplicity and, if the owner chooses, transparent pricing; (4) "billing-readiness plus reconciliation with the EVV system you already use" instead of competing as an EVV system, pending counsel. These are hypotheses: no agency demand has been validated.

**Do not copy:** bill payment, GPS tracking and payroll processing without evidence of agency demand and cost-benefit (directive section 9; CLAUDE.md).

**Next research step (Dot):** read the official pages, confirm California EVV status per vendor, interview 3–5 agencies on authorization pain.
