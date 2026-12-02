# Launch 2: AWS requests for production email (SES) and texting (toll-free)

Prepared 2026-12-02. Status words: everything here is **proposed**. Nothing has been submitted, built or deployed by this document. This is not legal advice.
AWS account `300094796789`, region `us-west-2`. AWS BAA accepted 2026-09-28 (per owner; evidence is in AWS Artifact, not in this repo).

## Status update 2026-12-02 (OWNER-REPORTED; Claude has not seen the AWS console or the AWS page)
- **SES production-access request: SUBMITTED 2026-12-02. AWS status: Under review (AWS states up to 96 hours).** The request tells AWS that bounce and complaint handling will be in place before production sending. **Production email stays OFF** until that handling is built, deployed and tested, AND AWS approves.
- **HIPAA eligibility: CONFIRMED by the owner on 2026-12-02** against AWS's HIPAA Eligible Services list (https://aws.amazon.com/compliance/hipaa-eligible-services-reference/): **Amazon SES**, and **"Amazon Pinpoint and End User Messaging"** (voice and WhatsApp excluded; Ogevia uses neither). Section 1's table below was written before this and still says UNVERIFIED for those two rows; this paragraph supersedes it for SES and SMS. The other services in that table (Cognito, API Gateway, Lambda, RDS, S3, KMS and the rest) were not part of this confirmation and stay as written. Being HIPAA-eligible does not make the application compliant; counsel decides what may be sent by email and text.
- **Section 2.4 (bounce and complaint handling): built 2026-12-02 (owner approved the cost).** Build record: `BOUNCE_HANDLING.md`. Not deployed.

## 0. What I could and could not verify (read first)

| Item | Result |
|---|---|
| Repo facts (messages, code, config) | Verified by reading the files named below. |
| Official AWS "HIPAA Eligible Services Reference" page | **Could not be fetched.** The session network blocks `aws.amazon.com` (DNS failure). Only a search-result summary was available, so I cannot quote lines. See section 1. |
| Current SES / End User Messaging console field names, toll-free review times | **Not fetched from AWS today.** Field lists below are my best knowledge of the forms and MUST be checked against the live console before pasting. The only AWS timing statement in the repo is dated 2026-11-23 (`docs/release-train-2/open-shift-sms.md` section 4). |
| Live AWS state (DKIM, SPF, DMARC, sandbox, quotas) | Not checked (no AWS access from this session). Commands to run are in 2.3. |
| Business facts (legal name, address, EIN, phone, volumes) | Not in the repo. Left as `[OWNER: ...]`. |

