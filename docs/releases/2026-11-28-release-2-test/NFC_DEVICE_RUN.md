# NFC sticker device run (R52): TEST, synthetic data, one real phone

Passing rule: **NFC passes only with a real sticker tap** (acceptance rows 4, 21 to 26). Opening the sticker **link** or scanning the **QR** is a separate test (row 27) and never counts as an NFC pass. Result words: PASS / FAIL / NOT RUN, with the phone model and browser.

## A. Prepare (computer, signed in as the TEST Administrator or Manager; about 5 minutes)
1. Pick one synthetic client with an authorization covering today and one synthetic caregiver assigned to that client and service.
2. Client > Service address and home label: add the address (city and ZIP). Operations > Home stickers: register one sticker, then **Assign** it to that address.
3. Program the NFC tag with the sticker's link (any NFC writer app) and keep the printed QR label beside it.
4. Schedule > Add shift for that caregiver and client, starting within the next 60 minutes and ending at least 30 minutes from now.

## B. Device run (phone, signed in as that caregiver; about 10 minutes)
| Step | Do | Pass when | Row |
|---|---|---|---|
| 1 | Tap the tag | Ogevia opens on **that** client's visit (preview only; no time saved). If you were signed out it asks you to sign in and resumes | 4 |
| 2 | Press **Clock in** (the location prompt appears only now) | "Clocked in"; one visit | 4 |
| 3 | Tap the tag again | "You're already clocked in."; still one visit | 24 |
| 4 | Reload the page | the running visit shows; no second visit; it never checks out by itself | 4 |
| 5 | Wait one minute, tap the tag, press **Clock out** | the visit ends; the signing screen opens | 4 |
| 6 | Sign with a finger | "Signed <date>" | 7 |
| 7 | Second visit (repeat A4 and steps 1 to 5): press **The client cannot sign right now**, choose **The client is not available to sign**, confirm | "Clock-out saved. Signature pending." | 26 |
| 8 | Computer, Operations > Visit verification > **Checked out without signature** | the visit is listed with the reason "Client unavailable" | 6 |
| 9 | Wrong tag: tap a sticker that is not assigned to this caregiver's client | "We couldn't verify this visit. If you're scheduled for it, contact your office." and nothing else | 20 |
| 10 | Separate test (not NFC): scan the printed QR with the camera | Ogevia opens; **no clock-in is recorded by the scan** | 27 |

## C. What to send back
One line per step: PASS, FAIL or NOT RUN, the phone and browser, and a screenshot only for steps 1, 6, 8 and any FAIL. I record the results in `docs/releases/2026-11-23-nfc-qr-visits/README.md` and mark each row from your evidence.
