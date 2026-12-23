# G5 — Follow-up checklist for when the bilingual reviewer replies

Use after `G5_REVIEWER_COVER_EMAIL.md` is sent and the packet (`G5_Spanish_Review_Packet.docx`) comes back. G5 closes only when every step below is done.

## A. Receive and verify the returned packet (owner or office; 10 minutes)
- [ ] Reviewer's **name, qualification and date** are written on the packet (or in their reply). No qualification stated = not a valid sign-off; ask.
- [ ] **Every row** has OK or CHANGE (about 219 screen rows + 6 email rows). Count blanks; blanks are not approval. Send back only the blank rows.
- [ ] Each CHANGE row has a replacement text. A CHANGE with no replacement is a question: ask the reviewer.
- [ ] Any row where the reviewer says the Spanish **cannot** carry the English meaning (HIGH RISK rows especially) is listed separately: it is a question for counsel (the packet's section 2), not a wording tweak.
- [ ] Reply to the reviewer confirming receipt; pay/confirm terms as agreed.
- [ ] Send me the returned file (or its rows). I do not edit Spanish text on a reviewer's behalf without the returned wording.

## B. What I do on receipt (no owner action)
1. Build a change list: key, old text, new text, risk (HIGH RISK or not), screen where it appears.
2. Check each replacement: placeholders `{n}`, `{name}` etc. unchanged; no names or codes translated; formal "usted"; spelling and accents; length vs the mobile bottom bar and buttons (Spanish clipping is a known P1).
3. Apply to `apps/web/src/i18n/es.ts` (screens) and the Spanish strings in `apps/sv-api/src/notify.ts` (reminder email); English untouched; the en/es parity test must pass.
4. Run the web and API tests, typecheck, lint; regenerate the Word packet so the record matches.
5. Record in `docs/ux/REQUIREMENTS-TRACKER.md`: reviewer, date, number of rows changed, rows escalated, commit id.

## C. Release consequence (decide before step B is applied)
Any text change alters the application files, so **TEST no longer equals the accepted build `e5dba76`** (the G3 check and `release_pins` would fail). Options, one recommended:
| Option | Effect | When it fits |
|---|---|---|
| **1. Ship Spanish changes in a follow-up release (recommended if the reviewer changes only a few low-risk rows).** Pilot starts with the current text; families are English, or Spanish with the accepted draft only if the reviewer found no HIGH RISK problem | No re-test now; release stays PR #155 as accepted | Reviewer returns mostly OK |
| 2. Amend PR #155, redeploy to TEST, re-run the Spanish-affected checks (signing screens, request care, email, language persistence), re-run G3 | New TEST build hash and new pin; adds roughly a day; the owner re-accepts | Reviewer finds a HIGH RISK meaning error or the email must change |
| 3. Pilot English-only: keep the `language` switch OFF in production (the routes and Spanish screens stay unreachable) until the Spanish is fixed | No wording risk; Spanish-first families wait | No reviewer yet, or HIGH RISK issues not yet resolved |
Rule: **a HIGH RISK row the reviewer marks CHANGE is never shipped in its draft form to a family signing in Spanish.** Choose option 2 or 3.
Note: the email wording lives in the API Handler code, so changing it changes the Handler hash that runbook step 3.4 compares (G3 Part A must be re-recorded).

## D. Close G5
- [ ] Packet signed (reviewer, qualification, date) and filed with the release record (outside the repository if it carries the reviewer's personal details).
- [ ] Tracker row updated (section B step 5).
- [ ] Owner picks option 1, 2 or 3 above and records it in the G10 checklist (Spanish for the pilot: ON / OFF).
- [ ] Counsel question (packet section 2) either answered or explicitly deferred by the owner in writing.
