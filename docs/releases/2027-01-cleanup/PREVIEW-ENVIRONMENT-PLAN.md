# January cleanup: hosted Owner preview (PLAN ONLY)

Status, 2026-12-28: **proposed**. Nothing has been created, deployed, migrated or changed in AWS.
Facts below come from the repository. **None has been checked against the live AWS account.**

## Recommendation
**Option A with file uploads off**, if the live check passes. Choose **B** if you want the preview to be
technically unable to reach TEST data; configuration is all that keeps A away from it.

## Decision table
| | A. Reuse AWS TEST (recommended) | B. Own database server | C. Screenshots only |
|---|---|---|---|
| Clickable | Yes | Yes | No |
| New | Web bucket, CloudFront, Cognito pool, Lambda, HTTP API, IAM role, logs, one database | A, plus a db.t4g.micro server, its own login and security group, its own file bucket if the network allows it | Nothing |
| Reused | TEST database server, TEST app login secret, VPC, app security group, network endpoints | VPC, app security group, network endpoints | Local harness |
| TEST data | Separate database; the login could still reach TEST's | Not reachable: different server and login | Not touched |
| TEST users | Share server capacity | No effect expected | No effect |
| Production | No change planned | No change planned | No effect |
| Added cost per month | under $1 | about $21 to $25 | $0 |
| Main risk | Login and capacity shared with TEST | Cost; more to set up and remove | You cannot try the workflows |

A second address or path on TEST's existing CloudFront is **not** isolation. Checked on the public site
today: `demo.ogevia.com` and `d2xumch5w0izfg.cloudfront.net` serve the same build, API and sign-in pool.

```
Owner browser (desktop or phone)
  -> new CloudFront -> new web bucket
  -> new Cognito pool (sign-in)
  -> new HTTP API -> new Lambda (in the existing VPC)
                       -> A: ogevia-postgres / ogevia_preview      (TEST's server)
                       -> B: new server      / ogevia_preview
```

## Design
| Part | Preview | Shared with TEST or Production |
|---|---|---|
| Web | New private S3 bucket and CloudFront, default `*.cloudfront.net` address, no DNS | Nothing |
| Sign-in | New Cognito pool, admin-created users only, authenticator-app code required | Nothing |
| API | New Lambda and HTTP API (`Ogevia-preview-*`) | Uses the existing app security group (also used by Production), unchanged |
| Data | New database `ogevia_preview` on `ogevia-postgres`, all migrations including 0170/0171, synthetic seed | TEST's instance (CPU, memory, connections), not its data |
| Database login | Existing TEST app secret | TEST. Avoids editing the Secrets Manager endpoint policy, which Production also uses |
| Files (signatures, documents, logo) | **Off** | Nothing. Turning them on would write into TEST's bucket or need a network policy edit that Production shares |
| Email, SMS, invitations | Off (SMS mock) | Nothing |

Access: **Owner only.** You hold every sign-in: your own, plus one synthetic sign-in per role (Admin,
Manager, Scheduler, Caregiver, Family) so permissions can be checked. Works in a desktop or phone browser.

## Trade-offs to accept
- The preview API holds a login that can also reach TEST's database. Its configuration points only at
  `ogevia_preview`. The alternative, a separate secret, requires a change to the shared endpoint policy.
- A heavy preview session would use the same small instance TEST uses (db.t4g.micro).
- Document uploads, drawn signatures, the agency logo, invitations and messages cannot be reviewed there.

## Cost (estimates from repository records, us-west-2)
| Item | Added per month |
|---|---|
| Database server | $0 (existing instance) |
| Lambda, HTTP API, S3, CloudFront, logs, one reviewer | under $1 |
| Cognito, a few users | $0 (assumed within the free tier; confirm on the AWS pricing page) |
| New secrets, network endpoints, alarms | $0 (none) |
| **Total** | **under $1** |

Fixed cost in A: none. Everything added is billed by use, assuming one reviewer and a few hundred
requests a day.

Option B adds a fixed server of about $19.86 a month (repository estimate) plus storage and use.
If TEST turns out to run on Production's instance, A is off: I would not put the preview there.

## Step 1: read-only check (Owner, AWS CloudShell, us-west-2)
Shows names and addresses only. It changes nothing and prints no passwords or keys.

```bash
for f in $(aws lambda list-functions --query "Functions[?starts_with(FunctionName,'Ogevia-prod-ServiceVerificationApi-Handler')].FunctionName" --output text); do
  aws lambda get-function-configuration --function-name "$f" \
    --query "Environment.Variables.[DB_NAME,DB_HOST,DB_SECRET_ARN]" --output text
done
aws rds describe-db-instances \
  --query "DBInstances[].[DBInstanceIdentifier,Endpoint.Address,DBInstanceClass]" --output text
aws cloudfront list-distributions --query "DistributionList.Items[].[DomainName,Comment]" --output text
aws cognito-idp list-user-pools --max-results 20 --query "UserPools[].[Id,Name]" --output text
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

## Verification before you get the address
Sign-in and code prompt work; each role sees only what it should; another office is refused through the
API as well as the screen; pages checked at 1440x900 and 390px on the preview itself; TEST's site and
API answer as before; the data shown is synthetic only.

## Expiry and removal
Review the preview after 30 days and remove it unless you extend it. Removal deletes the
`Ogevia-preview-*` stacks and the preview database. Setup keeps a list of what it created. Deleting
needs approval at the time.

## Approvals needed
1. Run the read-only check (step 1).
2. Choose A or B, and whether uploads stay off.
3. Approve the exact resource list before anything is created.
4. Approve removal later.

The release automation does not publish the preview. It is run by hand, so merging or CI cannot
update it.

## What "all January changes" means today
The preview builds from the integrated branch. Office fixes and service eligibility are still being
built; C1, C3, S4, S5 and mobile checks are not finished. An early preview would be incomplete.
