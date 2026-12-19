# Section review: BLUE (current state) and GREEN (recommended action), by product section (directive request of 2026-12-19, section 8)

Prepared 2026-12-19. **This is the review that precedes implementation; no implementation starts until the owner approves a section's scope** (`DECISION_LOG.md`). Section A (Parent / Family portal) is the full review. Sections B to F are register-level reviews built from the section register and the code inventory; the deep review for each is done when that section is taken up, so the analysis is not restarted each time.

Labels: VERIFIED = read in code or a record says so; INFERRED = reasoning from evidence; UNKNOWN = no evidence. Action classes: KEEP / FIX / SIMPLIFY / CONSOLIDATE / REMOVE / REDESIGN / BUILD / DEFER. Priorities are proposed (directive s.21). Row IDs refer to the section register in `docs/ux/REQUIREMENTS-TRACKER.md`. Complexity estimates are **not given**: the repository holds no effort or velocity data that would support them.

**Order the owner set:** 1 baseline (this PR); 2 shared security and reliability prerequisites (G6, DEF-006, DEF-009); 3 Parent / Family; 4 Caregiver; 5 Staff / Scheduling; 6 Management; 7 Owner / Administration; 8 Reporting, integrations, commercial readiness.

---

# SECTION A: PARENT / FAMILY PORTAL (full review)

Register rows: 15 (`R54`-`R57`, `G3`, `G5`, `G8` and `FP-01`..`FP-09`). Stage totals: see the register. Nothing here is independently verified or owner-accepted; production holds the older family page, and 0135 to 0138 are recorded as applied to TEST only (records conflict on 0137/0138) and NOT RUN in production.


## A.1 BLUE: current state

**1. Access and identity**
- VERIFIED: No parent accounts, no invitation, no sign-in. A parent holds a permanent per-client secret link, `/family#<64-hex token>` (also `/care`). Routes: `apps/web/src/aws/aws-root.tsx:99-102`. The token is read from the URL fragment, so it never reaches CloudFront logs (`care-public-pages.tsx:14-24`).
- VERIFIED: The database stores only SHA-256(token) (`0011:26-35`, `care_portal_by_token` at `0011:190`). Possession of the link is the only proof of identity. No second factor.
- VERIFIED: Validity = active, not revoked, expiry null or future, client active, agency active. Failures return one generic error, OGN04 (`0011:190-198`). Tests: `DB/test/care-token-security.db.test.ts:83-163`.
- VERIFIED: Expiry exists as a column, but no create path sets it, so links never expire by time (`0011:35`; `0135` inserts no `expires_at`). A link also stops working when the client or agency goes inactive.
- VERIFIED: Revoke is `POST /v1/care-portals/revoke` (`routes.ts:3812`); the revoke test is at `care-token-security:99`. Replace is `POST /v1/care-portals` with `replace:true`, which revokes all old links and audits it (`0135:30-58`).
- VERIFIED (`0135:4-8`): There is one active link per client. Staff can show the same link again. Its raw token is kept in the restricted table `client_family_links` (no grant to any role). Links made before 0135 cannot be shown again, so staff must replace them once. Everyone sharing a link is the same identity.
- VERIFIED: `GET /v1/public/care-portals/{token}` still returns `client_code` and the agency name (`0011:225-239`). `get_family_header` returns the first name, or the client code (`0135:61-75`).
- UNKNOWN: whether the agency can tell which family member acted. Requests carry no submitter identity.

**2. What a parent sees**
- VERIFIED (`0135:77-98`, `care-public-pages.tsx:95-120`): the client's first name (or code), agency name, "Next 7 Days: X of Y covered", and a 14-day schedule (limit 100). Each visit shows covered, not covered or cancelled, with the caregiver preferred or first name only. An uncovered visit within 48 hours is highlighted and listed first.
- VERIFIED: Not shown: last names, ids, billing, authorisation hours. Staff see an over-8-hour flag (`office_review_flag`) that the family never sees.
- VERIFIED: The request form lists only services with a current authorisation (`0011:236`). Remaining hours are not shown.
- VERIFIED: The schedule excludes shifts that are called out (`shift_is_called_out`).
- VERIFIED: There is no caregiver phone, photo or document, and no messaging.

