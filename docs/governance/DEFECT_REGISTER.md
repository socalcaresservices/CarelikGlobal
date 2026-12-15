# Defect register

Severity uses directive section 21 priorities. Status words: OPEN, FIX BUILT (not deployed), VERIFIED FIXED (with evidence). "Source" distinguishes code from record.

| ID | Defect | Pri | Evidence | Status |
|---|---|---|---|---|
| DEF-001 | New caregivers can remain at "Invited" with no detection or follow-up; email delivery unverified in PRD | P1 | `routes.ts:481, 1186-1199`; tracker R16; RELEASE_NIGHT_RECORD; `ACCEPTANCE_TEST_0127.md` empty results | OPEN (admin tools built; list and live check missing) |
| DEF-002 | Document readiness read through six endpoints and several SQL functions; screens may disagree; CPR/TB depend on admin selection | P1 | `routes.ts:3397-3460, 4400-4446`; `0107`, `0122` | OPEN (INFERRED disagreement, not reproduced) |
| DEF-003 | Retried care-request submit duplicates staff notifications (`care_notifications` has no unique key) | P1 | `0136_care_alerts_by_role.sql:24-26`; `0011` | OPEN, mechanism VERIFIED in code, frequency UNKNOWN |
| DEF-004 | Dashboard, Reports, Schedule use different hours bases; labels unclear | P1 | `home-page.tsx:91`; `0132:70-99`; `reporting-page.tsx:68-70` | OPEN |
| DEF-005 | NFC link opened Home instead of the visit page; no real-phone result | P1 | `2026-12-05-nfc-link-fix/README.md` | FIX BUILT, not merged to PRD; not phone-verified |
| DEF-006 | Security records contradict each other (restore drill; root MFA); idle log-off, break-glass open | P0/P1 | `PHASE7_SECURITY_REVIEW.md:34,44,61,131,201`; HIPAA checklist | OPEN |
| DEF-007 | Duplicate family care requests for the same time not detected | P2 | `0135`, `0136` (no overlap check) | OPEN |
| DEF-008 | `ACCESS_AND_BILLING_VISIBILITY.md` says "not yet deployed" and leaves scheduler scope undefined; `permissions.ts` comment says compliance-manage is "Administrator only" while code grants it to `organization_owner` | P2 | doc line 40; `permissions.ts` | OPEN |
