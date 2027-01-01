# Ogevia: independent technical and UX assessment, January 2027

**Date:** 2027-01-01 (UTC). **Code inspected:** `main` at `898b375` (same as `origin/main`).
**Nature of this work:** read-only. No code, pull request, database or deployment was changed.

## 1. The verdict in one page

**Ogevia should be simplified and made repeatable before it is expanded.** The engineering underneath is better than most products at this stage. The product on top of it is larger than the business that uses it, and it cannot yet be sold to a second agency without an engineer running SQL by hand.

Four facts drive that conclusion:

1. **The server core is sound.** I found no way for one agency to read another's data, no place where the server trusts a browser-supplied agency, role, time or amount, and no unguarded database function (526 of 557 API functions carry a permission guard; the other 31 are accounted for). Visit times come from the server, billing approval is a human action capped at billable minutes, and double-booking is blocked by the database.
2. **The product is far ahead of its use.** Production holds 12 clients, 18 caregivers, 15 shifts and 7 visits. Serving them are 438 API routes, 176 tables, about 1,280 database functions, 187 migrations, 35 release switches and about 65 screens. The core promise (verified visit to billing-ready record) has run 7 times in Production.
3. **Production cannot be rebuilt from the repository.** The committed production settings describe about 281 routes; 435 are live. Releases patch the switches in a temporary copy and are run by hand from bespoke scripts. Migrations 0089 to 0188 sit in a folder called "pending" and use a second runner kept under `docs/`.
4. **Nothing exists to run Ogevia as a business.** There is no way to create a second agency except hand-edited SQL, no subscription or plan, no operator console, no whole-agency data export, and no path from an approved visit to a payroll or billing file.

**Recommendation: Option B, strategic optimization, about 16 to 18 weeks (four months)** (section 11). Freeze new features. Spend the time on four things in order: release safety, simplification, scale guards, and the minimum needed to onboard a second agency of the same profile as SoCal Care Services (California, Pacific time, regional-center style authorizations).

**Outstanding work:** the list of 16 was not available, so I rebuilt it from the records and checked it against the code. It comes to 12 items (section 6).

## 2. Scope, method and limits

| Layer | What I can say | Basis |
|---|---|---|
| Code on `main` | VERIFIED | Read directly at `898b375` |
| Production state | Partly VERIFIED | The Owner-accepted release record `docs/releases/2027-01-production/RELEASE_RECORD.md` (435 routes, ledger at 0188, office limits off, record counts). I have no Production access |
| TEST state | UNKNOWN | Not inspected; the committed TEST settings do not match what the records say is deployed |
| Visual usability | See section 7 | Code inspection does not prove usability |

Method: I built the route and navigation inventory myself, and ran five parallel reviews (security and access, workflow tracing, architecture and release safety, commercial readiness, and a local visual run). I re-checked the highest-impact claims in source before including them. Earlier session reports were used only as pointers.

Words used below: **VERIFIED** means read in code or an Owner-accepted record. **INFERRED** means reasoned from code, not observed running. **UNKNOWN** means the repository cannot answer it, and I name the check that would.

Effort is given in working weeks for one development stream at this project's recent pace, including your TEST acceptance. These are estimates based on the amount of code each change touches. I give no dollar figures for development, because that depends on who does the work. Recurring AWS costs are stated only where the repository shows them.

## 3. What Ogevia is today

### 3.1 Two applications in one repository

`apps/web/src/main.tsx` chooses between two builds:

- **AWS build** (`apps/web/src/aws`, about 274 files, 32,000 lines; API in `apps/sv-api`). This is what Production runs.
- **Legacy Supabase build** (`apps/web/src/pages` and `components`, 109 files, about 39,000 lines; `supabase/` with 162 migrations; `apps/netlify-functions`). It is still the default build in `netlify.toml`, and it is still live at `www.ogevia.com` (finding S3).

### 3.2 Routes and navigation (AWS build)

Source: `apps/web/src/aws/aws-root.tsx` (route table) and `aws-shell.tsx:200-257` (menu).

**Public, no sign-in:** `/login`, `/auth/callback`, `/family`, `/care`, `/care-offer`, `/confirm-visit` (token links).

**Office menu: 8 groups.**

| Group | Sidebar and tab pages | Who sees it (permission) |
|---|---|---|
| Dashboard | Dashboard `/`; Operations readiness (switch); Notifications (bell only) | staff; `visits.read` |
| Action needed | `/action-needed` | `visits.read` |
| Clients | Clients; Authorization worklist (switch); Authorization changes `/authorization-impacts`; Home stickers (switch) | `clients.names.read`, `authorizations.*`, `clients.manage` |
| Caregivers | Caregivers `/care-team`; Recruiting; Documents; Caregiver holds `/compliance` | `caregivers.*`, `documents.read`, `readiness.read` |
| Scheduling | Schedule; Calendar (a view of the reports page); Coverage readiness (switch); Requests | `shifts.manage`, `visits.read`, `care_requests.read` |
| Approvals | Billing `/billing-review`; Visits (exceptions view); Parent Portal; Outage records | `billing.visits.read`, `visits.manage`, `care_requests.manage` |
| Reports | All reports; Overview; Visits; Planned usage (switch); Service delivery (switch); Client schedule; Records history | `visits.read`, `shifts.manage` |
| Setup | People `/staff`; Agency and offices; Services; Business Compliance; Outage backup | `staff.read`, `organization.update`, `accounts.manage`, `continuity.export` |

**Pages that exist but are in no menu and no tab strip** (VERIFIED, finding U1): Roles and access, Staff Types, Accounts, Branding, All settings, Appearance, Action Needed settings, Family signature reminders, Daily coverage report, Visit verification.

**Routes with one or no inbound link:** `/attention`, `/staffing`, `/visit-review`, `/reporting`, `/authorizations/rates`, `/care-team/availability-requests`, `/care-team/services-review`, `/settings/visit-rules`, `/settings/billing-rounding`.

**Caregiver:** `/my-shifts`, `/service-verification` (Verify Visit), `/availability`, `/documents`, plus `/checkin` (QR), `/l` (home sticker), `/profile`, `/notifications`, `/record-care` (switch). Any office address sends a caregiver back to Verify Visit. The server refuses the data regardless.

**Family:** a signed-in portal behind `FamilyGate` (switch) and the older token link at `/family` and `/care`.

**Mobile, from code:** below 768 px the office menu becomes a drawer. A caregiver on a phone gets a four-tab bottom bar. Only five office screens switch to a card layout; the rest keep wide tables (section 7).

### 3.3 What is switched on

35 release switches decide which pages and routes exist (`infra/aws/lib/config.ts:108`). The browser has no list of them: it probes six endpoints on every load and treats a failure as "off" (`aws-shell.tsx:159-164`), so an outage looks the same as a switched-off feature.

## 4. Operational workflows, end to end

| Workflow | Path today | Where it breaks or costs time |
|---|---|---|
| Client intake | `/clients` inline form, then `/clients/:id`, one scroll of about 17 cards | No "what is left" checklist. Two family mechanisms and two check-in artefacts (QR card, home stickers) side by side |
| Caregiver onboarding | Recruiting pipeline (5 stages), then the caregiver record's Readiness tab to approve | Final approval is not a pipeline step. Two "add caregiver" forms. Sign-in is managed in three places |
| Scheduling | `/schedule`, Add shift (single or repeating) | The page carries about eight jobs. A second calendar lives under the same menu group |
| Shift coverage | Caregiver call-out, office reassign, open-shift pickup, office decision | Texting is a mock sender. Email alerts, swap and coverage readiness depend on switches |
| Visit verification | Select, active, confirm, submitted; QR, sticker, public confirm link, outage backup | Works. Four separate office lists show visit problems |
| Authorization tracking | Entered and amended only on the client page; changes at `/authorization-impacts` | No agency-wide list unless the worklist switch is on. Utilisation is split across four places |
| Billing | Visits (exceptions), then `/billing-review`, approve one visit per drawer, export CSV or Excel | No bulk approval. The chain ends at "Approved for Billing": no submitted or billed state exists |
| Payroll records | None | No pay rates, pay periods, overtime or payroll export. Hours exist only inside reports |
| Document readiness | `/documents`, caregiver Documents tab, Readiness tab, `/compliance`, `/business-compliance` | Caregiver compliance is spread over four surfaces with three status vocabularies |
| Family access | Token link or signed-in portal; office side in four places | `/family` is not the family portal. "Parent", "Family" and "representative" are used for the same thing |
| Office management | People, Agency and offices, settings hub | Most settings pages are unreachable from the menu (U1). Office limits are off |

## 5. Findings

Classes: **Confirmed defect**, **Architectural risk**, **UX improvement**, **Commercial gap**, **Optional**.
Priority: **Now** (must do now), **Before sale** (before commercialization), **After launch**, **Optional**.

### 5.1 Release safety