**3. Request lifecycle**
- VERIFIED: Statuses are requested, offering, accepted_pending_assignment, assigned, coverage_needed, client_cancelled, filled and closed (`routes.ts:51`). The decision (approved or rejected) sits beside the status (`0138:3`).
- VERIFIED: Rules on create (`0135:128-155`). The end must be after the start and the start in the future. The length must be 3 to 8 hours ("Maximum request length is 8 hours."). A current authorisation must cover the service date. Under 72 hours ahead is flagged short notice. Idempotent on (portal, request_key).
- VERIFIED: There is no overlap or duplicate check against the same client's open requests or shifts. Only the request_key replay is caught. This is DEF-007 (`DEFECT_REGISTER.md:14`) and tracker G5, NOT STARTED.
- VERIFIED: The parent sees the status as raw words. The code shows `r.status.replaceAll("_"," ")`, so "accepted pending assignment" appears (`care-public-pages.tsx:135`). Staff get plain-language labels (R55). With 0138 the parent sees "Approved" plus "The agency accepted your request and is finding a caregiver", or "Not approved" plus the reason (`:135-137`).
- VERIFIED: The caregiver name shows only when status = assigned (`0135:108`). The parent never sees "who offered" or "who accepted", so "requested vs approved vs confirmed caregiver" is three different things shown only in part.
- VERIFIED: Approve and Reject are `POST /v1/care-requests/{id}/decision`, behind `features.careDecisions` (`routes.ts:3787`). Roles are Owner, Administrator, Manager and Scheduler (`care_requests.manage`). They are allowed only from requested or accepted_pending_assignment. Reject needs a 3-300 character reason, which the family reads. Approve reserves nothing and assigns nobody (`PROPOSAL.md` section 1; `0138:5-9`). Staff buttons show only if the list carries the 0138 `decision` key (`care-links.test.tsx:417`).
- VERIFIED: The parent can cancel any request that is not closed and has not ended (`:138`). Cancelling an assigned request cancels the shift and releases the reservation (`0135:156-185`). There is no change-request or reschedule. A "cancellation request" for an already-scheduled shift that was not made from a request is NOT BUILT.
- VERIFIED: The owner's "unable to approve" report has no confirmed cause (`PRODUCTION_PLAN.md` section 7.2; `PROPOSAL.md` section 1: the buttons were never built).

**4. Visit confirmation and signatures** (a different link, staff-initiated, for a completed visit)
- VERIFIED: Staff create a request with `POST /v1/visits/{id}/confirmation-requests` or the emailed variant `signature-link-email` (`routes.ts:3126, 5207`). The roles are client, parent, guardian or authorized representative. Expiry is 1-30 days (the email default is 7). One open link per visit (an earlier one is revoked). The link is `/confirm-visit#<token>` and is emailed on its own. A 6-digit code is given by phone and is never in the email. Behind the `signatureEmail` switch. 0134 bounce suppression applies.
- VERIFIED (`0036:468-504`): Only hashes of the token and code are stored. After 5 wrong codes the link locks (audited). Revoked, answered or expired links are "unavailable". Single response per link (`0036:~540`). The parent sees agency, service, date, times, worked minutes and caregiver first name (`0036:507-531`).
- VERIFIED (`routes.ts:3549-3595`): The parent can confirm (draw or typed) or dispute with a reason, and the server rejects any submitted image. It draws the PNG itself from validated strokes and stores it with a SHA-256. The signer name and the attestation are recorded.
- VERIFIED: "Sign now" and "sign later" are caregiver-side phone actions (`routes.ts:4811-4890`). Sign later records a follow-up. Parents do not use them.
- VERIFIED: Tests are `apps/sv-api/test/signature-email*.test.ts`, `confirm-visit.test.tsx`, and the sweep seeding a public response (`tenant-isolation-sweep:166-181`).
- UNKNOWN: expiry or lock behaviour in TEST or PRD; whether any real parent has used it (no record in my scope).

