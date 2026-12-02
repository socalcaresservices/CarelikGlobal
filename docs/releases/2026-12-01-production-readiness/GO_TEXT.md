# The GO text (copy it back to me when you are ready; fill in the two `<...>`)

> **GO production** for commit `<FULL 40-CHARACTER SHA OF THE MERGED COMMIT, given by me after the merge and its CI check>`, approval reference `OWNER-GO-PRD-R2-2026-12-02`.
>
> **Included:**
> 1. Database migrations **0113 to 0133** (21), applied one at a time in numeric order, with a manual snapshot `<SNAPSHOT ID>` taken first.
> 2. The test-data purge (all shifts and inactive caregivers) under `OWNER-GO-PRD-SHIFT-PURGE-2026-12-01`, run before the migrations.
> 3. New API Handler code (code-only change set), then **these 15 switches ON in one change set**: notifications, openShiftSms (mock sender only), serviceLocation, readinessOverrides, homeLabels (NFC/QR sticker visits), authorizationWorklist, signatureEmail, serviceAddresses, caregiverSignIn, coverageReadiness, seriesDecisions, bulkImport, importRollback, staffDuplicates, operationsReadiness. That adds 81 routes, one 5-minute scheduled run, and **one new Cognito permission** (AdminDeleteUser and AdminUpdateUserAttributes on the production user pool), which I approve.
> 4. The production web publish.
>
> **Not included (stay off or later):** invitationBranding; sending any email (SES stays in the sandbox) and so the emailed signing link, alert emails, sign-in-change verification emails and the daily coverage digest; live SMS (mock only); activating readiness enforcement; Sandata, Patriot, payroll/billing comparison, family access and second-agency onboarding; the real NFC tag test (R52 stays pending hardware validation).
>
> I accept the first-launch limits in `OWNER_CHECKLIST.md` section C and the rollback limits in `RELEASE_NIGHT.md` section R. Execute in the order of `RELEASE_NIGHT.md`; stop and report on any difference.

What I do with it: I check the SHA matches the merged commit I gave you and the CI I verified, then I guide you step by step from `RELEASE_NIGHT.md`. I will not treat any other message as a GO.
