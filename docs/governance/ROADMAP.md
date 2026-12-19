# Prioritised 2027 development roadmap (directive sections 22 and 30; deliverables 7, 11, 12)

**Status: PROPOSED. Nothing here is approved until the owner records it in `DECISION_LOG.md`.** Phase names G0–G9 are the directive's phases 0–9 (renamed to avoid collision with the historical AWS build phases; D-002). Dates are not committed: no velocity or capacity data exists to support them, and none are invented.

## 1. Sequence

| Phase | Focus | State | Exit evidence |
|---|---|---|---|
| G0 | Governance and baseline audit | **In progress** (this branch; not independently reviewed, not owner-approved) | Owner approves D-001..D-006; Codex review recorded |
| G1 | Shared foundations: auth, permissions matrix, security gaps, design standards | Not started | Matrix approved; idle log-off and admin MFA verified; register fields added |
| G2 | Parent and family portal | **Partly built ahead of schedule** (0135–0138); TEST only per record | Six 0135 acceptance checks run; duplicate-alert fix; owner-accepted on a phone |
| G3 | Caregiver portal | Partly built (sign-in tools, NFC) | Live sign-in and email verified; real-phone NFC passed |
| G4 | Staff and scheduler | Largely built; needs acceptance | Dashboard/hours consolidation (DEF-004) |
| G5 | Management portal | Not started as a distinct scope | Role boundaries approved |
| G6 | Owner portal and financial administration | Not started | Owner role scope, financial views approved |
| G7 | Subscription and multi-agency readiness | Not started | Onboarding, export/cancellation, support process |
| G8 | EVV reconciliation and integration readiness | Not started; demand-gated | Evidence that duplicate entry hurts a pilot agency |
| G9 | Independent acceptance, pilot, launch | Not started | Section 29 met for every launch requirement |

Parent-first is preserved: G2 precedes the other portals. Because G2 work already exists, the practical order is: finish G1's minimum, then close G2.

## 2. Recommended first development milestone: M1 "Close the known gaps in what is already built"

Scope (all from verified findings; no new features):
1. DEF-003: remove duplicate staff alerts on retried care requests (before 0136 reaches PRD).
2. DEF-001: stale-invitation list in Care Team, and a live invitation/sign-in check on a synthetic caregiver.
3. DEF-004: label and align hours figures across Dashboard, Reports and Schedule, with a month-end reconciliation test.
4. DEF-002 (minimum): one server-side document status per caregiver and type, used by all four screens.
5. Record acceptance results in the register and testing records.

Acceptance: each item has measurable criteria in the register (G-rows), `pnpm typecheck/lint/build/test` and the database suites pass, Codex reviews the diff against those criteria, and the owner accepts. Release to TEST only until the owner approves PRD.
Why first: these are the defects most likely to cost office time during the pilot, they are small, and DEF-003 is cheapest to fix before the migration is applied to PRD. Estimates are not given (no basis).

## 3. Dependencies and risks

| Risk | Effect | Mitigation |
|---|---|---|
| PRD state after 2026-12-02 unknown | Wrong baseline | Owner or operator runs the read-only ledger check (`PRD_LEDGER_READ.sh`) and pastes output |
| One operator (owner) runs every release step in CloudShell | Release bottleneck and error risk (typing slips are recorded) | Keep scripted gates; no new manual steps |
| SES production access, BAA, counsel review are external | Block real client data and email | Owner starts requests now |
| Independent reviewer capacity unknown | Gate 7 cannot complete | Confirm Codex repo access (D-006) |
| 30+ stale PRs | Confusion, accidental merge | Triage (owner approval to close) |
| Single-AZ database, no WAF, no restore drill | Reliability/recovery for paying customers | G1/G7 items |

## 4. What remains before commercial launch (2027), assessed honestly

**Readiness today: pilot-stage for one agency, not subscription-ready.** Evidence: 1 agency, 11 clients and 16 caregiver records at the 2026-12-02 release; one operator runs deployments; no second agency has been onboarded.

