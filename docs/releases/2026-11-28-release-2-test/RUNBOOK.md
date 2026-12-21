# Release 2 in TEST: operator runbook (migrations 0124 + 0125, three switches)

Branch `claude/amazing-clarke-8b309z` (PR #125), which contains PR #124. **Nothing here has been run.** TEST only: database `ogevia_sv_test`, stacks `Ogevia-prod-*`, account 300094796789, us-west-2. Production is not touched. Synthetic data only.

## What is added
| Item | Needs | Switch (TEST config) | New routes |
|---|---|---|---|
| 0124 NFC/QR visit verification | 0110, 0111 in the ledger | `homeLabels` | 29 |
| 0125 Authorization Worklist | 0110, 0111 in the ledger | `authorizationWorklist` | 1 |
| Signing-link email | the email function from stages 4-6 (`notifications` + `notificationEmail`) | `signatureEmail` | 1 |
| Stroke-based secure-link signing, exports, office filters | nothing (code only) | none | 0 |
Total with all three switches on: **+31 routes**. With all three OFF the API has no new routes (only a new code bundle).

## 0. Before anything
1. TEST must already hold stages 1-7 (migrations 0113-0123; email function live). Check: `TEST_DB_SESSION.sh bash TEST_PENDING_LEDGER.sh probe 0124` prints `prerequisites missing: none`. If a stage is missing, finish it first with its own script (`docs/release-train-2/deployment-plan.md`).
2. `git checkout <release commit>` on a clean checkout. The stage scripts require the application files to equal an "audited commit": set `OGEVIA_APP_BASE=<this release commit>` (the pins were re-pinned to it) or they will refuse.
3. Owner TEST authorization reference in `OGEVIA_DEPLOY_APPROVAL` (6-64 chars).

## 1. Database (reversible, one migration per run, ledger row in the same transaction)
```bash
export PGDATABASE=ogevia_sv_test OGEVIA_DEPLOY_APPROVAL=<ref> OGEVIA_TEST_SNAPSHOT=<fresh available snapshot id of ogevia-postgres, under 24 h>
TC=docs/releases/2026-11-20-test-plan/toolchain
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh probe  0124
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh apply  0124
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh verify 0124
# same three commands for 0125, then for 0126 (service address history; needs 0124)
```
`probe` refuses if a prerequisite is missing or the migration is already recorded; `verify` checks the ledger checksum plus 13 tables and 34 functions for 0124 (definer, pinned search_path, no PUBLIC execute, app role may execute) and the one 0125 function. The verification file itself is tested locally (`verify-pending-0124-0125.db.test.ts`).
Both migrations are additive; 0124's rollback drops its 13 tables **with their rows** (the snapshot is the restore point), 0125's drops one function, 0126's drops its history table and the inactive columns (the addresses stay; the three 0124 functions it replaces are restored exactly).

## 2. Code and switches (API + web): `TEST_R2_N8_SWITCH.sh`, one switch per run
The script follows the stage-7 pattern (guards, read-only capture of the live TEST state, both assemblies gated by `diff_gate_rt2.py` BEFORE anything changes, typed confirmation, `cdk deploy` of the one API stack, post-deploy checks, web publish and check). It **does not touch the database** (it only re-verifies 0123 and the migration the switch needs). Tested with stand-in tools (`test-r2-n8-switch.test.ts`: refusals, gate violation, happy path for each switch, rollbacks); **not yet run against real AWS**.
```bash
cd /tmp/ogevia && git pull --ff-only          # or re-clone; use the release commit printed in the PR
export REPO=/tmp/ogevia OGEVIA_RELEASE_COMMIT=$(git rev-parse HEAD) OGEVIA_APP_BASE=$(git rev-parse HEAD)
export WORK=/tmp/r2work && mkdir -p $WORK
export OGEVIA_DEPLOY_APPROVAL=<your reference> OGEVIA_EXTRA_RECIPIENT=<the caregiver test email address already allowed on the TEST email function>
TC=docs/releases/2026-11-20-test-plan/toolchain
# run 1
OGEVIA_SWITCH=homeLabels bash $TC/TEST_R2_N8_SWITCH.sh
# run 2 (after run 1 is accepted)
OGEVIA_SWITCH=authorizationWorklist OGEVIA_SWITCHES_ON=homeLabels bash $TC/TEST_R2_N8_SWITCH.sh
# run 3
OGEVIA_SWITCH=signatureEmail OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist bash $TC/TEST_R2_N8_SWITCH.sh
```
Expected route additions: 29, 1, 1 (all JWT). The script stops at the first failure and says why. Rollback for a run: `OGEVIA_SWITCH=<same> bash $TC/TEST_R2_N8_SWITCH.sh rollback-web`, then `rollback-routes`, then `rollback-api` (each asks you to type a confirmation).

## 2b. Step 4: service address history (migration 0126, switch `serviceAddresses`, 4 routes) and the Home stickers screens
Do the database step first (section 1, for 0126; take a fresh snapshot), then:
```bash
OGEVIA_SWITCH=serviceAddresses OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail bash $TC/TEST_R2_N8_SWITCH.sh
```
Confirmation text: `DEPLOY-TEST-serviceAddresses`. Expected: 4 routes added (all JWT), 334 live after. This run also publishes the web build, which carries the **Home stickers** menu entry and page, the validated "Sticker ID or sticker link" field, and the address controls. **Rules built in:** one current home address per client (database-enforced); a second address is added as an *alternate* and can carry its own sticker; making an address current is one step and the previous one becomes an alternate; *historical* turns that address's sticker off; a wrong address can be deleted only if it never had a sticker (its text is scrubbed from the history); at the sticker of a non-current address an **arrival** is refused ("not the current service address") and appears in Visit exceptions, a **departure** is never blocked. Only home addresses are limited to one current; community places are not.

## 2c. Step 5: Admin contact and sign-in corrections (migration 0127, switch `caregiverSignIn`, 9 routes, one IAM statement)
Details and limits: `docs/releases/2026-11-29-caregiver-signin-admin/README.md`. **Owner approval needed for the IAM statement** (identity function: `AdminDeleteUser` + `AdminUpdateUserAttributes` on the one pool; only with this switch on). Database first (fresh snapshot), then the switch:
```bash
export PGDATABASE=ogevia_sv_test OGEVIA_DEPLOY_APPROVAL=<ref> OGEVIA_TEST_SNAPSHOT=<fresh available snapshot id, under 24 h>
TC=docs/releases/2026-11-20-test-plan/toolchain
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh probe  0127
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh apply  0127
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh verify 0127
OGEVIA_SWITCH=caregiverSignIn OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses bash $TC/TEST_R2_N8_SWITCH.sh
```
Confirmation text: `DEPLOY-TEST-caregiverSignIn`. Expected: 9 routes added (all JWT), 343 live after; the gate (`stage8e`) accepts only those routes, the new Handler/IdentityHandler code and the one identity-policy statement. Rollback: switch off and redeploy (routes and the IAM statement go), then `rollback 0127`.

## 2d. Step 6: one more approved recipient for the TEST email function (`OGEVIA_SWITCH=emailRecipient`, stage 8f)
Needed so the sign-in verification link can be sent to a free address (acceptance 3). Nothing else changes: no route, no code, no database. The email function's allow-list gains ONE address at the end and its single `ses:SendEmail` statement gains that address's SES identity (IAM change, TEST only, owner approval). The new address must already be a VERIFIED SES identity (the SES account is in the sandbox; the script refuses otherwise) and must not be a sign-in of anyone.
```bash
export OGEVIA_EXTRA_RECIPIENT=footietree@gmail.com        # the extras the live function ALREADY allows, comma separated
export OGEVIA_NEW_RECIPIENT=gegemails@yahoo.com           # the ONE address being added
OGEVIA_SWITCH=emailRecipient OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn bash $TC/TEST_R2_N8_SWITCH.sh
```
Confirmation text: `DEPLOY-TEST-emailRecipient`. Expected: `EXPECTED-ONLY: YES (stage8f, off)` and `(stage8f, on)`, 0 routes added, 343 live. Later stage runs must pass BOTH addresses in `OGEVIA_EXTRA_RECIPIENT` (comma separated), or the gate will refuse (the live allow-list would differ).

## 2e. Step 7: Coverage readiness (migration 0128, switch `coverageReadiness`, 4 routes)
Details: `docs/releases/2026-11-29-coverage-readiness/README.md`. Database first (fresh snapshot), then the switch. Pass BOTH approved extra recipients (comma separated) or the gate refuses.
```bash
export PGDATABASE=ogevia_sv_test OGEVIA_DEPLOY_APPROVAL=<ref> OGEVIA_TEST_SNAPSHOT=<fresh available snapshot id, under 24 h>
TC=docs/releases/2026-11-20-test-plan/toolchain
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh probe  0128
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh apply  0128
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh verify 0128
export OGEVIA_EXTRA_RECIPIENT=footietree@gmail.com,gegemails@yahoo.com
OGEVIA_SWITCH=coverageReadiness OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn bash $TC/TEST_R2_N8_SWITCH.sh
```
Confirmation text: `DEPLOY-TEST-coverageReadiness`. Expected: `EXPECTED-ONLY: YES (stage8g, off)` and `(stage8g, on)`, 4 routes added (all JWT), 347 live after.

## 2f. Fix 0129: change the sign-in email of a caregiver linked without an invitation record
First confirm the data (read-only). For the caregiver in the screenshot (record `c0f4174a-524e-4afe-a117-e44a46e38dc6`):
```bash
cd /tmp/ogevia && TC=docs/releases/2026-11-20-test-plan/toolchain && export PGDATABASE=ogevia_sv_test
cat > /tmp/q-link.sql <<'SQL'
begin read only;
select 'link' as k, cr.status as caregiver_status, (cr.linked_user_id is not null) as linked, u.status as app_user_status, left(u.cognito_sub, 8) as sub_prefix, m.role, m.status as membership_status,
       (select count(*) from ogevia.caregiver_invitations i where i.caregiver_record_id = cr.id) as invitation_rows,
       (select count(*) from ogevia.signin_email_changes c where c.caregiver_record_id = cr.id) as email_change_requests
  from ogevia.caregiver_records cr left join ogevia.app_users u on u.id = cr.linked_user_id
  left join ogevia.organization_memberships m on m.organization_id = cr.organization_id and m.user_id = cr.linked_user_id
 where cr.id = 'c0f4174a-524e-4afe-a117-e44a46e38dc6';
rollback;
SQL
bash $TC/TEST_DB_SESSION.sh psql -X -A -F ' | ' -f /tmp/q-link.sql
```
Expected for this defect: `linked = t`, `app_user_status = active`, `membership_status = active`, **`invitation_rows = 0`**. Then apply the fix (fresh snapshot first):
```bash
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh probe  0129
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh apply  0129
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh verify 0129
```
0129 changes one function and needs 0127 (applied). No API or infrastructure deploy is needed for the fix itself; the corrected wording on the screen ships with the next web publish. Rollback: `rollback 0129` (restores the 0127 definition).

## 2g. Step 8: Availability requests in Needs action (migration 0130; code only, no route, no IAM)
Details: `docs/releases/2026-11-29-availability-requests-needs-action/README.md`. Database first (fresh snapshot), then the code-only stage. Pass BOTH approved extra recipients.
```bash
export PGDATABASE=ogevia_sv_test OGEVIA_DEPLOY_APPROVAL=<ref> OGEVIA_TEST_SNAPSHOT=<fresh available snapshot id, under 24 h>
TC=docs/releases/2026-11-20-test-plan/toolchain
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh probe  0130
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh apply  0130
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh verify 0130
export OGEVIA_EXTRA_RECIPIENT=footietree@gmail.com,gegemails@yahoo.com
OGEVIA_SWITCH=availabilityAttention OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn bash $TC/TEST_R2_N8_SWITCH.sh
```
Add `,coverageReadiness` to `OGEVIA_SWITCHES_ON` if that stage has been run. Confirmation text `DEPLOY-TEST-availabilityAttention`. Expected: `EXPECTED-ONLY: YES (stage8h, off)` and `(stage8h, on)`, 0 routes added, the route count unchanged. 0130 needs 0113, 0117 and 0120 (applied).

## 2h. Step 9: scheduling enforcement (migration 0131, switch `seriesDecisions`, 2 routes, web build)
Details: `docs/releases/2026-11-29-scheduling-enforcement/README.md`. Database first (fresh snapshot), then the stage. Pass BOTH approved extra recipients.
```bash
export PGDATABASE=ogevia_sv_test OGEVIA_DEPLOY_APPROVAL=<ref> OGEVIA_TEST_SNAPSHOT=<fresh available snapshot id, under 24 h>
TC=docs/releases/2026-11-20-test-plan/toolchain
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh probe  0131
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh apply  0131
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh verify 0131
export OGEVIA_EXTRA_RECIPIENT=footietree@gmail.com,gegemails@yahoo.com
OGEVIA_SWITCH=seriesDecisions OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn bash $TC/TEST_R2_N8_SWITCH.sh
```
Add `,coverageReadiness` to `OGEVIA_SWITCHES_ON` if that stage has been run. Confirmation text `DEPLOY-TEST-seriesDecisions`. Expected: `EXPECTED-ONLY: YES (stage8i, off)` and `(stage8i, on)`, 2 routes added, new Handler code, no IAM change. Rollback: `rollback-web`, `rollback-routes`, `rollback-api`, then `rollback 0131`.

## 2i. Step 10: Dashboard hours by location (migration 0132; code-only stage `dashboardOffice`, no route, no IAM)
Adds the Dashboard's **Location** choice. Order: **database first, then the stage** (the new route call needs the new function; until then a chosen location shows "unavailable", never zero). Fresh snapshot, then:
```bash
export PGDATABASE=ogevia_sv_test OGEVIA_DEPLOY_APPROVAL=<ref> OGEVIA_TEST_SNAPSHOT=<fresh available snapshot id, under 24 h>
TC=docs/releases/2026-11-20-test-plan/toolchain
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh probe  0132
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh apply  0132
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh verify 0132
export OGEVIA_EXTRA_RECIPIENT=footietree@gmail.com,gegemails@yahoo.com
OGEVIA_SWITCH=dashboardOffice OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn,coverageReadiness,seriesDecisions bash $TC/TEST_R2_N8_SWITCH.sh
```
Confirmation text `DEPLOY-TEST-dashboardOffice`. Expected: `EXPECTED-ONLY: YES (stage8j, off)` and `(stage8j, on)`, 0 routes added, 349 live. Rollback: `rollback-web`, `rollback-routes`, `rollback-api` (code first), then `rollback 0132`. Acceptance: TEST_SCRIPTS.md script 8.

## 2j. Step 11: server-side shift-length limit (migration 0133; code-only stage `shiftLength`, no route, no IAM)
The 12-hour limit becomes a server rule. **Order: database first, then the stage** (the new guard refuses an unconfirmed long shift as soon as 0133 is applied, so the web build that sends the confirmation must follow at once; do both in the same session). Fresh snapshot, then:
```bash
export PGDATABASE=ogevia_sv_test OGEVIA_DEPLOY_APPROVAL=<ref> OGEVIA_TEST_SNAPSHOT=<fresh available snapshot id, under 24 h>
TC=docs/releases/2026-11-20-test-plan/toolchain
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh probe  0133
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh apply  0133
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh verify 0133
export OGEVIA_EXTRA_RECIPIENT=footietree@gmail.com,gegemails@yahoo.com
OGEVIA_SWITCH=shiftLength OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn,coverageReadiness,seriesDecisions bash $TC/TEST_R2_N8_SWITCH.sh
```
Confirmation text `DEPLOY-TEST-shiftLength`. Expected: `EXPECTED-ONLY: YES (stage8k, off)` and `(stage8k, on)`, 0 routes added, 349 live. The stage also publishes the web build (the screens send `confirmLongShift`). The build contains the Dashboard Location choice from 0132; until 0132 is applied a chosen location shows "unavailable", never zero. Rollback: `rollback-web`, `rollback-routes`, `rollback-api` (code first), then `rollback 0133` (removes the guards; saved shifts, including confirmed long ones, are untouched). Acceptance: TEST_SCRIPTS.md script 9.

## 2k. Step 12: permanent Family Portal (migration 0135; code-only, no route, no IAM, no switch)
Owner request 2026-12-03; tokens kept in the restricted table `client_family_links` (owner decision 2026-12-05); the family page shows the client's first name only, or the client code when none is stored (owner decision 2026-12-05). **Order: database first, then the API and web build.** 0135 is compatible with the API now live in TEST, and the new API also runs on a database without 0135, so a wrong order never breaks the family page. Fresh snapshot, then:
```bash
export PGDATABASE=ogevia_sv_test OGEVIA_DEPLOY_APPROVAL=<ref> OGEVIA_TEST_SNAPSHOT=<fresh available snapshot id, under 24 h>
TC=docs/releases/2026-11-20-test-plan/toolchain
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh probe  0135
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh apply  0135
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh verify 0135
```
`probe` must show the target absent and the ledger prerequisites present; `verify` must end with 0 failing checks. Then publish the API and web build with the code-only stage `familyPortal` (stage8p; it re-checks 0123 and 0135 in the ledger before and after, builds the switch-off and switch-on assemblies, gates both against the live TEST template, then asks for the typed confirmation). `OGEVIA_SWITCHES_ON` must list exactly the switches that are ON in TEST today (take it from the latest stage output; the last runbook record shows `staffDuplicates` and `importRollback` on top of the earlier seven, 356 routes); a wrong list stops at the gate before anything changes.
```bash
export REPO=<checkout at the release commit> OGEVIA_RELEASE_COMMIT=<its full sha> OGEVIA_APP_BASE=<full sha of 7d08d9e, the audited application commit> WORK=<private work dir> OGEVIA_DEPLOY_APPROVAL=<ref> OGEVIA_EXTRA_RECIPIENT=<the approved TEST addresses>
OGEVIA_SWITCH=familyPortal OGEVIA_SWITCHES_ON=<the switches ON in TEST today, comma separated> bash $TC/TEST_R2_N8_SWITCH.sh
```
Confirmation text `DEPLOY-TEST-familyPortal`. Expected: `EXPECTED-ONLY: YES (stage8p, off)` and `(stage8p, on)`, 0 routes added, the live route count unchanged, the web bundle carries the release commit. Rollback: `rollback-web`, `rollback-routes`, `rollback-api` (same variables), then `rollback 0135`. Rollback: web and API first (commands below), then `rollback 0135` (BACKUP REQUIRED: drops the stored link tokens and the review flags; every request and link stays; each administrator then replaces a client's link once to show it again).
Acceptance in TEST (synthetic data only): (1) Client with a stored first name: the family link page shows the first name only, no last name anywhere in the page or in the response of `GET /v1/public/care-portals/{token}`. (2) Client with no stored name: the page shows the client code. (3) "Show family link" twice returns the same link; "Replace link" makes a new one and the old one shows "invalid or no longer active". (4) A visit within 48 hours with no caregiver appears first, highlighted; a covered visit shows "Covered by <first name>". (5) A request over 8 hours is refused ("Maximum request length is 8 hours."); an existing over-8-hour request shows "Duration exceeds 8-hour policy" to staff only. (6) Phone width (390 px): no sideways scrolling, the 8-hour message and the highlighted visit are visible.

## 3. Acceptance in TEST (synthetic client, caregiver, manager; owner signs off)
| # | Check | Expected |
|---|---|---|
| 1 | Menu as an Administrator | "Authorization worklist" (Clients) and "Visit verification" (Operations) appear **only** after their switch is on; "Caregiver holds" is always present for readiness.read |
| 2 | Authorization worklist | shows missing / expired / expiring / exhausted / nearly exhausted for the synthetic clients; filters by office, program, month; CSV and Excel open in Excel with the same rows and order; Print preview is clean |
| 3 | Client record > Service address and home label | add an address (city and ZIP required); register 2 stickers; assign by typing the ID; duplicate and other-agency assignment refused; print the label in the three layouts (no name or address on it) |
| 4 | **Real iPhone and Android**: tap a programmed tag and scan the QR | opens Ogevia, asks to sign in, resumes; preview only (no time saved); Clock in saves once; repeated tap/reload never checks out; Clock out saves; location prompt appears only on the button press |
| 5 | Wrong/revoked label, outside the window, other caregiver | refused with a plain reason; attempt visible under Visit exceptions |
| 6 | Off-site checkout of a home-only visit | saved; no signing on the phone; follow-up "direct confirmation"; appears in Checked out without signature |
| 7 | Sign now on the phone | pad works with a finger; "Signed <date>" shown; a pasted/uploaded picture cannot be submitted (API refuses) |
| 8 | Sign later, then **Email the link** to the TEST allow-listed address | email arrives with a generic subject, the link, no code and no visit details; staff screen shows the 6-digit code; link + code on the secure page works once; the follow-up clears |
| 9 | Resend | earlier open link is revoked; old link no longer works |
| 10 | Email to a non-allow-listed address | "could not be sent"; link and code are shown for copying; delivery failure recorded |
| 11 | Reports | six reports load; office filter works; CSV (export permission) / Excel / Print |
| 12 | Isolation | a second synthetic agency sees none of the above |
| 13 | Home stickers menu and page (Operations) | the menu entry opens a page with the three steps; Register creates IDs; each row has "Print, copy link or change" |
| 14 | Sticker ID or link field | `OGL-7K3M9XQ2`-style ID or the full link is accepted; `OGL-1111111` shows "never contains 1" and "exactly 8 characters"; a registered ID assigns |
| 15 | Two-parent home: add a second home address | saved as **Alternate (not current)**; give it its own sticker; the first stays current |
| 16 | Make the alternate current | one step; the other becomes Alternate; at the old address's sticker a clock-in is refused with a plain reason and shows under Visit exceptions; the new address's sticker clocks in; a clock-**out** at the old sticker still works |
| 17 | Mark inactive / historical, with a reason | reason required; historical turns that sticker off; the address stays in the history; "Use this address again" works |
| 18 | Delete an address entered by mistake | allowed only if it never had a sticker; refused otherwise with the reason; the history shows "Address deleted" and no street text |
| 19 | Address history | opens on request, newest first, who and why; an edit shows the previous address |
| 20 | Refused sticker (another agency's person, a manager, a suspended account, not scheduled for this client, a revoked or unknown sticker, an address that is not current) | **the same words every time:** "We couldn't verify this visit. If you're scheduled for it, contact your office."; no client, place or visit shown; **no visit**; the real reason appears once under Visit exceptions (Failed punch) and in Audit History |
| 21 | Timing (NFC): tap more than 60 minutes before the shift | "You're early. Your shift starts at {time}.", no Clock in, nothing saved |
| 22 | Timing (NFC): tap after the shift ended, no visit started | "Your clock-in window has closed. Contact your office.", nothing saved, one Visit exception |
| 23 | Running visit, past the scheduled end | Clock out is offered with "You're clocking out after the scheduled end."; it saves and goes on to the signature |
| 24 | Tap again while clocked in | "You're already clocked in."; one visit only; the running visit opens with Clock out |
| 25 | Clock out with no running visit | "There's no active visit to clock out of." and a button "Return to My Shifts" |
| 26 | Signature deferred after clock-out | "Clock-out saved. Signature pending." |
| 27 | **QR scan** (phone camera, label QR) | opens Ogevia and asks you to sign in, then your Verify Visit screen; **no clock-in is recorded by the scan** (check Visit exceptions and the visit list); timing messages show on that screen |
| 28 | Expired authorization | clock-in refused with the authorization reason; no visit; logged |
| 29 | Pending sign-in ("wrong email" caregiver, invited, never signed in): Care Team > caregiver > Overview > App sign-in > Manage > **Change invitation email** to a synthetic address you can read | "New invitation sent. The old invitation no longer works."; the profile shows the new address; the new invitation email arrives; its link/temporary password works; **the OLD invitation's temporary password is refused at sign-in** |
| 30 | Same caregiver: **Cancel invitation** (confirm), then invite again | invitation gone; record, assignments and history unchanged; a fresh invitation can be sent |
| 31 | Active sign-in ("temecula footietree" caregiver): Overview > Contact email > Edit, change it, Save; hard-reload | the new contact email is still shown (also when signed in as a Manager); the sentence under the field says shift alerts go to it |
| 32 | Same: **Clear contact email** (confirm) | row shows "Not recorded"; text says alerts now go to the sign-in address; then add one again |
| 33 | Same: Manage > **Send verification to new address** (a readable synthetic address) | "Waiting for the caregiver to confirm ..." shown; the caregiver still signs in with the OLD email until confirmed |
| 34 | Open the emailed link on a phone, signed out | asked to sign in with the CURRENT email, then shown "<agency> is changing your sign-in email to ..."; **Confirm new email** |
| 35 | After 34 | the caregiver signs in with the NEW email and the same password; shifts, assignments, visits and documents are all still there; the old email no longer signs in; the profile shows the new sign-in address |
| 36 | After 35: send a cover/open-shift alert for that caregiver | the alert email goes to the saved CONTACT email (not the sign-in address) |
| 37 | The link from 34 opened a second time, or by a different signed-in caregiver | "not valid for the account you are signed in with, or it has expired or was already used"; nothing changes |
| 38 | **Remove app access** (reason, confirm) on a synthetic caregiver | cannot sign in any more; the record, assignments, visits and documents are kept; the audit page shows the reason |
| 39 | Coverage readiness page (scheduler/manager) with the 11/30 09:00 Winchester shift still open | the shift is listed with the exact problem(s), the client code, "Alert will not be sent", what to fix and a working link; the Schedule page shows the red banner; the menu shows the count |
| 40 | Fix the named problem (for example complete the client's service city/ZIP, or choose the shift's office) then press **Check now** | the problem disappears; within 5 minutes the alert is created for the eligible caregivers and the caregiver gets it |
| 41 | A problem that cannot be fixed in the app (nobody assigned) | listed as "No caregiver is assigned to this client and service" with the Assignments fix; it is not silently skipped |
| 42 | Owner turns on "Email the daily report" at the next hour; wait for the sweep | one report appears under Daily exception report with a CSV download; one email arrives per owner/manager/scheduler with a staff address that the TEST email function allows; counts and client codes only, no names or addresses; a second sweep sends no second email that day |
| 43 | Administrator dashboard, nothing pending | "Needs action first" shows **Availability requests · 0 pending** with "Clear" and an "Open requests" link |
| 44 | A caregiver (synthetic) submits an availability request (My availability > request a change) | within a minute (or after Refresh) the Administrator's row reads **1 pending** and "Review requests"; the Administrator's Notifications has ONE new item "Availability request to review" (unread, Notifications count +1) |
| 45 | Administrator opens the notification (Review request) | lands on Availability requests with that exact request highlighted and its review panel open; the heading shows "1 pending" |
| 46 | Mark the notification read (and mark all read, and archive it) | the dashboard count stays **1 pending** every time; only the unread number changes |
| 47 | Approve it. Then submit another and Decline it (note required). Then submit another and have the caregiver Withdraw it | after each action the count drops by one (1 to 0 each time); the notification page for a decided request says "already approved / declined / withdrawn" |
| 48 | A Manager and a Scheduler (default roles) | no Availability requests row and no notification (they cannot review availability); another agency's reviewers see nothing of this agency |
| 49 | **Prerequisite (owner):** the synthetic caregiver has current verified CPR and TB; Care Team > Readiness: required-document rules set up, then **Activate readiness checks** with a reason (after reading the report of affected future shifts) | enforcement shows Active; the Add shift panel no longer says "Not blocking yet" |
| 50 | Schedule > Add shift: same client, service and the same synthetic caregiver, **11/30 9:00 PM to 11:00 PM** (outside approved hours) | the panel says **Blocked: Outside approved hours.** (the exact reason); "Schedule shift" is off; a Manager sees no override button |
| 51 | Same panel: **Save as an open shift (no caregiver) instead** | the shift is saved unassigned, reserved against the authorization, listed under Unfilled |
| 52 | **Choose a caregiver** on that open shift: pick the same caregiver | blocked with the same reason; Assign is off; a Manager has no override |
| 53 | As a Manager and as a Scheduler (default roles) try to approve it (override) | not offered on screen; if called directly the server answers 403 |
| 54 | As the Administrator: Override availability... with a reason, then Assign | the shift becomes covered for THAT shift; the shift shows "Assigned with Admin override (availability was No Match): <reason>"; the audit trail has the authorization (who, when, reason) and the use (caregiver, client, times) |
| 55 | The same caregiver, another 9 to 11 PM shift on another day | blocked again (the override was for one shift) |
| 56 | **Change time** of an assigned shift into 9 to 11 PM | the same pre-check and the same blocked reason; the shift keeps its time |
| 57 | A shift for the same caregiver **inside** approved hours (for example 1:00 PM to 3:00 PM) | assigned normally with no override |
| 58 | Hard stops: an overlapping shift, a client with too few authorized hours left, an expired CPR, a blocking work-hour limit (each separately) | each is refused with its own words, with or without an override |
| 59 | Repeat visits: a weekly series with the caregiver at 9 to 11 PM on days she is not available | the dates that fit are saved; the Schedule page lists "N repeating dates need a decision"; nothing is assigned for them yet |
| 60 | Decide: as a Manager, choose unassigned for one date and skip another; as the Administrator, choose Override with a reason for a third | the Manager cannot pick Override (it says only an administrator can); unassigned creates an open shift in the series, skip creates nothing, the override assigns that one date with the reason recorded; the list empties |

Record device models, browsers, prompts shown, and screenshots under this folder.

## 3b. Create a visit under "Checked out without signature" (exact steps, synthetic data only)
This needs one real phone, the same one you use for the sticker test. Nothing has to be seeded.
1. **Prepare (computer, as manager):** pick a synthetic client with an authorization covering today and a synthetic caregiver assigned to them. Under **Schedule**, add a shift for that caregiver that starts within the next 60 minutes (or has already started) and ends at least 30 minutes from now.
2. **Address and sticker:** open the client, **Service address and home label**, add the address (city and ZIP), and **Assign a sticker** (register one first under **Operations, Home stickers**). A map position is optional.
3. **Clock in (phone, signed in as that caregiver):** tap the sticker (or scan the QR code). Check the preview, then press **Clock in**. Wait **one minute** (an earlier clock-out is refused as "too soon").
4. **Clock out:** tap the sticker again and press **Clock out**. If the shift has more than the early-checkout allowance left, press **Yes, clock out now**.
5. **Defer the signature:** on the signing screen press **The client cannot sign right now**, choose **The client is not available to sign**, and confirm.
6. **See it (computer, as manager):** **Operations, Visit verification**, tab **Checked out without signature**. The visit shows the reason ("Client unavailable"), its age, and an owner can be set. Set an owner and record a delivery attempt to test the rest of that screen.
Alternative (needs a **mapped** address): clock out with the phone more than the address radius (150 m by default) away. The visit is saved, no signing is offered on the phone, and it appears with the reason **Off-site checkout**.

## 4. Rollback (reverse order, each step reversible)
1. Set the three switches back to false and deploy (routes disappear; data stays).
2. `TEST_PENDING_LEDGER.sh rollback 0125`, then `rollback 0124` (typed approval; 0124 drops its tables **with their rows**).
3. The stage-7 web/API captures remain the rollback reference for the code.

## 5. Status
0124 and 0125 were applied and verified in TEST by the operator on 2026-11-28 (ledger 125 rows, last 0125; snapshot `ogevia-r2-pre-0124-202611280143`). The code and switch steps (section 2) are next.

### Deployment record, 2026-11-29 (TEST only; from the operator's CloudShell output; production untouched)
Checkout `6a1b0e26` (PR #125). One snapshot `ogevia-r2-test-202611291506` (available, taken 3 min before the first apply), approval reference `R2-TEST-2026-11-29-OWNER`.

| Step | Result (operator output) |
|---|---|
| Preflight (read-only) | account 300094796789, checkout clean; ledger 0113-0127; stacks `Ogevia-prod-*` settled; the old request-cleanup inventory checker reports FAIL (it still expects 259 routes / ledger 0107; live was 343 / 0127): a stale baseline, not a defect |
| Tooling fix `6a1b0e26` | `TEST_PENDING_LEDGER.sh` refused 0129 (needed >= 3 check rows, 0129 has 2); threshold now 2 |
| 0129 | probe, apply, verify OK; ledger 127 rows, last 0129; 2 checks, 0 failing |
| 0128 + stage 8g `coverageReadiness` | applied and verified; gate `EXPECTED-ONLY: YES` (off, on, post); 4 routes added; 347 live; web published |
| 0130 + stage 8h `availabilityAttention` | applied and verified; gate YES (off, on, post); 0 routes; 347 live |
| 0131 + stage 8i `seriesDecisions` | applied and verified; gate YES (off, on, post); 2 routes added; 349 live |
| Ledger | `0127 0128 0129 0130 0131` present |
| Rollback captures | `/tmp/r2work/rt2n8-20261129T151514Z` (8g), `...T153502Z` (8h), `...T153937Z` (8i) archived to `~/ogevia-rollback-refs/r2-stage8-20261129.tgz`, sha256 `7abf942dd612e60e90cedb165b62571f44ac3edf3bcfc41264e3957d796d94e0`. Archive size 67,978,220 bytes. **Rollback captures for stages 8e (caregiverSignIn, 0127) and 8f (emailRecipient) are MISSING** (lost when the CloudShell /tmp was cleared; no restorable capture exists for those two). Restorable from captures: 8g, 8h, 8i. For 8e/8f the database rollback `rollback 0127` and the switch-off redeploy remain available from the repository, but the pre-change live web/Lambda/template copies are gone. `SAVE_ROLLBACK_REFS.sh` reports the older `rt2n2-20261124T031440Z` copy as a checksum mismatch (copy removed, original untouched). |

**Status words:** 0129, 0128, 0130, 0131: DEPLOYED TO TEST. **Not yet VERIFIED IN TEST**: acceptance rows 29-60 need the operator's browser results (readiness activation is an owner action before rows 50-60). Alert email of 2026-11-29 04:50 AM: SES accepted (log outcome `ok`, message ids recorded); inbox receipt at Yahoo/Gmail unconfirmed.

### Web publish record, 2026-12-01 (TEST only; from the operator's CloudShell output; production untouched)
`TEST_WEB_FIX.sh` published the web build of `06dd92e0` (application files identical to `9c27eff4`) to the TEST site; its own checks passed and it printed "TEST WEB PUBLISHED: https://d2xumch5w0izfg.cloudfront.net serves 06dd92e057c214fcc3c58f24900f2fb3d3158455". No API, database or switch change. Approval reference `R51-TEST-2026-12-01-OWNER`. Rollback reference `/tmp/r2work/webfix-20261201T123333Z` (378 pre-publish files; `TEST_WEB_FIX.sh rollback-web`). Two earlier attempts stopped before publishing (a mistyped confirmation; missing build tools after /tmp was cleared, fixed in `7417bddd`). **Status: R49, R51 and the long-shift confirmation are DEPLOYED TO TEST; NOT YET VERIFIED IN TEST** (needs the operator's browser checks).

### Deployment record, 2026-12-01 (TEST only; from the operator's CloudShell output; production untouched): 0133 and stage 8k `shiftLength`
Snapshot `ogevia-r2-0133-202612011350` (available, 3 min before the apply), approval reference `R53-TEST-2026-12-01-OWNER`. **0133**: probe, apply and verify OK; ledger 131 rows, last 0133; 2 checks, 0 failing. **Stage 8k**: the script printed "RELEASE 2 STAGE 8 COMPLETE (TEST): shiftLength ON (349 routes), web serves 840d48a0b766cb34a2d57a25f6a76fa5e3d1dc5c"; 0 routes added. Rollback reference `/tmp/r2work/rt2n8-20261201T141345Z`, archived to `~/ogevia-rollback-refs/r53-stage8k-20261201.tgz`, sha256 `9408231d53ced6e989d624c65b584109c3268ec7bc9356afc4196408a55d4d9b`. The stage ran about 25 minutes after the migration (a CloudShell reset cleared /tmp in between); during that gap the guard was live without the screens that send the confirmation. **Status: DEPLOYED TO TEST; NOT YET VERIFIED IN TEST** (acceptance: TEST_SCRIPTS.md script 9). 0132 is not applied.

### Acceptance record, 2026-12-01: shift-length limit (TEST_SCRIPTS.md script 9)
| Check | Result | Evidence (operator output) |
|---|---|---|
| 1 Direct insert of a 22-hour shift as the administrator database user | **PASS** | `TEST_SHIFT_LENGTH_PROBE.sh`: "ERROR: This shift is longer than 12 hours ... CONTEXT: PL/pgSQL function enforce_shift_length() line 10 at RAISE" then "PASS: the database refused a 22-hour shift written directly. Nothing was kept." |
| 2 to 5 Screens (12 h saves; 12 h 01 asks; 22 h 10 min saves when ticked; Change time) | NOT RUN | needs the operator's browser results |
| 6 Evidence (`TEST_ACCEPTANCE_EVIDENCE.sh shiftlength`: 2 guards, audit rows 1330 and 780 minutes) | NOT RUN | needs the operator's output after checks 4 and 5 |
**Status: guard verified in the database in TEST (check 1). The route and screen behaviour is not yet verified in TEST.**

### Owner report, 2026-12-01 (OWNER-REPORTED; no itemised output supplied)
The operator reported "all passed deploy". Read as: the shift-length acceptance checks passed, and the 0132 plus web publish was run. **No output, screenshots or identifiers came with it, so none of it is recorded as verified.** Status words stay: shift-length checks 2 to 6 owner-reported PASS, evidence not supplied; 0132 and stage 8j owner-reported DEPLOYED, completion line and ledger not supplied. To convert these to verified: the output of `TEST_ACCEPTANCE_EVIDENCE.sh shiftlength` and `state`, and the last lines of the `dashboardOffice` stage.

### Evidence record, 2026-12-01 14:35 UTC (operator output; supersedes the owner report above)
- `TEST_ACCEPTANCE_EVIDENCE.sh shiftlength`: `guards installed (expect 2) | 2` (**verified**). The audit section is EMPTY (no `shift.long_confirmed` row) and the only shifts over 12 hours are the two that pre-date the limit (586aa2f3, 22.17 h; 86343475, 17.00 h; both `confirmed_in_audit f`). **So acceptance checks 4 and 5 (a confirmed 22 h 10 min shift and the confirmed 13-hour change, 1330 and 780 audit minutes) are NOT evidenced: no confirmed long shift exists in TEST.** Checks 2 and 3 leave no database trace by design.
- `TEST_ACCEPTANCE_EVIDENCE.sh state`: `0132 dashboard hours by location ... MISSING`. **0132 is NOT applied.** The pasted stage output is the earlier `shiftLength` stage (web `840d48a0`, which has the confirmation but not the Availability chip, hours cards or Location choice). **The 0132 + `dashboardOffice` deploy has not been run.**
- Shift-length status: check 1 PASS (probe), guards installed VERIFIED; checks 2 to 6 NOT VERIFIED.

### Deployment record, 2026-12-01 (TEST only; operator output; production untouched): stage 8j `dashboardOffice` and migration 0132
Approval reference `R54-TEST-2026-12-01-OWNER`. The stage printed "RELEASE 2 STAGE 8 COMPLETE (TEST): dashboardOffice ON (349 routes), web serves c12767ff83dc8c9ee5797ad75a17eac05b74331c" (application files identical to `93c21dec`: Location choice, Availability chip, hours cards, and everything earlier). Rollback reference `/tmp/r2work/rt2n8-20261201T144057Z`. **Migration 0132:** the deploy command chained probe, apply and verify before the stage (`&&`), and the stage's own checks require 0132 in the ledger, so 0132 was applied; **the probe/apply/verify output and a `state` line showing 0132 `present` were not supplied, so the migration's own verification is recorded as INFERRED, not shown.** **Status: DEPLOYED TO TEST; NOT YET VERIFIED IN TEST** (needs `TEST_ACCEPTANCE_EVIDENCE.sh state` and the operator's Dashboard checks, TEST_SCRIPTS.md script 8).

### Deployment record, 2026-12-01 (TEST only; operator output; production untouched): care-request confirmation, stage 8k re-run (code only)
Approval reference `R55-TEST-2026-12-01-OWNER`. The stage printed "RELEASE 2 STAGE 8 COMPLETE (TEST): shiftLength ON (349 routes), web serves acc3a3e281fe137aef84baaa96c62ef426a5c5af"; no migration (the database was not changed); 0 routes added. Rollback reference `/tmp/r2work/rt2n8-20261201T160001Z`, archived to `/tmp/r55-stage8k-20261201.tgz` (25,394,928 bytes), sha256 `0e66de2edc1712e9be0068b53269341ae499d0b0c1102ec0769d7f9bbaa626e2`. The archive is in `/tmp` (the CloudShell home folder was full, 98% of 974 MB), which is cleared on reset: **the operator reported (2026-12-01) that the file was downloaded to their computer: OWNER-REPORTED, the downloaded file's checksum was not re-checked against the sha256 above, so recommend `sha256sum` on the downloaded copy.** The home folder's older archives and captures are listed in the operator output of 2026-12-01 16:07 (171 MB of rollback archives, a 164 MB production package `prd-pkg`); nothing was deleted except inventory output, npm caches and the corrupt partial archive. Contents: the assign route accepts `confirmLongShift`, the Care Requests screen shows the notice and sends it, plus everything on the branch up to `acc3a3e2` (verification report kept in the address; the earlier chip, cards and Location choice were already live). **Status: DEPLOYED TO TEST; NOT YET VERIFIED IN TEST.**

### CloudShell housekeeping record, 2026-12-01 (operator output)
The CloudShell home folder reached 100% (974 MB). `EVALUATE_CLOUDSHELL_HOME.sh` (read-only) classified every item. Deleted by the operator, all TEST-only by the scan (no production names found) and superseded: the corrupt partial `r55` archive, `ogevia-inventory-*` (regenerated by the inventory script), npm caches and logs, then `ogevia-before-0086`, `ogevia-before-0088`, `ogevia-h1-20261120T220441Z` (+ `.tgz`) and `r2-logs` (55 MB). Result: 92% used, 78 MB free. **Kept, because they mention production or are operator history:** `prd-pkg`, `prd-rehearsal-pkg`, `agency-test`, `aws-environment-audit-*`, `ogevia-cleanup`, `ogevia-apply-*`, `ogevia-ledger-*`, `ogevia-before`, `bin` (holds `gh` and `pnpm`), and the saved rollback archives. The three older TEST captures (`rt2n1`, `rt2n2`, `ogevia-rt2n7-rollback-ref`, 189 MB) are packed in `old-test-captures-20261201.tgz` (sha256 `78db643a4dcd0978cf56f822e49240521e347a889b388f1f202fb63037d28da1`, 52,173,306 bytes) and downloaded; **their deletion waits for the operator's confirmation that the downloaded file's checksum matches.**

Update (operator output): the care-request stage rollback archive was copied into `~/ogevia-rollback-refs/` and `sha256sum --check` printed `r55-stage8k-20261201.tgz: OK` (home folder now 95% used, 54 MB free). That rollback copy is therefore verified on CloudShell as well as downloaded (the downloaded file's own checksum is still owner-reported).

### Evidence record, 2026-12-01 16:27 UTC (operator output)
- `TEST_ACCEPTANCE_EVIDENCE.sh state`: `0128`, `0130`, `0131` and **`0132 dashboard hours by location (location overload) | present`**; `readiness checks | OFF (warnings only)`. **0132 is applied in TEST: VERIFIED at the database level** (the location function exists; its privileges and checks passed in the deploy, whose output was not supplied). The Dashboard behaviour (Location choice, figures, note, Availability chip, hours cards) is still NOT VERIFIED: it needs the operator's browser results.
- `TEST_ACCEPTANCE_EVIDENCE.sh shiftlength` (captured 16:26 and 16:27 UTC): `guards installed (expect 2) | 2`; the audit section is still EMPTY and only the two pre-limit shifts exceed 12 hours. **Checks 4 and 5 of the shift-length acceptance still have no evidence.** Likely cause of the earlier attempt not saving (unconfirmed): a 22-hour shift needs 22 hours of authorization left; the operator was advised to use `CL-45771628B2` (80 h authorized, nearly all unused).

### Screenshot evidence, 2026-12-01 (operator, Add shift on the deployed web)
Add shift, client "Demo Today A", Respite (synthetic), caregiver "temecula footietree", 12/19, **9:00 AM to 10:00 PM**: the amber box "**This shift is 13 hr long.** It will reserve that much authorized time. Tick to confirm it is correct (for example, check AM and PM)." is shown, unticked, and the Schedule shift button is greyed. Hours left 76 h. (Readiness warning "Outside approved hours. Not blocking yet" is shown because enforcement is OFF.) **Shift-length acceptance check 3 (the box appears above 12 hours and blocks saving until ticked): evidenced by this screenshot (box shown; the button is greyed, which suggests disabled).** Checks 4 and 5 (saving after ticking; Change time) and 6 (audit rows) remain without evidence.

### Owner acceptance report, 2026-12-01 (OWNER-REPORTED; no itemised output or screenshots supplied for most items)
The owner reported: **PASSED** TEST_SCRIPTS.md scripts 1 (availability requests), 2 (readiness checks), 3 (scheduling enforcement and overrides), 4 (repeating shifts), 5 (sign-in and contact corrections), 6 (shift alerts and mailbox), 8 (Dashboard and Reports), and the long-shift warning and acknowledgement validation. **Script 7 (NFC, R52): PENDING HARDWARE VALIDATION**: a real NFC acceptance test needs a physical tag (NTAG213/215/216) and a compatible phone; the owner has no tag, and QR testing is not a substitute. The owner asked not to repeat scripts 1 to 6 or the Dashboard testing unless a specific criterion failed. Recorded as OWNER-ACCEPTED (owner-reported), not evidence-verified: the evidence this session holds is the `state` output (0132 present), `guards installed (expect 2) | 2`, the direct-insert probe, and the 13-hour Add shift screenshot. The `shiftlength` capture showed no confirmed-long-shift audit row at 16:29 UTC; the owner's later report is accepted as the acceptance decision.

### Step 12: remove-app-access retry fix (code only; stage `shiftLength` re-run), prepared 2026-12-01, NOT YET DEPLOYED
Defect found by the production-decision review: after a sign-in service failure, Remove app access could not be retried (the retry answered "already removed" and never switched the Cognito sign-in off). Fixed in `apps/sv-api/src/routes.ts` (one transaction); regression test `caregiver-signin-admin.db.test.ts` "remove app access when the sign-in service fails" fails on the old code and passes on the new. Application commit `65a046a3956d3c8b54a6da0d9e69f02f92af53f4`; pins regenerated in `72c3e87a`. Deploy = the code-only stage (no migration, 0 routes, database untouched), approval reference `R56-TEST-2026-12-01-OWNER`. Acceptance afterwards: row 38 again (Remove app access on a synthetic caregiver: cannot sign in, record kept, audit present).

### Deployment record, 2026-12-02 (TEST only; operator output; production untouched): step 12 and the four #124 switches
Approval reference `R57-TEST-2026-12-02-OWNER`, release commit `e1771e5182bf8cc7fe7597e8a3d930638003a3bb` (CI on it: validate, postgres, harness all success). **Stage 8l `staffDuplicates`**: "RELEASE 2 STAGE 8 COMPLETE (TEST): staffDuplicates ON (354 routes), web serves e1771e51..."; rollback reference `/tmp/r2work/rt2n8-20261202T093247Z`. This also deployed the remove-app-access retry fix (step 12). **Stage 8m `importRollback`**: "... importRollback ON (356 routes), web serves e1771e51..."; rollback reference `/tmp/r2work/rt2n8-20261202T093955Z`. The operator's pasted output was the final lines only (the EXPECTED-ONLY gate lines were not shown): DEPLOYED, gate lines not separately evidenced. Stage 8n `operationsReadiness` and the acceptance checks (row 38, bulkImport, importRollback, staffDuplicates, operationsReadiness) are pending.

### Deployment record, 2026-12-05 (TEST only; operator output; production untouched): stage 8p `familyPortal` (code only; 0135 already applied)
Release commit `09cdbfd77aefb5cbbc571347fa1fb0fecb1444d9`, audited application commit `7d08d9e6930a04162ae79439e178e42decfdfdc5`. The operator's first attempt stopped at the switch-OFF gate with nothing changed: the switch list lacked `operationsReadiness` and `emailBounce`, which are already live in TEST (the gate listed the operations-readiness route and the SES bounce resources as REMOVED). The second run, with both added to `OGEVIA_SWITCHES_ON`, printed "RELEASE 2 STAGE 8 COMPLETE (TEST): familyPortal ON (357 routes), web serves 09cdbfd7..."; web checks PASS (served index.html is the build, bundle carries the commit, built for TEST, config.json unchanged). Rollback reference `/tmp/r2work/rt2n8-20261205T014033Z` (not yet archived: `/tmp` is cleared on reset). The pasted output was the final web lines only: the EXPECTED-ONLY gate lines and the API post-deploy checks were not shown, so they are DEPLOYED, gate lines not separately evidenced (the script stops on any failed gate). **Acceptance (RUNBOOK 2k items 1 to 6): NOT VERIFIED.**

### Acceptance record, 2026-12-05 (TEST family page; owner screenshots; OWNER-REPORTED, not scripted)
- **Seen on the family page (screenshots):** "Next 7 Days: 1 of 2 visits covered", an upcoming schedule with "Covered by temecula" (first name only) and "Not Covered Yet", an empty "Your requests" list; with 12/21 8:01 AM to 8:02 PM (12 hours) the form shows "Maximum request length is 8 hours." and the helper text "Minimum request: 3 hours. Maximum request: 8 hours." Items 4 (covered label, first name only) and the form-side part of 5 are SEEN; whether Submit is blocked, and that no request was created, was not shown.
- **NOT VERIFIED:** item 1 and 2 (first name / client code in the page header: the header was not in the screenshot); item 3 (same link on repeat, Replace link); item 4 highlight (no uncovered visit within 48 hours existed: Mon 12/07 8:00 AM was about 2.5 days away); item 5 staff flag: a synthetic 10-hour request was inserted directly for client code `CL-45771628B2` (rows copied from its current authorization), the staff Care requests view and the family list were not checked against that client, because the owner could not tell which dropdown client it was and chose not to run the lookup; item 6 (phone width).
- **Open in TEST:** one synthetic request (note "SYNTHETIC over-8-hour test (delete after acceptance)", 600 minutes, flagged) remains. Removal: `/tmp/over8-clean.sql` on the operator's CloudShell (an exact-match delete of that note and flag). Two earlier synthetic rows with the same note were already removed (DELETE 2).
- The over-8-hour flag can only appear on a request that existed before 0135; the family form refuses a new one by design, so a 10-hour request cannot be created through the portal.

## 2l. Step 13: staff follow-ups, Approve/Reject and started-shift edits (migrations 0136, 0137, 0138; switch `careDecisions`, 1 route, web build)
Owner requests 2026-12-05. Proposal and acceptance steps: `docs/releases/2026-12-05-care-decisions-and-started-shifts/PROPOSAL.md`. **Status: PREPARED, NOT RUN.** **Order: database first (one migration per run, in numeric order), then the API and web build.** 0136 (alerts by role) and 0137 (a started shift with no visit can be re-timed) are database-only; 0138 adds the decision columns and functions. The new API answers 409 `not_available` before 0138 is applied.
```bash
export PGDATABASE=ogevia_sv_test OGEVIA_DEPLOY_APPROVAL=<ref> OGEVIA_TEST_SNAPSHOT=<fresh available snapshot id, under 24 h>
TC=docs/releases/2026-11-20-test-plan/toolchain
for m in 0136 0137 0138; do
  bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh probe  $m
  bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh apply  $m     # you type the confirmation it asks for
  bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh verify $m
done
```
Each `verify` must end with 0 failing checks. Then publish with the stage `careDecisions` (stage8q; it re-checks 0123, 0137 and 0138 in the ledger, builds the switch-off and switch-on assemblies, expects exactly 1 added route, gates both, then asks for the typed confirmation `DEPLOY-TEST-careDecisions`):
```bash
export REPO=<checkout at the release commit> OGEVIA_RELEASE_COMMIT=<its full sha> OGEVIA_APP_BASE=<full sha of 7d08d9e, the audited application commit> WORK=<private work dir> OGEVIA_DEPLOY_APPROVAL=<ref> OGEVIA_EXTRA_RECIPIENT=<the approved TEST addresses>
OGEVIA_SWITCH=careDecisions OGEVIA_SWITCHES_ON=<the Release 2 switches ON in TEST today, comma separated> bash $TC/TEST_R2_N8_SWITCH.sh
```
Expected: `EXPECTED-ONLY: YES (stage8q, off)` and `(stage8q, on)`, 1 route added (359 live if 357 are live now), the web bundle carries the release commit. Rollback: `rollback-web`, `rollback-routes`, `rollback-api`, then `rollback 0138`, `rollback 0137`, `rollback 0136` (newest first; 0138 drops the decision columns, so decisions recorded since are lost).

### Deployment record, 2026-12-05 (TEST only; operator output; production untouched): migrations 0135 to 0138 verified, stage 8q `careDecisions`
Approval reference `OWNER-GO-TEST-R2-2026-12-05`; TEST snapshot `ogevia-test-r2-20261205` (manual, encrypted, taken before the run). Release commit `3ee1b17dbcf6adddb2306cb15cdc44601ec03559` (merged branch tip: includes the Approve/Reject gate fix e5f24f9c); audited application commit (pinned) `e5f24f9c35b0152ce524b5ccac512e4411979ab0`; `OGEVIA_EXTRA_RECIPIENT` was the owner's own address. **Ledger:** 137 rows, last 0138 (0136 to 0138 were already recorded when the probe ran; nothing was applied in this run). **Verify:** 0135 17 checks, 0136 2, 0137 2, 0138 6, all 0 failing. **Stage 8q:** the operator reported "RELEASE 2 STAGE 8 COMPLETE (TEST): careDecisions ON". The pasted output was that final line only: the EXPECTED-ONLY gate lines, route count and web checks were not shown, so they are DEPLOYED, gate lines not separately evidenced (the script stops on any failed gate). Switch list used: homeLabels, authorizationWorklist, signatureEmail, serviceAddresses, caregiverSignIn, coverageReadiness, seriesDecisions, staffDuplicates, importRollback, operationsReadiness, emailBounce, familyPortal. Two operator stops on the way, nothing changed: the audited-commit fetch, and a wrong audited base (`7d08d9e` instead of the pinned `e5f24f9c`; this release changes application code).
**Rollback reference: MISSING (checked 2026-12-05).** The script writes the capture to `$WORK/rt2n8-<timestamp>` (`WORK=/tmp/r2work`); neither `ls -d /tmp/r2work/rt2n8-*` nor a `find` under `/tmp` and the home directory found any `rt2n8-*` folder, so the capture is gone (`/tmp` is cleared on a reset, as with stages 8e and 8f) or was never written in this shell. **No restorable pre-change capture of the web, Lambda or template exists for stage 8q.** What remains: the manual snapshot `ogevia-test-r2-20261205` (taken before this run), the database rollbacks from the repository (`rollback 0138`, `0137`, `0136`), and a switch-off redeploy of the stage from the repository (the route goes; the old web build would have to be rebuilt from the previous release commit). Rollback order: `rollback-web`, `rollback-routes`, `rollback-api`, then `rollback 0138`, `0137`, `0136` (0138 drops the decision columns).
**Acceptance (care requests Approve/Reject, started-shift edit, client schedule report, alerts by role, phone width): NOT VERIFIED.** Production go/no-go: NO-GO until acceptance passes (PROPOSAL.md section 4).


### Family portal individual access (migrations 0139, 0140; stage 8r `familyAccess`): TEST HANDOVER, NOT YET RUN
Release commit = the tip of branch `claude/family-portal-test` (PR #155, draft, never merge or production). Application code is byte-identical to the audited commit `1d3da0738a287c9a0c66c2c0ebed4a5a151c9186` (CI is green on it; Codex reviewed f7f0faf, which differs only by the Help / Contact addition, re-review requested); the later commits only add TEST tooling (ledger support for 0139 and 0140, which f7f0faf lacked), tests, pins and documents, and the script verifies that. **Needs:** someone with the usual TEST operator access (AWS account 300094796789, us-west-2; CloudShell as in the earlier stages). This Claude session has only placeholder AWS keys (STS rejects them) and cannot sign requests, so it cannot run this. Claude Code does not need, and must not be given, AWS keys.

**0. Read-only state check (do not assume TEST matches the repository).**
```bash
git clone https://github.com/socalcaresservices/CarelikGlobal.git && cd CarelikGlobal && git fetch origin claude/family-portal-test && git checkout FETCH_HEAD && git rev-parse HEAD   # note this sha
export PGDATABASE=ogevia_sv_test OGEVIA_DEPLOY_APPROVAL=<your TEST approval reference> OGEVIA_TEST_SNAPSHOT=<fresh available snapshot id, under 24 h>
TC=docs/releases/2026-11-20-test-plan/toolchain
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh probe 0139
```
Expected: ledger has 0138 as the newest applied row, 0139 absent and no prerequisite missing. If 0138 is missing, stop and apply 0136 to 0138 first (section 2l). Anything else: stop and send the output.

**1. Database. 0140 depends on 0139: finish probe, apply and verify of 0139 BEFORE the first command for 0140 (the snapshot above and each typed confirmation are the safeguards; do not skip either).**
```bash
for m in 0139 0140; do
  bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh probe  $m   # for 0140 this must now show 0139 applied (prerequisites missing: none)
  bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh apply  $m   # you type the confirmation it asks for
  bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh verify $m
done
```
Expected: each `verify` ends with 0 failing checks. The script itself refuses 0140 unless 0139 is in the ledger. If any command fails, stop; do not continue to the next migration.

**2. API and web (one run; the gate stops before any change if the list is wrong and names what to add or remove).**
```bash
export REPO=$PWD OGEVIA_RELEASE_COMMIT=$(git rev-parse HEAD) OGEVIA_APP_BASE=1d3da0738a287c9a0c66c2c0ebed4a5a151c9186 WORK=/tmp/r2work
export OGEVIA_EXTRA_RECIPIENT=footietree@gmail.com,gegemails@yahoo.com
OGEVIA_SWITCH=familyAccess OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn,coverageReadiness,seriesDecisions,staffDuplicates,importRollback,operationsReadiness,emailBounce,careDecisions bash $TC/TEST_R2_N8_SWITCH.sh
```
(The switch list is derived from the 2026-12-05 records; the live template decides.) Type `DEPLOY-TEST-familyAccess`. Expected: `EXPECTED-ONLY: YES (stage8r, off)` and `(stage8r, on)`, 16 routes added, the 16 routes answer 401 without a token, the web check PASS, and the script prints the TEST site address (last recorded: https://d2xumch5w0izfg.cloudfront.net). **Keep `$WORK/rt2n8-<timestamp>` (the rollback reference).** Rollback: `rollback-web`, `rollback-routes`, `rollback-api`, then `rollback 0140`, `rollback 0139` (0140 drops the representative tables; Cognito sign-ins stay and must be disabled by the office).

**3. Synthetic accounts and data (office, in the TEST app; no real person).** Client S1, S2 and S3 (synthetic names, same agency; S3 is never granted to anyone; each with an active authorization, a service, one future scheduled shift with a caregiver, one past signed visit) and, if TEST has a second agency, client X in it. In Settings > letterhead details enter a synthetic agency phone and email (for Help / Contact). Use two synthetic mailboxes you control: parent A (invite on S1, hours ticked) and parent B (invite on S2 only, hours unticked). Each opens the emailed invitation, sets the password and MFA (existing pool).

**4. Acceptance (use the phone for 6 to 8; record device, OS, browser and Pass/fail; R60 stays NOT TEST-VERIFIED until this is filled in). Existing automated proof is named in brackets; this list is the real-environment check of the same behaviour.**
1. **Real Cognito invitation and MFA** (database invitation tests in `family-representatives-0140.db.test.ts`; the handler test `apps/sv-api/test/family-access-0140.db.test.ts` uses only an identity double): office invites A on S1 (hours ticked) and B on S2 (hours unticked); each opens the emailed invitation, sets the password, completes the existing MFA and lands on the portal. Staff sign-in is unaffected. Pass/fail: ______
2. **Resend and revocation:** the office resends A's invitation before A's first sign-in (a second resend within a minute is refused; after first sign-in it is refused with the "Forgot password" message). The office removes A from S1: A is refused at once (portal, sticker, API); if S1 was A's only client the sign-in is disabled (A cannot sign in; inviting again re-enables). B is unaffected. Pass/fail: ______
3. **Multiple authorised clients:** invite A on S1 and S2: A sees a client chooser and a Viewing selector, each client shows only its own schedule, requests and notifications; removing S2 leaves S1; a client A was never granted (S3) is not shown. Pass/fail: ______
4. **Authorisation-hours visibility** (hours tests in the same database file): with hours ticked, Home shows Authorised, Scheduled / reserved, Used and Remaining equal to the office's own balance for S1; for B (unticked) no hours appear and the hours route is refused; the office can change the permission for A and it shows at once; no money, rates or payer words anywhere. Pass/fail: ______
5. **Care requests and duplicates:** a time over the scheduled shift is refused with the plain message; the same slot submitted twice is refused as already submitted; an overlapping pending request shows the warning; the office sees ONE request and one alert set; status moves Submitted > Under review > Finding a caregiver > Confirmed, Confirmed only after a caregiver is assigned; Declined, Cancelled and Unable to fulfil show as worded; the office cannot assign a second visit for the same client at the same time. Pass/fail: ______
6. **Real NFC, iPhone and Android:** A scans S1's sticker signed in: S1 Home. Signed out: sign in, then S1 Home. B scans S1's sticker: one generic message, no S1 detail. A, once removed from S1, scans: the same generic message. Pass/fail (iPhone): ______  (Android): ______
7. **Caregiver NFC regression** (`nfc-qr-visit-0124.db.test.ts` and the sticker-preview test in the 0140 database file): a synthetic assigned caregiver scans the same sticker and gets the normal Verify Visit screen and Start visit, unchanged; a staff account opens the normal staff app, never the family portal. Pass/fail: ______
8. **Mobile** (`apps/web/e2e/family-mobile.mjs`: 390, 360 and 320 px, fake sign-in): on a real iPhone and Android, no sideways scroll, bottom navigation reachable, the Help link in the header opens Help / Contact, buttons tappable. Pass/fail: ______
9. **Cross-client and cross-agency refusal** (`tenant-isolation-sweep.db.test.ts`, 0140 isolation tests): A types S2's or S3's id (or schedule address) in the browser: "No access" and no data; the same for a client of another agency X if TEST has a second agency; staff of another agency cannot see S1's family access. Pass/fail: ______
10. **Existing family links preserved** (link-coexistence test in the 0140 database file): note S1's existing family link before inviting; after A's invitation, A's removal and a link replace or revoke by the office, the old link behaves as the office set it (it is not revoked by parent changes) and parent access is not affected by link changes. Pass/fail: ______
11. **Help / Contact:** the entry opens the agency's own phone and email (the letterhead details the agency's Administrator entered) or says none were added; it sends no messages. Pass/fail: ______
Send me the filled-in list (and screenshots if you have them); I then record the results in R60 and mark only what passed as TEST-VERIFIED. Passwordless sign-in, email notifications and a separate parent dispute system are not part of this acceptance.

### Parent Portal signing, reminders, language and navigation (migrations 0141 to 0144; switches `familySigning` and `language`): TEST HANDOVER, NOT YET RUN
TEST only, synthetic data, production untouched (the helper refuses anything that is not account 300094796789, us-west-2, `ogevia_sv_test` and the `Ogevia-prod-*` stacks, which are the TEST stacks; `Ogevia-prd-*` and `ogevia_prd` are production and are never named). Branch `claude/family-portal-test` (PR #155, draft, never merge). **Needs the TEST operator in AWS CloudShell.** Claude Code has no AWS access and must not be given keys. R60 to R67 stay NOT TEST-VERIFIED until section 4 is filled in from the real deployed site. Steps that need YOUR approval are marked **[APPROVAL]**; every other step is read-only.

**1. Set up CloudShell (read-only; the release commit `<SHA>` is the one Claude gives you in chat).**
```bash
export OGEVIA_EXPECT_COMMIT=<SHA>
cd ~ && rm -rf CarelikGlobal && git clone https://github.com/socalcaresservices/CarelikGlobal.git && cd CarelikGlobal && git fetch origin claude/family-portal-test && git checkout "$OGEVIA_EXPECT_COMMIT" && git rev-parse HEAD
export REPO=$PWD PGDATABASE=ogevia_sv_test OGEVIA_DEPLOY_APPROVAL=<your TEST approval reference> OGEVIA_TEST_SNAPSHOT=<fresh available snapshot id of ogevia-postgres, under 24 h>
cd ~/CarelikGlobal && export TC=$PWD/docs/releases/2026-11-20-test-plan/toolchain && ls "$TC/TEST_PARENT_PORTAL.sh"
```
The last printed sha must equal `<SHA>`. Rollback captures are written to `~/ogevia-rollback-refs` (durable: CloudShell keeps your home folder, not `/tmp`); build tooling goes to `/tmp/r2work` (disposable, nothing in it is needed for a rollback). Keep `~/ogevia-rollback-refs` and do not delete it until the owner accepts.

**2. TEST-only environment check (read-only, changes nothing).**
```bash
bash $TC/TEST_PARENT_PORTAL.sh preflight
```
Expected last line: `PREFLIGHT OK: TEST ONLY (account 300094796789, us-west-2, ogevia_sv_test, stacks Ogevia-prod-*). Nothing was changed.` It checks: account, region, no "prd/production" in the variables, database name, the checkout is exactly `<SHA>` and clean, application files equal the audited application commit, all four migrations and rollbacks exist, both TEST stacks are settled, free space (150 MB under home for the rollback capture, 1 GB for tooling), the snapshot is an available snapshot of `ogevia-postgres` under 24 hours old, and the database ledger. **Any `STOP:` line: stop and send me the output.**

**3. Database 0141, 0142, 0143, 0144. [APPROVAL: type `DB-TEST-0141-0144`]**
```bash
bash $TC/TEST_PARENT_PORTAL.sh db
```
Each migration runs probe, apply, verify, in one transaction, and **the helper stops at the first failure** (the earlier loop would have carried on). On a stop it prints what is and is not applied: a failed probe or apply changed nothing for that migration; a failed verify means it WAS applied, so run `bash $TC/TEST_PARENT_PORTAL.sh rollback-db <that migration>` and send me the output. A stop can be re-run after it is fixed: migrations already applied and verified are skipped. All four are additive and invisible while both switches are OFF. Expected last line: `DB DONE: 0141 0144 applied and verified`.

**4. API and web, one switch per run. [APPROVAL: type `DEPLOY-TEST-familySigning`, then `DEPLOY-TEST-language`]**
```bash
export OGEVIA_EXTRA_RECIPIENT=footietree@gmail.com,gegemails@yahoo.com      # the TEST email function's approved test addresses, as in the earlier stages
bash $TC/TEST_PARENT_PORTAL.sh deploy familySigning      # 7 routes (stage8s), then web
bash $TC/TEST_PARENT_PORTAL.sh deploy language           # 2 routes (stage8t), then web; run only after the first one printed DEPLOYED AND VERSION CONFIRMED
bash $TC/TEST_PARENT_PORTAL.sh confirm                   # read-only: the served TEST web build must carry <SHA>
```
The default switch list is the set the 2026-12-20 TEST gate accepted (`careDecisions` is NOT on the live TEST API, so it is not listed); if the gate reports a violation it names the switch to add or remove, and you override with `export OGEVIA_SWITCHES_ON=...` (never guess). Each run first checks that its migrations are applied and verified, and prints the capture folder (under `~/ogevia-rollback-refs`). Success ends with `DEPLOYED AND VERSION CONFIRMED (this run): <switch>, release commit <SHA>` (it needs both the `API OK: new Handler code live` line and `the bundle carries commit <SHA>`); a failed run exits non-zero and prints where the capture is. **`confirm` must print `CONFIRMED`; if it does not, record nothing below as TEST-verified.** Send me the output of every command in sections 2 to 4.
Rollback, newest first, each with its own typed word **[APPROVAL]**: `bash $TC/TEST_PARENT_PORTAL.sh rollback language web|routes|api`, then the same for `familySigning` (`ROLLBACK-TEST-WEB`, `ROLLBACK-TEST-ROUTES`, `ROLLBACK-TEST-API`), then `bash $TC/TEST_PARENT_PORTAL.sh rollback-db 0144` (then 0143, 0142, 0141; `ROLLBACK-DB-TEST-<migration>`). A rollback uses the capture recorded for the switch you name (`~/ogevia-rollback-refs/rt2n8-<switch>.done`), never simply the newest folder; if that switch has no completed deploy recorded (for example its deploy stopped part-way), the helper refuses until you set `RT2N8_DIR` to that run's capture folder. After a CloudShell reset, repeat section 1 (same `<SHA>`), then run the rollback with `export RT2N8_DIR=~/ogevia-rollback-refs/rt2n8-<timestamp of that run>`; `~/ogevia-rollback-refs/parent-portal-progress.txt` lists every run, its commit and its capture folder.

**5. Synthetic data and people (office, in the TEST app; no real person).** Clients S1 and S2 (synthetic, same agency; S3 never granted to anyone; client X in a second agency if TEST has one), each with an authorization and service. **S1 needs two completed visits checked out without a signature; S2 needs one**, and for each visit at least one should be older than 48 hours (see "Reminder behaviour" below). Create them with section 3b. People: **parent A** on S1, relationship Mother, signing ticked; **parent B** on S1, relationship Other (specify), signing NOT ticked; **parent C** on S2, relationship Father, signing ticked. A and C must be the two TEST-approved mailboxes (A = `footietree@gmail.com`, C = `gegemails@yahoo.com`; these two are on the TEST email allow-list, a third needs its own approved-recipient run and is not needed). B may use any synthetic mailbox: B receives no email. Each person opens their emailed invitation, sets the password and MFA (existing pool), and signs in once (the reminder only goes to a signed-in, verified signer). In the app, A chooses **Español** in Profile; C never chooses a language.

**Reminder behaviour you are testing (from the code, so you know what is correct).** The reminder job runs with the existing 5-minute sweep. For each signed-in signer with unsigned visits, one row per visit and stage is written: stage "initial" for a visit checked out less than the first interval ago, "first" after the first interval (default 24 h), "second" after the second (default 48 h). There is no waiting for 24 h in the test: a visit already older than 48 h is at stage "second" on the first sweep after the person signs in. A new unsigned visit gives a new "initial" email on a later sweep. Each person gets at most one email per sweep and none while one is still waiting to go; nothing is sent when nothing is waiting, the person is revoked, or email is off in the agency setting; no email carries a client name, caregiver, date, hours or service. **The email language is the language saved on the person's profile, not the browser's: a person who never chose gets English even on a Spanish-language phone.**

**SUPERSEDED 2026-12-21: do not run this checklist. The owner's reported results are in the single register at the end of `docs/ux/REQUIREMENTS-TRACKER.md` (section "Parent Portal pilot: ONE acceptance register"). Kept for history. In it, C is on S2, not S1.**

**6. Acceptance (real site; real phone for items 6, 7, 9; record device, OS, browser, build sha and Pass/fail). Automated proof is in brackets; this is the real-environment check of the same behaviour.**
1. **Signer identity and authority** (`family-relationship-0141.db.test.ts`): the agency's Family access card shows A "Mother, may sign", B "Other: <text>, may not sign", C "Father, may sign"; ticking and unticking signing saves and appears in the audit history; a relationship alone never allows signing; removing a relationship removes signing. Pass/fail: ______
2. **Review & Sign** (`family-signing-0142.db.test.ts`, `family-sign.test.tsx`): A opens Visit History, filter Needs Signature lists S1's two visits; Review & Sign shows the facts and the attestation sentence in Spanish; A signs one with a drawn signature: it moves to Signed and the stored text is the Spanish sentence; A reports the other as "something is wrong": it goes to the office for review, not auto-approved. **S1's authorised / used / remaining hours, payroll and billing state are identical before and after** (record both). B sees no Sign button and the sign route is refused; C cannot open S1's visits; a signed visit cannot be signed again. Pass/fail: ______
3. **Reminders** (`family-signing-reminders-0143.db.test.ts`): after A and C have signed in, within two sweeps (about 10 minutes) A has ONE email and C has ONE email; B has none; next sweep sends nothing new; A's Home shows "N Visits Awaiting Your Signature" and Notifications lists it; once A has answered every S1 visit the alert goes and no further email arrives; the agency's "Checked Out Without Signature" list shows the unsigned visits, with "needs office follow-up" for the over-48-hour ones. Switching the agency email setting off stops new emails. Pass/fail: ______
4. **Reminder language** (`family-signing-reminders-0143.db.test.ts`, "writes the reminder in the language each person chose"): A's email subject is "Una visita espera su firma" (or "N visitas esperan su firma"), body and link text Spanish; C's email (never chose) is English ("A visit is waiting for your signature"); then A switches to English in Profile, the office adds a new unsigned S1 visit (section 3b), and A's NEXT email is English. Neither email contains a client, caregiver, date or hours. Pass/fail: ______
5. **Individual language preferences** (`i18n.test.tsx`, two people on one browser): on ONE browser sign in as A (Spanish), sign out, sign in as C without clearing anything: C sees English, not Spanish, and A's saved choice is unchanged; sign back in as A: Spanish. On a second device A is already in Spanish. The secure-link page (`/confirm-visit`) shows its own EN | ES switch. Pass/fail: ______
6. **Mobile navigation** (`family-app.test.tsx`): on a real iPhone and Android the bottom bar shows Home, Schedule, Request Care, Visit History and **More**; More lists Notifications (with the unread count), My Access, Help / Contact and Profile; no sideways scroll; tap targets comfortable; language switch reachable. Pass/fail (iPhone): ______  (Android): ______
7. **NFC regression** (`nfc-qr-visit-0124.db.test.ts`, sticker-preview test in the 0140 file): with a TEST sticker on S1, A (signed in) scans it and lands on S1 Home; signed out, A signs in and lands on S1 Home; B scanning S1's sticker after being removed from S1 gets the one generic message; a synthetic assigned **caregiver** scans the same sticker and gets the normal Verify Visit screen and Start visit unchanged; a staff account opens the normal staff app, never the family portal. Pass/fail (iPhone): ______  (Android): ______
8. **Access isolation** (`tenant-isolation-sweep.db.test.ts`, 0140/0142/0143 isolation tests): A cannot open S2's schedule, visits or signing page (type its id): "No access"; C cannot open S1's; parents of another agency X see nothing of S1; staff of another agency cannot see S1's family access or signing list; a revoked person is refused at once on every route including the sign route; the old secure signing link for an S1 visit still works for whoever the office sent it to. Pass/fail: ______
9. **Spanish read-through** (a qualified bilingual reader, not the developer): Home, Visit History, Review & Sign (above all the attestation sentence and the report-a-problem wording), the reminder email, My Access, Help, the secure-link page. Record corrections; nothing in Spanish is released until this passes. Pass/fail: ______
Send me the filled-in list (and screenshots if you have them). I then record the results in R60 and R63 to R67 and mark only what passed as TEST-verified. Other email, SMS and passwordless sign-in are not part of this acceptance.
