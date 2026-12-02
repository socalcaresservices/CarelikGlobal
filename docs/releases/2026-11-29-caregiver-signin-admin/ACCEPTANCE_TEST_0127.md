# TEST acceptance: caregiver contact and sign-in (0127 + `caregiverSignIn`), commit 24abe5f4

Deployment record (operator output, 2026-11-29): snapshot `ogevia-0127-pre-202611290306`; migration 0127 applied and verified (ledger 126 rows, last 0127; 50 checks, 0 failing); `caregiverSignIn` switch deployed: 343 routes live, web serves `24abe5f45d7614aac8949983da16d426589eed02`; rollback capture `/tmp/r2work/rt2n8-20261129T032422Z` (CloudShell, may be cleared). A first attempt was stopped by the gate before any change because the extra-recipient address was a typed placeholder.

Stage 8f deployed (operator output, 2026-11-29): `emailRecipient` adds gegemails@yahoo.com (verified in SES) as a third approved recipient; 343 routes unchanged; web serves `09a56fa78d6fbeec61b85829acdb38c33020fabf` (application files identical to 24abe5f4); rollback capture `/tmp/r2work/rt2n8-20261129T114221Z`.

Email constraint found (resolved by stage 8f, RUNBOOK 2d: gegemails@yahoo.com added as a third approved recipient): the TEST email function (alerts, verification link) sends only to `admin.ogevia@gmail.com` and `footietree@gmail.com`. Invitations to caregiver B go through Cognito and are not limited by this list. Inboxes below must respect it.

Status: **ACCEPTANCE NOT RUN.** Every Result and Screenshot cell is empty until the operator runs the step on a real phone/browser and pastes it back. Nothing is marked PASS without that evidence. Synthetic caregivers only. Production is not recommended until every row below is PASS.

Order that respects the one-email-one-person rule: scenario 1 on caregiver A (contact = gegemails@yahoo.com, sign-in stays footietree@gmail.com; clear it afterwards) -> scenarios 2 and 4 (plus addresses via Cognito) -> scenario 3 on a different active caregiver E (sign-in plus address -> gegemails@yahoo.com). admin.ogevia@gmail.com is the Administrator login only and is not used by any caregiver. Row 3.8 can then show only that the saved contact is unchanged, not separate routing (no fourth free allowed address).

Setup (once): caregiver A = "temecula footietree" (active, has signed in); caregiver B = "wrong email" (invited, never signed in). Three inboxes you can read: CONTACT-1, CONTACT-2, NEW-LOGIN. All three must be allowed recipients on the TEST email function.

## 1. Contact email persistence and alert delivery
| # | Step | Pass criterion | Result | Screenshot |
|---|---|---|---|---|
| 1.1 | Signed in as a **Manager**: caregiver A > Overview > Contact email > Edit > enter CONTACT-1 > Save change | message "Contact email changed."; row shows CONTACT-1 | | |
| 1.2 | Hard reload (Ctrl+Shift+R / reopen the tab) | still CONTACT-1 | | |
| 1.3 | Change to CONTACT-2, reload | CONTACT-2 | | |
| 1.4 | Text under the field | "Shift alerts and cancellations are emailed to CONTACT-2." | | |
| 1.5 | Send an open-shift/cover alert that includes caregiver A | the email arrives in CONTACT-2, not in A's sign-in inbox | | |
| 1.6 | Clear contact email (confirm) | row "Not recorded"; text says alerts go to the sign-in address; reload keeps it cleared | | |
| 1.7 | Add CONTACT-2 again | persists after reload | | |

## 2. Pending invitation replacement
| # | Step | Pass criterion | Result | Screenshot |
|---|---|---|---|---|
| 2.1 | Caregiver B > Manage app sign-in: shows "Invited at <old address>. They have not signed in yet." | as stated | | |
| 2.2 | Change invitation email to NEW-LOGIN | "New invitation sent. The old invitation no longer works."; profile shows NEW-LOGIN | | |
| 2.3 | New invitation email arrives at NEW-LOGIN | arrives | | |
| 2.4 | Try to sign in with the OLD address and its old temporary password | refused | | |
| 2.5 | Sign in with NEW-LOGIN and the new temporary password; set a password | works; B sees B's own shifts/assignments; same caregiver record in Care Team | | |
| 2.6 | (separate synthetic caregiver) invite, then Cancel invitation (confirm) | old link refused; record stays; can be invited again | | |

## 3. Active sign-in email change and verification
| # | Step | Pass criterion | Result | Screenshot |
|---|---|---|---|---|
| 3.1 | Caregiver A > Manage > New sign-in email = NEW-LOGIN2 > Send verification | message names the address; "Waiting for the caregiver to confirm ..." shown; A can still sign in with the OLD email | | |
| 3.2 | Verification email arrives ONLY at NEW-LOGIN2 (nothing to the old address or the Admin) | as stated | | |
| 3.3 | Open the link on a phone, signed out | asked to sign in with the CURRENT email; then page "<agency> is changing your sign-in email to ..." | | |
| 3.4 | Press Confirm new email | "Done. From now on sign in with ..." | | |
| 3.5 | Sign in with NEW-LOGIN2 and the same password | works; shifts, assignments, visits and documents unchanged | | |
| 3.6 | Sign in with the OLD email | refused | | |
| 3.7 | Open the same link again; and open it signed in as a different caregiver | "not valid ... expired or already used"; nothing changes | | |
| 3.8 | Shift alert for A | still goes to the saved CONTACT email, not NEW-LOGIN2 | | |
| 3.9 | Profile shows the new sign-in address | as stated | | |

## 4. Remove app access
| # | Step | Pass criterion | Result | Screenshot |
|---|---|---|---|---|
| 4.1 | Synthetic caregiver C (active): Manage > Remove app access, reason empty | confirm button disabled | | |
| 4.2 | Enter reason, confirm | "App access removed."; state "App access removed" | | |
| 4.3 | C tries to sign in | refused | | |
| 4.4 | Care Team still shows C with assignments, visits, documents; audit shows the reason | as stated | | |
| 4.5 | As a **Manager**, a caregiver with a visit in progress | removal refused with the reason | | |

## Decision
Production recommendation: **none** until all rows above are PASS and the owner signs off.
