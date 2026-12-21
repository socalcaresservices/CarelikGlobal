# QR and NFC parity: design and security assessment

Status: DESIGN AND ASSESSMENT ONLY. TEST scope. No code changed for this step, nothing deployed. Production approval is NOT requested here.
Base: `claude/service-delivery-utilisation` (from `3ed29b87`) plus pending migrations 0124/0126 (home labels). Evidence is from reading the code at that state. Not penetration-tested.

## 1. What exists today (VERIFIED by reading code)

| Piece | Behaviour | Gate |
|---|---|---|
| Home label (0124/0126) | One sticker per client service address. The link is `/l#<256-bit token>`; only the SHA-256 hash is stored. Opening it calls `preview_home_label`, which records nothing. Clock in/out is a separate button calling `record_punch` with a retry key. | `homeLabels` switch, OFF everywhere |
| Location at a punch | Phone location is requested only at the punch. Result is `within_range`, `outside_range`, `low_accuracy` or `unavailable`. **Any result still saves the punch**; anything other than `within_range` opens a `location_issue` exception. An off-site checkout of a home-only visit goes to direct client confirmation. | Billing is held for open exceptions only if the agency turns on `hold_billing_on_open_exceptions` (default off) |
| QR variant of a label | The web page treats `?src=qr` as sign-in only: it drops any token, records nothing, and lands on the home page. | `label-punch-page.tsx` |
| Per-client QR card (0102) | One reusable token per client, not per address. `client_qr_checkin` STARTS a visit from a shift or ENDS an open visit from a scan plus a tap. No location is read or recorded. Token stays valid until revoked or regenerated. | `/v1/checkin` and `/v1/clients/{id}/qr-card` are behind `liveTestRepairs` (TEST) |
| Punch controls | Server decides the action from the preview; an arrival never becomes a checkout; a retry key makes retries replay; a per-caregiver advisory lock serialises punches; one uniform public refusal for unknown, revoked, wrong-agency, unassigned or non-current-address cases (reason kept for the office); the token fragment is moved to session storage and removed from the address bar. | server and web |

## 2. Owner requirements (D2) and where the gaps are

1. Both NFC and QR open the correct client visit after authentication. **Gap:** the label QR opens nothing client-specific (sign-in only). The 0102 client QR opens a client page but starts and ends visits directly.
2. A scan or tap must not itself record clock in or out. **Met by labels (preview, then explicit button). Not met by 0102:** it exposes start and end actions straight from the scan page, with the tap being the only step, and records no location.
3. A copied QR cannot independently establish presence. **Partly met:** the scan alone records nothing and presence rests on server-validated assignment, shift window and the phone location result. **Gap:** a punch from a copied code with a poor or missing location still saves, flagged but billable unless the agency holds billing on exceptions. There is no stronger proof available from a printed code (see threat T1/T2).
4. Reuse existing authentication, assignment, location validation, exceptions, audit. **Yes:** the design below adds no new rule engine.

## 3. Parity design (smallest change)

One token type, two carriers. The sticker's NFC tag and its QR code carry the SAME URL `/l#<token>`.
1. **QR**: stop discarding the token for `src=qr`. After sign-in the page runs the same `preview_home_label`. Optional `src` value (`nfc` | `qr`) goes to the server only as untrusted evidence in the punch record, never as an authorisation input.
2. **Open, never punch**: unchanged. The preview shows the client code only to a caregiver with a real assignment or shift; everyone else gets the uniform refusal.
3. **Punch**: unchanged server path (`record_punch`): assignment, shift or same-day match (migration 0146), single open visit, retry key, location result, exception.
4. **Retire the duplicate path**: `client_qr_checkin` becomes preview-only (state, shifts, no start or end), and the web client uses the label punch path for the action. The per-client card stays only as a printed sign-in aid until the owner decides to remove it. This removes the one path with no location check.
5. **Presence evidence, honestly labelled**: the record shows source, location result, distance and accuracy. The product never says "verified on site" for `unavailable` or `low_accuracy`.
Nothing here changes billing states: Billing Ready is still not billed, and approval stays human.

## 4. Threat assessment

| # | Threat | Today | Residual risk | Action |
|---|---|---|---|---|
| T1 | Photographed or copied QR used remotely by an assigned caregiver | Needs sign-in, assignment, shift window; location evidence recorded and exception raised; saved anyway | A determined assigned caregiver can still save a visit; only the exception and review catch it. **GAP** | Recommend: pilot with billing held on open exceptions and a daily location-issue review. Owner decision whether to refuse `outside_range` for home-only visits (stricter, more office work) |
| T2 | Cloned NFC tag | Same as T1 (a plain URL tag is readable and copyable) | Same. Signed rolling tags (NTAG 424 DNA class) would stop a static copy but need hardware and server verification, new cost | Do not buy until pilot data shows copying. Demand-gated |
| T3 | Link shared by message | Needs the recipient's own sign-in and assignment; fragment never sent to the server in a URL | Low | None |
| T4 | Token leakage through URL, referrer or logs | Fragment removed from address bar; server receives it in a request body, stores a hash only | Low. UNKNOWN: whether any access log records request bodies. Verify before production | Check API and CDN log settings |
| T5 | Replay or double tap | Retry key plus advisory lock; arrival never becomes departure | Low | Existing tests |
| T6 | Unassigned or other-agency caregiver | One uniform refusal, reason kept for the office, no client data | Low | Existing tests |
| T7 | Token guessing | 256-bit random token, hash lookup, uniform refusal | Very low. API stage throttle exists (20 requests per second, burst 50, INFERRED to cover these routes); no per-token lockout | Confirm throttle scope; add per-caller limit only if abuse appears |
| T8 | Legacy per-client QR starts or ends visits with no location | Exists in TEST only (`liveTestRepairs`) | **GAP**, one token per client, reusable, no presence evidence | Section 3 item 4 |
| T9 | GPS spoofing | Client-reported; cannot be proven | Accepted. Evidence is accuracy, distance and pattern review | Review report of repeated `unavailable` or far results per caregiver |
| T10 | Lost sticker or revoked caregiver | Label status active/replaced/disabled; caregiver must be an active caregiver | Low | Existing |
| T11 | Cross-agency access | Agency comes from the label row, caregiver must be active there; tests exist (0124 suite) | Low | Re-run suite for any change |
| T12 | Client data in the preview | Client code only, only to assigned caregivers | Low | None |
| T13 | Sealed token key (`OGEVIA_QR_ENCRYPTION_KEY`) | AES-256-GCM, context-bound; reprint returns the token to an authorised manager | Key handling UNKNOWN beyond the code | Confirm key storage and rotation before production |

## 5. What I would build next (TEST only, needs your go-ahead)
1. QR carrier parity (web change, small) and preview-only `client_qr_checkin` (one migration, 0148).
2. Tests: QR and NFC open the same preview; a scan records nothing; a copied token without assignment is refused uniformly; `client_qr_checkin` can no longer start or end a visit; existing 0124 suite stays green.
3. Optional report: location-issue and `unavailable` counts per caregiver for the review step.

## 6. Decisions for the owner
- Keep recording a poor-location punch (current) or refuse `outside_range` for home-only visits? **Recommendation: keep recording for the pilot, hold billing on open exceptions, review daily, decide with data.**
- Remove the per-client QR card entirely or leave it as a sign-in aid? **Recommendation: preview-only now, remove after the pilot.**

## 7. Before any production request (not met)
Penetration-style test of the preview and punch routes in TEST with synthetic data; log-content check (T4); key-handling check (T13); throttle confirmation (T7); mobile real-device NFC and QR run; owner sign-off on the two decisions above.
