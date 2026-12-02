# TEST: what is still unverified, and the exact way to finish it (2026-12-01)

TEST is `https://demo.ogevia.com` (stacks `Ogevia-prod-*`, database `ogevia_sv_test`). Synthetic data only. You do **not** repeat scripts 1 to 6, 8 or the long-shift check (accepted 2026-12-01). The rows below are the ones with **no recorded result**. Row numbers are those of `docs/releases/2026-11-28-release-2-test/RUNBOOK.md` section 3. Return **one line or one screenshot per row**; I record it under the row.

## 0. First: the one code fix to put on TEST (I do the build; you run one paste block)
The production-decision review found that **Remove app access could not be retried after a sign-in service failure** (the retry answered "already removed" and never switched the sign-in off). Fixed in `routes.ts`: the database change and the sign-in switch-off now succeed or fail together (new test fails on the old code, passes on the new). It must be deployed to TEST (code-only stage) and row 38 re-checked. **I will give you that block when the pins are regenerated for the new application commit; do not run an older block.**

## 1. Real-phone session (30 to 40 minutes; one iPhone or Android, the synthetic caregiver sign-in, a printed or on-screen sticker)
| Order | Rows | What you do | Evidence to return |
|---|---|---|---|
| 1 | 27 | Phone camera on the label QR | one line: opens Ogevia, asks to sign in, then Verify Visit, **no clock-in recorded** |
| 2 | 4, 24 | Sign in as the synthetic caregiver on the phone, open My Shifts, tap/scan, **Clock in** | screenshot of the running visit; tap again: "You're already clocked in." |
| 3 | 23, 26 | **Clock out** after the scheduled end; choose Sign later | "Clock-out saved. Signature pending." |
| 4 | 7 | Another visit: **Sign now** with a finger | "Signed <date>" on screen |
| 5 | 6 | Off-site checkout of a home-only visit | appears under Checked out without signature |
| 6 | 21, 22, 25 | Tap early, tap after the shift, clock out with no visit | the three refusal messages |
| 7 | 5, 20, 28 | A revoked sticker, a manager's account, an expired authorization | each refused with a plain reason; attempts under Visit exceptions |
**NFC itself (R52) cannot be tested without a physical NTAG213/215/216 tag; QR is not a substitute.** Until you have a tag, R52 stays PENDING HARDWARE VALIDATION and I will not mark it passed.

## 2. Email workflows (allowed TEST inboxes only: admin.ogevia@gmail.com, footietree@gmail.com, gegemails@yahoo.com)
| Row | Trigger | Confirm |
|---|---|---|
| 8 | Visit signed later, then **Email the link** to an allow-listed address | the email arrives (note the time), generic subject, link only, **open the link on the phone** and sign |
| 9 | Resend | the older link no longer works |
| 10 | Email the link to a non-allow-listed address | "could not be sent"; link and code shown to copy (this is what production staff will see at Launch 1) |
| 34 to 37 | Active caregiver: send verification to a new address | already owner-reported passed; re-verify only row 38 after step 0 |
| 36 | Cover/open-shift alert for that caregiver | the alert goes to the saved contact email; **open its link** and land on the exact shift |
| 42 | Daily coverage report on | one report in the app, one email, CSV opens |
Return: the received-at time and one line for each. If an email does not arrive in 5 minutes, stop and paste the row.

## 3. Office screens with no recorded result
Rows 1 to 3, 11 to 19 (Authorization worklist; address, history, alternate/current/inactive/delete; Home stickers; reports with office filter and exports; second synthetic agency sees nothing), and 39 to 41 (Coverage readiness: listed problem, fix, Check now). One line each.

## 4. Not testable now, and what I need instead
- **Payroll and billing full-period comparison and parallel run:** there is no comparison tool or requirement text in the repository (SC section 5), so there is nothing to run and I will not invent results. To build one I need from you: one **closed pay period** (de-identified: client and caregiver codes, dates, hours) exported from your current system, and what it must match (hours by caregiver? billable hours by client and service?). Then I can run Ogevia's Billing-ready totals against it on TEST data loaded for that period and report every difference.
- **Patriot export, Sandata reconciliation, family access:** not built; see `OWNER_CHECKLIST.md` decision 7.

## 5. Evidence still missing for things already reported passed
No itemised output exists for scripts 1 to 6 and 8 (owner-reported). Shift-length: no audit row for a confirmed long shift and the care-request over-12-hour path were never exercised. If you want these closed with evidence rather than your report, run `TEST_ACCEPTANCE_EVIDENCE.sh shiftlength` after one confirmed long shift and paste it; otherwise they stay recorded as owner-accepted.