**5. Notifications**
- VERIFIED: `care_notifications` rows are written for staff (care_request_created, client_cancelled and short-notice variants), for the caregiver (assignment and cancel), and for `client_portal` on assignment and decision (`0011:428`, `0138`). Staff read them through `GET /v1/care-notifications`.
- VERIFIED: Nothing in the routes I searched sends the parent an email or SMS about a care request. The `client_portal` rows only record the event. The parent must reopen the link, which polls every 15 s (requests) and 60 s (portal) (`care-public-pages.tsx:60-66`).
- VERIFIED: 0136 sends alerts to every active Owner, Administrator, Manager and Scheduler. The "ticked recipients" list is now ignored but kept (`0136:1-6`). The Care requests panel says so. Before 0136, one ticked person silenced all the other managers.
- VERIFIED: DEF-003. The insert into `care_notifications` runs after `on conflict … do update` on every call, so a retried submit with the same request_key adds another staff notification (`0136:24-26`, same text in `0135:142-148`). The table has no unique key. Not reproduced (`DEFECT_REGISTER.md:10`); G3 NOT STARTED. The same pattern applies to the cancel path (`0135:176-182`). There is also no cap or throttle on the public submit beyond the API-wide 20/s (`service-verification-api-stack.ts:953`).
- INFERRED: the `user_notifications` table belongs to staff and caregivers in general. I found no parent use.

**6. Mobile usability**
- VERIFIED: The page is a single column of cards with full-width inputs (`care-public-pages.tsx:150-170`).
- VERIFIED: There is no automated test at 390 px for the family page. The only 390 hits are unrelated tests.
- VERIFIED: Phone width is "NOT VERIFIED" in TEST in the records (`PRODUCTION_PLAN.md` section 2; `PRODUCTION_SEQUENCE.md` A5 check 6). No real-phone result exists (tracker G8).
- INFERRED: `datetime-local` pickers on iOS and Android are untested here. The 8-hour cap is applied through `max`.

**7. Tenant and unauthorised access**
- VERIFIED: The token resolves one client in one agency, and every function filters by the portal's organization_id and client_id. Tests: scope (`care-token-security:145,157`), portal and offer tokens not interchangeable (`:163,373`), unknown, raw, revoked and expired links refused (`:362`), deleted client or suspended agency (`:130`), and the 0135 link table (`family-portal-0135.db.test.ts`, 13 tests per R54).
- VERIFIED: The cross-tenant sweep covers all public routes (`tenant-isolation-sweep.db.test.ts:368`). I did not run it.
- INFERRED risk: a leaked link gives full read of that client's schedule, first name and the ability to cancel or submit requests. There is no expiry, no per-IP limit, and an admin cannot see when a link was last used (no `last_used` column).

**8. Deployment (what records say)**
| Item | TEST | PRD |
|---|---|---|
| 0135 | Applied and verified 2026-12-05 (17 checks, 0 failing); API and web `09cdbfd7` at stage `familyPortal`. Acceptance PARTIAL (refusal text, coverage summary, first-name caregiver seen; the rest NOT VERIFIED) (`R54`, `PRODUCTION_PLAN.md`) | NOT RUN. Plan "PREPARED, NOT RUN, NOT APPROVED". Production ledger state UNKNOWN. No later record |
| 0136 | 2 checks, 0 failing (RUNBOOK:358) | NOT RUN |
| 0137 | Applied; owner-pasted acceptance 4 pass, 2 skipped or inconclusive (`started-shift-and-requests/README.md` 5b) | NOT RUN, no approval |
| 0138 | 6 checks, 0 failing; `careDecisions` ON (`RUNBOOK.md:358-360`) | NOT RUN; excluded from `PRODUCTION_SEQUENCE.md`, with a separate `decisions` step prepared |
| Public family pages (PR 140) | In `main`; web publish to PRD would carry them (`PRODUCTION_SEQUENCE.md` R3) | NOT PUBLISHED |
- Contradiction: R57 says "DEPLOYED TO TEST" and also "Not applied to TEST or production". The RUNBOOK (operator output) supports TEST-applied. The R-row's trailing text is stale.
- Gaps: RUNBOOK:359 says the careDecisions gate lines were "not separately evidenced" and "Acceptance: NOT VERIFIED". The rollback capture for stage 8q is MISSING.
- Production already shows the old family page (no name) per `PRODUCTION_PLAN.md` section 6.

