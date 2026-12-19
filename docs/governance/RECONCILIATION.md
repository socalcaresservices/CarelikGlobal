# Governance consolidation report (directive section 30, Step 1)

Prepared 2026-12-15 on branch `claude/governance-consolidation` (builds on PR #154, which was a placeholder waiting for the directive text).
Evidence labels: VERIFIED / INFERRED / UNKNOWN. Nothing here changes application behaviour.

## 1. Governing records (direct references)

*Snapshot of 2026-12-15. `README.md` section 2 is the authoritative map of control records; if the two differ, the README wins.*

| Directive section 4 control record | Authoritative file (existing unless marked NEW) | Gap |
|---|---|---|
| Master Governance Directive | `docs/governance/MASTER_DIRECTIVE.md` (NEW, v1.0, proposed) | Awaiting owner approval (D-001) |
| Master Requirements Register | `docs/ux/REQUIREMENTS-TRACKER.md` (R1–R59 plus G-rows added here) | Covers the UX redesign only; lacks the directive section 5 fields (see 3.2) |
| Current State Inventory | `docs/governance/CURRENT_STATE_INVENTORY.md` (NEW) | Production state after 2026-12-02 is UNKNOWN |
| Product Roadmap | `docs/governance/ROADMAP.md` (NEW) | Needs owner approval |
| Decision Log | `docs/governance/DECISION_LOG.md` (NEW; seeded, links the older decision records) | Older decisions are scattered (`docs/product/SCHEDULING_AND_ACCOUNTS_DECISIONS.md`, per-release `DECISIONS_AND_RISKS.md`) |
| Defect Register | `docs/governance/DEFECT_REGISTER.md` (NEW) | None existed |
| Design Standards | `docs/design-system.md`, `docs/ux/ogevia-redesign-spec.md`, `docs/product/TERMINOLOGY_GLOSSARY.md` | Three files, no single owner; CareLik-era wording |
| Permissions Matrix | `docs/governance/PERMISSIONS_AND_SECURITY.md` (NEW) plus `docs/product/ACCESS_AND_BILLING_VISIBILITY.md` | The latter is stale (says "not yet deployed") |
| Architecture Register | `docs/engineering/OGEVIA_AWS_MASTER_DIRECTIVE.md` sections 4–11, `docs/aws/*` | No dependency register |
| Security and Compliance Register | `docs/compliance/*`, `docs/aws/PHASE7_SECURITY_REVIEW.md`, `docs/aws/SECURITY_DECISIONS.md` | Internal contradictions (see DEF-006) |
| Testing Register | `docs/release-process/ACCEPTANCE_TEST_CATALOG.md`, `docs/TESTING_AND_RELEASE_PROCESS.md` | Acceptance results are not recorded per requirement |
| Release Register | `docs/releases/` (per-release folders; `2026-12-01-production-readiness/RELEASE_NIGHT_RECORD.md` is the last production record) | `MASTER_STATUS_2026-11-28.md` is stale |
| Future Enhancements | `docs/governance/FUTURE_ENHANCEMENTS.md` (NEW) | None existed |
| Project Status | `docs/governance/CURRENT_STATE.md` | Approved phase still needs the owner's statement |

## 2. Contradictions and duplication found

| # | Finding | Evidence | Recommended resolution |
|---|---|---|---|
| C1 | **"Phase" means two things.** Directive section 22 phases 0–9 (governance, portals) collide with AWS directive section 14 phases 0–8 (AWS migration, now history). | `OGEVIA_AWS_MASTER_DIRECTIVE.md` lines 474–600 | Name directive phases **G0–G9**; AWS phases stay "AWS build phases (historical)". Owner to approve (D-002). |
| C2 | **Priority scales collide.** Directive P0–P4 (P0 = critical security/privacy/data-integrity) differs from the product-priority scale in the owner's engineering supplement (P0 = core pilot features). | Directive section 21 vs supplement | Directive scale governs the register. Feature-priority wording from the supplement is recorded as roadmap tiers, not P-levels. |
| C3 | **Authority order was undefined.** `CLAUDE.md` says the AWS directive wins; `AGENTS.md` said `CLAUDE.md` wins and cited sections that no longer exist. | `CLAUDE.md` lines 3–6; old `AGENTS.md` | Fixed by PR #154's `README.md` order; this directive slots in as item 2. Technical/AWS rules stay in the AWS directive. |
| C4 | **"Done" differs.** `CLAUDE.md` "Done means" ends at passing gates. Directive section 29 also needs independent review and owner acceptance. | `CLAUDE.md`; directive 23, 29 | Directive is stricter and wins. Registers use separate columns: Built / Tested / Independently reviewed / Owner accepted / TEST / PRD. |
| C5 | **Independent reviewer does not exist in the repo's process.** Gates A–E have no Codex step. | `docs/TESTING_AND_RELEASE_PROCESS.md` | Add Gate 7 as a documented step; Codex package is `CODEX_REVIEW_PACKAGE.md`. Whether Codex can read this repo is UNKNOWN. |
| C6 | **More than one requirements register.** Tracker (R1–R59), `MASTER_STATUS_2026-11-28.md` (27 items), `docs/product/BUILD_GAP_LIST_2026-10-12.md`, `PENDING_RESTORATION.md`, `PILOT_SCOPE_RECONCILIATION.md`, `FEATURE_RECOVERY_INVENTORY.md`, `docs/audit/2026-11-27-gap-list.md`. | file listing | PR #154 chose the tracker as the one register. Migration of the other rows has not been done (see 3.2). |
| C7 | **Tracker status vocabulary is not controlled.** Statuses are free text ("DONE locally", "BUILT locally", "IN PROGRESS."). The directive needs a distinct status per column. | `REQUIREMENTS-TRACKER.md` rows | Normalise in the first cleanup milestone; do not edit historical rows now. |
| C8 | **`PRODUCT_CONSTITUTION.md` describes "CareLik", a Workforce Operations Intelligence platform, "not an EVV system" and Supabase-era rules.** It conflicts with the current product name and boundary. | `docs/PRODUCT_CONSTITUTION.md` | Mark SUPERSEDED once the owner approves (D-003); keep the audit-before-build lessons, which the directive repeats. |
| C9 | **`OGEVIA_OPERATING_RECORD.md` is dated 2026-10-07** and states "Pilot Launch Ready". | file header | Mark historical; the current-state inventory replaces it. |
| C10 | **Two schema roots.** `supabase/migrations` (162 files, legacy) and `infra/aws/db` (0001–0138). `CLAUDE.md` still lists `supabase/` as "DB". | repo tree | The live stack is AWS PostgreSQL (VERIFIED in code: the API calls `ogevia_api.*`). Legacy tree to be classified OBSOLETE or reference-only after the owner confirms (D-004). |
| C11 | **Directive section 22 puts the Family Portal at Phase 2, after shared foundations (Phase 1).** The repo has already built family-portal work (0135–0138) ahead of that. | `docs/releases/2026-12-05-production-sequence/` | Treat as in-flight Phase 2 work held until the owner re-baselines; do not discard (preserve-before-replace). Owner to confirm (D-005). |
| C12 | **AWS directive section 0 says the historical "start with Phase 0" instruction does not restart; directive section 30 says begin Phase 0.** | AWS directive line 18–19 | The owner's new explicit instruction controls for this assignment only. Recorded; no conflict going forward. |
| C13 | **Roles named in section 3** (Claude Duet, ChatGPT Dot) are not verifiable from the repo. | directive section 3 | Recorded as owner-assigned; the repository cannot confirm those tools exist or have access. UNKNOWN. |
| C14 | **`CLAUDE.md` permits itself no push; the directive says "establish in GitHub".** | `CLAUDE.md` "Needs explicit owner approval" | Branch is committed locally only. Push needs the owner's approval. |
| C15 | **State naming.** Directive says DELIVERED; code and `CLAUDE.md` say "worked". | directive 16; `CLAUDE.md` | Same state; the register uses DELIVERED (= worked). |

No requirement was deleted, replaced or reinterpreted. Where the directive and an existing approved rule overlap (service-state chain, no auto-billing, no EVV claims, tenant isolation, owner approval for production), they agree.

## 3. Missing controls

1. **No defect register, decision log, future-enhancements list or permissions matrix existed.** Created here (thin).
2. **Register fields.** The tracker has ID, Requirement, Acceptance, Status, Evidence, Verified-on-demo. Directive section 5 additionally needs business objective, roles, current behaviour, priority, approval status, dependencies, implementation reference, independent review, environment/release status, limitations. Proposal: add columns, not a new file; backfill R1–R59 and the `MASTER_STATUS` rows in one cleanup milestone. Not done now, to avoid mass-editing approved rows. G-rows added here carry the new fields in their text.
3. **No CODEOWNERS or CI pointer check** (proposed in PR #154, still unapproved).

## 4. File dispositions

| File | Action |
|---|---|
| `docs/governance/*` | RETAIN / UPDATE (this branch) |
| `CLAUDE.md`, `AGENTS.md` | UPDATE (point to `docs/governance/README.md`; done in PR #154; this branch adds the directive link) |
| `docs/engineering/OGEVIA_AWS_MASTER_DIRECTIVE.md` | RETAIN (technical authority); its section 14 renamed "AWS build phases" in the README only, text untouched |
| `docs/ux/REQUIREMENTS-TRACKER.md` | RETAIN as the register; UPDATE (G-rows) |
| `docs/releases/MASTER_STATUS_2026-11-28.md` | CONSOLIDATE into the register and the inventory; mark historical |
| `docs/product/BUILD_GAP_LIST_2026-10-12.md`, `PENDING_RESTORATION.md`, `PILOT_SCOPE_RECONCILIATION.md`, `FEATURE_RECOVERY_INVENTORY.md`, `docs/audit/2026-11-27-*` | CONSOLIDATE (migrate rows, then mark SUPERSEDED), later milestone |
| `docs/PRODUCT_CONSTITUTION.md`, `docs/OGEVIA_OPERATING_RECORD.md`, `PILOT_VERIFICATION_REPORT.md` | RETIRE as historical, after owner approval |
| `docs/product/ACCESS_AND_BILLING_VISIBILITY.md` | UPDATE (stale deployment status) |
| `docs/releases/**`, `docs/aws/**`, `docs/compliance/**` | RETAIN as evidence |
| `supabase/` | Classify after D-004 |

---

# Part 2: status contradictions and transfers (added 2026-12-19, baseline reconciliation)

Method: each source was read by a reviewing agent; the contradictions below were extracted from the sources, not resolved by assumption. Where a later record is operator output (OUTPUT) it outweighs an earlier plan or an owner-reported statement. **Corrections are recorded in the register (History cell) and here; the original text in the older files is untouched.** None of the corrections below was checked against a live system.

## 2.1 Contradictions inside the requirements tracker, rows R1-R30
1. R1 rule 4 ("nothing has been deployed to demo", tracker line 10) vs R22 and `DEPLOYED_RECORD_0088_TEST.md` (a TEST deploy of 464dea6 on 2026-11-01): earlier code was deployed; none of R1-R30 changes has a TEST deploy record.
2. R4 ("R19 ... blocked on the owner") vs R19 row and change log milestone 3 (R19 built, owner approved 2026-11-10). R4 text is stale.
3. R5 ("'Not signed in' exceptions appear with R10, not yet") vs R10 (f) (exceptions panel lists the caregiver once with Send sign-in link). R5 text is stale.
4. R6 ("pending migration 0093") vs evidence `0106_staff_duplicates.sql` and change log 2026-11-11 (renumbering to 0103-0107). Also change log 2026-11-10 Codex brief: TEST duplicate switch ON at starting point, then routes disabled and merge OFF in both environments.
5. R7 (d) (automatic creation of CPR/TB types for every agency, pending 0094) vs change log 2026-11-10 Codex brief ("CPR/TB remains one-click, never automatic for new agencies"). Unreconciled; owner to confirm.
6. R10 (row text "Not released anywhere", migration "0090") vs R10 2026-11-15 update and `DEPLOYED_RECORD_PRD.md` (deployed to production, migration 0103). Text kept as history; the row's own banner says so. Also rule 5 (demo only) was overridden for this release by explicit owner instruction (log 2026-11-15).
7. R10 "verified" semantics: tracker R10 and log 2026-11-15 call it accepted by owner (owner-reported, not itemised) while "Verified on demo" = no and log says "'verified' status stays unset until then" in the first entry, then "accepted" in the second.
8. R11 (CSV and XLSX via exceljs, migration 0092, approved exceljs) vs change log 2026-11-10 Codex brief ("CSV only... exceljs removed"), evidence `0105_bulk_import.sql`, and log 2026-11-23 (XLSX re-added in 0115, not deployed). Test counts in the row predate the XLSX removal.
9. R23 (migration 0091) vs evidence `0104_caregiver_client_labels.sql` and log 2026-11-11 renumbering.
10. R22 (the audited code is what production serves) vs log 2026-11-15 (production API changed by PR #109 commit 19605dbf, plus manual DB changes of 2026-11-14 in PRODUCTION_DB_CHANGES_2026-11-14.md that are not in any migration).
11. R26 ("CI in progress, result not yet read") vs log 2026-11-10 deploy decision (CI runs 412, 413 green; postgres failure fixed). Stale.
12. R28 test counts (131 files/1,270) vs R5 (136/1,291) vs R10 (138/1,303): counts differ by date, not a conflict, but no single current-head run is recorded.
13. R3 (c) "root cause not proven" vs log 2026-11-15 and PRODUCTION_DB_CHANGES_2026-11-14.md (manual EXECUTE grant on `ogevia.action_issue_rows` for ogevia_owner), not cross-referenced in R3 or R29. Also R29 BLOCKED vs owner "no server failures" (owner-reported, log 2026-11-15).
14. R17: log second pass says owner has NOT approved the mockup; row and third pass say approved. Sequential (earlier superseded), last record is approval; the approval is an owner quote with no stored message.

## 2.2 Contradictions inside the requirements tracker, rows R31-R59
- C1 (R32-R45, R39-R45): rows say "not deployed" or "pending 0109"; `docs/releases/2026-11-23-deployment-audit/AUDIT.md` items 1-16 say LIVE IN PRODUCTION (ancestry plus publish records, 0109 applied 2026-11-21); SCOPE_CHECKLIST line 89 and MASTER_STATUS line 68 agree. Tracker not updated. Audit status is derived, not a browser check.
- C2 (R38): row lists summary tables as NOT YET; change log 2026-11-23 says R38 closed on the Release Train 2 branch; AUDIT item 17 says partial in production.
- C3 (R46): row says NOT deployed to production; AUDIT item 20 and MASTER_STATUS row 12 say live (0110).
- C4 (R47): row IN PROGRESS, TEST deploy not done; SCOPE_CHECKLIST line 86 shows it in #124 (inside the PRD release); owner smoke only.
- C5 (R48): row says production NOT DONE; RELEASE_NIGHT_RECORD step 4 applied 0123 in PRD 2026-12-02 (enforcement OFF).
- C6 (R49, R51, R53): rows say NOT YET VERIFIED in TEST and omit production; RUNBOOK line 306 owner-reports scripts 8 and 9 passed (no itemised output); RELEASE_NIGHT_RECORD shows 0113-0133 and web 24d861b8 in PRD. R53 README says "Not applied or deployed anywhere" (stale). R51 row says 0132 VERIFIED present; RUNBOOK line 301 says that evidence was not supplied.
- C7 (R50): row Verified column NOT VERIFIED vs SCOPE_CHECKLIST line 77 PASSED-EV for the numbers; check was agency-wide, not one location.
- C8 (R52): row says the tag address is UNKNOWN; nfc-link-fix README states the stored address shape; SCOPE_CHECKLIST contradiction 1 (NFC on at launch: plan section 7 versus 13).
- C9 (R54): same row says 0135 "Not applied to any database" and "APPLIED TO TEST 2026-12-05".
- C10 (R57, R58): rows say DEPLOYED TO TEST (0138 verified, careDecisions ON) and also "Not applied to TEST or production"; PROPOSAL.md says not applied; PRODUCTION_SEQUENCE.md records no 0138 TEST apply and says main's 0137 not yet applied to TEST; CURRENT_STATE_INVENTORY line 13 attributes the 0135-0138 TEST claim to that sequence doc, which does not contain it. R58 cites "0138 verified" for a 0137 change.
- C11 (new, verified by Claude 2026-12-19): **migration number 0135 is used twice.** `main` has `infra/aws/db/pending/migrations/0135_family_portal.sql`; the open branch of PR #139 (`claude/release-0052-correction`) has `0135_monthly_patterns.sql`. Merging #139 as it stands would create two 0135 files. Recorded as DEF-009; resolution (renumber #139's migration before any merge) needs owner approval.

## 2.3 Contradictions between older records and later records
| Item | Record A (older) | Record B (conflicting) | What the later evidence supports |
|---|---|---|---|
| Branded invitation emails and cover-shift notifications | docs/releases/2026-11-23-deployment-audit/AUDIT.md rows 19 and 28 NOT IMPLEMENTED (2026-11-23) | docs/releases/MASTER_STATUS_2026-11-28.md #13,#14 Deployed TEST; production-readiness-matrix #17 PARTIAL, sending not wired | In-app cover-shift notifications built (0113) and ON in PRD (RELEASE_NIGHT step 6). Branded invitation code on main with switch OFF; branded send NOT VERIFIED anywhere. |
| Authorization Worklist | production-readiness-matrix #43 and gap-list M-2: no brief, not built (2026-11-27) | MASTER_STATUS #2 deployed to TEST, owner-accepted part (11-28); RELEASE_NIGHT_RECORD switch ON in PRD | Built (0125); owner acceptance itemised for TEST only; PRD verification by smoke test only (owner-reported). |
| NFC and QR stickers | production-readiness-matrix #42, gap-list M-1: only on PR #125, not in TEST (11-27) | MASTER_STATUS #4 deployed TEST (11-28); RELEASE_NIGHT homeLabels ON in PRD; tracker R52 and DEF-005: first real tap opened Home (12-05) | Deployed to PRD; QR opening smoke-tested; NFC NOT VERIFIED; link-fix prepared not deployed per R52. |
| Merge and production status of Release 2 | MASTER_STATUS s0, s5, s7, s12: nothing merged, nothing in Production | RELEASE_NIGHT_RECORD: PR #125 merged 2026-12-02 (24d861b8), migrations 0113-0133, 357 routes, web published | MASTER_STATUS deployment columns are stale; use RELEASE_NIGHT_RECORD. |
| Bulk import and duplicate merge deployment | MASTER_STATUS #16 production switch OFF, routes absent; #17 switch OFF in TEST and PRD | RELEASE_NIGHT_RECORD: bulkImport, importRollback, staffDuplicates among 15 switches ON in PRD | Later evidence: ON in PRD (OUTPUT). No acceptance record for either. |
| Offices live in production | tracker R46 evidence: NOT deployed to production (2026-11-21) | production-readiness-matrix #8-10 DONE-PRD; MASTER_STATUS #12 Deployed Production, owner accepted (live) | Later records say live (0110-0112); R46 evidence is stale and needs update. |
| Document expiry reminders | PILOT_SCOPE backlog #7 reminders 90/60/30/14/7 built and tested in-app; UX_CHANGE_LIST proposes 30/14/7 in-app | master-release-inventory s3 #1 and s8: reminders NOT built (notifications cover_shift only) | In-app reminder lists exist (0064/0077 per AUDIT row 28); delivered reminders do not. Needs owner decision on scope (PS-18). |
| Retention policy | master-release-inventory s3 #8 and gap-list C-3: no written retention period (11-27) | MASTER_STATUS #23 policy document built, docs/compliance/RETENTION_POLICY.md (11-28); RELEASE_NIGHT open items: periods still owner/counsel's | A draft exists; periods not set; counsel review not on record. |
| AWS BAA | PILOT_SCOPE security table: AWS BAA ACTIVE effective 2026-09-29 (owner-reported, artifact not visible) | MASTER_STATUS #26 BAA verification Not Started, no evidence; gap-list C-2 reconfirm before production email | NOT VERIFIED; owner-reported claim only. Production holds 11 clients and 16 caregiver records (RELEASE_NIGHT pre-flight); whether they are real is NOT VERIFIED. |
| HIPAA and security posture | PILOT_SCOPE: Phase 7 PASS 36, controls verified in TEST | docs/governance DEFECT_REGISTER DEF-006: security records contradict each other (root MFA); MASTER_STATUS #25 no sign-off | Unresolved: see DEF-006; no qualified review. |
| GPS and location | OPERATIONS_PRD s1,s10 and UX_CHANGE_LIST scope table: no GPS collected / GPS excluded | MASTER_STATUS s10 #7: location accuracy limit 100 m and address radius 150 m for sticker visits | Sticker visits use location checks; decision log must reconcile with the no-GPS rule (MS-28). |
| Tenant isolation mechanism | OPERATIONS_PRD s11: Supabase RLS, no service-role credential in browser (2026-08-27) | PILOT_SCOPE and MASTER_STATUS #20: AWS Cognito/RDS, tenant isolation sweep | PRD describes the Supabase build; AWS controls are in MS-20. PRD needs an AWS addendum. |
| Mark submitted / billed priority | BUILD_GAP_LIST G11 P0 NOT BUILT (2026-10-12) | FEATURE_RECOVERY and UX_CHANGE_LIST (2026-10-04): automatic payer submission out of scope; manual ledger later optional, not a launch requirement; 0062: Already Billed deferred | Not built. Priority P0 vs optional is unresolved: owner decision (BG-11). |
| Unscheduled visits and no-evidence Accept | BUILD_GAP_LIST G01/G04: mockup vs code CONFLICT (2026-10-12) | releases/2026-10-12-wave1-caregiver-exceptions DESIGN_NOTE and FEATURE_TEST_PLAN: D-U and D-V decided 2026-10-13 | Resolved by owner decision: no plain Accept; unscheduled visits go to review. |
| CareScore and matching in AWS | PENDING_RESTORATION and FEATURE_RECOVERY (10-04/07): no score, yes/no filter | Migration 0043 explainable matching (caregiver-readiness release); inventory s2 Care Match scope UNKNOWN | Explainable matching exists; score not restored; owner scope needed (PR-01). |
| Overnight availability and not-migrated screens | PENDING_RESTORATION: overnight 0037 built not deployed; FEATURE_RECOVERY: Clients, Authorizations, Schedule not migrated; PILOT_SCOPE: NOT READY FOR PILOT (10-05) | MASTER_STATUS s0 and RELEASE_NIGHT: production ledger through 0112 then 0133; go-live earlier (#113 live) | Earlier statuses superseded; per-feature production use NOT VERIFIED. |
| Required documents per role | PILOT_SCOPE s11: NEEDS IMPLEMENTATION (10-05) | Migrations 0041 (required work documents) and 0055; matrix #28-29 | Built later; enforcement OFF in PRD (AU-09). |
| Sorting completion status | MASTER_STATUS note: sorting live in Production per audit 2026-11-23 | production-readiness-matrix #2 and master-release-inventory s2D: sorting PARTIAL, completion in #124 | MS note overstated; completion shipped only with #125 (12-02). |
| Go-live items deployment | go-live TRACKER (2026-11-20): nothing deployed | production-readiness-matrix #2: #114 set in production; MASTER_STATUS: live per audit 11-23 | Later evidence: deployed (owner-pasted audit). |
| Holds menu entry in TEST | master-release-inventory s4 (11-27): holds menu entry N in TEST | MASTER_STATUS #1: TEST web includes it (11-28) | Later: in TEST. |
| Incident exports and incidents module | tracker R39 lists Incidents among sortable/exportable screens | PENDING_RESTORATION and FEATURE_RECOVERY: no incidents module in AWS (legacy Supabase only) | R39 incident wording relates to legacy; AWS has none (PR-05). |

Contradictions: 21. MASTER_STATUS_2026-11-28 deployment columns are superseded by RELEASE_NIGHT_RECORD (2026-12-02).

TRUNCATION NOTE: 7 cells exceeded 220 characters and were cut with an ellipsis; full text is in the cited sources.

## 2.4 Older records mapped to existing register rows (no duplicate created)
Already covered by an existing R/G row (or intentionally no row). No new row created.

| Source file + item | Existing tracker ID / new-row ID | Note |
|---|---|---|
| MASTER_STATUS s2 #5 NFC time clock on a real phone | R52 (real tap), R59 (NFC sign-in lands on Verify Visit), G8 | Same acceptance; R52 still PENDING |
| MASTER_STATUS s2 #12 single agency with multiple locations | R46 (minimal offices); extras in AU-03 | R46 evidence says not in PRD: stale, see CONTRADICTIONS |
| MASTER_STATUS s2 #16 Bulk import (0105, 0115) | R11, R25 | R11 acceptance covers XLSX; inventory s5 says API refuses XLSX: unresolved |
| MASTER_STATUS s2 #17 Duplicate staff merge (0106, 0116) | R6 |  |
| MASTER_STATUS s2 #18 Admin override of CPR/TB block (0123) | R48 |  |
| MASTER_STATUS s2 #19 caregiver readiness (profile, readiness checklist) | R47, R7, R48 (operations readiness dashboard is new: MS-19) |  |
| MASTER_STATUS s2 #27 Production readiness and go-live process | R26 (gates), RELEASE_NIGHT_RECORD | Process item, no new row |
| MASTER_STATUS s2 #3 exports ordering (earlier release) | R39, R38, R44 | Sorting and order; new export formats are MS-03 |
| MASTER_STATUS s2 note: earlier releases (offices, request cleanup, sorting, caregiver picker, shift drawer, error messages) | R46, R34, R35, R37, R38-R41, R45 | Live per audit 2026-11-23 |
| MASTER_STATUS s1 #9 consolidation | docs/governance/* | Process |
| BUILD_GAP_LIST s Already matching the code (all items) | none (no new requirement) | Preserved as verified-existing behaviours; cite in tests |
| BUILD_GAP_LIST s To verify in harness (correction of Billing Ready visit; Remaining vs reserved) | R50 (reconcile totals), PS-12 | Verification tasks |
| PENDING_RESTORATION s1 Weekend availability, date exceptions | none (Present, 0011) | No row; already present |
| PENDING_RESTORATION s1 Credentials and expiry | PS-17, PS-19, R7 | Partly present |
| PILOT_SCOPE s1 Platform Administrator distinct; agency isolation | MS-20 | Merged |
| PILOT_SCOPE s1 manager sign-in in pilot agency | none (pilot chore) | Skipped, not a capability |
| PILOT_SCOPE s3 NEEDS ATTENTION red label with count and link | R19 | Partial map; naming and one definition |
| PILOT_SCOPE s3 Menu button, current page, Sign out; backlog #1 navigation aria-current | R1, R20 | Navigation |
| PILOT_SCOPE backlog #2 needs attention badge and Home use one definition | R19, G4 |  |
| PILOT_SCOPE backlog #3 Review visit opens the exact visit; decisions explained | BG-03, BG-04 |  |
| PILOT_SCOPE backlog #6 cancelled shift showed 1h reserved wording | R45 (messages) partially | Wording defect, no row |
| PILOT_SCOPE backlog #10 report names, approval summary | BG-12, PS-13 |  |
| PILOT_SCOPE backlog #15 Client Bravo vs Synthetic Bulk Test; #16 cost estimate | none (test data / estimate chores) | Skipped |
| PILOT_SCOPE Security rows G1 alarms, D2 S3 public-access block, GuardDuty, flow logs, secret rotation | DEF-006 (security records); no row | Infra chores BLOCKED on owner script run; listed here so history is kept |
| FEATURE_RECOVERY table Service Verification, Visit records, Billing review | PS-11, UX-01, PS-13 | Merged into PS rows |
| FEATURE_RECOVERY Billing approval (human) | PS-13 |  |
| FEATURE_RECOVERY Payer submission (manual ledger later optional) | BG-11 | Priority conflict, see CONTRADICTIONS |
| FEATURE_RECOVERY Owner utilisation, Branding, Documents, Clients/Care Team/Authorizations/Schedule | PS-14, PS-04, PS-17, PS-06, PS-08, PS-09 |  |
| FEATURE_RECOVERY Matching / CareScore, AskCare | PR-01, PR-06 |  |
| FEATURE_RECOVERY defect 3 table scrolls at 390 px | R13 |  |
| FEATURE_RECOVERY defect 1 Supabase nav ignores permission; defect 2, 6 | none | Legacy build, fixed or test-only |
| go-live TRACKER #1 Calendar CSV sort | R39 (and R38) | COMMIT 93e84d1 |
| go-live TRACKER #2 Export ordering | R39 | f88bdc4 |
| go-live TRACKER #3 Caregiver picker | R40 | 494b3fd |
| go-live TRACKER #4 Shift drawer | R41 | 4fc3859 |
| go-live TRACKER #5 Dashboard refresh after shift updates | R43 | eef6b23 |
| go-live TRACKER #6 Requests refresh after shift updates | R43 | fea082a |
| go-live TRACKER #7 Office filtering (read as VIS-26 review reason) | R42 | 7bf0a4c; meaning is builder's reading, owner list not in repo |
| go-live TRACKER #8 Homepage updates (read as Home refresh) | R43 | 369e988; ambiguous: could also mean public homepage (PS-22) |
| go-live TRACKER #9 Mobile view improvements | R44 | 914695f |
| go-live TRACKER #10 Scheduling refusal message improvements | R45 | c19453d |
| audit matrix #1,#2,#3,#6,#7 (#113/#114 set, header overflow, request cleanup, cancel document request) | R34, R35, R37, R38-R45, R13 |  |
| audit matrix #8 Offices create/rename/retire/filters | R46 |  |
| audit matrix #12, gap D-2 dashboard palettes | R33, R49 |  |
| audit matrix #16 Sign-in override for production (PR #109) | R10, R21 |  |
| audit matrix #27 compact caregiver profile | R47 |  |
| audit matrix #29-30 override visible in profile/holds/queue; revoke; gap C-1 | R48 |  |
| audit matrix #33 CPR/TB types set up in one action | R7 |  |
| audit matrix #34-36 bulk import, duplicate merge, bulk sign-in links | R11, R6, R25 |  |
| audit matrix #38 UX redesign PR #108 (R1-R5, R8, R12-R14, R18-R20, R24, R27-R28, R31-R32) | same R rows |  |
| audit matrix #39 care requests/alerts, reports calendar, sorting | R34-R45 |  |
| audit matrix #42 NFC/QR | MS-04, R52 |  |
| audit matrix #46, gap O-2/O-3 stale PRs #121/#122/#53-#73 | none (housekeeping) | Owner decision, no capability |
| audit gap list U-1 real-phone test; matrix recommendation real-phone test | G8 |  |
| audit gap list Rp-1 exports follow screen order | R39 |  |
| audit gap list D-3 staff header overflow, document delete | R13, R37 |  |
| audit gap list I-3 bulk import, merge, operations dashboard not accepted | R11, R6, MS-19 |  |
| audit inventory s5 XLSX import decision unresolved | R11 acceptance (a) | Flag only |
| audit inventory s2E caregiver mobile 4-tab, today-only visits | R20, R8 |  |
| audit inventory s2E requests/alerts cleanup, retire doc type | R34, R35, R37 |  |
| audit inventory s2D calendar lists every active client | R36 |  |
| audit inventory s5 per-office branding via Cognito trigger | MS-14 | Merged |
| UX_CHANGE_LIST owner item 2 NEEDS ATTENTION tappable entry; item 4 role header | R19; PS-01 |  |
| UX_CHANGE_LIST consolidated items 3,4 navigation, Home attention per role | R1, R4, R20 |  |
| UX_CHANGE_LIST consolidated item 5 visit list, calendar | UX-01, UX-02, PS-16 |  |
| UX_CHANGE_LIST Documents module, Branding, Owner home, permissions | PS-17, PS-04, PS-14, PS-02 |  |
| UX_CHANGE_LIST scope decision: automatic payer submission removed | BG-11, MS-28 |  |
| OPERATIONS_PRD s4 caregiver flow and controls | PS-11 |  |
| OPERATIONS_PRD s6 scheduling relationship; s7 authorization-hours | PS-09, PS-08 |  |
| OPERATIONS_PRD s9 exception-first review; s3 client confirmation not silently billable | BG-03, BG-04 |  |
| OPERATIONS_PRD s10 EVV boundary; s13 deferred items | MS-28 |  |
| OPERATIONS_PRD s11 privacy and security (tenant isolation, no service-role in browser) | MS-20, PS-07 | Supabase wording, see CONTRADICTIONS |
| OPERATIONS_PRD s2 canonical identities; candidate hiring | none | Hiring governed by docs/CANDIDATE_HIRING_V1.md, not read |

Mapped entries: 73.

## 2.5 Resolution summary

| Topic | What can be verified | Correction recorded |
|---|---|---|
| Production deployment of R32-R46 and Release 2 items | `docs/releases/2026-11-23-deployment-audit/AUDIT.md` (ancestry plus publish records, items 1-28) and `RELEASE_NIGHT_RECORD.md` (OUTPUT) show them in production | Register PRD cell = `Y` with the evidence level; rows' own "not deployed" text kept as history |
| Production ledger | `RELEASE_NIGHT_RECORD.md`: 0133 (132 rows); `PRODUCTION_EMAIL_STAGE.md`: 0134 (133 rows), 357 routes, web `24d861b8` | Inventory corrected; nothing after 2026-12-03 is recorded |
| TEST state of 0137/0138 | Records disagree (`RUNBOOK.md` 2026-12-05 stage 8q vs `PRODUCTION_SEQUENCE.md` gate 2 vs `started-shift-and-requests/README.md`) | Register shows TEST `?` for R57/R58; needs a fresh read-only TEST ledger with file names and checksums |
| Owner acceptance of Offices in production | `MASTER_STATUS` says accepted (live); `2026-11-21-offices/README.md` and `2026-11-22-office-assignments/HANDOFF.md` say not verified by the owner | Register OWNER = `?` |
| Branded invitations and cover-shift notifications | Audit of 2026-11-23 says NOT IMPLEMENTED; built later (#123, #124); cover-shift notices are ON in PRD; `invitationBranding` is OFF | Register follows the later records |
| AWS BAA | Pilot doc says active (owner-reported, no artifact); `MASTER_STATUS` says no evidence | Unresolved: owner to supply the artifact (see DECISION_LOG) |
| Document-expiry reminders | One record says built, another says not built | Unresolved: needs a code check at the Section B review |

