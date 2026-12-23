# TEST web-only deploy: Parent Portal phone menu fix (owner-approved 2026-12-23)

Scope: AWS TEST only. Web build only. No migration, no API deploy, no switch change (serviceDelivery stays OFF). Production (`app.ogevia.com`, `Ogevia-prd-*`) is not touched.
Application commit with the fix: `64f564a0` (pin `PROPOSED_INTEGRATED_PINS_64f564a0.json`). Later commits on the branch add only docs and tests.
Run in your CloudShell, one block at a time. Stop at the first line that says STOP or fails, and send me that output.

A CloudShell that was reset has no checkout, no node and no packages: steps 1 to 3 rebuild them. (If `/tmp/ogevia` already exists, step 1 skips the clone.)

1. Get the code. The repository is private: git asks for your GitHub user name and a personal access token with read access to this repository. Type them only at git's prompt, never anywhere else.
```bash
export WORK=/tmp/r2work REPO=/tmp/ogevia; mkdir -p $WORK; [ -d $REPO/.git ] || git clone --filter=blob:none https://github.com/socalcaresservices/CarelikGlobal.git $REPO
```
```bash
cd $REPO && git fetch origin claude/test-time-determinism && git checkout --detach FETCH_HEAD && git status --short && git log -1 --oneline
```
```bash
python3 docs/releases/2026-12-21-service-delivery-utilisation/integrated_pins.py check --pins docs/releases/2026-12-21-service-delivery-utilisation/PROPOSED_INTEGRATED_PINS_64f564a0.json
```
Expected: no files listed by `git status`, the log line is the newest commit of `claude/test-time-determinism`, and the check ends `PINS OK` (it proves the application files match the pin).

2. Settings for this shell:
```bash
export REPO=/tmp/ogevia WORK=/tmp/r2work AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER="" OGEVIA_DEPLOY_APPROVAL=owner-2026-12-23-menu-fix OGEVIA_RELEASE_COMMIT=$(git -C /tmp/ogevia rev-parse HEAD) COREPACK_HOME=/tmp/r2work/corepack XDG_CACHE_HOME=/tmp/r2work/cache npm_config_cache=/tmp/r2work/npm-cache COREPACK_ENABLE_DOWNLOAD_PROMPT=0; echo $OGEVIA_RELEASE_COMMIT
```

3. Node 22 and the web packages (checked download, same versions as the earlier runs; a few minutes):
```bash
case "$(uname -m)" in x86_64) arch=x64;; aarch64) arch=arm64;; esac; archive="node-v22.23.5-linux-$arch.tar.xz"; curl -fsS --retry 3 --max-time 180 "https://nodejs.org/dist/v22.23.5/$archive" -o "$WORK/$archive" && curl -fsS --max-time 60 https://nodejs.org/dist/v22.23.5/SHASUMS256.txt -o "$WORK/node-sums" && awk -v f="$archive" '$2==f' "$WORK/node-sums" > "$WORK/node-check" && (cd "$WORK" && sha256sum --check node-check) && tar -xJf "$WORK/$archive" -C "$WORK" && export PATH="$WORK/${archive%.tar.xz}/bin:$PATH"; node --version
```
```bash
mkdir -p $WORK/bin && corepack enable --install-directory $WORK/bin && export PATH="$WORK/bin:$PATH" && corepack pnpm@9.15.4 --dir $REPO install --frozen-lockfile --filter "@carelik/web..." --store-dir $WORK/store --prefer-offline && ls $REPO/apps/web/node_modules/.bin/vite
```
Expected: `v22.23.5`, `OK` next to the node archive name, and the path of `vite` at the end. If either block fails, send me the last lines.

4. Publish the web build to TEST (builds for TEST, uploads, refreshes CloudFront):
```bash
cd $REPO && VITE_APP_VERSION="$OGEVIA_RELEASE_COMMIT" bash infra/aws/scripts/deploy-test-slice.sh web
```

5. After about one minute, the read-only check (must end POST-DEPLOY CHECK OK):
```bash
sleep 60; bash docs/releases/2026-12-21-service-delivery-utilisation/cloudshell/TEST_POST_DEPLOY_CHECK.sh $OGEVIA_RELEASE_COMMIT off
```

6. Your check 7, on a real phone, in a private window, with a Parent sign-in:
   - Bottom bar shows exactly: Home, Schedule, Request, Visits, More.
   - More shows exactly: Notifications, Access, Profile, Help (and Sign out), none of the four bar items repeated.
   - Repeat after switching the language to Español.
   - On a tablet (about 768 px or wider) the sidebar shows all eight and no More button.
   Report: 7 PASS or 7 FAIL, with a screenshot of any failure.

Rollback (only if I say so): the previous web build is recorded in the TEST_APPLY_DEPLOY_0156 capture; do not run anything else first.
