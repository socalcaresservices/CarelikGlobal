# Permissions and security assessment (directive sections 14, 19; deliverable 8)

2026-12-15. Source: read-only code and document inspection. **INFERRED** where marked: the matrix was reconstructed from `role_permissions` inserts in migrations, not executed, and revokes were not checked. No live environment was accessed.

## 1. Permissions matrix (proposed as the formal record; owner approval needed, D-007/D-011)

The database is the control: the application role has no table grants and calls only `SECURITY DEFINER` `ogevia_api.*` functions, guarded by `ogevia.has_permission(org_id, key)` (`infra/aws/db/migrations/0002_identity_tenancy.sql:190-202`). Permission keys: `packages/shared/src/permissions.ts:3-86`; roles: `:90-100`.

| Role (UI name) | Key capabilities (INFERRED) |
|---|---|
| `organization_owner` (shown as "Administrator") | Everything in the manager set plus billing.read (dollar amounts), rates, rounding, accounts, staff.manage, caregiver compliance and sign-in override, documents, readiness, availability override, branding, continuity export. Not assignable via staff management (0086:16). |
| `organization_admin` | care_requests read/manage, caregiver sign-in override only (0103). Thin. |
| `manager` | shifts, assignments, caregivers, clients, client names, documents, matching, care requests; billing.approve and billing.visits.read (minutes only, no dollars); report and continuity export. |
| `scheduler` | shifts.manage, care requests; read-only visits, authorizations, availability, services, matching, readiness. No billing, documents, or client management. A distinct role (0002:16; sweep test `tenant-isolation-sweep.db.test.ts:541`). |
| `coordinator` | care requests read/manage only. |
| `staff`, `read_only` | No explicit grants found. |
| `caregiver` | Own availability, services, documents, experience reports; own visits only. |
| Parent/family | No system role: access by staff-managed link tokens (0135). |

**Directive section 14 questions:** distinct Scheduler: YES (VERIFIED). Distinct Owner: YES (VERIFIED). Financial data restricted: YES; managers see minutes, not dollars (owner decision 2026-10-03, `docs/product/ACCESS_AND_BILLING_VISIBILITY.md`). Management portal and owner portal as separate products: NOT BUILT as distinct scopes; "Administrator" and manager share one app. Pay, cost and margin do not exist for anyone (no source data).

**Open permission questions for the owner:** scheduler scope ("still needs your definition", doc line 40); whether `organization_admin` should exist at all; what owner-only financial views G6 should add; UI-only checks were not audited.

## 2. Tenant isolation

- Mechanism: `organization_id` scoping via `has_permission`; RLS enabled on new tables with no application-role policy (VERIFIED, `docs/compliance/SECURITY_READINESS_CHECKLIST.md`).
- Test: `apps/sv-api/test/tenant-isolation-sweep.db.test.ts` runs the real handler against PostgreSQL; a manager in org B probes every id-bearing route, naming org A and mixing org B with org A ids; role sweeps for caregiver, scheduler and manager; public-token routes; asserts org A rows and audit counts are unchanged, plus a canary. CI `postgres` job runs it (GitHub shows success on `3ed29b8`).
- Doc-reported counts differ by date (289, 321 routes; 0 leaks); the production route count is 357+. **Production was never probed** (UNKNOWN). Cross-tenant exposure is P0.
- The legacy `supabase/` checklist records two real escapes in the old system (support-access bypass; ad hoc visit start). Not applicable to AWS if D-004 holds.

## 3. Security posture (VERIFIED from documents only; live state UNKNOWN)

| Area | Status |
|---|---|
| MFA for app users | TOTP required, no self-signup (config, owner-reported phone test) |
| MFA for AWS admins / root | UNKNOWN; the review contradicts itself |
| Sessions | PKCE, 12-hour refresh tokens in session storage; **idle log-off OPEN** |
| Account recovery | No backup of Cognito; passwords and MFA secrets cannot be restored |
| Break-glass | OPEN |
| Backups | 7-day point-in-time recovery, encrypted snapshots, single-AZ; **restore drill status contradictory** (done 2026-10-03 vs never performed) |
| Retention | Draft; all periods blank; no purge job |
| BAA/HIPAA | AWS BAA owner-reported active; customer BAA, counsel classification, security officer, risk analysis OPEN. Rule: no production PHI until steps recorded |
| Not performed | Penetration test, secret scan of git history, WAF, Object Lock |
| Email | SES sandbox/review; bounce handling built for TEST only |

**Do not claim HIPAA compliance or EVV certification.** Nothing here supports it.

## 4. NFC / service verification (directive section 17)

| Scenario | Handling | Automated test |
|---|---|---|
| Copied tag / replay | Link identifies a label only; punch needs a signed-in, assigned caregiver of the same agency; cross-agency gets "unavailable"; tokens hashed, revocable | `nfc-qr-visit-0124.db.test.ts:156-334`; `home-labels.db.test.ts` |
| Repeated or concurrent taps | Idempotency key and advisory lock; repeat arrival never becomes checkout | `:212-246` |
| Denied/low-accuracy location | Punch saved, exception flagged; off-site checkout routes to client confirmation | `:263,284` |
| Duplicate/overlapping visits | Caregiver chooses; unassigned, cancelled, outside-window refused and logged | `:307-356` |
| Expired authentication | Handled by the sign-in requirement; sign-in resume tested in web (`label-link-flow.test.tsx`) | web test |
| Poor connectivity | Offline queue NOT BUILT | none |
| Missing signatures | Single-use signing sessions; corrections need a different reviewer | `:394-496` |
| Real iPhone/Android | **No result** | none |

NFC alone is not proof of presence; the design relies on authentication plus server validation plus logged exceptions (consistent with directive section 17).
