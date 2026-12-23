# TEST: migration 0157 and the Owner/Management Parent Portal section (owner-run in CloudShell; PREPARED, NOT RUN)

Prepared 2026-12-23 at the owner's request ("Prepare TEST runbook"). **This is the runbook only. Nothing in it has been run, and the owner's explicit go-ahead is still needed to run it.** This session has no AWS CLI, no TEST database connection and may not run `cdk deploy`. TEST only (`ogevia_sv_test`, stacks `Ogevia-prod-*`). Never touches `Ogevia-prd-*` or `ogevia_prd`. `serviceDelivery` stays OFF.

## What changes
1. **Database (0157):** adds `family_representatives.last_seen_at`; replaces `family_me` (same answer for a parent; it also records last seen, at most every 15 minutes, and records nothing during a preview); adds read-only `list_family_parents`, `list_family_responses`, `list_family_activity` and `begin_family_preview`. No table is dropped, no data is rewritten. Rollback restores the 0141 `family_me` and removes the rest.
2. **API:** new Handler code and 3 signed-in read-only routes `GET /v1/family-office/parents|responses|activity`, behind a NEW switch `parentPortalOffice` (OFF in every environment config; this runbook turns it ON in TEST only). The preview is a parameter on the existing family GET routes, honoured only for staff who manage that agency's parents. The reviewed production `familyAccess` / `familySigning` release is NOT widened (guard test passes).
3. **Web:** staff menu "Parent Portal" (Approvals group) with tabs Parents, Signatures, Requests and problems, Activity, and the read-only preview; C3.6 names on Coverage readiness and the Home expiring list.
4. **Tooling in this release:** `TEST_R2_N8_SWITCH.sh` and `diff_gate_rt2.py` gained stage `stage8v` (parentPortalOffice, 3 routes); `TEST_POST_DEPLOY_CHECK.sh` checks the 3 routes (401 = on); `TEST_PENDING_LEDGER.sh` and `VERIFY_PENDING.sql` know 0157. All covered by tests and the pin.

Release source: branch `claude/test-time-determinism` (PR #160). Application commit `8a2265b04267cab4e9309e2a16489b8f4248b982`. Pin `PROPOSED_INTEGRATED_PINS_8a2265b0.json` (54 pending migrations 0103-0157, 398 routes). Before you start, GitHub CI must be green on the commit you check out.

## 1. Check out and verify the pin (read-only)
```bash
[ -d /tmp/ogevia/.git ] || git clone https://github.com/socalcaresservices/CarelikGlobal.git /tmp/ogevia
cd /tmp/ogevia && git fetch origin claude/test-time-determinism && git checkout --detach origin/claude/test-time-determinism
git status --porcelain            # must print nothing
python3 docs/releases/2026-12-21-service-delivery-utilisation/integrated_pins.py check --pins docs/releases/2026-12-21-service-delivery-utilisation/PROPOSED_INTEGRATED_PINS_8a2265b0.json   # PINS OK
export TC=docs/releases/2026-11-20-test-plan/toolchain OGEVIA_DEPLOY_APPROVAL=owner-2026-12-23-0157
```
(If git asks for credentials, type the token only at git's own prompt.)

## 2. Database first: 0157 (one transaction with its ledger row)
The ledger tool needs a database connection; `TEST_DB_SESSION.sh` opens it for one command and forgets the credential. Without it the tool stops with "PGDATABASE must be ogevia_sv_test".
```bash
export OGEVIA_TEST_SNAPSHOT=your-snapshot-id   # the id of a FRESH RDS snapshot of ogevia-postgres, no angle brackets
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh probe 0157      # read-only: needs 0156 recorded, 0157 absent
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh apply 0157
bash $TC/TEST_PENDING_LEDGER.sh verify 0157      # ledger row with the file checksum; object check "parent portal office section present" true
```

## 3. API and web (the new switch ON, serviceDelivery stays OFF)
```bash
export REPO=/tmp/ogevia OGEVIA_RELEASE_COMMIT=$(git rev-parse HEAD) OGEVIA_APP_BASE=8a2265b04267cab4e9309e2a16489b8f4248b982
export WORK=/tmp/r2work && mkdir -p $WORK
export OGEVIA_EXTRA_RECIPIENT=footietree@gmail.com,gegemails@yahoo.com
export OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn,coverageReadiness,seriesDecisions,staffDuplicates,importRollback,operationsReadiness,emailBounce,familyAccess,familySigning,language
export RT2N8_DIR=$HOME/ogevia-rollback-refs/rt2n8-parentPortalOffice-$(date +%Y%m%d%H%M)
OGEVIA_SWITCH=parentPortalOffice bash $TC/TEST_R2_N8_SWITCH.sh      # asks for DEPLOY-TEST-parentPortalOffice
bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_POST_DEPLOY_CHECK.sh $OGEVIA_RELEASE_COMMIT off     # ends POST-DEPLOY CHECK OK
```
The switch list is the one the 0156 runbook used (what TEST runs today), without `serviceDelivery`; `serviceDelivery` must stay OFF (the check expects its ten routes to answer 404 and the three new routes 401). Run step 2 first: the post-deploy check expects the ledger to end at 0157 with thirteen rows for 0145-0157. If the switch tool stops at its expected-additions gate, STOP and send me the output; do not work around it.

## Rollback (newest first; TEST only)
```bash
OGEVIA_SWITCH=parentPortalOffice bash $TC/TEST_R2_N8_SWITCH.sh rollback-web
OGEVIA_SWITCH=parentPortalOffice bash $TC/TEST_R2_N8_SWITCH.sh rollback-routes
OGEVIA_SWITCH=parentPortalOffice bash $TC/TEST_R2_N8_SWITCH.sh rollback-api
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh rollback 0157     # restores family_me and removes the new functions, the column and the ledger row atomically
```

## Owner checks after it passes (about 10 minutes, TEST; report as 1 PASS, 2 FAIL ... with screenshots of failures)
1. Sign in as the Owner/Manager. The menu shows **Parent Portal** (Approvals). A caregiver sees no such entry.
2. **Parents** tab: every parent you invited appears once per client, with the client's name, relationship, status, can sign, sees hours, first sign-in and last seen. A parent who has never signed in shows "Invited, not signed in yet".
3. Resend on a row sends the invitation again; Revoke asks to confirm, then the row disappears. Choose a client under "Invite or change access" and the existing Family access card appears.
4. **Preview portal** on a row opens the real Parent Portal inside your Owner screen with the yellow read-only bar, still signed in as you. Home, Schedule, Visit History, Notifications, My Access, Help show that parent's data. Request Care and Review and sign show "Not available in a preview"; there is no Sign out and no Language switch. **Close preview** returns to the list.
5. After a preview: that parent still shows "Invited, not signed in yet" if they never signed in, and the **Activity** tab lists "Portal previewed by staff (read-only)".
6. **Signatures** tab: waiting/signed panel and Signed documents (signer, relationship, method, time, link to the visit record, View signature).
7. **Requests and problems** tab: reported problems with the parent's own words, then the Shift requests page.
8. A real parent sign-in still works as before (phone menu: Home, Schedule, Request Care, Visit History, More), and after it the Parents tab shows a last-seen time.
9. Coverage readiness and Home "expiring authorization" show the client's name (not only the code) for you.

Evidence so far is LOCAL only (database tests through the real handler, web unit tests, infra guard tests, pin check). The new section has not been opened in a real browser by anyone. Nothing here is verified on TEST, and nothing may be marked Owner Accepted until you confirm.
