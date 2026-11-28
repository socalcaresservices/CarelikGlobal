# Before any agency is created in PRODUCTION: requirements and recommendations

**Status: recommendations only. Nothing here is built or approved. `17_onboard_agency.sql` refuses `ogevia_prd` until the owner reopens that decision.**
Evidence: the AWS database and API as of commit `4f4488c` plus the new onboarding procedure; the old Supabase build's platform screens are history, not the target.

## 1. Platform-owner roles and permissions
Today: **none exist in AWS.** `organization_memberships.role` forbids `platform_owner` (`check (role <> 'platform_owner')`), the AWS web build has no platform pages, and no API route creates an agency.
Recommended model (smallest that is safe):
- **A separate identity class, not an agency role.** A `platform_operators` table (person id, status, added-by, added-at) checked server-side inside `SECURITY DEFINER` functions. A platform operator has **no membership** in any agency and therefore sees **no agency records** by default.
- **Permissions (all server-enforced, none client-trusted):** `platform.agency.create`, `platform.agency.suspend` / `reactivate` (never delete), `platform.agency.owner.invite`, `platform.audit.read` (platform-level audit metadata only), `platform.support.request` (see section 2). No permission reads clients, caregivers, visits, authorizations or billing.
- **Who:** the owner plus **one named backup**. Separate Cognito sign-ins from any agency sign-in (an agency owner who is also a platform operator uses two identities), MFA on, no shared accounts.
- **Creation path:** one server function `ogevia_api.platform_create_agency(slug, name, timezone, owner_email, idempotency_key, approval_ref)` that wraps exactly the logic of `17_onboard_agency.sql` (single implementation: the script's checks move into the function and the script becomes a thin caller or is retired). The owner invitation goes through the existing identity function; the owner's sign-in id is bound in the same transaction.
- **Until then:** agency creation stays an operator procedure with an owner approval reference and the typed-phrase window, as for Test.

## 2. Support access (platform staff looking at an agency's data)
Default: **none.** A platform operator cannot read agency records. If support access is ever needed:
- **Requested** with a reason and ticket reference; **granted by the agency's own owner** (or, in a documented emergency, by the platform owner plus a second approver, with immediate notice to the agency).
- **Time-boxed** (default 4 hours, maximum 24), **read-only**, **minimum fields** (no date of birth, diagnosis, UCI, Medicaid/member or payer identifiers, no signatures), auto-expiring, revocable by the agency at any moment.
- **Write access** only with a second approver and a separate grant; **never** billing approval, submission, authorization changes or deletion.
- **Every use is audited and visible to the agency:** grant, each session start/end, categories of data read, revoke, expiry.
- The old build's `support_access` design (migration `20260807000000`) is a starting point; it must be re-reviewed, not copied.

## 3. Audit events (append-only; no email, no sign-in id, no PHI in the payload)
Already written by `17_onboard_agency.sql`: `agency.created` (slug, name, time zone, approval reference, source) and `agency.owner_assigned` (person id, role, approval reference).
To add before production:
- `agency.owner_invited` (the invitation currently has **no database audit**: it is a Cognito action in the identity function; log person id and approval reference, never the email),
- `agency.suspended` / `agency.reactivated` (reason, approver),
- `membership.role_changed` / `membership.disabled` / `membership.enabled` (already partly covered by account-management audit; confirm each),
- `platform_operator.added` / `removed`,
- `support.access_requested` / `granted` / `used` / `revoked` / `expired`,
- `agency.slug_change_refused` (slugs are immutable; log attempts).
Each event: actor (person id), approval reference, before/after where meaningful, request id, immutable (no update/delete path), retained per the agency-data retention policy (decision needed).

## 4. Agency slug uniqueness and collision handling
Verified: `organizations.slug` is `unique` with check `^[a-z0-9][a-z0-9-]{1,62}$` (lowercase only, so case-insensitive uniqueness holds). The new procedure is stricter: 3-40 characters, no `--`, reserved names refused (`app admin platform www api demo ogevia carelik support status login auth static assets test prod prd staging socal-care-services`).
Recommended rules for production:
- **Immutable after creation** (it appears in links and audit history). Renaming means a new agency, never an update.
- **Reserved list in one place** shared by the database function and the web tenant resolver (`RESERVED_SUBDOMAINS` in `apps/web/src/lib/tenant-resolver.ts` currently lists only `app platform www admin api`).
- **Collision:** refuse with "slug already taken; choose another", never merge or overwrite. **Idempotent retry:** the same slug, name, time zone and owner is a no-op (implemented), anything else is refused (implemented).
- **Race:** two simultaneous creators of one slug: the unique index makes one fail (SQLSTATE 23505); map it to the friendly message. Covered by the transaction in the script; add a concurrency test when this becomes an API.
- **Never reuse** a slug of a suspended or retired agency (keep the row).
- No personal names or identifiers in slugs; ASCII only.

## 5. Other items to settle before production
- **Default checklist:** accept (or change) the five default caregiver onboarding rows (`ensure_onboarding_defaults`, created by the `organizations` trigger).
- **One sign-in pool, many agencies:** one email = one Cognito user = one person. A person who works for two agencies needs two memberships on the same person (supported by the schema and the agency switcher). An agency owner must never be the same person as another agency's owner unless the owner explicitly intends it; the procedure refuses to reuse an identity that already belongs to any agency.
- **Isolation coverage:** the regression suite sweeps the 44 one-argument read functions in both directions and the application role's lack of table access. The remaining API functions (writes and multi-argument reads) rely on the existing per-feature tests; add a systematic sweep (all functions, with real arguments) before production.
- **Offboarding:** there is no delete path (94 foreign keys). Define suspend, export and retention rules first.
- **Billing/plan tie-in and limits:** not designed in the AWS build; decide before any paying agency.
- **Support runbook and rollback:** creation is not reversible by delete. Rollback is `status = suspended` plus access removal, owner-approved.
- **The old `admin.ogevia.com` host:** confirm whether it exists and what it serves; it must not point at the AWS database.
