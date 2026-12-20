# Parent & Family Portal: mockup-to-TEST workstream

Branch `claude/family-portal-test` (base `main` `3ed29b8`). Owner brief: 2026-12-20 (Parent & Family Portal mockup). One implementation session (Claude Code, D-012).
Register: `docs/ux/REQUIREMENTS-TRACKER.md` (no new tracker). Evidence: `docs/governance/SECTION_REVIEW.md` section A, `DEFECT_REGISTER.md`.
Status words, kept separate: BUILT / AUTOMATED-TEST PASS / TEST-VERIFIED / INDEPENDENTLY REVIEWED / OWNER-ACCEPTED. **Nothing below is TEST-verified, independently reviewed or owner-accepted.** Nothing is deployed. Label: V = verified in code, I = inferred, U = unknown.

## 1. Gap map: mockup element → what exists (BLUE) → action (GREEN)

| # | Mockup element | BLUE: current | GREEN: action | IDs |
|---|---|---|---|---|
| 1 | Purple/teal family shell, sidebar (Home, Schedule, Request Care, Visit History, Notifications, My Access, Help) | One single-column page at `/family#<token>` (`care-public-pages.tsx`, `aws-root.tsx:99-102`). No navigation or shell (V) | BUILD shell with existing `@carelik/ui` tokens | G-fam |
| 2 | "Welcome, Maria / Viewing: Ethan R.", bell | Client first name or code (`get_family_header`, 0135:61-75). **No representative identity exists**; everyone with the link is one identity (V) | BUILD after decision F1. Until then show the client only | SECTION_REVIEW A.1 |
| 3 | Next Visit card, caregiver, status chip | 14-day list, covered / not covered / cancelled, caregiver first name only when assigned, 7-day coverage (0135:77-98; `family-portal.ts`) (V) | KEEP data. FIX wording to Confirmed / Awaiting caregiver / Cancelled | R54 |
| 4 | Care & Authorisation bar (12 of 20 hours) | **Not built.** Parents never see hours. Data exists only in staff authorisation services (V) | BUILD, parent-scoped, hours only (no dollars) after decision F3 | A.1 s.9 |
| 5 | Pending actions, 4 quick buttons | Requests list exists; no buttons | BUILD UI | |
| 6 | Schedule: Upcoming / Past / Cancelled | Next 14 days only, limit 100; no Past tab (V) | BUILD: extend the family schedule function for past and cancelled | |
| 7 | Request Care (service, date, time, Submit) | Service list limited to current authorisations; start and end by `datetime-local`; 3 to 8 hours; short notice flag; idempotent on (portal, request_key) (V) | KEEP rules; polish UI; show timeline Submitted → Agency reviewing → Finding a caregiver → Confirmed / Declined / Cancelled | |
| 8 | Status timeline wording | Raw words (`replaceAll("_"," ")`) plus "Approved" / "Not approved" (V) | **Helper BUILT** (`familyRequestProgress`, 10 tests pass); **not wired into the page** (changes approved 0138 wording; decision F5) | R55, R57 |
| 9 | No duplicate requests or alerts | Replay of the same key returns the same request but **adds another staff alert** (0135:142-148, 0136:24-26; no unique key). Cause V, occurrence not reproduced | FIX in a new migration (0139): alert only when the request row is new; DB test; same for cancel path (0135:176-182) | DEF-003, G3 |
| 10 | Overlap with an open request or booked visit, same client only | **None** (V) | BUILD in the create function, same-client only; policy decision F4 | DEF-007, G5 |
| 11 | Visit History and signatures | No parent history list. Signing is a separate staff-initiated emailed link `/confirm-visit#token` with 6-digit code lock after 5 tries, confirm or dispute, server-drawn PNG (V) | REUSE signing. BUILD a parent-scoped completed-visit list with signer status | 0036 |
| 12 | Notifications feed | `client_portal` rows are written for assignment and decision (0011:428, 0138) but **never shown**; no email to parents (V) | BUILD in-app feed from those rows, deduplicated. Email later (consent) | |
| 13 | My Access, authorised clients, sign-out | **Not built.** No accounts, one link per client (V) | BUILD after F1 | |
| 14 | Agency: invite, resend, revoke each representative; audit | Staff can show, replace and revoke the single client link (`routes.ts:3812`, 0135:30-58). No per-person records (V) | BUILD per-person representative records on the existing staff Care requests / client screens | |
| 15 | NFC sticker: one tag, right client, right role | Sticker is `/l#<64-hex>`, an **opaque tag token** (hash stored; label code carries no client data, `0124:103-110`) (V). `/l` is behind staff sign-in and previews a caregiver clock-in; nothing is saved until an explicit button (`label-punch-page.tsx`) (V) | KEEP caregiver flow untouched. BUILD role routing after sign-in: caregiver → existing flow; entitled family representative → that client's Home; anyone else → one generic refusal; dual role → explicit choice. Needs F1 | 0124 |
| 16 | Real iPhone and Android taps | No real-phone result exists for any sticker (U; tracker G8) | Owner device test after a TEST deploy | G8 |
| 17 | TEST state | Per records only: 0135–0138 and `careDecisions` applied to TEST 2026-12-05; acceptance partial. Live TEST ledger and flags **UNKNOWN** (no AWS access here; D-015 not done) | Read-only ledger check by the operator before any deploy | D-015 |

