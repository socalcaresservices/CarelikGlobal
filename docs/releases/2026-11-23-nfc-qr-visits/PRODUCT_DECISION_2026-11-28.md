# Product decision 2026-11-28: NFC is the check-in, QR is login and fallback access

**Status:** decided by the owner 2026-11-28; implemented on branch `claude/nfc-qr-verification-model` (migration **0127**, built on PR #125). Not deployed. Supersedes the earlier "NFC and QR open the same opaque link and behave alike" in `README.md` (rows marked there).

## Rule
| | **NFC** (primary visit verification) | **QR** (login / fallback access) |
|---|---|---|
| Purpose | Operational check-in: physical attendance at the home | Open Ogevia, sign in, reach the visit verification page |
| Requires | An active Ogevia account (sign-in) | An active Ogevia account (sign-in) |
| On tap / scan | Authenticates, validates the caregiver, identifies the client location **from the tag**, **clocks in automatically** when every check passes, records the verification, shows the confirmation | Opens Ogevia and the verification page. **Never clocks in by itself** |
| Clock-in | Automatic (one matching visit) | Only when the person presses **Clock in** on the page; the punch is recorded as a QR punch |
| Clock-out | The tap identifies the running visit and offers **Clock out**: one deliberate button (a second tap or a reload must never end a visit by accident) | Same button |
| Two matching visits | The person chooses; nothing is guessed | Same |
| Label text | "Tap NFC to clock in or out" | "Scan QR to access Ogevia" |

## Why they are different links (the security point)
A QR code can be photographed, emailed, printed or copied; an NFC tag needs the phone at the home. So the two are **different opaque tokens** for the same label: the QR token is unrelated to the NFC token, and the server decides the channel from **which token was presented**, never from anything the caller sends. A photographed QR therefore cannot become an NFC-grade check-in. Residual risk (stated, not hidden): a static NFC tag can be read by a phone held next to it; the assignment, time-window and location checks apply to both channels, and a tag can be replaced or turned off, which revokes both links.

## Validation order on an NFC tap (server side; nothing is saved if any step fails)
1. Active Ogevia account (signed in). 2. Active caregiver of the label's agency (not a former caregiver, disabled/suspended account, family member, office-only role or another agency). 3. Assignment to this client and an assigned visit in the time window (unassigned caregivers see no client information). 4. Readiness, CPR/TB/document compliance and compliance hold, and the authorization, through the existing visit-start gate. 5. The label is active and its address is the current service address. 6. Location: the client location comes from the tag; the phone's position (if allowed) is recorded as within range / outside range / unavailable / low accuracy and never blocks a valid clock-in; it flags it for review.
Recorded on success: caregiver, client, server time, label ID, channel (`nfc` or `qr`), location result, visit.

## When validation fails
* No clock-in is created. * The person sees one fixed message: **"Access denied. You are not authorized to use this visit verification label."** (no client name, code, place or reason that could identify a client). This covers: not an active caregiver of the agency, not assigned, a compliance hold or readiness block (CPR/TB/documents/background/service approval).
* An **audit entry** (`visit_label.denied` / `visit_punch.denied`) and a **visit exception** (`failed_punch`, with the internal reason code) are recorded, once per person, client and reason per hour so reloads cannot flood the log. The office sees the real reason; the caregiver sees the fixed message (the original reason is kept as `detail` for the office).
* Authorization problems and scheduling problems (authorization expired or exhausted, outside the window, called out, address not current) keep their own plain messages: they are not access problems and the caregiver needs the real reason.
* Only a person who is signed in can be recorded: someone with no Ogevia account never gets past the sign-in page and nothing is logged for them.

## Label design (print)
Order, top to bottom: **agency logo** (if the agency has one), **agency name**, **NFC area** (dashed box with the contactless mark and "NFC": the tag sits behind it), **QR code** (QR link only), "Tap NFC to clock in or out", "Scan QR to access Ogevia", "Powered by Ogevia", the sticker ID `OGL-XXXXXXXX`. Three layouts: *Agency logo, name and color* (default), *Discreet (Ogevia only: no agency name or logo, for homes where the name would disclose the relationship)*, *Large, high contrast*. Never a client name, address or token in text. NFC = clock in / out; QR = login / access; the label makes the difference visible.

## Acceptance criteria (TEST, real phones)
1. NFC tap, signed out: asks to sign in, then returns to the page and clocks in **without another button**; saved time and "Verified with the NFC tag" shown; one visit exists.
2. NFC tap again, reload, second phone: no second visit, no checkout; the preview offers only Clock out.
3. QR scan: opens the page after sign-in; shows the visit and "Nothing is saved until you press Clock in"; nothing exists until the button is pressed; the punch shows channel QR.
4. A photo of the QR code (opened later or elsewhere) behaves as QR, never as NFC.
5. Former caregiver, suspended account, caregiver on hold or with a readiness block, family member, unassigned caregiver, another agency's caregiver, an office role: each sees exactly the access-denied message, **no clock-in, no client information**, and exactly one exception and one audit entry per hour; the office sees the true reason.
6. Expired authorization: the real authorization reason is shown (not "Access denied").
7. Turned-off or replaced label: both its NFC and its QR links stop working.
8. Print: three layouts render with logo and agency name where applicable; the QR on the sheet decodes to the **QR** link, not the NFC link; the NFC link is copied only through "Copy link for tag programming".
9. Isolation: another agency cannot read or use any label of this agency.

## Decisions the owner should confirm (defaults chosen so work could proceed)
1. **QR may clock in when the person presses the button** (recorded as a QR punch). If QR must be access-only with no clock-in at all, the page text and the server rule change in one place (`record_punch` wrapper, 0127).
2. **NFC clock-out is one confirming button, not automatic**, to prevent accidental checkout. If a tap must also clock out automatically, that is a rule change with a risk of accidental double-tap checkouts.
3. **Static NFC tags** (clonable by someone with a phone beside the tag) are accepted for the pilot; signed/rolling-code tags (e.g. NTAG 424 DNA) would close the residual and need a different tag supply and API verification.
4. The readiness/compliance refusal is recognised by its canned wording because the existing gate reports a message only; a code-based signal would need a change to the 0124 punch writer (not made here).
