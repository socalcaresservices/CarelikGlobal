# Application cleanup report: BLUE findings, GREEN recommendations (directive sections 8 and 30, Step 3)

2026-12-15. Code and records only; no live system was inspected. Every finding is labelled V (VERIFIED in code or a record), I (INFERRED) or U (UNKNOWN).
Action classes: KEEP / FIX / SIMPLIFY / CONSOLIDATE / REMOVE / REDESIGN / BUILD / DEFER. Priority uses directive section 21 (P0–P4).
Blue and green are shown with labelled markers (🟦 / 🟩); a coloured rendered version has not been produced yet. Defect wording follows `DEFECT_REGISTER.md`: it separates a cause verified in code from a problem actually seen happening (none has been reproduced).

---

## 1. Caregivers cannot sign in or stay at "Invited" (DEF-001)

🟦 **BLUE: current state**
- **Exists (V):** the office sends an invitation (`POST /v1/caregivers/{id}/invitation`, `apps/sv-api/src/routes.ts:1186-1199`), which creates a Cognito sign-in. "Invited" clears only when that same person signs in and the app calls `/v1/me` (`routes.ts:481`, migration 0087:70-80). There is no separate caregiver "accept" step.
- **Why people get stuck (V):** a wrong email address, an invitation sent to a different account, or never opening the email leaves the caregiver at "Invited" indefinitely. PR #107 only fixed *staff* invitations (tracker R16). Nothing flags an invitation that has been outstanding for days.
- **Already fixed in code and on `main` (V):** admin can change or cancel an invitation, resend, change an active sign-in email, and remove app access (migrations 0127, 0129, switch `caregiverSignIn`); admin can approve and schedule a caregiver who has not signed in (0103, deployed to PRD 2026-11-15, owner-accepted).
- **Deployed (record):** Release 2 including `caregiverSignIn` went to PRD 2026-12-02. Acceptance sheet `ACCEPTANCE_TEST_0127.md` has empty result cells; real Cognito behaviour and email delivery were marked unverified.
- **Email risk (V/U):** production email is in the SES sandbox pending AWS review (status on 2026-12-02: under review; current state U). Invitations use the Cognito default sender. If invitation emails are not delivered, new caregivers cannot start. Whether any production caregiver is stuck now is U.
- **Affected:** every new caregiver and the office. **Impact:** hired staff cannot be scheduled or verified.

🟩 **GREEN: recommended**
- **FIX (P1):** add a "stale invitations" list in Care Team (invited more than N days, with resend and change-email actions). Acceptance: list matches ledger rows; actions write audit events; tested for tenant scope.
- **FIX (P1):** verify on PRD, with a synthetic caregiver, that an invitation email arrives and sign-in completes; record the result in `ACCEPTANCE_TEST_0127.md`. Needs owner (live action).
- **KEEP:** 0127/0129 admin tools and the 0103 override.

## 2. Document status may differ by screen; duplicate document requests (DEF-002)

🟦 **BLUE**
- **Six read paths (V):** Documents page (`/v1/documents`, `/people`, `/requests`), readiness tab (`/v1/document-readiness`), readiness card (`/v1/readiness`, `/v1/document-requirements`) and assignment checks (`/v1/readiness/evaluate`), each backed by a different SQL function (`routes.ts:3397-3460, 4400-4446`). Whether they agree for one caregiver is I (not compared).
- **CPR/TB (I):** types are agency-chosen (`document_types.work_requirement`), not fixed. Until an admin selects them, screens can disagree ("setup incomplete", 0107, 0122).
- **Guards that exist (V):** one open document per caregiver and type (`staff_documents_one_open`, 0021:72); idempotency keys on request and upload; unique type names per agency. A second request for the same open type raises a unique violation; whether the UI explains it is U. There is no content-hash check, so one file can be uploaded under two types.
- **Affected:** caregivers, office. **Impact:** conflicting "ready/not ready" answers, repeated document chasing.

🟩 **GREEN**
- **CONSOLIDATE (P1):** one server function returns status per (caregiver, document type); all four screens use it. Acceptance: a fixture caregiver shows identical status on every screen in a test.
- **FIX (P2):** friendly message for "already requested".
- **DEFER (P4):** content-hash dedupe.

## 3. Duplicate requests and duplicate alerts (DEF-003)

🟦 **BLUE**
- **Guarded (V):** shift pickup (unique pending index, 0063:43); call-outs (idempotency key plus state check, 0026:291-322).
- **Not guarded (V, for 0135/0136 only):** two family care requests for the same time with different client keys both succeed; no overlap check.
- **Real defect (V mechanism, U frequency):** `0136:24-26` re-inserts staff notifications when a retried submit hits `on conflict … do update`; `care_notifications` has no unique constraint, so a retry duplicates staff alerts. A newer table, `user_notifications`, is deduped (0113:76). Two notification systems coexist.
- **Impact:** office staff see repeated alerts for one event.

🟩 **GREEN**
- **FIX (P1):** make the 0136 insert conditional on a newly inserted request, or add a unique key; add a retry test. This is a code change on unreleased migration 0136, so cheapest before it reaches PRD.
- **FIX (P2):** duplicate-request warning (same client, overlapping time, open status) in the family portal and staff view.
- **CONSOLIDATE (P3):** retire `care_notifications` in favour of `user_notifications` once 0136 ships.