## 2. Done on this branch so far (isolated, not wired, nothing deployed)
- `familyRequestProgress` in `apps/web/src/aws/family-portal.ts` with 6 new tests. `pnpm --filter @carelik/web typecheck` and `lint` pass; `family-portal.test.ts` 10/10 pass locally. Full app, API and database suites have **not** been run here (no local PostgreSQL); CI runs them on this PR.
- No page, API, migration or infra file changed.

## 3. Blocker 1: G0 is still open
`docs/governance/DECISION_LOG.md` D-001/V2 and the directive (s.30, Gate 4) forbid application changes until the owner closes G0 or amends the gate. I have not waived it. Everything above is read-only analysis plus one unwired helper.

## 4. Owner decisions: one table (my recommendation first)

| ID | Approve | Recommendation | If no | Risk |
|---|---|---|---|---|
| F0 | A **TEST-only, scoped exception** to G0 for this workstream only: application code on this branch; deploys to TEST only, with synthetic data; no production; gate = CI + database tests + Codex review (marked INCONCLUSIVE if Codex does not answer). G0 stays open for everything else. | Yes | Nothing beyond the helper can be built | Low (TEST, reversible) |
| F1 | **Who a parent is.** Individual representatives in the **existing** Cognito pool (a second pool was deliberately held, `PHASE_3_AUTH_ARCHITECTURE.md` D-P3-4) with a new family role and a per-client entitlement table; email-verified invitation; agency can invite, resend and revoke each person; audit trail. Keep today's links working during the transition. Sign-in method (password+MFA as the pool does now, or email code) to be confirmed in the design. | Yes | NFC and "Welcome, Maria" cannot be built as drawn; only the link-based pages | **High**: this puts families into the same pool as staff. Every family API route must refuse non-family roles and staff routes must refuse family tokens; I will test both |
| F2 | Old permanent family links: keep working in TEST unchanged, add expiry and "last used" later; no change to production links without a separate plan. | Yes | Links keep never expiring | Medium |
| F3 | Show parents authorised, reserved, used and remaining **hours** (no dollars) for their clients. | Yes, behind a per-representative "can see hours" flag, default off | No hours bar | Medium (privacy) |
| F4 | Overlap rule for the same client: **block** a request that overlaps a visit already booked; **warn** (allow) when it overlaps another open request. No other client's data is ever mentioned. | Yes | No documented rule exists; I will not guess | Low |
| F5 | Parent wording: "Approved" → "Finding a caregiver"; "Not approved" → "Declined"; "Confirmed" only when a caregiver is assigned. Changes the 0138 wording the owner saw. | Yes | Parents may read "Approved" as scheduled | Low |
| F6 | Notifications: in-app feed only for TEST; email later with consent and no client details in the email; **no SMS** (paid, not chosen). | Yes | | Low |
| F7 | One sticker serves both roles; the server decides by the signed-in person; a person with both roles picks one explicitly. | Yes | | Medium |
| F8 | Real-device test: you tap a synthetic sticker with an iPhone and an Android phone after TEST deploy. | Yes | Sticker routing stays TEST-unverified | Low |

## 5. Blocker 2: I cannot deploy to TEST myself
This session has no AWS credentials. TEST releases run through the repository's release scripts, which the owner or operator executes in CloudShell. After F0 and F1, I will build, then hand over a typed deploy package with rollback; I cannot produce a TEST URL or real-phone results without that step.

## 6. Order of work once F0 and F1 are answered
1. Migration 0139 (alert dedupe) with DB tests; migration 0140 (representatives, entitlements, invitations, audit) with RLS and tenant tests.
2. API: family-role routes, sticker routing, overlap check, family schedule (past and cancelled), history list, notifications feed.
3. Web: family shell and the screens; wire `familyRequestProgress`; 390 px layout tests.
4. Tests: every case in the brief (wrong client, wrong agency, revoked, caregiver NFC unchanged, duplicate key, concurrency, leakage, accessibility).
5. TEST package, Codex review request on the application PR, owner acceptance checklist.
