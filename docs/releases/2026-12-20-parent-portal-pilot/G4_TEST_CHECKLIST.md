# G4: remaining TEST checks before the pilot (PREPARED 2026-12-20; AWS TEST only, synthetic data only)

Scope: only what has NOT been reported as passed. Not repeated: invitation, sign-in, signing, notifications, NFC for caregiver and parent. The TEST build under test is `e5dba76` (= PR #155 application code). Known and accepted for the pilot, not failures: Spanish bottom-bar clipping, English server text in the Spanish request-care banner, "Paper form" label for portal signatures. Results are owner-reported; text is enough, no screenshots unless a test fails.

**Setup (once, about 5 minutes).** One extra synthetic person, "Family B", with an inbox you control (a `+alias` of an existing address usually works; tell me if sign-up refuses it). Demo A already has "Demo Mother" (can sign) and the physical sticker `OGL-Q4NQX4UK`.

| # | Test | Do | Expected | Report |
|---|---|---|---|---|
| G4-1 | Hours-only person cannot sign | Office (Demo A, Family access): invite Family B as "Aunt/Other relative", **leave signing OFF**, tick hours only. Family B signs in on the phone, opens Demo A, Visit History, then a visit that Demo Mother has NOT signed | Family B sees the visit and the hours but **no Confirm & Sign**; if they open the visit's sign address by hand it is refused ("not available to sign") and the office still shows the visit unsigned | PASS / FAIL |
| G4-2 | Unauthorised person cannot get in | Office: remove Family B's access (Remove access). Family B reloads the portal and then **taps the sticker** with the phone | Family B cannot open Demo A; the sticker shows the same generic denial for an unauthorised person (no client name, no details); the office history shows the removal | PASS / FAIL |
| G4-3 | Revoked parent is blocked | Office: remove Demo Mother's access. Demo Mother reloads the portal, opens an old Demo A address, then **taps the sticker** | Refused everywhere; no Demo A data; same generic denial | PASS / FAIL |
| G4-4 | Re-grant restores it | Office: invite Demo Mother again as Mother, signing ON | She can sign in and reach Demo A again (a new invitation email arrives) | PASS / FAIL |
| G4-5 | Parent NFC creates no clock-in | Demo Mother taps the sticker, opens Demo A. Office: Visits / Live visits for Demo A | No new visit and no Time In appears from that tap | PASS / FAIL |
| G4-6 | Language remembered across devices | Demo Mother: set **Español** on the phone, sign out. Sign in on a computer | The computer opens in Spanish without choosing it; switching back to English on the computer then shows English on the phone after reload | PASS / FAIL |

Order matters: 1, 2, 3, 4, 5, 6. If G4-3 or G4-4 fails, stop and tell me before continuing (access control is a P0 for the pilot).

**Reply format (one line each):** `G4-1 PASS`, `G4-2 FAIL: what you saw`, and so on. NOT RUN is fine; say why.

**What I record:** each result in the tracker as Product Owner-reported with the date and build `e5dba76`; anything that fails becomes a P0 or P1 finding with the exact repro. G4 closes when G4-1 to G4-6 are PASS. Items outside G4: the 24 h / 48 h reminder run (G6) and the Spanish text review (G5).
