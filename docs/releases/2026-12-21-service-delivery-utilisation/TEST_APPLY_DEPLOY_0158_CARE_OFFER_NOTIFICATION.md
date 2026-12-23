# TEST runbook: 0158 "Send offer" notifies the caregiver (database plus web only; no API, no switch)

**Owner request 2026-12-23:** when the office clicks Send offer on a care request, the caregiver must get a notification in the Caregiver Portal and be able to accept or decline. **Status: PREPARED, NOT RUN. TEST only. Production untouched.**

## What changes
- **Database 0158:** `send_care_offer` also writes ONE in-app notification (category `care_offer`, link `/availability`) for the offered caregiver's linked, active login. Text = service and local date and time only (never the client's name, code or address). In-app only: no email, no text. A caregiver with no linked login gets no notification; the offer and its secure link still work. `list_user_notifications` accepts the new category. Rollback restores both functions and keeps notifications already written (append-only history).
- **Web:** the caregiver's notification centre shows the new item with an **Accept or decline** button that opens Availability, where the existing Accept and Decline buttons answer the offer. English and Spanish text.
- **Not changed:** no API route, no release switch, no email or text, no authorization, schedule or billing logic.
- **Evidence so far is LOCAL only:** database tests (notification written once per caregiver, text has no client identifiers, caregiver sees it and the offer and can accept, unlinked caregiver gets none, no email/text queued, permissions and tenants unchanged, rollback), the same flow through the real handler, a web unit test, the owner tool's object check. Nothing is verified on TEST.

## 1. Database (guided, fail-closed). Use the snapshot you take now (the tool refuses one older than 24 hours).
```bash
[ -d /tmp/ogevia/.git ] || git clone https://github.com/socalcaresservices/CarelikGlobal.git /tmp/ogevia
cd /tmp/ogevia && git fetch -q origin claude/test-time-determinism && git checkout -q --detach RELEASE_COMMIT_HERE
export TC=docs/releases/2026-11-20-test-plan/toolchain REL=$(git rev-parse HEAD) OGEVIA_DEPLOY_APPROVAL=owner-2026-12-23-0158
bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_SNAPSHOT.sh create      # prints the new snapshot id
export OGEVIA_TEST_SNAPSHOT=PASTE_THE_PRINTED_ID_HERE
R=docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_RUN_MIGRATION.sh
bash $R preflight ; bash $R probe ; bash $R apply
```
Replace `RELEASE_COMMIT_HERE` with the full commit given with this runbook. `apply` re-runs the probe and asks you to type `APPLY-0158-TEST`.

## 2. Web (TEST only, web only)
```bash
cd /tmp/ogevia && export REPO=/tmp/ogevia OGEVIA_RELEASE_COMMIT=$(git rev-parse HEAD) WORK=/tmp/r2work OGEVIA_DEPLOY_APPROVAL=owner-2026-12-23-0158 && mkdir -p $WORK
bash docs/releases/2026-11-20-test-plan/toolchain/TEST_WEB_FIX.sh      # asks for its typed confirmation
bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_POST_DEPLOY_CHECK.sh $OGEVIA_RELEASE_COMMIT off     # ends POST-DEPLOY CHECK OK (ledger 0158, fourteen rows)
```

## Rollback (TEST only)
`bash docs/releases/2026-11-20-test-plan/toolchain/TEST_WEB_FIX.sh rollback-web`, then `bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh rollback 0158` (needs `OGEVIA_DEPLOY_APPROVAL`).

## Owner checks after it passes (about 5 minutes, TEST; report as 1 PASS, 2 FAIL ... with screenshots)
1. Office: open a **New request**, click **Send offer** to two caregivers whose records are linked to a login.
2. Each of those caregivers: the Caregiver Portal shows a new notification ("Care opportunity: accept or decline") with service and date/time, no client name or code. It opens **Availability**.
3. On Availability the offer is listed; **Accept** works and the office sees the response under Responses.
4. A third caregiver who was not offered the work sees nothing.
5. A caregiver with no login (if you have one): the offer is still sent and the office link still appears; no error.