| Gap | Class | Source |
|---|---|---|
| Second-agency onboarding, agency registration, per-agency configuration, subscription administration, cancellation and export | BUILD (G7) | MASTER_STATUS rows 21, 22; directive s.20 |
| Customer BAA, counsel classification, HIPAA officer and risk analysis | Owner/counsel | `docs/compliance/*` |
| Retention periods and enforcement | Owner decision then BUILD | `RETENTION_POLICY.md` |
| Production email (SES access, bounce handling) | Owner action plus deploy | RELEASE_NIGHT_RECORD |
| Idle log-off, break-glass, restore drill, admin MFA proof, alarms, penetration test | FIX/BUILD (G1/G7) | `PHASE7_SECURITY_REVIEW.md`, security checklist |
| Real-phone acceptance (NFC, caregiver, family portal) | Verification | MASTER_STATUS rows 5–8 |
| Live SMS provider (paid) | Owner decision (cost) | row 15 |
| Data import (bulk import built, TEST/prod switch state) and export | Verify | 0105/0115, R11 |
| Pricing, support process, training material, demo environment | Commercial | `docs/product/PRICING_PROPOSAL.md` (proposal only) |
| Platform choice | Recommendation: **keep the responsive web app**; evaluate an installable PWA only if phone testing shows a need (NFC link opening is the case to watch); native apps are not justified by evidence | analysis |
| Demand and willingness to pay | Unknown; no customer evidence in the repository | UNKNOWN |

## 5. Approved vs proposed

Approved (existing records): the owner's earlier decisions in the AWS directive, tracker rows marked accepted, and `docs/releases/2026-12-05-production-sequence` option 1. Everything in this file is proposed.


## 6. Outstanding-work summary (baseline, 2026-12-19; deliverable 5)

Generated from the section register in `docs/ux/REQUIREMENTS-TRACKER.md` (one register; this is a view, not a second list). Priorities with "proposed" are the baseline's proposal and need owner approval (D-014). Nothing below is approved for implementation.

**Rows by section and priority**

| Section | P0 | P1 | P2 | P3 | P4 | no change |
|---|---|---|---|---|---|---|
| A | 0 | 0 | 1 | 2 | 0 | 0 |
| B | 8 | 12 | 5 | 0 | 0 | 0 |
| C | 0 | 11 | 16 | 1 | 0 | 0 |
| D | 2 | 6 | 7 | 4 | 1 | 0 |
| E | 4 | 0 | 4 | 1 | 1 | 0 |
| F | 5 | 9 | 12 | 9 | 3 | 0 |

**Outstanding work by type (read from the P0/P1 rows below, not separately counted)**
- *Verify independently (Codex):* every P0 row is marked BUILT without independent verification (INDEP = 0 for all 187 rows).
- *Fix:* DEF-001 to DEF-007 and DEF-009 (see `DEFECT_REGISTER.md`).
- *Owner decision:* D-002 to D-018 in `DECISION_LOG.md`.
- *Deploy / test-deploy:* 0135 to 0138 and the NFC link fix are TEST-only or unreleased; nothing deploys without the owner's typed approval.
- *Settle the record:* read-only production and TEST ledger capture (live state after 2026-12-03 is UNKNOWN).

### P0 rows