## 4. Figures may differ across Dashboard, Reports and Schedule (DEF-004)

🟦 **BLUE**
- Dashboard "scheduled" is reserved minutes from the reservation ledger and "worked" comes from visits (`/v1/reports/utilisation`, 0132:70-99); Reports use `monthly-chain` and `agency-performance`; Schedule lists shifts (V). Different bases, so totals can legitimately differ; whether live data conflicts is U.
- **Impact:** office cannot tell which number to trust at month-end.

🟩 **GREEN**
- **CONSOLIDATE (P1):** label every hours figure with its state (authorised, reserved, scheduled, delivered, confirmed, billable) and one definition, using the directive section 16 chain. Acceptance: a reconciliation test where dashboard, report and schedule totals tie out for month-end, partial, cancelled and adjusted visits.

## 5. Navigation and screens (R1–R14, mostly DONE locally)

🟦 **BLUE:** the UX redesign (single navigation, compact dashboard, calendar-first schedule, mobile) is implemented and tested locally across R1–R14 (`REQUIREMENTS-TRACKER.md`), with Release 2 and later staff-screen work (#139) at different deployment stages. Owner acceptance on screens is mostly not recorded. "Verified on demo" requires owner confirmation (tracker rule 4).
🟩 **GREEN: KEEP**, then run one owner walkthrough per portal and record results; do not redesign again.

## 6. NFC / QR visit verification (DEF-005)

🟦 **BLUE:** database logic covers replay, repeated taps, concurrent departures, denied or low-accuracy location, duplicate and overlapping visits (`nfc-qr-visit-0124.db.test.ts`) (V). **No real-phone result exists** (V, record). A tap opening Home instead of the visit page was fixed in code, not deployed. The offline queue is not built. A tag alone does not prove presence; the design requires a signed-in assigned caregiver and logs refused taps (V).
🟩 **GREEN:** **FIX (P1)** release the link fix after approval and run the real-phone test (iPhone and Android); **KEEP** the six-check design; **DEFER** offline queue until phone results show it is needed.

## 7. Security and records gaps (DEF-006)

🟦 **BLUE (V from documents):** automatic log-off OPEN; break-glass OPEN; no Cognito backup (passwords and MFA cannot be restored); retention periods blank, no purge job; customer BAA and counsel classification OPEN; no penetration test; AWS admin MFA "assumed, not verified"; the security review contradicts itself on the restore drill (done 2026-10-03 vs "never performed") and on root MFA.
🟩 **GREEN:** **FIX (P0 for log-off and MFA verification on admin access, P1 for the rest)**; owner or counsel actions listed in `DECISION_LOG.md`.

## 8. Stale governance and PR clutter

🟦 **BLUE:** about 30 open draft PRs from October–November, stale status files, three overlapping product-definition documents (V).
🟩 **GREEN: CONSOLIDATE / REMOVE (P3):** triage open PRs (close or label "history"); no deletion without owner approval.

---

## Answers in simple language

**WHERE ARE WE NOW?** The app is built, tests pass here, and a first set of features is live for one small agency pilot as of the 2026-12-02 record. Family-portal and approval features are built but, per the last record, not in production. I could not look at the live system, so what is live today is not confirmed.

**WHAT SHOULD WE KEEP?** Scheduling with authorisation reservation, the strict service-state chain, tenant isolation tests, the release scripts and approval gates, caregiver sign-in admin tools, NFC design, the redesign already built.

**WHAT SHOULD WE FIX?** New-caregiver sign-in follow-up (stale invitations, email delivery); duplicate staff alerts on retried requests; log-off and admin-MFA gaps; the NFC link release plus real-phone test.

**WHAT SHOULD WE REMOVE OR CONSOLIDATE?** One document-status source; one definition per hours figure; one notification table; stale trackers and the CareLik-era documents; old PRs. Nothing is removed until you approve.

**WHAT SHOULD WE BUILD?** Very little: the stale-invitation list, a duplicate-request warning, and (later) EVV reconciliation and subscription onboarding, only after the pilot shows the need.

**WHY ARE THESE CHANGES NECESSARY?** Each one removes a cause of office rework or risk: staff who cannot start work, conflicting numbers at month-end, repeated alerts, and security gaps that block real client data.

**HOW SHOULD WE IMPLEMENT THEM?** In the order in `ROADMAP.md`: governance approval, then a small foundations milestone, then the parent portal; each change goes through the directive's nine gates with independent review before you accept it.

**WHAT SHOULD WE DO FIRST?** Approve the directive and the decisions in `DECISION_LOG.md`, then milestone M1 (see `ROADMAP.md`): fix the verified defects and confirm live sign-in and email delivery.

**WHAT REMAINS BEFORE COMMERCIAL LAUNCH?** See `ROADMAP.md` section 4. Short version: second-agency onboarding and subscription administration, customer BAA and counsel review, retention enforcement, production email, idle log-off, restore drill, data import/export, support process, and a real-phone and pilot acceptance record.

**HOW WILL WE KNOW THE WORK IS COMPLETE?** When each requirement meets directive section 29: acceptance tests pass, an independent reviewer (Codex) confirms against the same criteria, and you record acceptance. Production status is tracked separately.
