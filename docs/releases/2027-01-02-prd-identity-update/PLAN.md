# Production: update the account and invitation function (run 2027-01-02, PASS)

**Why.** `Ogevia-prd-IdentityAdmin` still runs the 2026-11-01 build (`7c5f8eb6…`, confirmed by rebuilding `130e1a1d`). The API calling it is newer. By reading the old code: changing a sign-in email and withdrawing an unused invitation are refused, and the chosen invitation language and office look are ignored.

**What changes.** One value: that function's code file, to `21c17976…`, the build TEST runs (read from TEST on 2027-01-02). No database, route, website, permission or record change. The permissions the new code needs are already on the live role.

**TEST evidence.** 2027-01-02, Owner on TEST: cancel invitation, then invite again, worked and the new email arrived. Not checked on TEST: changing a sign-in email, Spanish invitations.

**Run (Owner, AWS CloudShell).** `OGEVIA_DEPLOY_APPROVAL=<GO reference> bash UPDATE_IDENTITY.sh update`, then type `UPDATE-PRODUCTION-IDENTITY`. It stops if anything other than this function's code would change.

**Undo.** Same command with `rollback`, phrase `ROLLBACK-PRODUCTION-IDENTITY`.

**Result (Owner ran it; output pasted to the session).** Approval `OWNER-GO-PRD-IDENTITY-2027-01`. `RESULT: PASS (update)` at 2027-01-02T05:57:18Z from commit `77a61159`: `Ogevia-prd-IdentityAdmin` runs code sha `aE9c60XELbKW0+g+edf62uU/0hTATmZHNSPg7nB5oUQ=` (the same as TEST); the main function is unchanged. Not yet exercised by a sign-in action on Production.
