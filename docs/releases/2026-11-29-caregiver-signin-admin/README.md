# Care Team: Admin corrections to contact and sign-in (migration 0127, switch `caregiverSignIn`)

Status: **implemented and tested locally; NOT deployed anywhere.** Production untouched. TEST needs the three owner-run steps in section 6.

## 1. Why the contact email looked like it "reverted"
Found in the code, not guessed: the Care Team profile read the saved contact from the staff roster (`GET /v1/staff`), which needs `staff.read`. A **Manager does not have `staff.read`**,
so after pressing Save the row said "Your role cannot view the saved contact" and the input came back empty. The save itself worked (database test `caregiver-contact-persist`). The profile also
had no way to clear a contact, and the sign-in (invitation) address is a different field that was never editable in the app.
Fix: one profile summary (`GET /v1/caregivers/{id}/signin-summary`) readable by anyone who may manage the Care Team, used for both addresses, reloaded after every change.

## 2. What the Admin can now do (Care Team, caregiver profile, Overview, "Contact and sign-in")
| Situation | Control | What happens |
|---|---|---|
| Contact email | Edit: add, change, **Clear contact email** (confirm) | Saved value comes from the server and survives a reload. The screen says where shift alerts go: the contact email; if cleared, the sign-in address; with neither, "Ogevia cannot email shift alerts" (they still show in the app). Audit never stores an address. |
| Sign-in, none | Send invitation | Existing flow (Readiness tab). |
| Sign-in, **pending** (invited, never signed in) | **Change invitation email** | New sign-in created for the SAME caregiver record; the database relinks it in one transaction and revokes the old sign-in's access to this agency at once; then the old, never-used sign-in is deleted from Cognito. The old invitation link stops working. Assignments, history stay (they hang on the record). |
| | **Resend invitation** | Existing route. |
| | **Cancel invitation** (confirm) | Record unlinked, invitation removed, old sign-in revoked and deleted. The caregiver record stays; can be invited again at any address. |
| Sign-in, **active** | **Change sign-in email** | Nothing changes yet. A one-time link (24 h) is emailed ONLY to the new address. The caregiver opens it, signs in with the CURRENT login and presses Confirm; only then does the login switch (same Cognito identity, same app user, so assignments, visits, documents, history and password stay). Admin can see "waiting for confirmation" and cancel it. |
| | **Remove app access** (reason, confirm) | Blocked in the database at once; Cognito sign-in switched off when it was the person's last active access. Record, assignments, visits, documents, history kept. Refused for yourself and while a visit is in progress. Restore = Accounts page (owner). |

All of it is `caregivers.manage` (Administrator and Manager) in the Admin's own agency only; every change writes an audit event (invitation changed/cancelled, contact cleared, sign-in change requested/cancelled/completed, app access removed). Another agency's id is refused (tested).

## 3. Other profile fields: the action for each (no change needed except contact email)
| Field | Required? | How it is changed today |
|---|---|---|
| First / last name | required | Edit (Name and record). Audited before/after. |
| Preferred name | optional | Edit; saving it empty clears it. Audited. |
| Hire date | needed by readiness | Edit with a reason; not clearable (it drives compliance dates). |
| Hire type, scheduling type | required | Edit. |
| Assigned offices, service counties | optional | Manage; **Remove** per office / county. |
| ZIP / city (matching location) | optional | Edit only. **Clearing a ZIP is not available** (not built; say if wanted). |
| Contact email | optional | Add / edit / **Clear** (new). |
| Work status | required | Deactivate (ends assignments, suspends sign-in; refused during a visit); Approve for work reactivates. |