#### R1. Production cannot be rebuilt from `main` (Confirmed defect, VERIFIED)
- **Where:** `infra/aws/lib/config.ts:329`; `infra/aws/scripts/production-r2-release.sh:121-133`; `docs/releases/2027-01-production/PRODUCTION_JANUARY_RELEASE.sh:55`.
- **Current behavior:** `main` lists 8 production switches, which would produce about 281 routes. 435 are live. Each release edits the switch line in a temporary checkout, and the January stage grafted routes from the TEST template into the live one. The committed TEST settings list fewer switches than Production. `infra/aws/cdk.out` (12 tracked files) is a third, stale copy that contains account identifiers.
- **Impact:** an ordinary deploy from `main` would remove about 150 live routes. Nobody can read the repository and know what Production is.
- **Recommendation:** commit Production's and TEST's real switch sets, add a test that the generated production route list equals the live list, rename the environment called `prod` (which is TEST) to `test`, and stop tracking `cdk.out`.
- **Justification:** every other improvement in this report ships through this mechanism. It is the cheapest change with the largest reduction in risk.
- **Implications:** releases become a diff you can review. A mistake shows up in a test, not in Production.
- **If left unchanged:** one wrong command takes down most of the product, and the knowledge of what is live stays in past script output.
- **Trade-offs:** none of substance; you lose the ability to turn things on without a commit.
- **Dependencies:** R2 and R4 build on it.
- **Risk:** low. It changes configuration files, not behavior, provided the first synth is compared with the live route list before anything is deployed.
- **Effort and cost:** 1 week. No recurring cost.
- **Priority:** Now.
- **Acceptance criteria:** generating the production stack from `main` yields exactly the live route list; a CI test fails if they differ.
- **TEST validation:** generate the TEST stack from `main` and confirm the change set is empty.