| ID | Sec | Feature | Next action |
|---|---|---|---|
| BG-01 | B | Unscheduled visit starts as provisional with a required reason and is… | Independent test of unscheduled path |
| BG-04 | B | No visit becomes Billing Ready without a recorded confirmation method… | Independent billing-state test |
| BG-05 | B | Caregiver confirmation options: drawn, representative, assisted mark,… | Phone acceptance |
| BG-06 | B | Caregiver attestation record: caregiver id, time and wording version | Owner approve attestation wording |
| BG-08 | B | Lost signal and refresh: visit stays open, no duplicate or lost submi… | Failure-case run record |
| BG-09 | B | Caregiver picks up an open or called-out shift (self-pickup, one winn… | Cite concurrency test |
| MS-11 | B | Stickers never anonymous: six checks, no visit and no client informat… | Independent test of each refusal path |
| PS-11 | B | Service Verification caregiver flow: select, start, end, confirm; res… | Map to G8 |
| R53 | C Staff/Scheduling | Server refuses shifts over 12 hours unless confirmed | Evidence one confirmed long shift and audit row |
| BG-03 | D | Named exception reasons per visit (authorization, unscheduled, confir… | Verify against OP s9 list |
| PS-12 | D | Corrections keep original, reason, editor and history; manager close-… | Re-test correction after approval |
| BG-10 | E | Authorization amendment impact persisted, listed in exception center,… | Independent test |
| PS-02 | E | Money split: Administrator sees rates and dollar values; Manager sees… | Independent field-level API/export check |
| PS-07 | E | Client names visible only to owner and manager (audited); caregivers … | Codex field test |
| PS-13 | E | Human billing approval by manager or administrator; duplicates preven… | Codex test |
| AU-01 | F | One email equals one person (no two people share a sign-in email); pr… | Independent test of duplicate refusal |
| MS-20 | F | Tenant isolation: every route probed for cross-agency access (sweep i… | Codex independent probe |
| MS-25 | F | HIPAA and security review by a qualified reviewer; checklists | Engage reviewer |
| MS-26 | F | AWS BAA verification (agreement and scope) | Evidence from AWS Artifact |
| PS-21 | F | Operating policies (incident response, access review, workforce train… | Owner statement |
| G6 | F Shared system | Idle log-off and admin-MFA verification | Owner sets idle period; run an actual drill |

### P1 rows

| ID | Sec | Feature | Next action |
|---|---|---|---|
| FP-01 | A Parent/Family | Family link expiry and "last used" shown to staff | Owner decision Q2 in SECTION_REVIEW.md, then design |
| FP-02 | A Parent/Family | Abuse control on the anonymous family request submit | Design after owner approves section A scope |
| FP-03 | A Parent/Family | Plain-language request status for parents | Implement after approval; test per status |
| FP-09 | A Parent/Family | Family page layout test at 390 px and real-phone acceptance | Add with G8 |
| R54 | A Parent/Family portal | Permanent family link per client: 7-day coverage, upcoming schedule, … | Run six 0135 checks (RUNBOOK 2k); owner GO before PRD |
| AU-02 | B | Correct a wrong invitation email before first sign-in; resend sign-in… | See G1 |
| BG-07 | B | Locked-visit screen shows worked, confirmed, billable, authorization … | Verify on TEST |
| MS-04 | B | NFC and QR home stickers: label registry, clock-in/out punches, excep… | Physical-tag and phone acceptance run (R52); itemise results |
| MS-07 | B | Client signing now (finger on phone) and signing later (link) | Phone acceptance and record |
| MS-08 | B | Signing-link email to the client or representative (switch signatureE… | Owner inbox check; SES production access approval |
| OP-01 | B | Sendable Visit Verification link: reusable authenticated link copied … | Check AWS |
| PS-03 | B | Caregiver invitations from Care Team screen (caregiver role only, aud… | Covered by G1 test |
| PS-17 | B | Documents and compliance: request, phone upload to private S3, review… | Phone check |
| PS-19 | B | Agency-approved required document types per role (CPR, TB required fo… | See AU-09 |
| PS-24 | B | Missing-signature recovery: staff-copied secure link plus one-time ph… | Verify |
| R16 | B | Determine whether PR #107 fixes caregivers stuck at "Invited" | Check production Invited caregivers; build G1 if owner approves |
| R8 | B | Caregiver Verify Visit lists only today's visits; unscheduled visits … | Hold until R29; owner phone check |
| G8 | B Caregiver portal | Real-phone acceptance for NFC/QR, caregiver visit flow, family link | Owner supplies a tag and devices |
| R52 | B Caregiver portal | NFC sticker tap on a physical phone opens the visit check-in | Record one real tap per device (G8); deploy the fix |
| R59 | B Caregiver portal | NFC sign-in lands on Verify Visit and "Start visit" does nothing visi… | Obtain the failing request or console error; reproduce on a phone |
| AU-06 | C | Open-shift integrity: call-outs, cancellations, reservations, two-app… | Acceptance run |
| AU-09 | C | CPR/TB enforcement; unconfigured CPR/TB type does not block an approv… | Run cases |
| BG-02 | C | Schedule variance review: worked time differing from shift by more th… | Owner confirm default number |
| MS-02 | C | Authorization Worklist: missing and expiring authorizations, office f… | Owner to confirm print preview, thresholds; verify in PRD |
| MS-13 | C | Cover-shift notifications to caregivers and office: in-app centre, pr… | Owner acceptance of in-app flows in PRD |
| PS-06 | C | Create, edit, activate/deactivate clients, caregivers and services fr… | Verify |
| PS-08 | C | Authorizations from a screen: add, amend with history, per client/ser… | Verify |
| PS-09 | C | Staff-scheduled shifts, call-outs, replacement caregivers, uncovered-… | Verify |
| PS-23 | C | Recurring schedules: weekly series, per-month limits, this occurrence… | Verify |
| R10 | C | Admin approves/assigns a caregiver without sign-in (reason, audit, ba… | Owner itemises (a)-(f) on PRD; close monitoring items |
| R7 | C | CPR/TB document types set up in one action; no "Document type not set… | Resolve (d) contradiction with owner; confirm whether 0107 includes auto-create |
| G1 | C Staff/Scheduling | Stale caregiver invitations visible and actionable | Owner decision on N; then build with isolation test |
| R34 | C Staff/Scheduling | Closed or cancelled care requests not counted as needing action; Need… | Update status; owner to confirm in production |
| R35 | C Staff/Scheduling | "N new alerts" pill opens the alerts; alerts can be marked read per p… | Update status; owner to confirm clearing alerts works in production |
| R37 | C Staff/Scheduling | Cancel a document request (reason required, kept); retire a duplicate… | Update status; owner to confirm in production |
| R47 | C Staff/Scheduling | Caregiver profile redesign: four tabs, compact rows, editors on Edit,… | Owner sign-off on screenshots; decide the CPR/TB rule |
| R48 | C Staff/Scheduling | Admin override of a CPR/TB readiness block (scoped, document never ma… | Run the five cases before enabling enforcement |
| R55 | C Staff/Scheduling | Staff follow-ups: client name on Authorization worklist, menu on left… | Apply 0136 in TEST; get exact "unable to approve" text |
| R57 | C Staff/Scheduling | Care requests Approve and Reject buttons (Reject needs reason shown t… | Resolve TEST status with an operator record; owner approval to release |
| R58 | C Staff/Scheduling | Edit times of a shift that has started when no visit exists | Apply 0137 to TEST, run acceptance, owner GO |
| BG-12 | D | Monthly report with full chain (authorized, scheduled, worked, confir… | Reconcile to source records (see R50) |
| BG-13 | D | Authorization monitor: authorized, used, reserved, left with Near lim… | Verify screen |
| BG-14 | D | General audit log screen: who did what and when, PHI-minimizing | Verify screen |
| BG-15 | D | Dashboard Action Needed with counts by reason, amendment flags, over-… | Verify after BG-11 |
| OP-02 | D | Caregiver-hours reporting: per caregiver and period, clients served, … | Verify |
| R3 | D | Failed load shows "Unavailable", never 0 (dashboard tile, schedule fi… | Close (c) via R29 capture; reconcile with 2026-11-14 manual grant |
| G4 | D Management | Hours figures carry one named definition and tie out across Dashboard… | Owner approval; define the six names |
| R50 | D Management | Reconcile Dashboard and Reports totals to TEST source records for one… | Add G4 tie-out test; run per location |
| R51 | D Management | Dashboard and Reports subtabs show only own content; one data set; to… | Itemised TEST/PRD check of script 8; update row |
| AU-07 | F | Cover-shift and system email through SES: production email function, … | Owner inbox check |
| AU-16 | F | Append-only audit for overrides, merges, imports, notifications; writ… | Link MS-23 |
| MS-23 | F | Retention policy document and written retention periods for audit and… | Counsel review |
| MS-28 | F | Scope boundary: Sandata stays EVV system of record; Ogevia is not EVV… | Decision-log entry |
| PS-20 | F | Continuity: combined recovery drill (DB, documents, accounts, app); a… | Drill record |
| R13 | F | Mobile: no horizontal scroll at 390 px; 44 px touch targets; caregive… | Owner or tester runs real phone check |
| R22 | F | Confirm which commit is deployed to demo and production | Owner runs curl for both sites |
| R26 | F | Every change passes repository gates and CI before demo deploy | Read CI at current head; keep log in repo |
| R29 | F | Obtain real production error for action-issues, attention, notificati… | Owner capture; reconcile with 11-14 grants |
| G2 | F Shared system | One document status per caregiver and type on every screen | Owner approval, then design the single function |
| G3 | F Shared system | Retried care-request submit creates one staff alert | Owner approval; add the test first |

Rows at P2 to P4 are in the register with their next actions.