**9. Not built, against the owner's section 11 list** (`MASTER_DIRECTIVE.md:306-320`)
- Account invitation and activation: NOT BUILT. Secure sign-in: NOT BUILT (link only). Client-specific access: partly (link per client, one identity). Upcoming services: BUILT (14 days). Authorisations and remaining hours for parents: NOT BUILT. Care requests: BUILT. Cancellation requests (for scheduled shifts): NOT BUILT; cancelling a request is built. Request status: BUILT but in raw words. Caregiver information: first name only, shown for assigned requests and scheduled visits. Document access and communication with the agency: NOT BUILT. Parent notifications by email or SMS: NOT BUILT.
- `MASTER_DIRECTIVE.md` has the section 11 bullet list through "Caregiver assignment information where authorised"; I did not see the items past it, so the "document access / communication" items come from your brief.

## A.2 GREEN: recommended actions
| # | Action | Why | Reuse | Cross-section effect | Security/privacy | Verified by | Pri (proposed) |
|---|---|---|---|---|---|---|---|
| 1 | FIX: stop duplicate staff alerts on retried submit (DEF-003 / G3). Insert notifications only when the request row is newly created, or add a unique key | Duplicate alerts erode trust | Edit the insert in 0135/0136 text in a new migration (do not edit applied files) | C (staff alerts) | Data integrity | DB test: same key twice gives one alert per recipient | P1 |
| 2 | FIX: plain-language status for parents (same labels as staff, R55) | Directive s.11: parents must understand status unaided | `care-requests-page.tsx` status labels, `care-public-pages.tsx:135` | C | None | Web test per status | P1 |
| 3 | BUILD: duplicate or overlap warning for the same client and time (DEF-007 / G5) | Prevents double bookings | `public_create_care_request`; shifts table | C | No cross-client leak (same-client only) | DB and web tests | P2 |
| 4 | BUILD: link hygiene: optional expiry, and "last used" shown to staff | A leaked link never expires | `client_care_portals.expires_at`, `care_portal_by_token` | E/F | Reduces exposure of a PHI-adjacent schedule | DB test plus staff panel | P1 |
| 5 | BUILD: public-route rate limit or CAPTCHA on request submit; per-link throttle | Anonymous write endpoint; only a global 20/s limit | API Gateway throttle, `tx` | F | Abuse and alert flooding | Load test; refusal test | P1 |
| 6 | BUILD: tell the parent when something changes (email or SMS on approve, reject, assigned, cancelled) | Today nothing is pushed; parents must reopen the page | `care_notifications` `client_portal` rows, `email-handler.ts`, `signature-email.ts`, 0134 suppression | F | Contact data must be stored; owner decision | Delivery test and bounce handling | P2 |
| 7 | KEEP: permanent link, first-name-only schedule, 8-hour cap, signing link plus code lock | Working design, tests exist | n/a | n/a | n/a | Re-run existing tests | n/a |
| 8 | DEFER or REDESIGN: real parent accounts (invitation, sign-in, per-person identity) | Largest directive gap; needs an auth design. The link model is simple and works | Cognito exists for staff and caregivers | F | Strong gain, but PHI exposure grows with more detail | Owner decision first | P3 |
| 9 | BUILD (later): parent view of authorisation and remaining hours; cancellation or change request for scheduled visits; agency messaging | Directive s.11, not built | Authorization reservations; worklist API | C, D | Show only hours, no billing | Per-feature tests | P3 |
| 10 | FIX: record TEST acceptance on a real phone (390 px, iOS and Android) and add a 390 px layout test | No phone evidence | Playwright or test harness (UNKNOWN which exists) | G8 | None | Pasted device results | P1 |
| 11 | FIX: reconcile the R57 row; resolve the "unable to approve" question | Contradictory status; cause undiagnosed | RUNBOOK:358 | C | None | Owner screenshot, then TEST acceptance (`PROPOSAL.md` section 4) | P2 |
| 12 | Deploy decision: the PRD ledger must be read first; 0135 to 0137 prepared, 0138 separate | Production still has the old family page | `PRODUCTION_SEQUENCE.md` | C, E, F | Production data change: needs owner GO | Per the typed steps and verify | P1 |

