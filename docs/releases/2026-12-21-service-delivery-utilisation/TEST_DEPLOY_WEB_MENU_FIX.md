# TEST web-only deploy: Parent Portal phone menu fix (owner-approved 2026-12-23)

Scope: AWS TEST only. Web build only. No migration, no API deploy, no switch change (serviceDelivery stays OFF). Production (`app.ogevia.com`, `Ogevia-prd-*`) is not touched.
Application commit with the fix: `64f564a0` (pin `PROPOSED_INTEGRATED_PINS_64f564a0.json`). Later commits on the branch add only docs and tests.
Run in your CloudShell, one block at a time. Stop at the first line that says STOP or fails, and send me that output.

1. Get the code and check the pin (must print PINS OK):
```bash
cd /tmp/ogevia && git fetch origin claude/test-time-determinism && git checkout --detach FETCH_HEAD && git status --short && git log -1 --oneline
```
```bash
python3 docs/releases/2026-12-21-service-delivery-utilisation/integrated_pins.py check --pins docs/releases/2026-12-21-service-delivery-utilisation/PROPOSED_INTEGRATED_PINS_64f564a0.json
```
Expected: no files listed by `git status`, the log line is the newest commit of `claude/test-time-determinism` (the check below proves the application files match the pin), and the check ends `PINS OK`.

2. Settings for this shell (a fresh CloudShell has lost these):
```bash
export REPO=/tmp/ogevia AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER="" OGEVIA_DEPLOY_APPROVAL=owner-2026-12-23-menu-fix OGEVIA_RELEASE_COMMIT=$(git rev-parse HEAD)
```
```bash
export WORK=${WORK:-/tmp/r2work}; for d in "$WORK"/node-v22.*-linux-*/bin; do [[ -d "$d" ]] && export PATH="$d:$PATH"; done; node --version
```

3. Publish the web build to TEST (builds for TEST, uploads, refreshes CloudFront):
```bash
cd $REPO && VITE_APP_VERSION="$OGEVIA_RELEASE_COMMIT" bash infra/aws/scripts/deploy-test-slice.sh web
```

4. After about one minute, the read-only check (must end POST-DEPLOY CHECK OK):
```bash
sleep 60; bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_POST_DEPLOY_CHECK.sh $OGEVIA_RELEASE_COMMIT off
```

5. Your check 7, on a real phone, in a private window, with a Parent sign-in:
   - Bottom bar shows exactly: Home, Schedule, Request, Visits, More.
   - More shows exactly: Notifications, Access, Profile, Help (and Sign out), none of the four bar items repeated.
   - Repeat after switching the language to Español.
   - On a tablet (about 768 px or wider) the sidebar shows all eight and no More button.
   Report: 7 PASS or 7 FAIL, with a screenshot of any failure.

Rollback (only if I say so): the previous web build is recorded in the TEST_APPLY_DEPLOY_0156 capture; do not run anything else first.
