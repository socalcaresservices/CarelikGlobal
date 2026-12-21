# NFC, QR and manual sign-in: approved requirements and build status

Supersedes the parity proposal in `QR_NFC_PARITY_AND_SECURITY_ASSESSMENT.md` where they differ (QR start/end is KEPT; the legacy client QR is not reduced to preview-only). TEST only. Migration 0148 is not applied anywhere. Nothing merged or deployed.

## Approved requirements (owner, 2026-12-21)
1. **NFC**: tap opens Ogevia, authenticates, opens the assigned visit, start or end. Never mandatory.
2. **QR**: scan opens Ogevia, authenticates, opens the assigned client and service, start or end, at home or at an authorised place outside the home. QR start/end must not be removed.
3. **Manual**: sign in directly, My Schedule / Verify Visit, pick client and service, review the visit, Start Service (actual time and applicable location evidence), End Service, confirmation and signature. Works without scanning or tapping, for home care, community care and approved alternative locations. MFA and authentication unchanged.
4. **Same rules for all three**: authentication, agency and caregiver identity, assignment, authorisation, scheduling eligibility, approved location rules, duplicate-punch protection, time recording, signatures, exceptions, billing safeguards, audit. A scan or tap alone never starts or ends a visit. Manual never bypasses verification.
5. **Community care** is not flagged as an unauthorised location and never needs a return to the home sticker.
6. Test each way alone and every switch between ways; expired sessions, unavailable GPS, unassigned and cross-agency access.

## What 0148 does (database, VERIFIED by tests)
- One workflow: `record_punch` is still the only writer. The way in no longer decides eligibility; the shift, the assignment and the location result do. A home-expected shift can be started manually; a community shift can be started from a sticker or QR.
- The place a visit is judged against comes from the SHIFT's expected start (home or community), not from the way the caregiver came in.
- Authorised community care with no fixed place configured is saved with no location exception. An approved community place is still checked (far away is flagged).
- A printed client QR card is resolved by `record_punch` and `preview_home_label` like a sticker. `client_qr_checkin` keeps start and end but now delegates to `record_punch` (retry key, phone location, early-end confirmation, exceptions, audit). Opening it is read-only.
- A repeat start from the visit screen is now "already clocked in" and no longer a false "another visit is open" exception.
- `visit_punches.channel` (nfc, qr, manual) records what the phone said it used. Evidence only; no permission depends on it. The 10-argument `record_punch` keeps its signature; an 11-argument wrapper adds the channel.
- Rollback restores the 0146 behaviour and refuses while any punch carries a channel.

## API and web (VERIFIED by unit tests, not run on a device)
- `POST /v1/label-punch` and `/v1/visit-punch` pass the channel (`manual` is fixed server-side for the visit screen). `POST /v1/checkin` now needs a retry key for start and end and carries latitude, longitude, accuracy and confirm.
- The QR page sends the phone location and asks before an early end. The sticker page keeps the sticker link when it was opened by QR (`?src=qr#token`) and sends `channel: qr`; a QR with no sticker link still only signs in.

## Added 2026-12-21 (approved to continue implementation)
- **Manual Start/End Service** (`sv-backend-aws.ts`, `service-verification-page.tsx`, migration **0149**): migration 0149 appends `next_scheduled_shift_id` to `list_assigned_visit_clients` (additive; rollback restores the 0104 shape). With the `homeLabels` switch ON and a known shift for the selected service, Start goes to `/v1/visit-punch` (`record_punch`, channel `manual`) with the phone location, the retry key and the shift; End sends a departure for the open visit and asks before an early end. A refused or failed punch is shown to the caregiver; **there is no fallback to `/v1/visits`**. The switch is read from `/v1/verification-settings`: only 403/404 counts as OFF; any other failure is surfaced, never read as OFF. Switch OFF: the old calls are unchanged. **A start with no scheduled shift** (provisional, reason required) still uses `/v1/visits` in both modes: it is a different case, not a fallback, and records no location. The screen's existing active-visit view, client name, service and scheduled window are unchanged.
- **Per-sticker QR**: the printed label's QR now carries that sticker's own link `/l?src=qr#<token>` (same token as the NFC tag; token stays in the fragment). It opens the visit preview after sign-in; Start/End stay separate authenticated actions. Replaced or turned-off stickers fail on the server for NFC and QR alike. The client QR card for outside-home care is unchanged. Wording on the label: "Scan QR to open this visit".
- **Location basis** (edit to 0148, not applied anywhere): each punch response and location exception now carries `locationBasis`: `checked`, `outside_range`, `low_accuracy`, `gps_unavailable`, `location_not_configured` (no home/place, or one with no coordinates: saved, never shown as verified, exception opened) or `flexible_permitted` (a service rule or shift override says community and no fixed place is set: no exception, still not shown as "within range").
- **Test scripts no longer assume port 5432**: `testDbUrl()` in the harness builds child-process URLs from `OGEVIA_TEST_DATABASE_URL` (fixed in the three files that hard-coded it).