#### R2. The live database schema is in a "pending" folder with a second runner (Architectural risk, VERIFIED)
- **Where:** `infra/aws/db/migrations` (0001 to 0088), `infra/aws/db/pending/migrations` (0103 to 0188), `pending/live-test` (0089 to 0102); `docs/releases/2026-11-20-test-plan/toolchain/PRD_PENDING_LEDGER.sh`.
- **Current behavior:** the standard migrate command stops at 0088. The other 100 are applied by a shell tool under `docs/`. Several headers still say "Not applied to any shared database" although the Production ledger is at 0188.
- **Impact:** a new database (a new agency's environment, a disaster-recovery rebuild, a developer copy) cannot be created with one command.
- **Recommendation:** promote the applied set into one contiguous folder with one runner; move tooling out of `docs/`; correct the stale headers.
- **Justification:** recovery and onboarding both depend on building the schema from scratch.
- **Implications:** one command builds the schema; the existing ledger in Production and TEST is untouched.
- **If left unchanged:** a restore or a second environment becomes an improvised procedure at the worst moment.
- **Trade-offs:** a one-time reorganization of files that many records link to.
- **Dependencies:** R1 first. Unblocks C1.
- **Risk:** medium if done carelessly, because it concerns the ledger. No migration is re-run; the test is that a fresh build equals the live schema.
- **Effort and cost:** 1.5 weeks.
- **Priority:** Before sale.
- **Acceptance criteria:** a fresh database built by one command matches the TEST schema object for object.
- **TEST validation:** schema comparison between a fresh build and TEST.

#### R3. `main` is unprotected, 42 pull requests are open, and no browser test runs automatically (Confirmed gap, VERIFIED)
- **Where:** GitHub settings (no branch protection or rulesets); 42 open pull requests, 22 drafts, the oldest from August 2026; `.github/workflows/ci.yml`.
- **Current behavior:** the database and API layers are well tested (about 2,500 database-backed cases, no skipped tests). The interface is checked only by your manual acceptance. Several open pull requests target the retired Supabase application.
- **Recommendation:** require the three existing CI jobs on `main`; close every pull request that targets the Supabase build or is marked "do not merge" as reference; add 6 to 8 automated browser journeys (sign in, add client, schedule shift, caregiver visit start to submit, approve billing, family request) on the existing local harness.
- **Justification:** the simplification in section 5.3 moves screens; without browser tests every move relies on you noticing a regression by hand.
- **Implications:** fewer regressions reach TEST; your acceptance time drops.
- **If left unchanged:** each consolidation risks breaking a workflow silently, and the open pull requests keep suggesting work that is already superseded.
- **Trade-offs:** CI takes a few minutes longer.
- **Dependencies:** none. Should precede U2 to U6.
- **Risk:** low. Closing a pull request deletes nothing.
- **Effort and cost:** 0.5 week for protection and triage, 1.5 weeks for the journeys.
- **Priority:** Now (protection and triage); Before sale (journeys).
- **Acceptance criteria:** a direct push to `main` is refused; fewer than 10 open pull requests; the journeys run on every pull request.
- **TEST validation:** none needed; this is repository and CI work.

#### R4. Each release is a hand-run procedure with new bespoke scripts (Architectural risk, VERIFIED)
- **Where:** 23 scripts (4,468 lines) in `infra/aws/scripts`; 152 shell scripts under `docs/`; about 14 ordered steps with typed confirmation words and state in a temporary folder.
- **Current behavior:** the safeguards are good (snapshot before migrations, change-set check, one transaction per migration). The cost is that every release writes its own tooling and depends on one person.
- **Recommendation:** after R1 and R2, replace the per-release scripts with one parameterised release script that keeps the snapshot gate and a single human approval. Retire switches that are on in both environments.
- **Justification:** the release record itself notes three stops from mistyped confirmation words and a rollback folder name that was not captured.
- **Implications:** a release becomes a routine of minutes, and the rollback material is recorded automatically.
- **If left unchanged:** release cost keeps growing with each feature, and a second customer multiplies it.
- **Trade-offs:** fewer typed confirmations. The snapshot gate and the single approval stay.
- **Dependencies:** R1, R2.
- **Risk:** medium; rehearse on TEST twice before Production.
- **Effort and cost:** 2 weeks.
- **Priority:** Before sale.
- **Acceptance criteria:** two consecutive TEST releases and one Production release run from the single script with no manual edits.
- **TEST validation:** two rehearsals including a deliberate rollback.

#### R5. Eleven documents claim to be the source of truth (Architectural risk, VERIFIED)
- **Where:** `docs/` holds 1,951 files and 228 MB: 438 markdown files, 1,031 screenshots, 81 release folders. Competing authorities include `CLAUDE.md`, `AGENTS.md`, the master directive, the requirements tracker, the operating record, the product constitution, `MASTER_STATUS`, the release completion register and the stage status protocol.
- **Recommendation:** one `STATUS.md` stating, for TEST and Production, the commit, ledger number and switches that are live. Archive the rest under one dated folder. Keep the requirements tracker as the only tracker.
- **Justification:** lagging records are what produce status reports that restate settled items.
- **If left unchanged:** each new session spends time reconciling documents and sometimes reopens settled decisions.
- **Trade-offs:** none; nothing is deleted.
- **Risk:** none to the product.
- **Effort and cost:** 0.5 week.
- **Priority:** Now.
- **Acceptance criteria:** one file answers "what is live where"; every other status document carries an "archived" header.

### 5.2 Security, access and data

#### S1. Family links: the Owner's rule is already in code; two gaps remain (Confirmed defect for the gaps, VERIFIED)
- **Owner decision, 2027-01-01:** "Family links should expire once we term the client or inactivate the client. If family has more than 1 client then only for the termed client."
- **Where:** `infra/aws/db/migrations/0011_care_requests_availability.sql:190-198` (link lookup requires the client to be active); `infra/aws/db/pending/migrations/0140_family_representatives.sql:196-199,223-225` (signed-in family access is checked per client); `0135_family_portal.sql:17-24,56`; `infra/aws/lib/public-routes.ts:14`.
- **Current behavior:** both kinds of family access already stop working when the client is not active, and the check is per client, so a family with two clients loses only the ended one. This matches the decision. It has not been seen working on TEST by me.
- **What does not yet match:**
  1. Access is blocked, not ended. If the client is made active again, the old link works again without staff doing anything.
  2. The working link is stored so staff can show it again, while the written security statement in `public-routes.ts` says "the raw token is never stored".
  3. Requests made or cancelled through a link write no audit record.
- **Recommendation:** when a client is terminated or discharged, end the link permanently (a new one is issued if the client returns); when a client is only made inactive, keep today's pause. Correct the security statement to say the link is stored, or store only the hash. Audit link actions.
- **Justification:** a terminated client's family should not regain access silently months later; a paused client returning next week should not need a new link.
- **Implications:** no change for active clients. Families of a returning terminated client are sent a new link.
- **If left unchanged:** the rule holds in practice. The risk is a reactivated record quietly restoring an old link, and a security statement on file that is not accurate.
- **Trade-offs:** staff issue a new link when a terminated client returns.
- **Dependencies:** none.
- **Risk:** family access only; no scheduling or billing data changes.
- **Effort and cost:** 0.5 week.
- **Priority:** Before sale. The rule itself needs one TEST check now.
- **Acceptance criteria:** ending a client stops that client's link and portal access at once; the family's other client still works; reactivating a terminated client does not revive the old link; link actions appear in the audit report.
- **TEST validation:** a family with two clients; end one; open both links and the portal.

#### S2. Office-level access is off in Production and is not usable if turned on (Confirmed gap, INFERRED from the route map)
- **Where:** `apps/sv-api/src/office-access.ts:86-117,161-200`; `0171_office_access.sql`.
- **Current behavior:** with limits off, every manager and scheduler sees every office. With limits on, 89 staff write routes are refused for office-limited accounts with "not yet available". A caregiver who also holds an office role loses QR check-in, own availability and offer responses.
- **Impact:** today, none at one agency with trusted staff. For a multi-office customer, the feature is either absent or breaks daily work.
- **Recommendation:** leave it off. Do not sell office-level restriction until the 89 routes are each decided (allowed within office, or owner-only) and the four caregiver routes are added to the caregiver's own list.
- **Justification:** the design fails closed, which is safe. Finishing it is real work that only a multi-office buyer needs.
- **If left unchanged:** no harm while it stays off and is not promised.
- **Trade-offs:** you cannot offer office-restricted staff accounts yet.
- **Risk:** turning it on as-is would block scheduling and visit work for limited staff.
- **Effort and cost:** 2 to 3 weeks to finish.
- **Priority:** After launch, unless the first external customer has several offices with separate staff.
- **Acceptance criteria:** an office-limited scheduler completes every daily workflow for their office and is refused on another office's records.
- **TEST validation:** the G-series office checks in `TEST-VALIDATION-LIST.md`, run with limits on.

#### S3. The legacy Supabase and Netlify system is still live (Confirmed, VERIFIED by read-only checks on 2027-01-01)
- **Where:** `netlify.toml:7-23`; `supabase/functions/process-events/index.ts:258-264`; Netlify site `carelikglobal`; Supabase project `CarelikGlobal`.
- **What the checks found (counts and settings only; no client or caregiver record was read):**
  - **`www.ogevia.com` is served by Netlify** from the old Supabase application, last published 2026-10-14. Three payment functions are live with it (checkout, billing portal, payment webhook).
  - **The Supabase project `CarelikGlobal` is active.** It holds 22 sign-in accounts, 3 organizations, 9 clients, 12 caregiver records, 10 authorizations, 5 shifts, 353 audit entries and 6 stored files. It holds 0 visits.
  - **Nobody has signed in since 2026-10-08.**
  - **Seven server functions are active.** Three accept calls without a sign-in: `process-events`, `submit-document-upload`, and one named `twilio-test`.
  - A second project, `Carelik`, is paused. A third, `Ogevia Candidate Hiring Demo`, is active.
- **Owner, 2027-01-01:** three names in the old project are real people and are also in the live product; every other name is test data that is not needed. Nothing needs to be exported before shutdown.
- **Not determined:** whether `process-events` has its shared secret set; whether the payment webhook is still registered with the payment provider.
- **Impact:** an unused system is still online with sign-in accounts, records of three real people, and a test function open to the internet. The public site still shows the old pricing page.
- **Recommendation:** (1) replace `www.ogevia.com` with a simple page (C4); (2) pause the `CarelikGlobal` project and remove the three open functions, starting with `twilio-test`; (3) then delete the legacy code (A4). Each step needs the Owner's go-ahead.
- **Justification:** nobody has used it for almost three months, and it sits outside every control reviewed in this report.
- **Implications:** `www.ogevia.com` needs its replacement page first, or the public site goes dark.
- **If left unchanged:** the three real records stay exposed to whatever weakness the old system has, with nobody watching it, and you keep paying for it.
- **Trade-offs:** the old application can no longer be opened; a paused project can be restored.
- **Dependencies:** C4 (replacement public page) before the pause.
- **Risk:** pausing before the public page is replaced takes `www.ogevia.com` down. Production (`app.ogevia.com`) does not use this system.
- **Effort and cost:** half a day for steps 1, 2 and 4; pausing should reduce the Supabase and Netlify charges (amounts not visible to me).
- **Priority:** Now.
- **Acceptance criteria:** the project is paused or its purpose is written down; no function accepts unauthenticated calls; `www.ogevia.com` shows the new page.

#### S4. All agencies and anonymous visitors share one small capacity limit (Architectural risk, VERIFIED in code; live quotas UNKNOWN)
- **Where:** `infra/aws/lib/service-verification-api-stack.ts:1042` (20 requests per second, burst 50, whole platform); `:1159` (concurrency recorded as 10); `web-hosting-stack.ts:191` (firewall deferred).
- **Impact:** anyone sending 20 requests a second to the public link routes slows or blocks every agency. There is no per-address limit.
- **Recommendation:** add the web firewall with a per-address rate rule on public routes, give public routes their own lower throttle, and request a concurrency increase.
- **Justification:** fine for one agency; not acceptable once a second agency's operations depend on the first's traffic.
- **If left unchanged:** one noisy client or a trivial attack takes down clock-in for everyone.
- **Trade-offs:** the firewall adds a recurring AWS charge (a fixed monthly fee per rule set plus a per-request fee; check the AWS price list).
- **Risk:** a rule that is too strict could block a caregiver on a shared network; start in count-only mode.
- **Effort and cost:** 1 week.
- **Priority:** Before sale.
- **Acceptance criteria:** a flood on public routes is throttled while signed-in requests continue to succeed.
- **TEST validation:** a scripted burst against TEST public routes.

#### S5. Reading a client or caregiver record leaves no trail (Architectural risk, VERIFIED)
- **Where:** `apps/sv-api/src/handler.ts:20-40`; audit writes across `infra/aws/db`.
- **Current behavior:** changes are audited almost everywhere. Reads are audited only for documents, signatures, exports and the outage pack. Request logs carry the route but not the person.
- **Recommendation:** record who opened which client or caregiver record (one row per record view, not per list row), and audit the four anonymous family-link actions.
- **Justification:** "who looked at this client" is a standard question in a health-privacy review and after any suspected incident.
- **If left unchanged:** you cannot answer that question.
- **Trade-offs:** audit volume grows; keep it to record views.
- **Risk:** low.
- **Effort and cost:** 1 week.
- **Priority:** Before sale.
- **Acceptance criteria:** opening a client record produces an audit row naming the viewer.

#### S6. Production and TEST share an AWS account, network and (per the committed settings) database instance (Architectural risk, VERIFIED in settings; live state UNKNOWN)
- **Where:** `infra/aws/lib/config.ts:316-340`.
- **Current behavior:** separate databases and logins, same instance, same network, same concurrency pool. An isolated TEST target is described as "proposed".
- **Recommendation:** confirm the live arrangement; move TEST to its own database instance before signing a second agency; plan a separate AWS account later.
- **Justification:** a heavy test can starve Production, and a buyer's security questionnaire will ask.
- **If left unchanged:** tolerable for one agency; a weakness in due diligence.
- **Trade-offs:** a second database instance is a recurring cost (depends on instance size, which is not in the repository).
- **Risk:** moving TEST does not touch Production data.
- **Effort and cost:** 1 week.
- **Priority:** Before sale.
- **Acceptance criteria:** TEST and Production run on different database instances; a restore of a Production snapshot has been rehearsed and timed.

#### S7. The interface says "EVV" although there is no EVV integration (Confirmed defect in wording, VERIFIED)
- **Where:** `apps/web/src/aws/visits-evv-tabs.tsx:19` ("Visits & EVV"); `billing-review-page.tsx:485` ("Actual (EVV)"); `caregiver-employment.tsx:152`; `family-signing-panel.tsx:44` (mentions Sandata).
- **Current behavior:** no Sandata or aggregator code exists. The project's own rule is that Service Verification is not California EVV.
- **Recommendation:** replace "EVV" with "Verified visit" or "Actual" everywhere and remove the Sandata mention.
- **Justification:** a buyer who reads "EVV" will assume state submission; that is a claim the product cannot support.
- **If left unchanged:** a misrepresentation risk in a sales conversation or an audit.
- **Trade-offs:** none.
- **Risk:** none.
- **Effort and cost:** half a day.
- **Priority:** Now.
- **Acceptance criteria:** a search of the interface text for "EVV" and "Sandata" returns nothing.

### 5.3 Simplification and daily use

#### U1. Ten pages are in no menu and no tab strip (Confirmed defect, VERIFIED in code)
- **Where:** `apps/web/src/aws/aws-shell.tsx:284` and `nav-model.ts:47` both exclude pages marked `tabOnly`; the comment at `aws-shell.tsx:187` says the opposite.
- **Current behavior:** Roles and access, Staff Types, Accounts, Branding, All settings, Appearance, Action Needed settings, Family signature reminders, Daily coverage report and Visit verification are reachable only through links inside other pages. `/settings` has one inbound link.
- **Impact:** an administrator cannot find where to change roles or settings without knowing the address.
- **Recommendation:** make the Setup line open the settings hub, and list every settings page there. Remove the `tabOnly` concept.
- **Justification:** it keeps your eight-line menu and makes every page reachable in two clicks.
- **If left unchanged:** support questions, and settings that go unused because nobody finds them.
- **Trade-offs:** none.
- **Risk:** none to data.
- **Effort and cost:** 2 to 3 days.
- **Priority:** Now.
- **Acceptance criteria:** every route in `aws-root.tsx` is reachable by clicking from the menu; a test enforces it.
- **TEST validation:** click to each settings page from the menu as Owner and as a scheduler.

#### U2. Nine work queues show overlapping lists (UX improvement, VERIFIED)
- **Where:** `/action-needed`; `/attention`, `/staffing`, `/visit-review` (`attention-pages.tsx`); `/operations-readiness` (its own header says it shows "the SAME figures" as other pages); `/coverage-readiness`; `/authorizations/worklist`; `/authorization-impacts`; `/compliance`.
- **Recommendation:** Action needed becomes the only queue, with saved filters for Coverage, Visits, Documents and Authorizations. Redirect `/attention`, `/staffing`, `/visit-review` and `/operations-readiness` to the matching filter. Coverage readiness becomes a panel on Schedule.
- **Justification:** office staff should have one place that answers "what do I need to do today".
- **Implications:** four routes and their tests retire; dashboard tiles link to filters.
- **If left unchanged:** the same item appears with different counts on different pages, which erodes trust in all of them.
- **Trade-offs:** the separate pages' specific layouts are lost.
- **Dependencies:** R3 browser journeys first.
- **Risk:** display only; no scheduling or billing logic changes.
- **Effort and cost:** 1.5 weeks.
- **Priority:** Before sale.
- **Acceptance criteria:** every item formerly on the four retired pages appears in Action needed under a named filter, with matching counts.
- **TEST validation:** compare counts before and after on TEST data.

#### U3. Reports live in about ten places, "Visits" appears in two menu groups, and there are two calendars (UX improvement, VERIFIED)
- **Where:** Dashboard tabs; `/reporting`; `/reports`; `/service-verification/reports` (one 3,113-line page serving 8 views under 3 menu groups); `/verification`; `/planned-usage`; `/service-delivery`; `/reports/client-schedule`; `/records-history`; `aws-shell.tsx:219,224,231`.
- **Recommendation:** `/reports` is the single entry. Merge `/reporting` into it. Approvals keeps the one Visits workspace for exceptions and corrections; Reports lists visit reports only. Remove the Calendar menu entry and keep the calendar on Schedule.
- **Justification:** each report should have one address and one name.
- **If left unchanged:** staff keep asking which "Visits" is the right one.
- **Trade-offs:** some bookmarks redirect.
- **Dependencies:** A1 (the visit report needs a date window anyway).
- **Risk:** billing review uses the visit views; keep the data paths and change only entry points.
- **Effort and cost:** 2 weeks, including splitting the 3,113-line page.
- **Priority:** Before sale.
- **Acceptance criteria:** every report is reachable from `/reports` and from nowhere else in the menu.
- **TEST validation:** open each of the report entries and compare totals with the current pages.

#### U4. The client page is 17 cards with two family mechanisms and two check-in artefacts (UX improvement, VERIFIED)
- **Where:** `apps/web/src/aws/client-detail-page.tsx:534-548`; `family-access-card.tsx` and `family-link-section.tsx`; `client-qr.tsx` and `home-labels-panel.tsx`.
- **Recommendation:** group the page into four tabs (Overview, Care and authorizations, Schedule and caregivers, Family and records) with a short "still needed" checklist for a new client. One Family card. Choose one check-in artefact (the home sticker, which also covers QR) and retire the other.
- **Justification:** intake is the first thing a new agency does; it should show what is missing.
- **If left unchanged:** new staff miss steps, and families are given two different kinds of access.
- **Trade-offs:** one of QR card or sticker goes away.
- **Dependencies:** none.
- **Risk:** existing printed QR cards must keep working or be replaced; check how many exist before retiring.
- **Effort and cost:** 2 weeks.
- **Priority:** Before sale.
- **Acceptance criteria:** a new client can be taken from creation to first scheduled shift following only the checklist.
- **TEST validation:** a timed intake by an office user who has not seen the page.

#### U5. A caregiver carries five separate statuses, and sign-in is managed in three places (UX improvement, VERIFIED)
- **Where:** stage (8 values), work status (4), employment (5), account (4), sign-in state (`care-team-admin.ts`, `account-status.ts`, `caregiver-employment.tsx`); sign-in controls on the caregiver page, `/staff` and `/accounts`.
- **Recommendation:** show one headline status per caregiver ("Can work", "Cannot work: reason") computed from the five, with the detail one click down. Add "Approve for work" as the last recruiting step. Retire `/accounts`; manage sign-in from the person's record.
- **Justification:** the scheduler's only question is whether this person can be assigned.
- **If left unchanged:** "Active" keeps meaning six different things.
- **Trade-offs:** none; the underlying fields stay.
- **Risk:** your decision of 2026-12-31 to keep "Approve for work" and "Enable sign-in" as two switches is respected; only the display is unified.
- **Effort and cost:** 1.5 weeks.
- **Priority:** Before sale.
- **Acceptance criteria:** the caregiver list shows one status column that matches whether the server allows scheduling.

#### U6. The same state has several names, and the same name covers several states (UX improvement, VERIFIED)
- **Where:** "Needs coverage" / "Needs a caregiver" / "No caregiver"; seven wordings for "in review"; "Awaiting signature" / "Waiting for signature"; "Caregivers" (132 uses) and "Care Team" (21); "Utilisation" (55) and "Utilization" (2); menu "Requests" opens a page titled "Care requests" at `/schedule/shift-requests`.
- **Recommendation:** one glossary file that every screen imports for status labels, and one pass to apply it.
- **Justification:** cheap, and it removes the most visible sign of an unfinished product.
- **Trade-offs:** none.
- **Risk:** report column names in exports may change; keep export headers stable.
- **Effort and cost:** 1 week.
- **Priority:** Before sale.
- **Acceptance criteria:** each state has exactly one label across the product.

#### U7. Billing approves one visit at a time and ends with no record of what was billed or paid (Commercial gap, VERIFIED)
- **Where:** `apps/web/src/aws/billing-review-page.tsx:204,397`; `apps/sv-api/src/exports.ts:48`; no submitted, billed or payroll table in any migration.
- **Recommendation:** add bulk approval of clean visits (still a deliberate human action, with the count and total shown before confirming). Add a "marked as billed" step that records date, batch reference and who did it. Add a payroll hours export per caregiver per period. Do not build claims submission.
- **Justification:** month-end is where an agency feels the product. Bulk approval and a billed marker close the loop without taking on payer integration.
- **If left unchanged:** at 500 visits a month, approval is 500 drawers, and nobody can tell from Ogevia what has already been billed.
- **Trade-offs:** the billed marker is a record of what staff did elsewhere, not proof of submission.
- **Dependencies:** none.
- **Risk:** this touches billing. Bulk approval must reuse the existing server approval function per visit so the cap and the one-approval rule hold.
- **Effort and cost:** 2.5 weeks.
- **Priority:** Before sale.
- **Acceptance criteria:** 50 clean visits approved in one confirmed action, each with its own audit row; a visit marked billed cannot be approved again; the payroll export totals equal worked hours for the period.
- **TEST validation:** approve a mixed batch containing one visit over its authorization and confirm only that one is refused.

#### U9. Caregiver visit screens: overlapped Start button, mixed time zones, a possible schedule contradiction (Confirmed defects V10 and V11; V13 UNKNOWN)
- **Where:** `apps/web/src/pages/service-verification-page.tsx`; `aws-shell.tsx:613` (fixed bottom bar); section 7.2.
- **Current behavior:** seen on the local run: the bottom bar covers the lower edge of "Start visit"; the "you're early" note uses the phone's time zone while the card uses the agency's; one shift showed as "Happening now" in My Schedule while Verify Visit called the client unscheduled.
- **Impact:** this is the screen every caregiver uses every shift. An unscheduled visit started against a scheduled shift would create a reconciliation exception for the office.
- **Recommendation:** add bottom padding so the button clears the bar; use agency time everywhere on the caregiver path; reproduce V13 on TEST and fix it if real; move "Confirm visit" into view.
- **Justification:** caregiver completion is the product's first promise; these are small and visible.
- **If left unchanged:** mis-taps, confusion for a caregiver whose phone is set to another zone, and avoidable exceptions.
- **Trade-offs:** none.
- **Risk:** visit start logic is server-side and is not changed; these are display fixes unless V13 proves to be a matching fault.
- **Effort and cost:** 0.5 week, more if V13 is real.
- **Priority:** Now.
- **Acceptance criteria:** on a 390 x 844 phone the Start and Confirm buttons are fully visible without scrolling past content; every time on the caregiver path is agency time; a scheduled shift is always offered as scheduled.
- **TEST validation:** a caregiver account with a shift in progress, on a real phone.

#### U10. Schedule and Dashboard put controls and repeated counts ahead of the work (UX improvement, observed locally)
- **Where:** `apps/web/src/aws/schedule-page.tsx`; `home-page.tsx`; section 7.2 (V1 to V3, V6).
- **Current behavior:** on Schedule the view switch is 1,191 px down; on a phone the Dashboard's first screen is nearly all controls; the Reports page opens with a totals-comparison panel that shows an internal reference number.
- **Recommendation:** Schedule opens on the calendar with the view switch at the top and "needs action" as a count that links to Action needed. Dashboard shows its four numbers first. The totals-comparison panel moves to the bottom of Reports, appears only when something differs, and uses plain words.
- **Justification:** the primary job of each page should be on its first screen.
- **Trade-offs:** fewer shortcuts on the first screen.
- **Dependencies:** U2.
- **Risk:** display only.
- **Effort and cost:** 1 week.
- **Priority:** Before sale.
- **Acceptance criteria:** at 1280 x 800 and 390 x 844 the calendar and the four Dashboard numbers are visible without scrolling; no internal migration number appears in any screen text.

#### U8. Most office tables are not built for a phone (UX improvement, VERIFIED in code; see section 7)
- **Where:** fixed minimum widths of 980 px (client utilisation, workforce), 1100 px (monthly chain), 820 px (dashboard table); tables with no narrow layout in care requests, assignments, records, caregiver documents, offices, services.
- **Recommendation:** decide that office work is a desktop and tablet product, and make only these usable on a phone: Action needed, today's schedule, call-out and reassign, and a caregiver's record. Do not convert every table.
- **Justification:** schedulers cover call-outs from a phone; nobody runs month-end billing on one.
- **Trade-offs:** reports stay desktop-only.
- **Effort and cost:** 1.5 weeks.
- **Priority:** After launch.
- **Acceptance criteria:** the four named tasks complete on a 390 px screen with no sideways scrolling.

### 5.4 Architecture and scale

#### A1. Every main list returns all rows, and the visit report defaults to all time (Architectural risk, VERIFIED; thresholds INFERRED)
- **Where:** `apps/sv-api/src/routes.ts:765,1215,1698,3306,3890`; `pages/service-verification-reports-page.tsx:454-455`; `aws/list-paging.tsx` (a "Show more" over rows already downloaded).
- **Current behavior:** clients, caregivers, shifts, visits and documents have no server limit. The reports page asks for every visit ever recorded.
- **Impact:** estimated failure of the all-time visit report at roughly 5,000 to 7,000 visits (three to four months for a 100-client agency), as an error, not a short list. Several reports also cut off silently at 500 or 1,000 rows (`0124…sql:1212,1352`).
- **Recommendation:** default the visit and shift lists to a 31 to 90 day window with a server limit and a "more results" signal; return a "truncated" flag wherever a cap exists.
- **Justification:** this is the reported pagination limitation, and it is the first thing to break for a customer larger than SoCal.
- **If left unchanged:** the first mid-size customer hits errors on the reports page within a quarter, and capped reports are quietly wrong before that.
- **Trade-offs:** "all time" becomes an explicit export, not a default view.
- **Dependencies:** U3.
- **Risk:** report totals must not change for the same date range; compare before and after.
- **Effort and cost:** 2 weeks.
- **Priority:** Before sale.
- **Acceptance criteria:** with 20,000 synthetic visits, every list loads in under 3 seconds and no report truncates without saying so.
- **TEST validation:** load test on a TEST copy with synthetic volume.

#### A2. Each page load makes 14 to 25 requests, and every signed-in user polls continuously (Architectural risk; request counts measured locally, scale effect INFERRED)
- **Measured on the local harness with every switch on:** Dashboard 25 requests, client record 34, caregiver record 31, Schedule 29. About 15 are repeated on every full load.
- **Where:** `aws-shell.tsx:159-164`, `home-page.tsx`, `notifications.ts:23`, `care-requests-page.tsx:90-102`; `routes.ts:170-236` reloads the full client and caregiver lists inside schedule requests.
- **Recommendation:** one start-up request that returns the switches and badge counts; merge the two notification polls; join names in the database query.
- **Justification:** against a shared limit of 20 requests per second, about 500 signed-in users would consume most of it through polling alone.
- **If left unchanged:** fine for one agency; slow and throttled at roughly 20.
- **Trade-offs:** none.
- **Risk:** low.
- **Effort and cost:** 1.5 weeks.
- **Priority:** Before sale (with S4).
- **Acceptance criteria:** the dashboard's first load makes 6 or fewer API requests.

#### A3. Caregivers on phones download the entire office application (Architectural risk, VERIFIED by build)
- **Where:** one 1.36 MB script (342 kB compressed) plus a 921 kB reports script; no route-level splitting; two legacy pages imported into the production path (`aws-root.tsx:31-32`).
- **Recommendation:** load each menu group on demand; move the two legacy pages into the AWS folder.
- **Justification:** the caregiver's first screen on a weak mobile connection is where abandonment happens.
- **Trade-offs:** a brief load when first opening a section.
- **Risk:** low.
- **Effort and cost:** 1 week.
- **Priority:** Before sale.
- **Acceptance criteria:** a caregiver's first load transfers under 250 kB of script.

#### A4. About 39,000 lines of retired application remain in the repository (Architectural risk, VERIFIED)
- **Where:** `apps/web/src/pages`, `components`, `routes`, `App.tsx`, `supabase/`, `apps/netlify-functions`.
- **Recommendation:** after the legacy project is paused (S3) and C4 replaces the marketing page, delete the legacy tree (git keeps the history).
- **Justification:** it doubles the code every search and every new contributor must read, and it keeps two AWS pages importing a file named for Supabase.
- **Trade-offs:** the legacy platform pages (organizations, plans, feature flags) disappear as reference; their designs can be read from history.
- **Risk:** none to Production, which does not load it.
- **Effort and cost:** 1 week.
- **Priority:** Before sale.
- **Acceptance criteria:** the repository builds one application; no file imports a Supabase client.

#### A5. California and Pacific time are built into the database and several screens (Architectural risk, VERIFIED)
- **Where:** county lists as database constraints (`pending/0111:12-39`, `0118:21`); state defaulting to `'CA'`; `apps/web/src/aws/pacific-time.ts:5`, `attention-pages.tsx:30`; the agency time zone can be set only by SQL; a work-hour rule keyed to the literal `socal-care-services` (`0060:38-56`).
- **Recommendation:** sell first only to California, Pacific-time agencies. Fix the three Pacific-time screens and add a time-zone setting now (small). Leave the county constraints until an out-of-state buyer is real.
- **Justification:** generalising for states you have no customer in is speculative work.
- **If left unchanged:** an out-of-state agency cannot save an office address.
- **Trade-offs:** a narrower first market.
- **Effort and cost:** 0.5 week for time zone; 2 weeks later for states.
- **Priority:** Before sale (time zone); After launch (states).
- **Acceptance criteria:** an agency set to another time zone sees consistent times on every screen.

### 5.5 Commercial capabilities

#### C1. A new agency can be created only by hand-edited SQL (Commercial gap, VERIFIED)
- **Where:** `infra/aws/db/deploy/12_prd_bootstrap_tenant.sql:13-14` (inserts the literal `socal-care-services`); `13_prd_bootstrap_admin.sql`; no route creates an organization; no operator console exists in the AWS build.
- **Recommendation:** one audited operator script that creates the agency, its first Owner, its time zone and its default document types; plus three read-only operator scripts (list agencies, usage counts, suspend). No self-service signup and no operator web console yet.
- **Justification:** you will onboard the first few agencies personally. A script is enough for five customers and costs a tenth of a console.
- **If left unchanged:** each onboarding is an engineer with master database access working beside live client data.
- **Trade-offs:** onboarding stays operator-run.
- **Dependencies:** R2.
- **Risk:** the script runs against the Production database; it must be rehearsed on TEST and must refuse to touch an existing agency.
- **Effort and cost:** 1.5 weeks.
- **Priority:** Before sale.
- **Acceptance criteria:** a second agency is created on TEST in under 15 minutes with no SQL editing, and a user of agency A is refused on every agency B record.
- **TEST validation:** create a second test agency and run the cross-agency refusal checks.

#### C2. Import covers names only (Commercial gap, VERIFIED)
- **Where:** `apps/sv-api/src/routes.ts:2619-2623` (people and clients); `import-drawer.tsx:31`; import is off in the committed production settings.
- **Recommendation:** extend the existing import to authorizations and recurring schedules, with the existing rollback.
- **Justification:** a new agency arrives with authorizations and weekly schedules. Re-keying them is the most likely reason a first customer gives up in month one.
- **Trade-offs:** imported authorizations need a review step before they count.
- **Risk:** authorizations are a financial control; import must create them through the same server function as manual entry.
- **Effort and cost:** 2 weeks.
- **Priority:** Before sale.
- **Acceptance criteria:** 50 clients with authorizations and schedules imported from a spreadsheet, and rolled back cleanly.

#### C3. No agency data export, no rehearsed restore, no error monitoring, no way to contact support (Commercial gap, VERIFIED in code; deployment UNKNOWN)
- **Where:** six fixed reports in `exports.ts`; `infra/aws/lib/observability-stack.ts:34-71` (alarms defined, header says not deployed); no error-reporting dependency; no support link in the staff interface.
- **Recommendation:** an "export everything for this agency" job; one timed restore rehearsal; deploy the alarms with an email address; a browser error report to the API; a "Contact support" link.
- **Justification:** each is small, and each is a standard line in a customer contract or security questionnaire.
- **If left unchanged:** you learn about failures from customers, and you cannot answer "how do we get our data out".
- **Trade-offs:** alarms and logs add a small recurring AWS charge.
- **Risk:** the export contains everything; it must be Owner-only and audited.
- **Effort and cost:** 2 weeks.
- **Priority:** Before sale.
- **Acceptance criteria:** a full agency export opens in a spreadsheet; a restore has been performed and timed; a forced error reaches your inbox.

#### C4. The public pricing page offers a free trial the product cannot provide (Confirmed defect in claims; code VERIFIED, live site UNKNOWN)
- **Where:** `apps/web/src/pages/pricing-page.tsx:127`; `marketing-page.tsx:41-43` ("ready for payroll and billing without re-entering anything"). Subscriptions exist only in the legacy build.
- **Recommendation:** replace the page with a simple one that says what Ogevia does and offers "Request a demo". Invoice the first customers by hand. Do not build subscriptions yet.
- **Justification:** you need a price and a contract before you need a checkout.
- **Trade-offs:** no self-service sales.
- **Effort and cost:** 2 to 3 days.
- **Priority:** Before sale.
- **Acceptance criteria:** no public page promises a trial, payroll, billing submission or EVV.

#### C5. Texting is a mock, and there is no payroll, accounting or state EVV connection (Commercial gap, VERIFIED)
- **Where:** `apps/sv-api/src/sms.ts:1-3,22-25`; no integration code elsewhere.
- **Recommendation:** turn on real texting for open-shift alerts only, once a provider and consent wording are chosen. Payroll hours export is in U7. Treat Sandata as a separate project that starts only when a paying customer requires it.
- **Justification:** open-shift texting is the one integration that changes daily operations. The others are large and not yet demanded.
- **Trade-offs:** a per-message cost and a consent process.
- **Risk:** texting caregivers needs recorded consent; do not send client details by text.
- **Effort and cost:** 1 week plus provider fees (per message; rates depend on the provider chosen).
- **Priority:** After launch.

### 5.6 What is working well and should be kept

- **Tenant isolation and server-side rules** (VERIFIED): identity comes only from the verified sign-in; the application's database login can call API functions only and has no direct table access; all SQL is parameterised.
- **Visit integrity:** server time in and out, one open visit per caregiver, locked records, idempotent end.
- **Billing approval:** human, permissioned, capped at billable minutes, one active approval, audited void.
- **Public links:** exactly ten, enforced by an allow-list; hashed lookup; visit confirmation has a code with a five-try lock.
- **Files:** server-built storage keys, integrity check on read, no shareable URLs.
- **Sign-in:** mandatory authenticator-app second factor; 60-minute sessions.
- **Tests below the interface:** about 2,500 database-backed cases, none skipped.
- **The caregiver's four-tab phone experience and the four-step visit flow.**
- **Infrastructure cost shape:** no disproportionate spend for the current size.

## 6. What is outstanding

The Owner's list of 16 was not available, and on 2027-01-01 the Owner asked for the outstanding work to be checked from the records. This list was built from the January release record, the decisions handoff, the cleanup records and the requirements tracker, then checked against the code. Anything the Owner has approved, accepted or closed is excluded. It comes to **12 items, not 16**.

### Built, not live in Production

| # | Item | What holds it | Evidence |
|---|---|---|---|
| 1 | Shift swap (trade caregivers across several shifts in one action) | Migration 0186 is applied nowhere; its switch is off; never tested by the Owner | `infra/aws/db/pending/migrations/0186_shift_swap.sql`; release record |
| 2 | Office limits (staff see only their own offices) | Released but off; the Owner reads the gain and loss list, then turns it on. See finding S2 before turning it on | `apps/web/src/aws/office-access.tsx:76`; release record |

### In Production, never confirmed by the Owner

| # | Item | Check needed |
|---|---|---|
| 3 | Short-visit billing review, schedule cancel and archive, Records history restore (live since 12/26) | One pass through each |

### Decided by the Owner, not built

| # | Item | Evidence |
|---|---|---|
| 4 | Long lists at 300 or more caregivers: the server still sends every record (same issue as finding A1) | `GET /v1/caregivers` has no limit; `care-team-page.tsx:252` |
| 5 | Tell a caregiver when their pickup request is declined (today it disappears) | Office action only at `pickup-requests.tsx:44`; no caregiver-side code found |

### Waiting on the Owner

| # | Item | Note |
|---|---|---|
| 6 | Set the work-hour policy to "Block" in Production | Without it the 8 and 40 hour visit-start limit does nothing. The Production setting is not visible from the repository |
| 7 | Extend the existing CPR and TB records | Owner: "I will extend them on the 1st" |
| 8 | AWS business associate agreement and a security review on record | None found in the records |
| 9 | Qualified bilingual review of the Spanish signing and consent wording | No record closes or waives it |

### Requested, not started

| # | Item | Note |
|---|---|---|
| 10 | Family access ends with the client, per client (decided 2027-01-01) | Already blocked in code while the client is not active; not yet ended for good on termination. Finding S1 |
| 11 | Records history shows who cancelled a shift | No "cancelled by" field in migrations 0169 to 0188 |
| 12 | List of Business Compliance records that may belong to other ventures | Needs a read-only query on live data; never run |

### Records that are out of date (not outstanding)

These still read as open in a tracker although a later record settles them. They should be corrected so they stop appearing in status lists:

- `OGEVIA-CLEANUP.md` rows B8, D6, G5, G11, G10, I1, I2, I8, E2, G9, G1, and its totals line.
- The handoff block in `STAGE_STATUS_AND_ACCEPTANCE_PROTOCOL.md` ("nothing deployed").
- The handoff note that the Owner "still has to confirm the E3 list of blocks".
- In the requirements tracker: the January cleanup row marked in progress, and the R1 to R69 block that still reads "not deployed" although Production holds migrations through 0188 and was accepted on 01/01.
- The 12/23 register's "Production no-go".

### Could not be classified

- **December dashboard and report leftovers** (tracker rows C2.5, C5.4, C5.5, C3.5, C3.6, R38, R1c, R12): no later record closes them one by one. Recommendation: close them in bulk, since the consolidation in findings U2, U3 and U10 replaces most of those screens.
- **Gaps the builders noted that nobody requested:** assignment dates and service cannot be edited; Reassign does not move booked shifts; the Action needed count omits caregiver change requests; Accounts > Enable restores app access for an inactive caregiver.
- **Housekeeping:** 40 known failing tests in the "live-layer" database run; the 01/01 website rollback folder name was not captured.

## 7. Visual usability

### 7.1 What was actually looked at

The application was run locally with the repository's own harness and **synthetic data** ("Ogevia Test Agency", 8 clients, a throwaway local database, every switch on). It is not TEST and not Production. 178 screenshots were taken at 1280 px and 390 px as an Owner and as a caregiver, and I looked at a sample of them myself. They are in the session scratch folder and will not survive this session; the run can be repeated with `infra/aws/local-harness/run-january-db.sh`.

One side finding: the harness setup described in its README applies only 107 migrations, so about 25 endpoints fail on every page. Only the January script gives a working application. This is R2 seen from a developer's chair.

### 7.2 Observed (synthetic data, local)

| # | Screen | Observation | Class |
|---|---|---|---|
| V1 | Dashboard, phone | About 210 px of banner, menu, office, notifications, help and search come before any content. The first number card starts at 759 px of an 844 px screen: the first screen is almost entirely controls. The page is 3,432 px tall | UX improvement |
| V2 | Dashboard | 4 number cards, 5 chart tabs, 6 filter chips, 38 links and 20 buttons on one page. First load made 25 API requests (21 distinct) | UX improvement; supports A2 |
| V3 | Schedule | The Day, Week, Month, List switch sits 1,191 px down on desktop and 2,627 px down on a phone, below a "need action" block that repeats Dashboard counts. "Week" is a list, not a time grid. "Month" shows only counts. The chosen view is not kept in the address | UX improvement |
| V4 | Schedule | Every load sends a write request to the shift-swap endpoint as a test of whether the feature is on, and receives an error (`shift-swap-data.ts:13`) | Confirmed defect (minor) |
| V5 | Client record | About 15 stacked sections. "Ready for scheduling" appears directly above "No authorization covers this month", "Authorization ended" and a red "service address is missing". Service address appears in two sections. Family access has three entry points | Confirmed defect (contradictory status); supports U4 |
| V6 | Reports | The page opens with a red-bordered panel comparing Dashboard and Reports totals, above the list of reports. The text shows an internal reference: "Both use the 0079 Billable bucket." In the synthetic data it reported Worklist 215 hr against Reports 195 hr | Confirmed defect (internal wording); UX improvement |
| V7 | Visit records, desktop | The table is 1,217 px wide in a container of about 1,000 px; the Status column is cut off at 1280 px | Confirmed defect |
| V8 | Billing review | An overnight visit reads "01/01/2027 7:56 PM – 5:56 AM" with one date. The phone card layout is good, with a full-size Approve button | Confirmed defect (minor) |
| V9 | People | 14 of 17 rows are caregivers, who also appear under Caregivers and Accounts. The same person reads "Ready, 3 of 5 done" here and "Active, Not ready" there. `/settings/roles` shows the heading "People" | Supports U5 and U6 |
| V10 | Caregiver, start visit, phone | The fixed bottom bar overlaps the lower edge of the "Start visit" button at 844 px height. Start is enabled two hours before the shift with no warning on that screen | Confirmed defect |
| V11 | Caregiver, phone | "You're early. Your shift starts at…" uses the phone's time zone while the shift card uses the agency's | Confirmed defect; supports A5 |
| V12 | Caregiver, confirm step | The page is 1,898 px tall and "Confirm visit" is 1,540 px down | UX improvement |
| V13 | Caregiver | My Schedule showed a shift as "Happening now" while Verify Visit said the same client was "not on your schedule today" and offered an unscheduled visit. This may be an artifact of the synthetic data | UNKNOWN; must be checked on TEST |
| V14 | All screens, phone | No page-level sideways scrolling at 390 px. Most primary buttons are 44 px or taller; text links on Dashboard and Schedule are 15 px tall, and "Edit" and "Invite" are under 40 px wide | UX improvement |

V10, V11 and V13 are on the caregiver's path and should be checked first on TEST.

### 7.3 Still needs human visual testing

Nothing below was seen, so none of it is assessed:

- The family portal as a parent, and the public pages `/family`, `/care`, `/care-offer`, `/confirm-visit`.
- Manager and Scheduler roles (menu visibility per role was read in code, not seen).
- Completing a signature and confirmation; QR and sticker check-in on a real phone; outage mode.
- Real sign-in, the second-factor step and invitation emails.
- Approve billing, void, amend, the import steps and exports.
- Recruiting, Caregiver holds, Business Compliance, Services, Visit rules, Home stickers, Planned usage, Service delivery, Records history.
- Spanish, the appearance themes, a real iPhone (keyboard and safe areas), slow networks, and any screen with more than a handful of records.

## 8. Proposed navigation

Your eight-line office menu (decided 2026-12-30) stays. What changes is what sits under each line.

| Line | Opens | Contains | Changes from today |
|---|---|---|---|
| Dashboard | `/` | Today's numbers only | Utilisation reports move to Reports |
| Action needed | `/action-needed` | One queue; saved filters: Coverage, Visits, Documents, Authorizations | Absorbs `/attention`, `/staffing`, `/visit-review`, `/operations-readiness` |
| Clients | `/clients` | Clients; Authorizations (list, changes, rates in one page) | Worklist, changes and rates merge; Home stickers moves onto the client record |
| Caregivers | `/care-team` | Caregivers; Recruiting; Documents and holds; Availability requests | `/compliance` merges into Documents; availability requests gains a menu entry |
| Schedule | `/schedule` | Schedule (the only calendar); Requests (office and family together) | Calendar entry removed; Coverage readiness becomes a panel; Parent Portal requests move here |
| Approvals | `/service-verification/reports?view=exceptions` | Visits; Billing; Outage records | Visit verification folds into Visits |
| Reports | `/reports` | One hub listing every report | The only place "Visits" appears as a report; `/reporting` merges in |
| Setup | `/settings` | People and access; Agency, offices and branding; Services; Rules (visit rules, rounding, action-needed, reminders); Business compliance; Outage backup | Lands on the hub; `/accounts` retires; nothing is unreachable |

**Caregiver (phone):** My Schedule, Verify Visit, Availability, My documents. Unchanged.
**Family:** the signed-in portal and the per-client link, both ending with the client.

Every retired address redirects, so bookmarks keep working.

## 9. Decision matrix

| Area | Finding | Expert recommendation | Benefits | Risks and implications | Priority |
|---|---|---|---|---|---|
| Release | R1 Production not rebuildable from `main` | Commit real switches; test against live routes | A deploy can no longer remove live routes | Low; configuration only | Now |
| Release | R3 `main` unprotected; 42 open PRs | Protect `main`; close superseded PRs | Stops accidental merges | None | Now |
| Release | R5 Eleven status documents | One status file; archive the rest | No more reopened decisions | None | Now |
| Security | S3 Legacy system is live and unused since October | Replace the public page, then pause it | Removes an unwatched copy of records | Replace `www.ogevia.com` first | Now |
| Security | S7 "EVV" wording | Remove | Removes an unsupported claim | None | Now |
| UX | U1 Ten unreachable pages | Setup opens the settings hub | Every page reachable | None | Now |
| Caregiver | U9 Start button overlapped; mixed time zones; possible schedule contradiction | Fix the display; reproduce the contradiction on TEST | The most-used screen is reliable | Display only unless the contradiction is real | Now |
| UX | U10 Controls ahead of the work on Schedule and Dashboard | Calendar and numbers first | Primary job on the first screen | Display only | Before sale |
| Release | R2 Schema in "pending" with second runner | One folder, one runner | One-command database build | Medium; verify by schema comparison | Before sale |
| Release | R4 Bespoke release scripts | One parameterised script | Routine releases | Rehearse twice on TEST | Before sale |
| Release | R3 No browser tests | 6 to 8 automated journeys | Safe consolidation | CI a few minutes longer | Before sale |
| Security | S1 Family link ends with the client (already in code); stored link and missing audit remain | End permanently on termination; fix the statement; audit | Matches the Owner rule fully | Family access only | Before sale |
| Security | S4 Shared capacity, no firewall | Firewall, separate public throttle | One agency cannot starve another | Recurring AWS fee | Before sale |
| Security | S5 Reads not audited | Audit record views | Answers "who looked" | More audit rows | Before sale |
| Security | S6 TEST and Production share instance | Separate TEST instance; restore drill | Passes due diligence | Recurring database cost | Before sale |
| UX | U2 Nine queues | One queue with filters | One place for daily work | Display only | Before sale |
| UX | U3 Reports in ten places | One hub; one Visits workspace | One address per report | Bookmarks redirect | Before sale |
| UX | U4 Client page, 17 cards | Four tabs and a checklist | Faster, complete intake | One check-in artefact retires | Before sale |
| UX | U5 Five caregiver statuses | One headline status | Clear "can work" | Display only | Before sale |
| UX | U6 Inconsistent labels | One glossary | Coherent product | Keep export headers stable | Before sale |
| Billing | U7 One-at-a-time approval; no billed state; no payroll export | Bulk approve, billed marker, payroll hours export | Month-end in minutes; closes the loop | Touches billing; reuse the server approval | Before sale |
| Scale | A1 Unbounded lists | Date window, server limit, truncation flag | Survives a 100-client agency | Compare totals before and after | Before sale |
| Scale | A2 Request fan-out and polling | One start-up request | Headroom for about 20 agencies | Low | Before sale |
| Scale | A3 One large script | Load by menu group | Faster caregiver first load | Low | Before sale |
| Code | A4 Legacy tree | Delete after S3 and C4 | Half the code to maintain | None to Production | Before sale |
| Market | A5 California and Pacific built in | Time-zone setting now; states later | Honest first market | Narrower market | Before sale / After launch |
| Commercial | C1 No agency provisioning | Operator script | Onboard in minutes, safely | Rehearse on TEST | Before sale |
| Commercial | C2 Import is names only | Add authorizations and schedules | Removes month-one re-keying | Must use the same server rules | Before sale |
| Commercial | C3 No export, restore drill, alarms, support link | Build the five small items | Contract-ready | Small recurring cost | Before sale |
| Commercial | C4 Pricing page promises a trial | Replace with "Request a demo" | Truthful public claims | No self-service sales | Before sale |
| Access | S2 Office limits unusable when on | Leave off; finish only for a multi-office buyer | Avoids breaking daily work | Cannot sell office restriction yet | After launch |
| UX | U8 Office tables on phones | Four phone tasks only | Covers call-outs on the go | Reports stay desktop | After launch |
| Integrations | C5 Texting, payroll systems, Sandata | Texting for open shifts; Sandata on demand | Faster coverage | Consent and per-message cost | After launch |

## 10. The 20 highest-value changes, ranked

Ranked by business value and user impact, weighed against risk and effort.

| # | Change | Finding | Value | Risk | Effort (weeks) |
|---|---|---|---|---|---|
| 1 | Commit Production's real switches; test against live routes | R1 | Prevents an outage | Low | 1 |
| 2 | Replace the public page, then pause the legacy Supabase project and its open functions | S3, C4 | Removes an unwatched live system | Low | 0.5 |
| 3 | Protect `main`; close superseded pull requests; one status file | R3, R5 | Stops drift and rework | None | 1 |
| 4 | Make every settings page reachable; remove "EVV" wording; fix the caregiver visit screen defects | U1, S7, U9 | Visible fixes on the most-used screens | None | 1.1 |
| 5 | One migration folder and runner | R2 | Recovery and onboarding | Medium | 1.5 |
| 6 | Automated browser journeys | R3 | Makes the rest safe | Low | 1.5 |
| 7 | One Action needed queue | U2 | Daily operations | Low | 1.5 |
| 8 | Bulk approval, billed marker, payroll hours export | U7 | Month-end time; closes the loop | Medium | 2.5 |
| 9 | Date windows and limits on lists; truncation flags | A1 | Survives a larger customer | Medium | 2 |
| 10 | One reports hub; one Visits workspace; one calendar; Schedule and Dashboard show the work first | U3, U10 | Clarity | Low | 3 |
| 11 | Agency provisioning script and operator scripts | C1 | Enables a second customer | Medium | 1.5 |
| 12 | Import authorizations and recurring schedules | C2 | Onboarding success | Medium | 2 |
| 13 | Family link ends for good on termination; audit link actions; correct the statement | S1 | Privacy | Low | 0.5 |
| 14 | Client page in four tabs with a checklist | U4 | Intake speed | Low | 2 |
| 15 | One caregiver headline status; one label glossary | U5, U6 | Coherence | Low | 2.5 |
| 16 | Agency export, restore drill, alarms, error reports, support link | C3 | Contract readiness | Low | 2 |
| 17 | Firewall, public throttle, one start-up request | S4, A2 | Isolation between agencies | Low | 2.5 |
| 18 | Separate TEST database instance; audit record views | S6, S5 | Due diligence | Low | 2 |
| 19 | One release script | R4 | Release cost | Medium | 2 |
| 20 | Delete the legacy tree; split the script by section; time-zone setting; replace the pricing page | A4, A3, A5, C4 | Maintainability and honesty | Low | 3 |

Total: about 36 working weeks of effort if done one after another. Run as two overlapping tracks (release and scale; product and commercial), it fits in 16 to 18 calendar weeks. Your TEST acceptance time is the likely limit, not development.

## 11. Strategic verdict

**Should Ogevia be simplified, expanded, restructured or partially redesigned?** Simplified first, with a partial redesign of navigation and three pages (client, caregiver, reports). Not expanded, and not restructured: the database design and the server rules are the strongest part and should not be rewritten.

**Retain:** the four-step caregiver visit, the authorization lineage and balance rules, human billing approval, the recruiting pipeline, the readiness checks, repeating shifts, open-shift pickup, the outage backup, the eight-line menu.
**Combine:** the nine queues into Action needed; the ten report locations into one hub; worklist, changes and rates into one Authorizations page; documents and holds; the two family mechanisms; People and Accounts.
**Relocate:** utilisation from Dashboard to Reports; Parent Portal requests to Schedule; Home stickers to the client record; settings under the hub.
**Remove:** `/attention`, `/staffing`, `/visit-review`, `/operations-readiness`, `/reporting`, `/accounts`, the second calendar entry, one of the two check-in artefacts, the legacy Supabase application, and release switches that are on everywhere.

**Essential missing capabilities:** agency provisioning, authorization and schedule import, bulk approval with a billed marker, payroll hours export, whole-agency export, monitoring and a support contact, list limits.
**Unnecessary for now:** self-service signup, subscription checkout, an operator web console, custom domains, single sign-on, Sandata, payer claim files, a full phone version of office reports, states other than California.

**Technical decisions that become expensive as you grow:** unbounded lists (A1); a production configuration that lives outside the repository (R1); a release switch per feature with no retirement (35 today); one shared capacity pool (S4); the hand-kept office-access route table (S2); California in database constraints (A5).

**What improves daily operations most:** one Action needed queue, bulk approval, a single caregiver "can work" status, a client intake checklist, and reachable settings.

**What creates a real competitive advantage:** the chain you already have and competitors mostly lack in one place: authorization-aware scheduling, server-verified visits, exception routing, and human approval with a full trail. The advantage becomes visible only when month-end takes minutes, so U7 matters more than any new feature. Import (C2) is the second: fast onboarding is how small agency software wins deals.

**Before accepting paying agencies:** items 1 to 18 in section 10.
**After commercialization:** office limits (S2), phone layouts (U8), texting (C5), other states, subscriptions, an operator console, Sandata.

### Three paths

| | Option A: minimal cleanup | Option B: strategic optimization | Option C: major transformation |
|---|---|---|---|
| Scope | Items 1 to 4, plus S1 and A1 | Items 1 to 20 | B plus subscriptions, operator console, self-service signup, Sandata, multi-state, full phone office app, separate AWS accounts |
| Effort | About 4 weeks | 16 to 18 calendar weeks (36 effort-weeks in two tracks) | 9 to 12 months |
| Recurring cost | None added | A firewall fee, a second database instance, alarms (small; exact amounts depend on sizes not in the repository) | Adds payment, texting and EVV provider fees and a second account |
| Benefits | Removes the outage risk and the visible defects | A coherent product that a second, similar agency can be onboarded to safely | A self-service, multi-state platform |
| Limitations | Still nine queues, still no way to onboard an agency, still one-at-a-time billing | First market limited to California agencies like SoCal; onboarding is operator-run | Builds for demand that has not been shown |
| Risks | You stay a one-agency product | Consolidation could regress a workflow (mitigated by browser tests first) | Repeats the current pattern of building ahead of use; high chance of redesign |
| Commercial implication | Not sellable | Sellable to the first 3 to 5 agencies with manual invoicing | Sellable broadly, if the market wants what was built |

**I recommend Option B.** Option A leaves Ogevia safe but unsellable. Option C spends most of a year building for customers you do not have, when Production has recorded 7 visits. Option B is the smallest set that turns a well-engineered internal system into something a second agency can use, and everything in it is needed whichever direction you take afterwards.

## 12. Final recommendation

### Strongest professional recommendation

**Stop adding features for four months.** Use that time to make Production reproducible, cut the number of screens, and add the few things a second agency needs. In parallel, run SoCal Care Services' real daily work through Ogevia so that Production holds hundreds of visits before you sell it. The evidence that it works will be worth more in a sales conversation than any additional feature.

### The 10 highest-impact actions, in execution order

1. Replace the public page, then pause the legacy Supabase project and remove its open functions (S3). Half a day.
2. Commit Production's and TEST's real switches and test them against the live routes (R1).
3. Protect `main`, close superseded pull requests, and write the single status file (R3, R5).
4. Make every settings page reachable, remove "EVV" wording, and fix the caregiver visit screen defects (U1, S7, U9).
5. Consolidate migrations to one folder and one runner (R2).
6. Add the automated browser journeys (R3).
7. Consolidate: one Action needed queue, one reports hub, one label glossary, the client and caregiver pages (U2 to U6).
8. Billing: bulk approval, billed marker, payroll hours export (U7).
9. Scale and isolation: list limits, start-up request, firewall, separate TEST instance, family link ending on termination, read audit (A1, A2, S4, S6, S1, S5).
10. Commercial minimum: provisioning script, import of authorizations and schedules, agency export, alarms and support link, honest public page (C1 to C4), then the single release script and legacy deletion (R4, A4).

### Timeline and effort

| Weeks | Track 1: release and scale | Track 2: product and commercial |
|---|---|---|
| 1 to 2 | Actions 1 to 3 | Action 4 |
| 3 to 6 | Actions 5 and 6 | Start action 7 (queue, glossary) |
| 7 to 12 | Action 9 | Finish action 7; action 8 |
| 13 to 18 | Single release script; legacy deletion | Action 10 |

Thirty-six effort-weeks across two tracks is 18 weeks if each track is one stream, and nearer 16 if the small items run alongside the larger ones.

This assumes you can give TEST acceptance within a few days of each delivery. If acceptance takes longer, the calendar stretches; the effort does not.

### Expected benefits

- **Operational:** one daily queue in place of nine; month-end approval in one confirmed action per batch; a caregiver's ability to work visible at a glance; no settings that cannot be found.
- **Commercial:** a second agency onboarded in a day with its authorizations and schedules imported; truthful public claims; answers ready for a security questionnaire (export, restore, audit, isolation).
- **Engineering:** releases that are a reviewed diff; about half the code to maintain; a product that survives a 100-client agency.

I am not giving revenue or time-saved figures: there is no usage data to base them on, and the acceptance criteria below are where they should be measured.

### Major risks and mitigation

| Risk | Mitigation |
|---|---|
| Consolidating screens breaks a workflow | Browser journeys (action 6) before any screen is moved; every retired address redirects |
| Migration consolidation disturbs the ledger | No migration is re-run; success is a schema comparison with TEST |
| Billing changes weaken a control | Bulk approval calls the existing per-visit server approval; no new approval logic |
| The feature freeze does not hold | One tracker; new requests are recorded and scheduled after the freeze unless they fix a defect |
| Acceptance becomes the bottleneck | Batch acceptance weekly; browser journeys reduce what you must check by hand |
| A buyer needs something deferred (several offices, another state, Sandata) | Qualify the first customers to the profile in A5; price deferred items as paid projects |

### What should explicitly NOT be changed

- The database-gateway design, tenant isolation and permission checks.
- Server-side visit times, locked visit records and the four-step caregiver flow.
- Authorization lineage, balance locking and duplicate-shift protection.
- Human billing approval and the separation of billing-ready from approved.
- The eight-line office menu and the caregiver's four-tab phone bar.
- Mandatory two-factor sign-in.
- The snapshot-before-migration gate and per-migration transactions.
- Office limits staying off in Production until finished.
- AWS, PostgreSQL and the existing API style. No rewrite.

### Acceptance criteria: ready for paying customers

Ogevia is ready when all of these are true and evidenced on TEST:

1. Generating Production from `main` produces exactly what is live, checked by a test.
2. A fresh database builds with one command and matches TEST.
3. A second agency is created by script in under 15 minutes, and every cross-agency read and write attempt between the two is refused.
4. A spreadsheet of 50 clients with authorizations and recurring schedules imports and rolls back cleanly.
5. Every page is reachable from the menu in two clicks; each state has one label; there is one work queue and one reports hub.
6. With 20,000 synthetic visits, every list loads in under 3 seconds and no report truncates silently.
7. A month of clean visits is approved in one confirmed action, marked as billed, and matched by a payroll hours export.
8. A whole-agency export is produced; a restore has been rehearsed and timed; a forced error reaches the operator's inbox.
9. Ending a client ends that client's family access and no other; record views and link actions are audited.
10. The legacy system is paused; no public page or screen claims EVV, a free trial or payroll integration.
11. The automated browser journeys pass on every change, and `main` refuses direct pushes.
12. SoCal Care Services has run at least one full month of real visits through Production from schedule to approved billing, with the exceptions reviewed.

## 13. Open items that need the Owner

1. **Section 6:** confirm the 12 outstanding items are the ones you had in mind, and bulk-close the December leftovers.
2. **S1, decided 2027-01-01:** family links end with the client, per client. Already in code; one TEST check needed. Open point: whether a terminated client's old link should stay dead if the client is reactivated (recommended).
3. **S3:** go-ahead to pause the old Supabase project once `www.ogevia.com` has a replacement page. The Owner confirmed on 2027-01-01 that nothing in it needs to be kept.
