# TEST runbook: 0160 Close request safety fix (database and web only; no API, no switch)

**Why:** the independent read of PR #160 found that 0159 let the office close a **Coverage needed** request whose caregiver had called out. That request still owns its shift and reserved authorized time, so Close would have left a scheduled shift and locked hours attached to a closed request. 0160 refuses Close (database error OGC09) whenever the request has a shift. The web hides **Close request** for such a request.

## What changes
- **Database 0160:** replaces `ogevia_api.decide_care_request` (same signature). No data change.
- **Web:** the Close request button is not shown when the request has an assigned caregiver name. No API change (the route already passes the database message to the screen).
- **Evidence so far is LOCAL only.** Nothing is deployed.

## 1. Database (guided, fail-closed): fresh snapshot, then probe and apply
```bash
unset REPO OGEVIA_RELEASE_COMMIT OGEVIA_APP_BASE WORK OGEVIA_DEPLOY_APPROVAL OGEVIA_TEST_SNAPSHOT TC REL
[ -d /tmp/ogevia/.git ] || git clone -q https://github.com/socalcaresservices/CarelikGlobal.git /tmp/ogevia
cd /tmp/ogevia && git fetch -q origin claude/test-time-determinism && git checkout -q --detach RELEASE_COMMIT_HERE
export TC=docs/releases/2026-11-20-test-plan/toolchain REL=$(git rev-parse HEAD) OGEVIA_DEPLOY_APPROVAL=owner-2026-12-23-0160
export OGEVIA_TEST_SNAPSHOT=$(bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_SNAPSHOT.sh create | tee /dev/stderr | awk '/^created /{print $2}')
R=docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_RUN_MIGRATION.sh
bash $R preflight && bash $R probe
bash $R apply     # separate paste: asks you to type APPLY-0160-TEST
```
`RELEASE_COMMIT_HERE` is replaced with the full commit given in chat.

## 2. Web (TEST only)
```bash
cd /tmp/ogevia && export REPO=/tmp/ogevia OGEVIA_RELEASE_COMMIT=$(git rev-parse HEAD) WORK=/tmp/r2work OGEVIA_DEPLOY_APPROVAL=owner-2026-12-23-0160 && mkdir -p $WORK
bash docs/releases/2026-11-20-test-plan/toolchain/TEST_WEB_FIX.sh      # asks for PUBLISH-TEST-WEB
bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_POST_DEPLOY_CHECK.sh $OGEVIA_RELEASE_COMMIT off     # ends POST-DEPLOY CHECK OK (ledger 0160, sixteen rows)
```

## Rollback (TEST only)
`bash docs/releases/2026-11-20-test-plan/toolchain/TEST_WEB_FIX.sh rollback-web`, then `bash $TC/TEST_DB_SESSION.sh bash $TC/TEST_PENDING_LEDGER.sh rollback 0160` (needs `OGEVIA_DEPLOY_APPROVAL`). The rollback restores the 0159 function and therefore the defect.

## After it passes
No owner test is required for acceptance: the database tests reproduce the real assign-then-call-out state. Optional spot check: a Coverage needed request after a call-out shows no **Close request** button.
