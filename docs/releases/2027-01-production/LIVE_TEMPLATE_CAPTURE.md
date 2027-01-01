# Read-only capture: does the repository match production?

The release records say what production serves. This capture reads what it actually serves, so the repository can be compared line by line before anyone deploys from `main`.
It changes nothing. Templates hold resource names and settings; passwords and keys are parameters and their values are not included.

In AWS CloudShell (US West, Oregon):

```bash
rm -rf /tmp/og && mkdir -p /tmp/og && cd /tmp/og && for s in $(aws cloudformation describe-stacks --region us-west-2 --query "Stacks[?starts_with(StackName,'Ogevia-prd-')].StackName" --output text); do aws cloudformation get-template --region us-west-2 --stack-name "$s" --template-stage Original --query TemplateBody --output json > "$s.json"; done && zip -q -FS ~/ogevia-prd-templates.zip ./*.json && ls -l ~/ogevia-prd-templates.zip && cd ~
```

Then **Actions → Download file**, enter `ogevia-prd-templates.zip`, and attach the downloaded file to the Claude session.

Comparison (engineering): `infra/aws/scripts/production-template-drift.py <live.json> <synthesized.json>` for each stack. Every difference is either fixed in the code or recorded as accepted
before a deploy is allowed (`docs/releases/2026-11-15-cdk-branch-alignment/PLAN.md`, Stage 3).

Recorded, not yet confirmed against the account: the SES sender identity (`admin@` address identity or the domain identity) and the logical ids of the six repair routes.