## 4. Security and cost
* New: one table, twelve `SECURITY DEFINER` functions (pinned `search_path`, no PUBLIC execute, guarded by `caregiver_admin_guard`), nine **JWT-only** routes. **No new public route** (the confirmation link works only while signed in as the person it was issued for; a stranger or another caregiver gets "not valid").
* IAM (owner approval needed): the identity function gains `cognito-idp:AdminDeleteUser` and `AdminUpdateUserAttributes` on the one user pool, **only when `features.caregiverSignIn` is on**. Delete is only sent for a sign-in still in FORCE_CHANGE_PASSWORD (checked first; anything else refused); update only sets a verified email. No password, group or role action. The gate (`diff_gate_rt2.py stage8e`) accepts exactly this one statement and refuses anything wider.
* Cost: none fixed. A few extra Lambda calls and one email per email-change request.
* Contact email is now readable on this screen by Managers as well as Administrators (they could already set it). Say if that should be Administrator-only.

## 4b. Defect found in TEST acceptance (2026-11-29) and its fix (migration 0129)
Caregiver "Socalcare Caregiver" (shown with a green "Signed in" badge) displayed "No sign-in yet" under App sign-in, and Change sign-in email answered "This caregiver has no sign-in to change". Cause (from the code; operator query in RUNBOOK 2f confirms the data): the caregiver IS linked to a live, active sign-in (the summary reports `active` only when the record is linked, the membership is active and the user is active), but has **no `caregiver_invitations` row**. 0127 stored a sign-in's address only in that row and required it, and the invitation flow is the only thing that creates it; a caregiver linked another way (migrated, relinked, created by an operator) has none. Nothing was detached, deleted or lost; this was a gap in my implementation of 0127 that I did not call out.
Fix: **0129** lets `request_signin_email_change` accept a linked, active sign-in with no invitation record (no stored address to compare with; a PENDING invitation is still refused; no invitation row is invented). The screen now says "Address held by the sign-in service" instead of "No sign-in yet". Remove app access already worked for such a caregiver. Alerts for such a caregiver go to the contact email only (there is no stored sign-in address to fall back to).

## 5. Limits stated plainly
* Changing an ACTIVE sign-in email needs the caregiver to still be able to sign in with the current login. If they cannot (lost the password and the old inbox): Remove app access, then send a new invitation. The caregiver record, assignments, visits and documents stay on the same record; the new sign-in gets a new Cognito identity.
* If the new address already belongs to another Cognito sign-in, Cognito refuses and the screen says so; nothing changes.
* An invitation for an account the person already had (existing sign-in) is re-linked, never deleted.
* If the Cognito cleanup after a changed/cancelled invitation fails, the old sign-in already has no access (database revoked); the screen says the cleanup is pending.

## 6. TEST rollout (three owner-run steps; each is a typed-confirmation script that already exists)
See `docs/releases/2026-11-28-release-2-test/RUNBOOK.md` section 2c. Order: database 0127 (`TEST_PENDING_LEDGER.sh probe|apply|verify 0127`), then `OGEVIA_SWITCH=caregiverSignIn ... TEST_R2_N8_SWITCH.sh` (routes + Handler/IdentityHandler code + the one IAM statement), then the web build comes with the same run.

## 7. Evidence (local)
* `infra/aws/db/test/caregiver-signin-admin-0127.db.test.ts`: 12 tests (contact add/edit/clear and alert fallback; invitation change/cancel incl. old sign-in revoked, other-agency/caregiver/role refusals; verified email change single-use, expiry, wrong person, supersede, cancel; remove app access; rollback).
* `apps/sv-api/test/identity.test.ts`: withdraw deletes only a never-used sign-in; change_email maps an address in use.
* `infra/aws/test/caregiver-signin-switch.test.ts`, `diff-gate-stage8e.test.ts`, `test-r2-n8-switch.test.ts` (stage8e happy path), `verify-pending-0124-0125.db.test.ts` (0127 absent/present/rolled back).
* Web: `caregiver-signin-admin.test.tsx` (10), `verify-signin-email-page.test.tsx` (4).
* **Not verified until the owner runs section 6:** real Cognito behaviour (AdminDeleteUser, AdminUpdateUserAttributes with `usernameAttributes: email`), real email delivery of the verification link, the phone flow.
