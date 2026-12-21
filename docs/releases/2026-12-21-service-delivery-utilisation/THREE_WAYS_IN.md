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

## Test evidence (local PostgreSQL 16; CI uses 18)
- 29 new DB tests in `three-ways-in-0148.db.test.ts`: all six start/end combinations (NFC→QR, QR→manual, manual→QR, NFC→manual, QR→NFC, manual→NFC) give one visit, one shift link, the right channels; a repeat from another way is refused; the same retry key from another way replays; for each of NFC, QR and manual: unavailable GPS saved with an exception, far-away saved and flagged, unassigned caregiver refused uniformly with no client data, other-agency caregiver refused, no signed-in person refused; previews and scans change nothing; unknown or revoked QR refused; community care (QR→manual, manual→QR, NFC→NFC) with no exception and no home-sticker return; approved community place checked; rollback and re-apply.
- Existing suites updated for the new layering (0146 and the 0124–0133 verification test now roll 0145–0148 back first, newest first). Web: label and QR page tests updated to the approved QR behaviour; 937 web tests and 151 API tests pass; typechecks clean.
- Full DB suite: 1626 passed, 6 failed. Four fail only because their `psql` calls hard-code port 5432 and my local database is on 55432 (VERIFIED from the error text and the test source); the other two were the layering tests fixed above (re-run: pass).

## NOT done (remaining work, honest list)
1. **Manual screen wiring**: the web visit screen still starts and ends through the older `/v1/visits` calls, which record no location. The server path for manual (`/v1/visit-punch` → `record_punch`, tested above) is ready; the screen must call it when the shift is known, behind the same release switch as labels, with the old path kept when the switch is off. Unscheduled manual starts still use the older path.
2. **Printed per-sticker QR**: the label sheet prints the generic sign-in QR (`/l?src=qr`). A per-sticker QR carrying `/l?src=qr#token` is not yet generated.
3. **Real-device test** of NFC, QR and GPS prompts on a phone; session-expiry behaviour is covered only as "no signed-in person, no punch" at the database. Cognito/MFA behaviour was not touched or tested here.
4. Open owner decisions from the assessment (refuse out-of-range punches or keep recording; remove the client QR card after the pilot) are unchanged.
