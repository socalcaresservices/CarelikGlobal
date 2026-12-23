# TEST runbook: 0159 Close request (database, API route and web; the existing `careDecisions` switch stays ON; `serviceDelivery` stays OFF)

**Owner request 2026-12-23:** build the Close request action, so an approved or offered request nobody can cover can be closed from the Shift requests page.

## What changes
- **Database 0159:** adds the decision `closed` to `decide_care_request` and relaxes the two decision check constraints to allow it. A request that is New request, Offered to caregivers, Caregiver available needs assignment or Coverage needed can be closed with an internal reason (3 to 300 characters). Status becomes closed, offers still waiting are cancelled, and it is audited (event `request_closed_by_office`, audit `care_request.closed`).
- **API:** the existing route `POST /v1/care-requests/{requestId}/decision` accepts `decision: "close"` (reason required). No new route, no new switch; the route is already behind `careDecisions` (ON in TEST). The API therefore needs a code-only deploy: the switch tool gained a code-only stage `closeRequest` (stage8w, no route, no schedule, no variable) because it refuses to redeploy `careDecisions` while that switch is already ON.
- **Web:** a **Close request** button on unresolved rows with a reason box ("office only"); a closed request reads **Closed by the office** and has a filter.
- **Not changed:** an assigned or filled request cannot be closed here (it owns a shift and reserved time; it is cancelled through the existing shift flow). Nothing is released because only Assign reserves time. The family sees the status Closed and **never the reason**, and no message is queued to the family. No authorization, schedule or billing logic.
- **Evidence so far is LOCAL only:** database tests (10), real-handler tests (3), web tests, full suites and CI. Nothing is deployed.

## 1. Database (guided, fail-closed). Take a fresh snapshot now (the tool refuses one older than 24 hours).
```bash
unset REPO OGEVIA_RELEASE_COMMIT WORK OGEVIA_DEPLOY_APPROVAL OGEVIA_TEST_SNAPSHOT TC REL
[ -d /tmp/ogevia/.git ] || git clone https://github.com/socalcaresservices/CarelikGlobal.git /tmp/ogevia
cd /tmp/ogevia && git fetch -q origin claude/test-time-determinism && git checkout -q --detach RELEASE_COMMIT_HERE
export TC=docs/releases/2026-11-20-test-plan/toolchain REL=$(git rev-parse HEAD) OGEVIA_DEPLOY_APPROVAL=owner-2026-12-23-0159
bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_SNAPSHOT.sh create      # prints the new snapshot id
export OGEVIA_TEST_SNAPSHOT=PASTE_THE_PRINTED_ID_HERE
R=docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_RUN_MIGRATION.sh
bash $R preflight ; bash $R probe
bash $R apply     # separate paste: asks you to type APPLY-0159-TEST
```

## 2. API (code-only stage `closeRequest`; the route accepts "close"), then web
The ON list must name every switch that is ON in TEST now (a switch deploy turns off any switch not listed): the list below is what TEST runs today, including `careDecisions`, without `serviceDelivery`.
```bash
cd /tmp/ogevia && export REPO=/tmp/ogevia OGEVIA_RELEASE_COMMIT=$(git rev-parse HEAD) OGEVIA_APP_BASE=e7354e7f28687dfbe186bdc45a70fb581ec1bf3e WORK=/tmp/r2work && mkdir -p $WORK
export OGEVIA_EXTRA_RECIPIENT=footietree@gmail.com,gegemails@yahoo.com
export OGEVIA_SWITCHES_ON=homeLabels,authorizationWorklist,signatureEmail,serviceAddresses,caregiverSignIn,coverageReadiness,seriesDecisions,staffDuplicates,importRollback,operationsReadiness,emailBounce,familyAccess,familySigning,language,parentPortalOffice,careDecisions
export RT2N8_DIR=/tmp/r2work/rollback-refs/rt2n8-closeRequest-$(date +%Y%m%d%H%M)
OGEVIA_SWITCH=closeRequest bash $TC/TEST_R2_N8_SWITCH.sh      # asks for DEPLOY-TEST-closeRequest
bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_POST_DEPLOY_CHECK.sh $OGEVIA_RELEASE_COMMIT off     # ends POST-DEPLOY CHECK OK (ledger 0159, fifteen rows)
```
The rollback copy goes under `/tmp/r2work` (home is nearly full): archive it into home afterwards with the xz command given in chat.

## Rollback (TEST only, newest first)
```bash
OGEVIA_SWITCH=closeRequest bash $TC/TEST_R2_N8_SWITCH.sh rollback-web
OGEVIA_SWITCH=closeRequest bash $TC/TEST_R2_N8_SWITCH.sh rollback-routes
OGEVIA_SWITCH=closeRequest bash $TC/TEST_R2_N8_SWITCH.sh rollback-api
bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh rollback 0159     # restores the 0138 function and constraints; a closed decision is cleared (the request stays closed; events and audit keep who and why)
```

## Owner checks after it passes (about 5 minutes, TEST; report as 1 PASS, 2 FAIL ... with screenshots of failures)
1. Shift requests: a New request, an Offered request and a Coverage needed request each show **Close request**. An Assigned or Filled request does not.
2. Click **Close request** on an approved request nobody can cover: a reason box says the family does not see the reason; **Confirm close** stays disabled until you type 3 or more characters.
3. After **Confirm close** the green note appears, the row reads **Closed by the office**, and the request moves to Closed. Opening it shows the reason as office-only.
4. The family link for that client shows the request as Closed with **no reason**.
5. If a close is refused, a red message gives the reason (send me its exact text).