## A.3 Dependencies
- 0136 needs 0135. The Production ledger tool applies strictly in order, so 0137 waits for 0135 and 0136.
- Approve and Reject needs 0138, route `careDecisions`, and the new web build. The web hides the buttons without 0138.
- Parent email or SMS needs contact data and the 0134 suppression list. Section F decides the notification design.
- Real accounts depend on the F auth design.
- A web publish from `main` also ships PR 140 and the PR 144/145 staff screens (R3).

## A.4 Proposed acceptance criteria
1. A retried submit with the same key gives one staff alert per recipient, and a new request still notifies.
2. Every status has a plain-language parent label, with no underscores, tested.
3. Revoke and replace stop the old link at once. A link with an expiry stops after it.
4. A parent request that overlaps an open request for the same client shows a warning, and no other client's data is visible.
5. At 390 px there is no sideways scroll and the urgent banner is visible, recorded on a real iPhone and Android phone.
6. Approve and Reject: a TEST run shows "Approved" and "Not approved with reason" on the family page, and the buttons are absent in PRD without 0138.
7. Signing link: 5 wrong codes lock, an expired or answered link is "unavailable", and no image upload is accepted.
8. Cross-tenant sweep stays green after each change.

## A.5 Open questions for the owner (D-014 to D-018 in `DECISION_LOG.md`)
1. Is link-only access acceptable for pilot, or are accounts required before Production release?
2. Should links expire (for example 12 months), or only be revoked?
3. Should parents get email or SMS, and is a contact address stored for them?
4. Should a request that overlaps an existing shift be blocked, warned, or allowed?
5. Which parent-facing items are wanted first: remaining hours, cancellation of a booked shift, caregiver details, document access, messaging?
6. What exactly happened on "unable to approve" (message and button)?
7. Is 0138 (Approve/Reject) in the first Production release, or later?
8. Does the Production ledger really show 0134 applied, and has anything run since 2026-12-05 (UNKNOWN)?


---

# SECTIONS B to F: register-level review

Stage totals per section (counts of Y; see the register for the definitions):

| Section | Rows | EXISTING | BUILT | TESTED | TEST | INDEP | OWNER | PRD (record) |
|---|---|---|---|---|---|---|---|---|
| B Caregiver | 30 | 27 | 27 | 13 | 6 | 0 | 0 | 10 |
| C Staff / Scheduling | 49 | 37 | 44 | 33 | 8 | 0 | 1 | 26 |
| D Management | 30 | 21 | 20 | 13 | 5 | 0 | 0 | 7 |
| E Owner / Administration | 16 | 12 | 13 | 6 | 6 | 0 | 0 | 2 |
| F Shared system | 47 | 22 | 28 | 19 | 4 | 0 | 2 | 8 |

## B. Caregiver portal

