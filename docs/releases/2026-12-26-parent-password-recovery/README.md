# P1: parent password recovery (2026-12-26)

**Status: CLOSED. Production acceptance complete, recorded 2026-12-27 (UTC) from the owner's report.** Production commit `02894157ca469bab01fce6bee975fe8253688c64`.

## Production acceptance (owner-performed, all passed)
1. English sign-in guidance.
2. Spanish sign-in guidance and language switch.
3. Parent password reset and verification code delivery.
4. Parent sign-in with the new password.
5. Access to existing client information.
6. Caregiver password recovery.

## Known limitation
**The root cause of the originally rejected verification code is not confirmed.** The 10-minute handshake fix does not explain a rejected code, and live Cognito settings and logs were not reviewed. Owner decision: no further development unless it recurs. If it does, collect the time, account type and a screenshot, and run `DIAGNOSE_RESET.sh` (read-only) before changing anything.

## Not part of the acceptance set
Staff/Management password reset, a reset carried out in Spanish, phone devices, wrong or expired code messages, and signature history after a reset were not reported as tested. The release is closed without them.

## Release history (in order)
- Demo: published `b650edfc`; bundle read from the assistant's session (75 minutes); 11-minute sign-in test passed (owner-reported).
- Production: published by the owner in CloudShell after snapshot `ogevia-prd-hotfix-202612262250`; bundle on app.ogevia.com read from the assistant's session (stamp `1e23169d`, 75 minutes, production pool). Rolled back afterwards with `rollback-web`.
- Rollback used; previous files also at `s3://cdk-hnb659fds-assets-300094796789-us-west-2/ogevia-production-release/signin-hotfix/web-before.tgz`.
- Demo serves the fix.
- **Republished by the owner** (`1e23169d`, rollback copy under `signin-hotfix2`). Signed-in check later confirmed by the owner.
- PR 179 is merged into `main`, so later releases keep the 75-minute limit.

The parent got in after "Sign in" a second time (owner-reported). Accounts on "Force change password" receive no code from "Forgot password"; the sections below were written before that was seen.

## Fixed (web)
The app's sign-in handshake expired after 10 minutes. Cognito's "Forgot password" runs inside that handshake and its code lasts 1 hour, so a slow reset ended in "This sign-in link has expired". Now 75 minutes (single use, tab-scoped, unchanged). This does **not** explain a rejected code.

## Read from the repository (live values NOT verified)
- Recovery is Cognito managed login (`/oauth2/authorize` then "Forgot password?"). Cognito's default email carries a **code, not a link**; production sets no custom message or SES sender.
- App client `authSessionValidity` = 3 minutes. Hypothesis, unconfirmed: managed login drops the reset page after it.
- TOTP MFA is required. A password reset does not reset the authenticator; a parent who lost it still cannot sign in.
- A user who never completed first sign-in cannot use "Forgot password".
- Reset keeps the Cognito `sub`, which is how the app identifies a person, so client links and signatures are unaffected (code reading).
- Code-error wording belongs to Cognito's pages; the app cannot change it.

## Diagnosis script (read-only, not run; use only on recurrence)
Run `DIAGNOSE_RESET.sh` in CloudShell. It checks both pools, the account state and CloudTrail. Tested only against a mock.

## Follow-up: sign-in page (on demo and production, 2026-12-27 UTC)
- A short English and Spanish hint for people who never finished first sign-in (application commit `18da9099`).
- Fixed: the Español switch on the real sign-in page did nothing, because the signed-out routes had no language provider.
- The Spanish hint quotes "¿Olvidó su contraseña?"; the owner confirmed on demo that the hosted page uses those words.
- Merged in PR 180. Demo: sign-in confirmed by the owner.
- Production: published by the owner (web only) from `02894157` on `claude/hotfix-signin-handshake`, after snapshot `ogevia-prd-hotfix-202612270045`. Read from the assistant's session: app.ogevia.com serves `02894157`, production pool, 75-minute limit, hint shown, Español switches. The owner confirmed sign-in works on production.
- Previous web files: `ogevia-production-release/signin-page/web-before.tgz` in the CDK assets bucket.
- `main` also holds work that was deliberately left off production (Settings hub and layout changes, Records history "By" column with migration 0169).
