# Release 2 production release record (2026-12-02)

**Status: DEPLOYED to production and smoke-tested.** Evidence level is stated per line: **OUTPUT** = the operator's pasted CloudShell output, read by Claude; **OWNER-REPORTED** = stated by the owner without itemised output. Nothing here was inferred from local tests.

Release commit (merged `main`): `24d861b87b6a9aa52cac3ceca0b6ff864bd647b2` (PR #125, merged 2026-12-02 10:41 UTC; CI on it: validate, postgres, harness all success). Approval reference: `OWNER-GO-PRD-R2-2026-12-02`. Purge approval reference: `OWNER-GO-PRD-SHIFT-PURGE-2026-12-01`. Operator: the owner, in AWS CloudShell, account 300094796789, us-west-2.

## Sequence and evidence
| # | Step | Result | Evidence |
|---|---|---|---|
| 0 | Pre-flight read | readiness enforcement OFF (0 rows); 1 agency; no duplicate emails; database 20,043,455 bytes; 11 clients, 16 caregiver records, 118 shifts (25 without a caregiver user), 0 service visits | OUTPUT |
| 1 | Manual snapshot | `ogevia-r2-prd-202612021106`, available, encrypted, manual (taken by the `snap` helper just before the purge) | OUTPUT |
| 2 | Test-data purge | see below; committed | OUTPUT (RECORD line) |
| 3 | Pre-flight after the purge | shifts 1, open shifts 0, service visits 0, caregiver records 16, clients 11, enforcement still OFF | OUTPUT |
| 4 | Migrations 0113 to 0133 | all 21 applied one per run, each `APPLIED ... in one transaction` and `VERIFIED`; final ledger **132 rows, newest 0133** | OUTPUT |
| 5 | Handler code (switches OFF) | change set passed the code-only check; deployed hash equals the code accepted on TEST; 276 routes unchanged | OUTPUT |
| 6 | Switches ON (15, one change set) | change set passed the reviewed-shape check; **357 routes**; four Release 2 routes answer 401 without a token | OUTPUT |
| 7 | Web publish | `PRODUCTION WEB PUBLISHED: https://d3l4psdkokkvnb.cloudfront.net serves commit 24d861b8...` | OUTPUT |
| 8 | Smoke test (owner, office staff, caregiver on a phone) | "passed on all" | OWNER-REPORTED |

Quota check for 357 routes: the owner reported a raise to 600 approved; the applied value was not pasted (the change set succeeded, which a quota of 300 would have prevented). Rollback copies of the pre-release API template and web files are in the private assets bucket under `ogevia-production-release/` (work folder `/tmp/prdwork/release`); the rollback commands are in `RELEASE_NIGHT.md` section R.

## Purge: what was deleted and what was deliberately kept
Hard delete of ALL shifts and inactive caregivers was requested. Several tables are append-only (the database refuses deletes and the script never disables a guard), so the purge was **partial by design**:
- **Deleted:** 117 shifts and 3 repeating series (one at a time), with their reservations; 74 held authorization reservations released; 11 current authorizations, 25,500 monthly minutes, 0 held, 0 visits (remaining = authorized).
- **Kept, with the reason:** 1 shift with a reconciliation record (`shift_reconciliations`, never deleted); 1 series with skipped-date records (`shift_series_skipped_dates`); 2 inactive caregivers with CPR/TB extension and background-check history (`caregiver_cpr_tb_extensions`, `caregiver_background_check_events`). Audit events untouched.
- Record line: snapshot `ogevia-r2-prd-202612021106`; `PRD_PURGE.sql` sha256 `46aad007a749b589709df7d057b7601ccacdcaad4193cddda497f9711f5b6b3c`; `PRD_PURGE_REPORT.sql` sha256 `9e963434d71f9662bacc09e6cf87bf7620c6c59a8981db62639b779fbd38dded`. Run with `OGEVIA_PURGE_SCOPE=each OGEVIA_PURGE_SKIP_BLOCKED=1`.

## Production-only differences found on the night (all fixed and tested; none reproducible locally before)
1. **The owner role cannot create temporary objects** in `ogevia_prd`: the first purge died on `permission denied to create temporary tables` before deleting anything. Fix: no temporary objects; tests now run with TEMP revoked.
2. **A defect in my dry-run check:** a failed dry run was reported as "Blockers found: none". Fix: a dry run counts only if psql exits 0, prints no ERROR and reaches its rollback line.
3. **Some tables are owned by the admin login (`ogevia_admin`), not `ogevia_owner`:** `business_document_files`, `business_documents`, `client_qr_cards`, `missing_visit_reason_labels`, `ogevia_meta.schema_migrations` and 17 functions (created by hand during earlier production fixes). The purge role cannot read `missing_visit_reason_labels`; fix: a table is provably empty when its parent has no matching rows (production has no visits).
4. **Migration 0123 failed once** (`must be owner of function action_issue_rows`, rolled back, nothing changed). Fix, owner-run with an explicit decision (`OGEVIA_ALIGN_OWNER=action_issue_rows`): the one function's owner was set to `ogevia_owner` inside the same transaction as 0123. An ownership audit (`PRD_OWNERSHIP_AUDIT.sql`) and a scan of migrations 0124 to 0133 showed no other migration touches an admin-owned object. To reverse: `alter function ogevia.action_issue_rows(uuid,boolean,boolean,boolean,boolean,boolean,integer) owner to ogevia_admin;`.
5. 0115 was applied once by a repeated command; the second run was refused by the order guard (`0115 rows: 1`) and a verify confirmed it.
6. A tool bug and several typing slips (wrong confirmation words in the instructions, a missing `mkdir` for corepack, `snap` not defined, a typo in `PUBLISH-PRODUCTION-WEB`) were all stopped by the scripts' own confirmation guards without any change.

## Tools used that exist only in this PR (they were fetched from branch commits during the release, not from `main`)
`PRD_PURGE.sql`, `PRD_DELETE_SHIFTS.sh`, `PRD_PURGE_REPORT.sql` (fixes 37baf1da, 36537874, e38f4044, 25872980, 75d8fdf3 on the old branch), `PRD_OWNERSHIP_AUDIT.sql` and the widened `PRD_READONLY_SQL.sh` (fad491d1), `PRD_PENDING_LEDGER.sh` with the owner alignment (7d6e151f). Their sha256 values at execution are listed in this record's source conversation and are byte-identical to the files in this PR (verified 2026-12-02).

## Open items after launch
- **Email (Launch 2):** the SES production-access request was **submitted 2026-12-02 and is Under review (up to 96 hours; owner-reported)**. Still needed: a production email function and the bounce and complaint handling (built, deployed and verified on TEST only, see `BOUNCE_HANDLING.md`; not in production). Production email stays OFF until that is deployed and AWS approves. Until then alert emails, emailed signing links, sign-in-change verification emails and the daily coverage digest do not work (staff copy links).
- **HIPAA-eligibility of SES and AWS End User Messaging SMS: CONFIRMED 2026-12-02** (owner-reported, from AWS's HIPAA Eligible Services list: "Amazon SES" and "Amazon Pinpoint and End User Messaging", voice and WhatsApp excluded). DONE. Eligibility does not make the application compliant.
- **Live SMS:** only the mock exists.
- **NFC (R52):** no physical tag tested: PENDING HARDWARE VALIDATION. QR scan opening Ogevia was smoke-tested; an end-to-end clock-in/out and client signature on a phone was not exercised in production.
- **Readiness enforcement** stays off; activating it is an administrator decision.
- **Retention periods** are still the owner's and counsel's to supply.
- The release-night instructions in `RELEASE_NIGHT.md` have the corrections listed at its top.