🟦 **BLUE**
- **Works (VERIFIED in records, not re-tested live):** sign-in admin tools (0127/0129), sign-in override (R10, PRD, owner-reported acceptance), Verify Visit screen showing only today's visits (R8, not deployed per row), NFC/QR label punches with six server checks (MS-04, MS-11; PRD per record), signing now / later (MS-07), documents and compliance (PS-17).
- **Not verified:** no real-phone result for NFC, caregiver visit flow or signing (G8, R52). The first tap on a real tag opened Home instead of the visit page (R59, DEF-005); the fix is built, not deployed. The cause of "Start visit does nothing visible" is not confirmed (R59).
- **Defects:** DEF-001 (caregivers can stay "Invited"; no stale list; email delivery unverified), DEF-005.
- **Open items from the older records:** BG-01, BG-04 to BG-09 (unscheduled provisional visits, confirmation methods, attestation, lost-signal recovery, shift pickup) are marked built from code or migrations only and need an independent failure-path test; the document-expiry reminder record contradicts itself (see `RECONCILIATION.md` 2.3).

🟩 **GREEN**
| Action | Class | Why | Reuse | Other sections | Risk | Verified by | Pri |
|---|---|---|---|---|---|---|---|
| Stale-invitation list and live sign-in/email check (G1) | FIX | New hires cannot start work | 0127/0129 tools | C | Tenant scope, audit | isolation test; PRD synthetic caregiver | P1 |
| Real-phone acceptance and NFC link fix release (G8, R52, R59) | FIX | No phone evidence | link fix already built | A, F | none | pasted device results | P1 |
| Independent failure-path test of visit rules BG-01..BG-09 | FIX (verify) | P0 visit/billing-state rules rest on author tests | existing tests | D, E | billing-state integrity | Codex run | P0 |
| Offline queue for punches | DEFER | not built; no phone result shows need | n/a | n/a | n/a | n/a | P4 |

## C. Staff / Scheduling

