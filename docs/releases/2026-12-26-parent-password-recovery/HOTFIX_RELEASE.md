# Production web hotfix: sign-in handshake 10 -> 75 minutes

Branch `claude/hotfix-signin-handshake` = production as of 2026-12-26 (`1e23169d`, confirmed from the app.ogevia.com bundle) plus the sign-in page hint, the working Español switch (PR 180) and their release pin.
**Do not merge this branch into main**; main has the same changes through PR 180.

Status: see the PR 180 demo check for the change itself. This branch is NOT deployed.

Web files only: no database, API, IAM or Cognito change. The web step's safety gate still asks for a manual database snapshot under 24 hours old (step 2 creates one).

In AWS CloudShell (us-west-2), with Node 22 and pnpm as in section 0 of `docs/releases/2026-12-01-production-readiness/RELEASE_NIGHT.md`:

```bash
git clone -q https://github.com/socalcaresservices/CarelikGlobal.git /tmp/hf && cd /tmp/hf && git checkout -q claude/hotfix-signin-handshake && pnpm install --frozen-lockfile
```

```bash
SNAP=ogevia-prd-hotfix-$(date -u +%Y%m%d%H%M); aws rds create-db-snapshot --db-instance-identifier ogevia-prod-postgres --db-snapshot-identifier "$SNAP" --query DBSnapshot.Status --output text && aws rds wait db-snapshot-available --db-snapshot-identifier "$SNAP" && export OGEVIA_PRD_SNAPSHOT=$SNAP
```

```bash
export REPO=/tmp/hf WORK=/tmp/prdwork/signin-page OGEVIA_RELEASE_COMMIT=$(git -C /tmp/hf rev-parse HEAD) OGEVIA_DEPLOY_APPROVAL=OWNER-GO-PRD-SIGNIN-PAGE
```

```bash
bash infra/aws/scripts/production-r2-release.sh web
```

It asks you to type `PUBLISH-PRODUCTION-WEB`. Success line: `PRODUCTION WEB PUBLISHED`.

Rollback (same tab):

```bash
bash infra/aws/scripts/production-r2-release.sh rollback-web
```

Check after publishing: the sign-in page shows the first-time hint, Español changes it, and sign-in works.
