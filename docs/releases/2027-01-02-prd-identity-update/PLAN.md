# Production: update the account and invitation function (prepared, NOT run)

**Why.** `Ogevia-prd-IdentityAdmin` still runs the 2026-11-01 build (`7c5f8eb6…`, confirmed by rebuilding `130e1a1d`). The API calling it is newer. By reading the old code: changing a sign-in email and withdrawing an unused invitation are refused, and the chosen invitation language and office look are ignored.

**What changes.** One value: that function's code file, to `21c17976…`, the build TEST runs (read from TEST on 2027-01-02). No database, route, website, permission or record change. The permissions the new code needs are already on the live role.

**TEST evidence.** 2027-01-02, Owner on TEST: cancel invitation, then invite again, worked and the new email arrived. Not checked on TEST: changing a sign-in email, Spanish invitations.

**Run (Owner, AWS CloudShell).** `OGEVIA_DEPLOY_APPROVAL=<GO reference> bash UPDATE_IDENTITY.sh update`, then type `UPDATE-PRODUCTION-IDENTITY`. It stops if anything other than this function's code would change.

**Undo.** Same command with `rollback`, phrase `ROLLBACK-PRODUCTION-IDENTITY`.
