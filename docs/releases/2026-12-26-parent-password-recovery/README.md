# P1: parent password recovery (2026-12-26)

**Status: partial fix implemented and tested locally. Not deployed. The parent's failure is not yet reproduced or explained.**

## Fixed (web)
The app's sign-in handshake expired after 10 minutes. Cognito's "Forgot password" runs inside that handshake and its code lasts 1 hour, so a slow reset ended in "This sign-in link has expired". Now 75 minutes (single use, tab-scoped, unchanged). This does **not** explain a rejected code.

## Read from the repository (live values NOT verified)
- Recovery is Cognito managed login (`/oauth2/authorize` then "Forgot password?"). Cognito's default email carries a **code, not a link**; production sets no custom message or SES sender.
- App client `authSessionValidity` = 3 minutes. Hypothesis, unconfirmed: managed login drops the reset page after it.
- TOTP MFA is required. A password reset does not reset the authenticator; a parent who lost it still cannot sign in.
- A user who never completed first sign-in cannot use "Forgot password".
- Reset keeps the Cognito `sub`, which is how the app identifies a person, so client links and signatures are unaffected (code reading).
- Code-error wording belongs to Cognito's pages; the app cannot change it.

## Next: diagnose (read-only)
Run `DIAGNOSE_RESET.sh` in CloudShell. It checks both pools, the account state and CloudTrail. Tested only against a mock.

## Immediate help for the parent
On the same device: open `https://app.ogevia.com`, Sign in, Forgot password, request **one** new code, use the newest email, enter it straight away, keep the page open. Do not delete or re-invite the account.

## Release (needs owner approval)
Web only: no database, API, IAM or Cognito change; Sandata untouched. TEST web publish, then on `demo.ogevia.com` run a reset that takes over 10 minutes; then the existing production web release with its pin, rollback `rollback-web`.

## Not verified
Live Cognito settings and logs; TEST and production; parent, caregiver and staff resets; Spanish; real phones.
