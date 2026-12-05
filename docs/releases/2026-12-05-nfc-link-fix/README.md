# NFC sticker link opens Home (2026-12-05)

**Report (owner):** the NFC tag holds a unique Ogevia link (`https://app.ogevia.com/l#<64 hex>`, sticker id OGL-ES8HW3N3); tapping it opens the app Home screen, not the sticker's client. **Status: FIX PREPARED, NOT DEPLOYED, NOT MERGED.** Web only: no database, API, AWS or switch change. The real token is not stored in this repository.

## 1. How Ogevia reads the sticker token (VERIFIED from code)

1. Address `/l#<token>`: the token is in the URL **fragment**, so it is never sent to the web host or logged there (`label-punch-page.tsx`, `LabelPunchGate`).
2. The gate (runs before sign-in is required) keeps the token in this tab's **session storage** for 10 minutes and removes it from the address bar. Signed out, the person goes to sign-in with return address `/l`; after sign-in the same tab opens `/l` and reads the stored token.
3. The page POSTs `{token}` to `/v1/label-punch/preview` (no write). The server hashes the token and finds the sticker; the client and service location come **from the sticker**, never from the caller. It answers:
   - not an active caregiver of that agency, unknown or turned-off sticker: `unavailable` (one public message, the real reason is logged for the office);
   - signed-in caregiver of the agency but not assigned or scheduled for that client: no client code, no start button;
   - assigned and scheduled inside the arrival window: client code and city, and a **Clock in** button.
4. Pressing the button POSTs `{token, intent, optional shiftId/confirm/phone location}` to `/v1/label-punch` with a retry key. The agency is taken from the sticker. The same server checks run again (`record_punch`). Nothing about the client, place or agency is accepted from the browser.

## 2. Why the tap opened Home (VERIFIED for the mechanism, UNKNOWN for this tag)

Any address whose path is not exactly `/l` is not the sticker page. It falls to the catch-all route `<Route path="*" element={<Navigate to="/" replace />} />` in `aws-root.tsx`, which is the Home screen, with the token dropped. Two shapes that tag-writing apps commonly produce hit this:

| Stored address | Before the fix | After the fix |
|---|---|---|
| `https://app.ogevia.com/l#<token>` | sticker page | sticker page (unchanged) |
| `https://app.ogevia.com/l%23<token>` ("#" encoded) | **Home** | sticker page |
| `https://app.ogevia.com/l/#<token>` (trailing slash) | **Home or refusal** | sticker page |

Shown by test: with the fix disabled, the `%23` and trailing-slash tests fail (no sticker page, 15 s timeout); with it, they pass. **What is NOT known:** which address your tag really stores. The link you pasted is the correct shape and, in the tests, opens the sticker page. If your tag stores exactly that and still opens Home, the cause is outside this code: see section 5.

## 3. What changed

- `apps/web/src/aws/label-punch-page.tsx`: `normalizeLabelAddress()`; accepts ONLY `/l%23<64 hex>` (optional trailing slash) and `/l/`. A path-carried token goes into the same session storage as the fragment form (same 10 minute expiry) and the address becomes `/l`. Anything else is left alone (tested: extra characters, short token, `/l/<token>`, another path).
- `apps/web/src/aws/aws-root.tsx`: `AwsApp` calls it once before the router reads the address.
- Not changed: sign-in, return path, preview and punch calls, labels, server code. The button stays "Clock in" (approved design in `docs/releases/2026-11-23-nfc-qr-visits/OWNER_BRIEF.md`); renaming it "Start visit" is a one-line change if you prefer.

## 4. Evidence (local, synthetic data)

- New `apps/web/src/aws/label-link-flow.test.tsx` (9 tests): signed in (token sent once, removed from the address bar, nothing punched); signed out (no sticker request while signed out, link kept in this tab, return address `/l`, after sign-in the SAME token is previewed); a link older than 10 minutes is dropped; caregiver the server refuses (one public message, no client, no button, no punch); caregiver not scheduled for this client (no client code, no start button); a refusal at the button (same words, nothing shown as saved, request holds only `token` and intent, never client, location, agency or caregiver ids); the two address shapes; shapes that are not rescued.
- Server authorization (unchanged, re-run): `apps/sv-api/test/home-labels.db.test.ts` 4/4 on local PostgreSQL 16, including another agency's caregiver receiving `unavailable` and a preview writing nothing.
- Web: 190 files, 1,662 tests pass; typecheck clean.
- NOT run: a real phone or tag, CI on PostgreSQL 18 (read it on the PR), anything on production.

## 5. If the tag already stores the exact `/l#<token>` link and still opens Home

Check, in this order (all on the phone, none needs a change from me):
1. **Read the tag** with an NFC reader app (for example NFC Tools, Read tab): the record must be type **URL/URI**, not Text, and show `https://app.ogevia.com/l#…`. Send me what it shows with the token hidden.
2. **Installed Ogevia web app:** if Ogevia was added to the home screen, some phones open links in that app at its start page. Tap again after removing the home-screen app, or open the link in the browser.
3. **Signed out:** the first screen is the sign-in page, not the visit. Press Sign in; you should return to the sticker page, not Home. If you return to Home, tell me the phone, the browser and whether sign-in opened in another app.

## 6. Release (when you want it)

Web-only publish, same tool as `docs/releases/2026-12-05-staff-ui-release/README.md` section 6, with a NEW approval reference of your choosing (suggested `OWNER-GO-PRD-NFC-LINK-2026-12-05`) and a fresh manual snapshot. Rollback: `rollback-web`.