## Test evidence (this build)
- **PostgreSQL 18.7** (conda-forge build, throwaway local cluster; CI image is `postgres:18`): full DB suite **160 files, 1645 tests, 0 failed** (with the PostgreSQL 18 client tools first on PATH). Two earlier full runs on this cluster showed failures that were environment, not code: a missing-library permission problem in my install (fixed by installing outside the scratch folder) and, in one run, `prd-deploy-scripts` and `schema` tests that pass alone and in the clean full run (INFERRED cause: roles left over from my aborted earlier runs on the shared cluster). Not tested: the real CI workflow itself (not run here).
- New DB tests: `assigned-next-shift-0149` (3), `three-ways-location-billing-0148` (10: flexible vs missing location, unavailable/low-accuracy/outside GPS, billing hold ON/OFF, sign-now from all three ways, replaced and turned-off stickers by NFC and QR, other-agency refusal, two simultaneous starts and two simultaneous ends give one visit).
- Web: 191 files, 1692 tests pass (new: 9 manual start/end/switch tests, per-sticker QR test); typecheck, lint and build clean. sv-api: 151 tests, typecheck clean.

## Earlier test evidence (local PostgreSQL 16)
- 29 new DB tests in `three-ways-in-0148.db.test.ts`: all six start/end combinations (NFC→QR, QR→manual, manual→QR, NFC→manual, QR→NFC, manual→NFC) give one visit, one shift link, the right channels; a repeat from another way is refused; the same retry key from another way replays; for each of NFC, QR and manual: unavailable GPS saved with an exception, far-away saved and flagged, unassigned caregiver refused uniformly with no client data, other-agency caregiver refused, no signed-in person refused; previews and scans change nothing; unknown or revoked QR refused; community care (QR→manual, manual→QR, NFC→NFC) with no exception and no home-sticker return; approved community place checked; rollback and re-apply.
- Existing suites updated for the new layering (0146 and the 0124–0133 verification test now roll 0145–0148 back first, newest first). Web: label and QR page tests updated to the approved QR behaviour; 937 web tests and 151 API tests pass; typechecks clean.
- Full DB suite: 1626 passed, 6 failed. Four fail only because their `psql` calls hard-code port 5432 and my local database is on 55432 (VERIFIED from the error text and the test source); the other two were the layering tests fixed above (re-run: pass).

## NOT done (remaining work, honest list)
1. **Real-device acceptance** of NFC, QR and GPS prompts on a phone, and the mobile checks (widths, safe areas, slow network). Not run: this environment has no phone. Cognito/MFA behaviour was not touched or tested here.
2. **Expired-session behaviour in the web screen** is covered at the database ("no signed-in person, no punch") and by the API client's existing sign-in handling; it was not exercised end to end in a browser.
3. **Unscheduled manual start** still uses `/v1/visits` (no location evidence). Moving it onto the verified path needs a decision on how a provisional visit is created inside `record_punch`.
4. Nothing here is applied to any database, merged, pushed or deployed. Migrations 0145–0149 need the separate approval package.
5. Open owner decisions from the assessment (refuse out-of-range punches or keep recording; remove the client QR card after the pilot) are unchanged.