To close the gap on section 1, allow `aws.amazon.com` and `docs.aws.amazon.com` in the session network settings and ask for a re-run, or the owner opens the page (https://aws.amazon.com/compliance/hipaa-eligible-services-reference/) and uses Ctrl+F for each name below.

## 1. HIPAA eligibility check

Source: the AWS page above. Fetch attempt 2026-12-02: **failed (blocked host)**. Secondary source: one web-search summary run 2026-12-02 (not the page itself, not a quotation).

| Service | Listed on AWS HIPAA Eligible Services Reference? | Line quoted |
|---|---|---|
| Amazon SES | Search summary says YES | Not quotable (page not fetched). Owner to confirm by search on the page. |
| AWS End User Messaging SMS (formerly Pinpoint SMS and Voice) | Search summary says the list names "Amazon Pinpoint and End User Messaging (formerly Amazon Pinpoint)", with voice and WhatsApp channels excluded. Treat as UNCONFIRMED for the SMS channel until read on the page. | Not quotable. |
| Amazon Pinpoint | Search summary: listed with exclusions (voice, WhatsApp). AWS pages also describe Pinpoint as retired on 2026-10-30; do not build on it. | Not quotable. |
| Amazon Cognito | NOT VERIFIED (not found in the evidence I could reach) | n/a |
| API Gateway | NOT VERIFIED | n/a |
| Lambda | NOT VERIFIED | n/a |
| RDS | NOT VERIFIED | n/a |
| S3 | NOT VERIFIED | n/a |
| KMS | NOT VERIFIED | n/a |
| CloudWatch | NOT VERIFIED | n/a |
| CloudTrail | NOT VERIFIED | n/a |
| EventBridge | NOT VERIFIED | n/a |
| Secrets Manager | NOT VERIFIED | n/a |
| CloudFront | NOT VERIFIED | n/a |
| WAF | NOT VERIFIED | n/a |
| Systems Manager | NOT VERIFIED | n/a |

"NOT VERIFIED" means I did not see it and will not guess. It does not mean the service is absent. `docs/compliance/BAA_READINESS_CHECKLIST.md` step 3 already requires the owner to compare the covered-services list with `docs/aws/CURRENT_AWS_INVENTORY.md` and says anything not covered must not hold PHI.

### Cautions
- A service being HIPAA-eligible does not make Ogevia compliant. Configuration, access control, logging and the BAA are still the owner's responsibility. The owner and counsel decide what may be sent by email or text.
- **Recommendation: production alert emails and texts carry no client name, diagnosis or address.** The code is designed that way. Verified in the templates:

| Message | Where | What it contains | Client detail? |
|---|---|---|---|
| Open-shift alert email (caregiver) | `notify.ts` `composeEmail`; text built in `0113`/`0117` | Stored title and body: service name, date and time, "Service city: X", "Coordinating office: Y", a "View shift" link, unsubscribe line. SQL comment (0113:4): "Never the client's name, code, street address or ZIP." | No name, code, street or ZIP. Service CITY is included (a coarse location; counsel may want to decide if that is acceptable). |
| Coverage digest email (office/owner) | `notify.ts` `composeCoverageDigest` | Agency name, counts, shift date/time, **client code** (internal code), title and fix text, link. | **Contains the internal client code.** Not a name, but counsel should decide if a code in email is acceptable. Digest is off unless the owner turns it on. |
| Signing-link email (client or representative) | `signature-email.ts` | Subject "Please confirm a care visit"; agency name; one-time link; says the 6-digit code comes by phone. No code, names, dates or visit details. | None. |
| Sign-in email change | `signin-email.ts` | Subject "Confirm your new Ogevia sign-in email"; agency name; one link. | None. |
| Open-shift texts | `sms_text()` in `0117:224-236` | "[Ogevia or agency label]: Open shift in [city], [Dy, Mon D h:mm AM-h:mm AM]. Request it in Ogevia. Reply STOP to opt out." Similar for call-out receipt, cancellation, confirmation. | No client name, code, street or ZIP. City, date, time only. |

Note: the code design carries no client identifiers except the city in alerts and the client code in the optional digest. Whether "a caregiver is needed in city X at time Y" is PHI is a counsel question.

## 2. SES production access request

Console: Amazon SES > Account dashboard > "Request production access" (region us-west-2). Do this in the region the email Lambda will send from.

### 2.1 Pre-filled form (verify field names in the console; copy the text)

| Field | Draft answer |
|---|---|
| Mail type | Transactional |
| Website URL | https://app.ogevia.com `[OWNER: add a public marketing/privacy page URL if one exists; reviewers often want a public page]` |
| Additional contact addresses | `[OWNER: 1-2 monitored addresses]` |
| Preferred contact language | English |
| Use case description | see below |
| Acknowledge compliance with AWS Service Terms and AUP | Tick (owner confirms) |

**Use case description (draft):**

> Ogevia is an operations platform used by home-care and community-care agencies (first customer: `[OWNER: legal business name]`, Southern California) to schedule caregivers and verify care visits. We send low-volume transactional email only to people who already have an account with their agency or who are asked by the agency to confirm a visit: (1) open-shift alerts to caregivers of that agency who have email alerts turned on, with a link back to the app; (2) a one-time link asking a client or representative to confirm a completed visit; (3) a confirmation link when a user's sign-in email address is changed; (4) an optional daily coverage report to the agency owner or office staff. We do not send marketing, newsletters or bulk mail and we do not purchase or rent lists. Recipients are entered by the agency for its own staff and clients. Emails contain no client names, diagnoses or street addresses. Sender: `Ogevia <scheduling@ogevia.com>` (domain ogevia.com verified in SES with DKIM). Email is sent from a dedicated Lambda that can only send from that one identity.

**How do you handle bounces and complaints (draft; true only after the build in 2.4 is done, so build it first):**

> We send through an SES configuration set that publishes bounce and complaint events to an SNS topic. A handler records each hard bounce and complaint against the recipient address and stops sending to it (suppression); we also rely on the SES account-level suppression list. Transient failures are retried up to 5 times (5, 15, 45, 135 minutes) and then recorded as failed. A person with a hard bounce is flagged in the app so the agency can correct the address. Bounce rate is monitored with an alarm and we pause sending if rates approach SES thresholds.

**How do recipients opt in (draft):**

> Recipients are staff and clients of an agency that uses Ogevia. Caregivers receive an account invitation from their agency and cover-shift email is controlled by an agency setting and a per-person preference (Notifications > Preferences) they can switch off at any time; every alert email says why they receive it and how to turn it off. Signing-link and sign-in-change emails are sent only when a staff member or the user starts that action for that person. No purchased or scraped lists.

**Expected daily volume (draft):** `[OWNER: numbers]`. Repo facts that bound it: first tenant is one agency; the email Lambda sends one message per recipient; Ogevia does not otherwise cap daily email. Suggested honest wording: "Under `[OWNER: e.g. 200]` messages per day initially, peak `[OWNER]`, growing slowly with caregiver count `[OWNER: caregivers, clients]`." (Current sandbox quota is 200/day per PDE section E.)

### 2.2 Sending identity (from the repo)
- `notificationEmail` in `infra/aws/lib/config.ts` has NO value in any environment today (PDE section E). The TEST scripts used `From = Ogevia <scheduling@ogevia.com>` (`docs/releases/2026-11-28-release-2-test/TEST_SCRIPTS.md`). Production From/Reply-To is an **owner decision**: `[OWNER: confirm scheduling@ogevia.com and a Reply-To mailbox that is monitored]`.
- Verified identities today (owner-pasted, PDE E): domain `ogevia.com`, `admin.ogevia@gmail.com`, `footietree@gmail.com`, `gegemails@yahoo.com`. SES is account-wide, so TEST and production share it.
- In production config `allowedRecipients` must be omitted (PDE E item 6), otherwise real recipients are refused.

### 2.3 Read-only checks to run before submitting (owner or a person with AWS access)

```bash
aws sesv2 get-account --region us-west-2                       # ProductionAccessEnabled, SendQuota, SuppressionAttributes
aws sesv2 get-email-identity --email-identity ogevia.com --region us-west-2   # VerifiedForSendingStatus, DkimAttributes.Status = SUCCESS, MailFromAttributes
aws sesv2 list-email-identities --region us-west-2
aws sesv2 list-configuration-sets --region us-west-2
aws sesv2 get-account --region us-west-2 --query SuppressionAttributes
dig +short TXT ogevia.com                       # SPF: expect v=spf1 include:amazonses.com ... (or a custom MAIL FROM domain)
dig +short TXT _dmarc.ogevia.com                # DMARC: expect v=DMARC1; p=none (or quarantine); rua=mailto:...
dig +short CNAME <token>._domainkey.ogevia.com  # the 3 DKIM CNAMEs listed by get-email-identity
```
PDE E says DKIM is reported verified and DMARC alignment evidence is **NOT VERIFIED**. Record the outputs (no secrets involved) in the release checklist. Suggested DMARC start: `p=none` with a `rua` mailbox, move to `quarantine` after clean reports `[OWNER/engineering decision]`.

### 2.4 Bounce and complaint handling: honest status and minimal plan
**Status 2026-12-02: BUILT, DEPLOYED and VERIFIED on TEST (simulated bounce end to end), NOT in production** (details and limits in `BOUNCE_HANDLING.md`). Before this build none existed (no SNS destination, suppression table or bounce recording); until it is deployed only the SES account-level suppression list protects against repeat sending. The plan below is what was built, except that the API Lambda is subscribed to the topic directly (no extra Lambda) and the alarms have no notification action yet.

Minimal build before real volume (proposed, needs owner cost/IAM approval; yellow-category change):
1. Create an SES **configuration set** with an event destination for BOUNCE, COMPLAINT (and REJECT) to an **SNS topic** (SES to SNS direct is the simplest; EventBridge is an alternative). Set `configurationSet`/`configurationSetArn` in `notificationEmail` (already supported, `config.ts:114`, `email-handler.ts` `SES_CONFIGURATION_SET`).
2. One small Lambda subscribed to the topic (outside the VPC, like the email Lambda) calls a database function that records the address as suppressed (hash or lower-cased address, reason, time, no body/subject) and marks the matching delivery `failed`. Needs a new migration, the same logging rule (no address in logs) and a check in `system_email_claim` to skip suppressed addresses.
3. A CloudWatch alarm on SES `Reputation.BounceRate` and `Reputation.ComplaintRate` (SES publishes these), notifying the owner.
4. Show "email address bounced" to staff on the person's record so an agency can fix it.
5. Cost: SNS and Lambda at this volume are cents per month. Fixed cost essentially nil.
Until this exists, state in the request only what is true: "SES account suppression list; hard bounce recording is being added" `[OWNER: decide whether to wait for the build before submitting, since AWS reviewers can ask follow-up questions]`.

## 3. Toll-free number and verification (AWS End User Messaging SMS)

Console path as described by the owner: End User Messaging SMS > Phone numbers > Request phone number (country US, number type toll-free, message type transactional, capabilities SMS) and then Registrations > create toll-free registration for that number. **Field names below are from general knowledge and must be checked in the console.** Region: us-west-2.

### 3.1 What the code supports today (plain statement)
- **Texting cannot be turned on.** Only a mock sender exists (`apps/sv-api/src/sms.ts`: `SmsMode = "mock"`). `SMS_MODE` other than `mock` makes the API fail at cold start ("a live sender is not enabled"). A message addressed to the `live` provider is recorded as permanent failure `live_not_enabled`.
- No AWS SMS client is imported anywhere in `apps/sv-api/src`; the API role has no SMS permission (PDE F; IAM part inferred).
- **STOP handling has no caller.** `system_sms_inbound` (migration 0117, line 745) handles STOP/UNSUBSCRIBE/CANCEL/END/QUIT, START/UNSTOP/YES and HELP in SQL, but no route, Lambda or webhook calls it. Carrier-level replies cannot yet opt anyone out in the database.
- Consent is in-app only (version recorded, re-checked at send time). Quiet hours 21:00-08:00, 60/hour, 200/day, 3 per person per day, per agency.
- 0117 is not applied in production (per `docs/release-train-2/open-shift-sms.md`; re-verify). Plan says production runs `SMS_MODE=mock` only.

**So getting the number does not enable texting.** Engineering still has to build: (1) a live `SmsSender` using the AWS End User Messaging SMS API (`pinpoint-sms-voice-v2` SendTextMessage) with IAM scoped to the one origination number; (2) `SMS_MODE=live` path, config and Lambda placement (API Lambda has no internet route and NAT is deferred; the email design used a separate Lambda outside the VPC, SMS would need the same or a VPC endpoint if one exists, `[ENGINEERING: confirm]`); (3) the inbound path: enable two-way messaging on the number, route inbound to an SNS topic, a Lambda that calls `system_sms_inbound`, and honor carrier-handled STOP/HELP (AWS also keeps its own opt-out list; the two must be reconciled); (4) delivery receipts and failure recording; (5) a cost/budget hook; (6) a guard so production agencies cannot enable mock as if live (PDE F); (7) tests, release checklist and owner GO. One number shared by several agencies has the opt-out routing problem noted in `open-shift-sms.md`; with only SoCal Care Services at launch this is a non-issue now.

### 3.2 Pre-filled registration (placeholders for business facts)

| Field (verify in console) | Draft |
|---|---|
| Company / business legal name | `[OWNER: legal name]` |
| Doing business as / brand | Ogevia `[OWNER: or agency's name; the text label is per agency, default "Ogevia"]` |
| Business type / EIN | `[OWNER: EIN, business type]` |
| Business address | `[OWNER: street, city, state, ZIP]` |
| Business website | https://app.ogevia.com `[OWNER: add a public page that shows the company, contact and the SMS terms/privacy policy; the app login page may not satisfy a reviewer]` |
| Contact name, email, phone | `[OWNER]` |
| Use case category | Closest of: "Workforce / employee notifications" or "Account notifications / customer care". `[OWNER: pick the option the console offers; not marketing]` |
| Opt-in type / workflow | "Online form / in-app consent" (see below) |
| Monthly message volume | `[OWNER: console gives ranges.]` Honest basis: one agency, `[OWNER: number of opted-in caregivers]`, at most 3 texts per person per day and 200/day cap per agency in code. |
| Message type | Transactional/operational to opted-in staff only |

**Use case description (draft):**
> Ogevia is a scheduling and visit-verification platform for home-care agencies. We send short operational texts to caregivers of an agency who have entered their own mobile number in the app and ticked an explicit consent box: open-shift offers, a receipt when they report a call-out, a cancellation notice for a shift they hold or requested, and a confirmation when they are selected for a shift. Optionally, the agency's on-call office numbers receive an alert when a shift is unfilled; those numbers are entered by agency administrators. Messages contain no client names, client codes, street addresses, ZIP codes or health information; only the service city, date and time. No marketing messages are sent. Quiet hours (default 21:00 to 08:00 local) and per-person and per-agency limits apply. Recipients can reply STOP at any time to stop all texts and HELP for help.

**Opt-in workflow (draft):** Caregiver signs in with an individual account, opens Notifications > Preferences, enters their mobile number and ticks a separate checkbox. Draft consent text: `[OWNER/COUNSEL: final wording; the code stores a version label (e.g. v1) but the exact wording is not in this repo]` — suggested: "Yes, text me open-shift and schedule messages from `[agency]` through Ogevia at this number. Message frequency varies, up to 3 per day. Msg and data rates may apply. Reply STOP to opt out, HELP for help. Consent is not a condition of employment. Terms and privacy: `[OWNER: URL]`." Consent is recorded with date, source `in_app` and version, and re-checked before each send.
**Screenshot requirement:** toll-free verification normally asks for proof of opt-in (screenshot or URL of the consent screen). `[ENGINEERING: capture screenshot of the Preferences consent screen on app.ogevia.com or the demo, with a made-up number; no real person's data]`. Confirm in the console what exact evidence it accepts and whether the page must be publicly reachable (a login-gated screen may need screenshots).
**Production message flow URL:** `[OWNER: a public URL describing the flow; needs a page. Do not submit a URL that does not exist.]`

**Sample messages (the real templates, `sms_text()` 0117:233-236; `Ogevia` is the default label, per-agency label possible):**
1. `Ogevia: Open shift in Temecula, Mon, Dec 8 9:00 AM–1:00 PM. Request it in Ogevia. Reply STOP to opt out.`
2. `Ogevia: We recorded your call-out for Mon, Dec 8 9:00 AM–1:00 PM. The office is arranging coverage. Reply STOP to opt out.`
3. `Ogevia: The shift in Temecula, Mon, Dec 8 9:00 AM–1:00 PM, was cancelled. Reply STOP to opt out.`
4. `Ogevia: You are confirmed for the shift in Temecula, Mon, Dec 8 9:00 AM–1:00 PM. Reply STOP to opt out.`
(City and times above are placeholders to illustrate; "Temecula" appears in the repo only as a test office.) Messages do not currently say "Reply HELP for help" or name the program/frequency. Toll-free reviewers commonly expect STOP and HELP wording; HELP is answered by the carrier/provider today per the design, but **add HELP text and a sender name to at least the first message** `[ENGINEERING/OWNER decision]`. On-call alert text wording is not in the lines I read: `[ENGINEERING: quote it before submitting]`.

### 3.3 Timeline
AWS has not been re-fetched today. The only AWS statement saved in the repo (2026-11-23) says toll-free is "simpler, suited to low volume" and 10DLC takes "roughly 7 to 10 days". I have **no verified figure for toll-free** review time; expect days to a few weeks and possible rejection with a resubmit. `[OWNER: read the toll-free page in the End User Messaging SMS user guide for the current figure]`. A new account is also in an SMS **sandbox** (verified destination numbers only, up to 10) until a support case moves it to production (same repo note), which is a separate step. Toll-free numbers are usable only for verified traffic at scale; unregistered use is blocked or filtered.

## 4. Owner checklist for tonight

| # | Do this | Expect | Who approves |
|---|---|---|---|
| 1 | **DONE for SES and End User Messaging SMS (owner-reported 2026-12-02).** Open the AWS HIPAA Eligible Services page and tick every service in section 1 (or allow aws.amazon.com for a re-run). Save a PDF/screenshot with the date outside the repo. | 15 minutes. | Owner; counsel for the email/text content question. |
| 2 | Run the read-only checks in 2.3 (or ask the person with AWS access). Fix DKIM/SPF/DMARC gaps first. | Pass/fail list. | Owner. |
| 3 | Decide: From/Reply-To address, expected volume, whether to wait for the bounce build (2.4) before submitting. Fill all `[OWNER: ...]` items. | Decision recorded in the release checklist. | Owner. |
| 4 | **DONE: submitted 2026-12-02, Under review (up to 96 hours; owner-reported).** Submit the SES production access request (section 2.1). | AWS usually answers within about a day; it may ask follow-up questions (not verified today). | AWS. |
| 5 | Ask engineering for: bounce/complaint build (2.4), a production email stage and diff gate (PDE E), a public page with SMS terms/flow URL. | Separate approved changes; nothing deploys without the release checklist and owner GO. | Owner (cost and IAM changes are yellow). |
| 6 | Only if live texting is in scope at launch (the plan lists it as not at launch): decide toll-free versus 10DLC, then request the toll-free number and submit the registration (section 3.2). A number can cost a small monthly fee `[OWNER: confirm price in console before clicking]`. | Review takes days or weeks; texting still will not work until engineering builds 3.1. | AWS (registration); owner (spend); counsel (consent wording). |
| 7 | Record every submission date, reference number and outcome in the release checklist. | Evidence for the release record. | Owner. |

Do not request credentials from engineering or paste any secret into forms. No PHI goes into any form, screenshot or sample message.

## Sources used
- Repo: `apps/sv-api/src/notify.ts`, `email-handler.ts`, `sms.ts`, `signature-email.ts`, `signin-email.ts`; `infra/aws/lib/config.ts` (`notificationEmail`, lines 114-118, 525-533); `infra/aws/db/pending/migrations/0113_notifications.sql`, `0117_open_shift_sms.sql`; `docs/releases/2026-12-01-production-readiness/PRODUCTION_DECISION_EVIDENCE.md` sections E, F; `docs/release-train-2/open-shift-sms.md`; `docs/compliance/BAA_READINESS_CHECKLIST.md`; `docs/releases/2026-11-28-release-2-test/TEST_SCRIPTS.md`.
- AWS (searched 2026-12-02, summary only, not fetched): https://aws.amazon.com/compliance/hipaa-eligible-services-reference/ ; https://docs.aws.amazon.com/sms-voice/latest/userguide/what-is-sms-mms.html ; https://docs.aws.amazon.com/pinpoint/latest/developerguide/security-compliance-validation.html
