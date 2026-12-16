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
