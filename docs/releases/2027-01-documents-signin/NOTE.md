# Caregiver documents in one place, and the "sign-in link has expired" dead end

Owner report, 2027-01-01 (screenshots): documents approved but the caregiver still blocked; documents checked and uploaded in several places; sign-in ending on "This sign-in link has expired".

## Changed (web only; no database, API or infrastructure change)

- Caregiver profile, Documents tab: upload, replace, approve and reject in place. A CPR/TB record that was never requested is created at Save. The server's blocking reasons show at the top.
- Readiness tab and Caregiver holds links for CPR/TB now open that tab.
- After an upload or review, the Caregivers list refreshes too (it could keep an old "On hold" for a while).
- Sign-in: when the pending request is missing or expired, the app starts sign-in again once instead of showing an error.

## Not established

- Why a specific caregiver is still on hold on Production. Approving a document re-evaluates the hold (0055 trigger), so something else is listed under "Why" on Caregiver holds. No Production data was read.
- The exact cause of the reported sign-in failure. Likely a sign-in page left open past 75 minutes, or opened in another tab.

## Status

Implemented and tested locally. Not deployed.