🟦 **BLUE**
- **Works (records):** authorization worklist (MS-02, owner-accepted on TEST for load, filters, CSV, Excel), cover-shift notifications (MS-13), shift length limit (R53), CPR/TB admin override (R48), office filters and assignments (R46).
- **Unreleased:** Approve/Reject (R57), started-shift time edit (R58), alerts by role (R55) are TEST-only per record; the staff screens in PR #139 (right-side menu, visit labels), PR #121 (copy cover-shift text) are prepared, not merged.
- **Defects:** DEF-003 (duplicate staff alerts on retry), DEF-002 (document status read by six paths), DEF-007 (no overlap check), **DEF-009 (two migrations numbered 0135 if #139 merges)**. Competing implementation: PR #122 (open-shift SMS, migration 0086 collides with a live 0086, 22 merge conflicts).
- **Not recorded before:** 11 existing features had no requirement row (now `INV-` rows).

🟩 **GREEN**
| Action | Class | Why | Reuse | Other sections | Risk | Verified by | Pri |
|---|---|---|---|---|---|---|---|
| Fix duplicate staff alerts (G3) before 0136 reaches PRD | FIX | alerts repeat on retry | edit before apply | A | integrity | DB test | P1 |
| One document status per caregiver and type (G2) | CONSOLIDATE | screens may disagree | existing functions | B, D | none | fixture shown identical on 4 screens | P1 |
| Renumber #139's migration before any merge (DEF-009) | FIX | duplicate migration number | n/a | F | release order | CI migration check | P1 |
| Decide fate of PR #122 and #120/#121 | CONSOLIDATE | competing implementation | n/a | n/a | n/a | owner decision | P2 |
| Overlap warning for requests (G5) | BUILD | double bookings | request RPC | A | no cross-client leak | tests | P2 |

## D. Management

🟦 **BLUE**
- **Works (records):** dashboard action list and compact dashboard (R3, R4, R51), hours-by-office (R51), Operations readiness (MS-19), billing review with human approval (PS-13).
- **Unverified:** Dashboard, Reports and Schedule use different hours bases and labels (DEF-004); the R50 tie-out was agency-wide, not per location. BG-12..BG-15 (monthly chain report, authorization monitor, audit log screen, Action Needed) are marked built from migration existence only.
- **Permissions:** manager sees minutes, not dollars (owner decision 2026-10-03); a distinct Scheduler role exists; the owner decision on scheduler scope is still open (`PERMISSIONS_AND_SECURITY.md`).

🟩 **GREEN**
| Action | Class | Why | Reuse | Other sections | Risk | Verified by | Pri |
|---|---|---|---|---|---|---|---|
| Label every hours figure and add a month-end tie-out test (G4, R50) | CONSOLIDATE | office cannot tell which number to trust | existing report functions | C, E | none | reconciliation test | P1 |
| Independent test of correction history and amendment impacts (PS-12, BG-10) | FIX (verify) | P0 audit rules | existing | E | audit integrity | Codex run | P0 |
| Define scheduler and manager scope formally | BUILD (decision) | directive s.14 | permissions matrix | all | access policy | owner approves matrix | P1 |

## E. Owner / Administration

🟦 **BLUE**
- **Works (records):** offices, office assignments, assignment history in production (R46; acceptance records conflict), branding, billing rounding, continuity pack (code exists; `INV-` rows).
- **Not started:** second-agency onboarding and multi-agency architecture (MS-21), subscription administration, data import/export for a new agency, retention enforcement (policy blank), customer BAA, counsel classification.
- **Financial visibility:** rates and dollar values restricted to Administrator/Owner (PS-02, PS-07 unverified by an independent field-level test).
- **Legacy Supabase build** (platform console, Stripe, candidate hiring, incidents) exists in code; which build serves which environment is NOT VERIFIED (D-004).

🟩 **GREEN**
| Action | Class | Why | Reuse | Other sections | Risk | Verified by | Pri |
|---|---|---|---|---|---|---|---|
| Independent field-level check that managers never receive dollars (PS-02, PS-07) | FIX (verify) | P0 financial restriction | existing API tests | D | privacy | Codex run, API and export | P0 |
| Decide legacy `supabase/` status (D-004) | CONSOLIDATE | stale database tree | n/a | F | none | owner confirms no live use | P3 |
| Scope second-agency onboarding only when a customer exists | DEFER | no customer evidence in the repository | multi-agency isolation tested | F | tenancy | owner decision | P3 |

## F. Shared system

🟦 **BLUE**
- **Works (records):** tenant-isolation sweep in CI (MS-20), Cognito TOTP MFA for app users, encrypted backups with 7-day recovery, bounce handling built (0134, PRD per record).
- **Open:** idle log-off, break-glass, restore drill (records contradict), admin-MFA proof, retention enforcement, penetration test, WAF (DEF-006, G6); production email "allow-listed vs open" contradiction; PRD state after 2026-12-03 not read; TEST state of 0137/0138 in conflict; 2 of 97 infra test files (16 tests) skip in a shallow clone and run in the CI postgres job.
- **Release controls:** typed approval references, snapshots and scripted gates are strong; one operator performs every step (single point of failure, INFERRED).

🟩 **GREEN**
| Action | Class | Why | Reuse | Other sections | Risk | Verified by | Pri |
|---|---|---|---|---|---|---|---|
| Read-only production and TEST ledger capture to settle the baseline | FIX (verify) | baseline cannot be called verified without it | `PRD_LEDGER_READ.sh` | all | none (read-only) | operator output pasted into the release register | P0 |
| Idle log-off, admin MFA proof, restore drill (G6, DEF-006) | FIX | blocks real client data | existing | all | high if skipped | actual drill record | P0 |
| One notification system (retire `care_notifications`) | CONSOLIDATE | two dedupe behaviours | `user_notifications` | A, C | migration | tests | P3 |

---

## What the owner approves per section (directive request, section 8)

For each section: the register rows in scope, the GREEN actions you accept, the acceptance criteria listed with them, and the environment (TEST first). Only that approved scope is then implemented; the register is updated as work progresses; the next section reuses this review instead of starting over.
