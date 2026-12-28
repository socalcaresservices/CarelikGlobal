# January cleanup: hosted Owner preview (PLAN ONLY)

Status, 2026-12-28: **proposed**. Nothing has been created, deployed, migrated or changed in AWS.
Facts below come from the repository. **None has been checked against the live AWS account.**

## Verdict
An isolated preview looks supportable on the existing AWS TEST infrastructure, with no new server,
**if** TEST really uses the `ogevia-postgres` instance (step 1 checks this).

It cannot share TEST's database: migrations 0170 and 0171 change who is blocked and who sees what,
for everyone in that database.

## Design
| Part | Preview | Shared with TEST or Production |
|---|---|---|
| Web | New private S3 bucket and CloudFront, default `*.cloudfront.net` address, no DNS | Nothing |
| Sign-in | New Cognito pool, admin-created users only, authenticator-app code required | Nothing |
| API | New Lambda and HTTP API (`Ogevia-preview-*`) | Uses the existing app security group (also used by Production), unchanged |
| Data | New database `ogevia_preview` on `ogevia-postgres`, all migrations including 0170/0171, synthetic seed | TEST's instance (CPU, memory, connections), not its data |
| Database login | Existing TEST app secret | TEST. Avoids editing the Secrets Manager endpoint policy, which Production also uses |
| Files (signatures, documents, logo) | Existing TEST evidence bucket, preview agency's folder only | TEST bucket: new synthetic objects are added; none are changed |
| Email, SMS, invitations | Off (SMS mock) | Nothing |

Access: one Owner sign-in, plus one synthetic sign-in per role (Admin, Manager, Scheduler, Caregiver,
Family) so permissions can be checked. Works in a desktop or phone browser.

## Trade-offs to accept
- The preview API holds a login that can also reach TEST's database. Its configuration points only at
  `ogevia_preview`. The alternative, a separate secret, requires a change to the shared endpoint policy.
- A heavy preview session would use the same small instance TEST uses (db.t4g.micro).
- Synthetic files stay in the TEST bucket, which keeps versions.
- Inviting people and sending messages cannot be reviewed there.

## Cost (estimates from repository records, us-west-2)
| Item | Added per month |
|---|---|
| Database server | $0 (existing instance) |
| Lambda, HTTP API, S3, CloudFront, logs, one reviewer | under $1 |
| Cognito, a few users | $0 (free tier; confirm on the AWS pricing page) |
| New secrets, network endpoints, alarms | $0 (none) |
| **Total** | **under $1** |

Fallback if TEST is on Production's instance: a separate database server, about $20 a month. I would not
put the preview database on Production's instance.

## Step 1: read-only check (Owner, AWS CloudShell, us-west-2)
Shows names and addresses only. It changes nothing and prints no passwords or keys.

```bash
for f in $(aws lambda list-functions --query "Functions[?starts_with(FunctionName,'Ogevia-prod-ServiceVerificationApi-Handler')].FunctionName" --output text); do
  aws lambda get-function-configuration --function-name "$f" \
    --query "Environment.Variables.[DB_NAME,DB_HOST,DB_SECRET_ARN]" --output text
done
aws rds describe-db-instances \
  --query "DBInstances[].[DBInstanceIdentifier,Endpoint.Address,DBInstanceClass]" --output text
aws ec2 describe-vpc-endpoints \
  --query "VpcEndpoints[?contains(ServiceName,'secretsmanager')].PolicyDocument" --output text
```

Pass: TEST's `DB_HOST` is `ogevia-postgres`, and the endpoint policy lists `ogevia/test/database/app`.

## After step 1
1. Claude builds locally: a `preview` environment in CDK that fails the build if it names a Production
   resource or TEST's database, a setup script, a synthetic seed and tests.
2. Claude shows the exact resource list (template diff) and costs.
3. **Owner approval** for that specific list.
4. Owner runs the script in CloudShell. Claude has no AWS access.
5. Check sign-in, each role, cross-office denial, desktop and phone. Send the URL.

Later changes reach the preview only when the script is run again.

## Removal
Delete the `Ogevia-preview-*` stacks and drop `ogevia_preview`. Both need approval when the time comes.

## What "all January changes" means today
The preview builds from the integrated branch. Office fixes and service eligibility are still being
built; C1, C3, S4, S5 and mobile checks are not finished. An early preview would be incomplete.
