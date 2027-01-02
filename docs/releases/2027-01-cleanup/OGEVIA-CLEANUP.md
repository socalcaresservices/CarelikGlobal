# Ogevia January 2027 cleanup: build prompt and status tracker

You are working in the Ogevia repository. Build all 84 requirements below and make the screens match the mockups exactly. Do not skip, combine or quietly drop any requirement. This file replaces every earlier Ogevia cleanup prompt and package.

**Goal:** make Ogevia simpler to run. This is a cleanup, not a rebuild. Reuse the current stack, routes, data, components and working code. Add nothing that is not listed here.

**Owner decisions of December 27, 2026, 9:07 PM Pacific are included here.** They replace every earlier CPR/TB, override and office rule, including rules in the repository's own documents. Read section 8, "What the code does today", before you start.

**If you already started from an earlier package:** keep your evidence, but set these back to NOT STARTED because the rule or picture changed: A1, A2, D1 to D7, E2 to E8, F4, F7, F8, C1, C8, G1 to G13, P1, P7, H5, I1 and I2. Compare every screen again. Lines marked (new) did not exist before.

## 1. Exact match

Each screen has a picture in `mockups/png` and a plain HTML copy in `mockups/html`. The HTML gives you the exact sizes, spacing, colors, font weights, icons and wording. Read it; do not estimate from the picture. Build with the app's own components. Do not paste the mockup HTML into the app, and do not carry its sample data into the code.

For each screen:

1. In TEST or local, set up synthetic data like the picture. Use the teal theme.
2. Capture the real page at the same size as the picture: 1440 x 900 for desktop; 390 wide and full page height for phone. Compare from below the TEST banner, or hide the banner for the capture.
3. Compare the two side by side and with an image diff. Save both, plus the diff, as evidence.
4. Fix every visible difference: layout, spacing, size, color, icon, wording, order.
5. Repeat until nothing visible differs. If one difference remains, the screen is FAIL, and you list the difference.

Only these may differ:

- Real names, dates, counts and other data.
- The "Sample data" label. Do not build it. Keep the TEST banner in TEST.
- The office shown in the picker. The pictures show an Owner who chose All offices, and a caregiver with two offices.
- Text in [brackets] or marked "Not added yet", once real data exists.

**If something exists in the app today but is not in a mockup:** do not delete it and do not squeeze it in. Keep it working where it is, and list it under "Not in the mockup" in section 6 for the owner. This includes the new All settings page and everything it opens. Add one row to `docs/ux/REQUIREMENTS-TRACKER.md` that points to this file.

**If a mockup conflicts with a rule below or with security:** follow the rule, mark the line BLOCKED and explain.

Links such as Manage sign-in, Change status, Upload, Extend and Add office open the existing screens. Those screens keep their current design.

### Reference

| Ref | Screen | Desktop picture | Phone picture |
|---|---|---|---|
| C1 | Caregiver Overview | `C1-overview-desktop.png` | `C1-overview-phone.png` |
| C2 | Editing the profile | `C2-edit-desktop.png` | `C2-edit-phone.png` |
| C3 | Readiness | `C3-readiness-desktop.png` | `C3-readiness-phone.png` |
| C4 | Assign shift: service check and override | `C4-assign-shift-check-desktop.png` | - |
| C5 | Assignments & availability | `C5-assignments-desktop.png` | `C5-assignments-phone.png` |
| C6 | Documents | `C6-documents-desktop.png` | `C6-documents-phone.png` |
| C7 | Save bar and status wording. A rules sheet, not a page to build | `C7-save-and-status-rules-desktop.png` | - |
| C8 | Unsaved changes | `C8-unsaved-changes-desktop.png` | - |
| C9 | Leave without saving | `C9-leave-warning-desktop.png` | - |
| S1 | People | `S1-people-desktop.png` | `S1-people-phone.png` |
| S2 | One person, one panel | `S2-person-panel-desktop.png` | `S2-person-panel-phone.png` |
| S3 | Roles and access | `S3-roles-desktop.png` | `S3-roles-phone.png` |
| S4 | Agency and offices | `S4-agency-offices-desktop.png` | `S4-agency-offices-phone.png` |
| S5 | Services | `S5-services-desktop.png` | `S5-services-phone.png` |
| S6 | Planned usage | `S6-planned-usage-desktop.png` | `S6-planned-usage-phone.png` |
| S7 | Outage backup | `S7-outage-backup-desktop.png` | `S7-outage-backup-phone.png` |

## 2. Status rules

Update this file as you work and commit it with the code. Use only these words:

| Status | Meaning |
|---|---|
| PASS | Implemented and verified. Evidence is linked |
| BUILT | Implemented; awaiting validation (visual comparison, TEST run, owner check or release) |
| PARTIAL | Incomplete. Say what is left |
| BLOCKED | Cannot continue. Say exactly what you need and from whom |
| NOT STARTED | No work yet |

- **PASS needs evidence:** a test name, a screenshot comparison, or a query result from a real run. "Code written" or "should work" is BUILT at most.
- A line is PASS only when all of it is done. If half is done, it is PARTIAL.
- A line that shows a reference is not PASS until that screen matches.
- If later work breaks a PASS, change it back to PARTIAL and say what is wrong.
- Never delete or merge a line. Never mark one "not needed". Use BLOCKED and ask. Reword a line only when a newer Owner decision supersedes it, and keep the old wording in the Decision history.

**Every update to the owner looks like this:**

```
PASS 0 | BUILT 0 | PARTIAL 0 | BLOCKED 0 | NOT STARTED 0 | TOTAL 84
Changed since last update: [ID, old status, new status, evidence]
PARTIAL and BLOCKED: [ID, reason, what you need]
Next: [IDs]
```

Then paste the full table from section 5. The counts must add up to 84.

## 3. Order of work

1. **Look first, change nothing:** D5, D9, E1, E3, E8, F1, G1, H7, and the list for F7. Report all of them together.
2. **Fix statuses and blocks:** D1 to D4, D6 to D8, D10.
3. **Caregiver profile:** sections B and P, with the shared parts of A.
4. **Service check and override:** E2, E4 to E7, after the Owner confirms the E3 list.
5. **Setup and offices:** F, G, H.
6. **Prove everything:** all of A and I, then recheck every PASS.

Keep going from one step to the next. If a line is BLOCKED, or waiting for the Owner, continue with the others.

## 4. Stop and ask first

Never run a destructive migration or delete production data. Stop and ask for these: any database migration, retiring a feature, changing who can access what in shared TEST or production (show the G1 list first), or any production deployment. Say what is ready, what will change and how to undo it. Use synthetic data only.

After two failed tries with the same approach, find the cause or change approach. Do not repeat it.

## 5. Requirements and status

**Production release, 01/01/2027 UTC.** The January release is live on Production and accepted by the Owner (`docs/releases/2027-01-production/RELEASE_RECORD.md`): migrations 0170-0185, 0187, 0188; the five January switches on; office limits OFF; 0186 (shift swap) held. Rows below written before that date may still say "not on production"; the dated Production note on a row is the later evidence. Count on 01/02/2027 UTC after the Owner's decisions: PASS 76 | BUILT 6 | PARTIAL 2 | BLOCKED 0 | NOT STARTED 0 | TOTAL 84.

### A. Look and layout (all screens)

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| A1 | Every screen in the Reference table matches its picture at 1440 x 900. Use the measurements, colors, type and wording from the matching HTML file. | all | PASS | All 11 screens captured and compared at 1440 (local; UX session, 2026-12-29). Differences left: extras kept by rule, info icons, data, and C4 and S2 structure. Owner, 2026-12-30: signed off on the local screenshots (local `4aec2d41`, synthetic data; C1-C6, C8, C9, S1-S7), an exception to the TEST-screenshot rule for A1 and A2; not TEST screenshots; C7 not on the review (`OWNER-MOCKUP-REVIEW-2026-12-30.md`) |
| A2 | Every screen with a phone picture matches it at 390 wide. Tables become stacked cards, so nothing is hidden to the side. | phone | PASS | All 11 at 390, no sideways scroll, tables stack (local; UX session, 2026-12-29). Same differences as A1. Owner, 2026-12-30: signed off on the local screenshots (local `4aec2d41`, synthetic data; C1-C6, C8, C9, S1-S7), an exception to the TEST-screenshot rule for A1 and A2; not TEST screenshots; C7 not on the review (`OWNER-MOCKUP-REVIEW-2026-12-30.md`) |
| A3 | Sidebar matches: agency name, menu groups, Profile, Appearance, Sign out, collapse button. All current menu items still exist unless a line below merges them. | all | PASS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| A4 | Top bar matches: Office picker, Search, Notifications, Help. | all | PASS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. Office picker: branch claude/january-office-access. Help shows only where a page has help text Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| A5 | In narrow windows, show the sidebar or the Menu button, never both. | phone | PASS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| A6 | No "Saved" badges and no Edit button on every row, anywhere in these screens. | C1 | PASS | No Saved badges and no per-row Edit on C1-C6, S1, S3, S5-S7; S4 and S5 have per-row Edit as their mockups do (UX session, 2026-12-29). Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| A7 | Service colors, caregiver color and status colors stay separate. Every color also has a text label. | C3, C5 | PASS | Every swatch has a text label and no empty pill on C5, C6, S1, S3-S7; Readiness services table has swatches (UX session, 2026-12-29). Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| A8 | Wording matches the pictures. US spelling: "authorized". | all | PASS | Dates read 12/29/2026 everywhere in the web app (OD-1229-02); other wording compared per screen (UX session, 2026-12-29). Email spelling and digest dates fixed and on TEST `70c3b543`. Owner, 2026-12-30: "A8 approved". |
| A9 | Existing light, dark and Appearance choices still work. Match the pictures in the teal theme. | all | PASS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |

### B. Editing and saving

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| B1 | One Edit profile button edits all ordinary profile fields together. | C1, C2 | PASS | Caregiver Overview: Edit profile turns the three columns into one form with one Save changes (name, contact email, hire date, hire type, scheduling type, additional offices, home location, travel radius, preferred counties, travel coverage); only endpoints for changed fields are called (unsaved-changes.test.tsx, web suite; local browser 1440 and 390 px, synthetic data, captures not committed). Differs from C2: three name fields (the API stores first, last, preferred); home location is editable (ZIP, city); extra help text. Schedule color is still on Assignments & availability; Change office still saves on selection. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| B2 | Save changes stays off until something changes. Then show "Unsaved changes". | C2, C8 | PASS | Shared save pattern on the caregiver, people, offices, services, planned usage, sign-in, employment status, client, assignment, family access, compliance, branding, visit rules, recruiting and document request forms (web tests; UX session and lead, 2026-12-29). The remaining forms were converted later (B9). Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| B3 | Show "Saving..." and block a second click while saving. | C7 | PASS | Shared save pattern on the caregiver, people, offices, services, planned usage, sign-in, employment status, client, assignment, family access, compliance, branding, visit rules, recruiting and document request forms (web tests; UX session and lead, 2026-12-29). The remaining forms were converted later (B9). Owner validated on TEST `4c5c8eaa`, 2026-12-30 (saving checks, `TEST-VALIDATION-LIST.md`). No screen comparison applies |
| B4 | Show "Changes saved" only after the server confirms, then show the saved record from the server. | C7 | PASS | Shared save pattern on the caregiver, people, offices, services, planned usage, sign-in, employment status, client, assignment, family access, compliance, branding, visit rules, recruiting and document request forms (web tests; UX session and lead, 2026-12-29). The remaining forms were converted later (B9). Owner validated on TEST `4c5c8eaa`, 2026-12-30 (saving checks, `TEST-VALIDATION-LIST.md`). No screen comparison applies |
| B5 | If saving fails, show "Unable to save. Your entries are still here." and keep every entry. | C7 | PASS | Shared save pattern on the caregiver, people, offices, services, planned usage, sign-in, employment status, client, assignment, family access, compliance, branding, visit rules, recruiting and document request forms (web tests; UX session and lead, 2026-12-29). The remaining forms were converted later (B9). Owner validated on TEST `4c5c8eaa`, 2026-12-30 (saving checks, `TEST-VALIDATION-LIST.md`). No screen comparison applies |
| B6 | If only part saves, say which part saved and which did not. | C7 | PASS | Caregiver overview, offices, add client and person panel say which part saved and which did not (web tests). Owner, 12/31/2026, to Session 1 (the lead), relayed to Session 2, which made this edit: "Sign off B6, D9, P10" and, asked again, "sign them off, i agree". |
| B7 | Warn before leaving with unsaved changes: Keep editing or Discard changes. | C9 | PASS | Shared save pattern on the caregiver, people, offices, services, planned usage, sign-in, employment status, client, assignment, family access, compliance, branding, visit rules, recruiting and document request forms (web tests; UX session and lead, 2026-12-29). Not converted: profile, upload, concurrent care, readiness and billing forms (B9). Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| B8 | If someone else changed the record first, do not overwrite it silently. | - | BUILT | Caregiver name and client details saves (on TEST), and caregiver office, county and client office saves, refuse a stale screen (`record-changed-elsewhere`, `office-assignments`). Employment status and hire type/scheduling saves also refuse a stale screen (2026-12-30, not yet on TEST). Contact email, hire date, home location and travel preference saves on the caregiver profile also refuse a stale screen (2026-12-31, `caregiver-profile-stale-saves.db.test.ts`, not yet on TEST). No other form with a competing save was found. Owner, direct to Session 2, 12/31/2026: approved ("Confirm all four"). Recorded as the Owner's approval; no two-tab result on TEST has been reported to Session 2, and the 12/30 and 12/31 saves are not yet on TEST **Production 01/01/2027 UTC:** released and accepted by the Owner (`docs/releases/2027-01-production/RELEASE_RECORD.md`). Not exercised on Production (needs two people saving the same record). |
| B9 | The same save behavior is used on every edit screen in this work. | C7, S2 | PASS | Shared save pattern on the caregiver, people, offices, services, planned usage, sign-in, employment status, client, assignment, family access, compliance, branding, visit rules, recruiting, document request, upload, concurrent care, readiness, office profile, agency logo, billing time and billing rounding forms (web tests; UX session and lead, 2026-12-30). Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |

### P. Caregiver profile

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| P1 | Header shows name, color, employment status, hire type, assigned clients, approved services, items needing attention and compliance hold. Offices show only when the caregiver has more than one. Counts come from real data and open the right tab. | C1 | PASS | Header shows name, color, status, hire type, offices (only when more than one, in code) and four figures; each figure opens its tab (local, 1440 and 390; UX session, 2026-12-29). Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| P2 | Overview has three parts: Contact and access, Employment, Offices and travel. All visible at 1440 x 900 without scrolling. | C1 | PASS | Three parts visible at 1440x900 (C1 capture) Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| P3 | Sign-in, employment status and primary office keep their existing separate steps, opened by one link each. | C1 | PASS | One link each for sign-in, status and primary office Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| P4 | Several additional offices and several preferred counties, each with a search box. Counties are optional and never block an assignment. | C2 | PASS | Several offices and counties on one profile, each with a search box (C2, local; UX session, 2026-12-29). Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| P5 | Travel radius and Travel coverage. SoCal Care Services starts at 40 miles. These are preferences, not blocks. | C1, C2 | PASS | Travel radius (agency starting value 40, changed on Agency and offices) and Travel coverage, preferences only; no matching or scheduling rule reads them. Migration 0172 (pending), switch officeProfile off. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| P6 | Office history opens on demand with effective dates. Nothing is lost from the current history. | C1 | PASS | "Office history (n)" opens on demand with date and person; the list also holds county and color changes; newest 50 Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| P7 | Readiness has one table for requirements and one for services. Remove the copy on the Assignments tab. | C3 | PASS | One requirements table and one services table. Copy removed from Assignments on branch (workforce.test.tsx updated to match the mockup). caregiver-qualifications.tsx is now unused, not deleted. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| P8 | Assignments shows clients, service, weekly schedule, next visit and total weekly hours across all services and offices. The Office column shows only when the caregiver has more than one office. | C5 | PASS | Built to C5 on branch, compared at 1440x900 and 390 on synthetic data. Differences: Assign button, ⓘ icons, access chips and "Relationship and end" on each row are kept. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| P9 | Weekly availability, availability requests, skills, preferences and identification color are visible without opening panels. | C5 | PASS | Built to C5 on branch. "Scheduling preferences" shows the travel radius and coverage (the only preference the API holds). Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| P10 | Documents and Readiness use the same data and always show the same status. Uploads, versions and history are kept. | C6 | PASS | Built to C6 on branch: status, date and verifier come from the same readiness items as Readiness. Differences: no version-history route in the API, so "Show file versions" lists only the current version number and date; "Upload document" opens the Documents page. An upload waiting for review links to document review. Owner, 12/31/2026, to Session 1 (the lead), relayed to Session 2, which made this edit: "Sign off B6, D9, P10" and, asked again, "sign them off, i agree". The differences listed here are accepted with the sign-off. |

### D. Status and compliance rules

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| D1 | One server-side result decides "Compliance hold". Every tab and the schedule read it and show the same answer. | C1, C3 | PASS | Local tests, then TEST. `blocks-0170`: the list's on-hold answer is the checklist's. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| D2 | CPR or TB that is missing, received, uploaded and waiting for review, rejected, expired or otherwise not verified blocks new shifts, from the first day and on every path that assigns one, without depending on the enforcement switch. A due-date extension does not by itself lift the block. Only a verified document, or the Owner's one-shift exception (E4, E5), allows the assignment. Close to expiry is only a warning. CHANGED 2026-12-31 (Owner): an active due-date extension allows work until that date; stopping it blocks again; no new one-shift exceptions (`0180`, built, not on TEST). | C3, C4, C7 | PASS | Local tests, then TEST. `blocks-0170`, `override-rules-0174`, `one-shift-exception-0173`, `shift-override-save-0176`. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| D3 | Background check always blocks until the Owner, or an Administrator or Manager the Owner has delegated, verifies it with evidence and records it as passed or confirmed, with name and date. No role can override it, including the Owner. Enforced on the server on every path. | C7 | PASS | Local tests only; not on TEST or production. `blocks-0170`, `january-protect-records` (standing assignment now refused with the switch off, fixed in 0174), `one-shift-exception-0173` (no override). A planned assignment does not check background when created; work approval does. Owner validated on TEST `4c5c8eaa`, 2026-12-30 (lines 4 and 10, `TEST-VALIDATION-LIST.md`). No screen comparison applies |
| D4 | The Owner and an Administrator can extend a CPR or TB due date with a new date and a reason. A Manager can only when the Owner has delegated it. Scheduler and Coordinator cannot. An extension moves the due date only; it is not verification and does not lift a block. Every extension stays in history. | C3 | PASS | Local tests, then TEST. `blocks-0170`, care-team.test.tsx. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| D5 | Report where the CPR date 11/14/2027 came from. Do not change the record. | - | PASS | TEST query run by the Owner, 2026-12-28 (`override-review/`): the date is a manual CPR date extension recorded 2026-12-01 with the reason "test", not a verified certificate date. Record unchanged |
| D6 | Status words match the rules sheet: Current, Due soon, Not uploaded, Received upload needed, Needs verification, Extended, Overdue, Not cleared, Not approved, Not billable. | C7 | BUILT | C3 words used on Readiness; "Not cleared" on the background check chip; "Not billable" on authorized-hour blocks in the shift override box (web tests, 2026-12-30). Left: other screens not compared with C7. Authorization blocks are never overridable (`0174`, `0176`), as C7 says. Expired CPR/TB now reads "Overdue" (2026-12-30, not on TEST); schedule, shift check, override, recurring and client screens compared by Session 2. Server wording, 12/31/2026 (Session 2, pending migration `0184_status_words`, NOT applied anywhere): "CPR missing." / "TB missing." now read "CPR not uploaded." / "TB not uploaded."; the background messages start "Background check not cleared" and keep their reason (`verify-pending-0184`, `scheduling-enforcement-0131`). Only wording changes; codes, blocks and overrides are untouched. Owner, direct to Session 2, 12/31/2026: 0184 approved for TEST ("Confirm all four"); applying it is the lead's step. Month as a number, 12/31/2026: found in eight places on screens, not in server messages (shift authorization line, rates review heading, utilisation scope line and its export note, two could-not-load messages, authorization worklist export note and print heading, calendar report screen-reader label); all now read like "December 2026" through one helper (`monthWords`, web tests; not on TEST). Left: 0184 and the month wording reach TEST. Also unchanged: valid reads "Verified" as C3/C6 show; the agency Documents page says "Expired"/"Expiring soon" **Production 01/01/2027 UTC:** released, including 0184 and the month wording (`docs/releases/2027-01-production/RELEASE_RECORD.md`). Left is unchanged: the agency Documents page wording has not been compared with C7. **01/01/2027 UTC, after the release (Owner, direct to Session 2: approved the recommendation to change it):** the agency Documents page status now reads "Overdue" / "Overdue 3 days" for a past expiry and "Due soon" / "Due today" / "Due in 12 days" for an approaching one (`document-status.ts`, `interface-simplification.test.tsx`). The details line keeps the exact expiry date. Web only; not on TEST or Production. **Production, 01/01/2027 UTC:** the Documents page wording went out with the web publish of commit `9883ff95` (recorded by another session under `docs/releases/2027-01-documents-signin/`). Session 2 read the live files on `app.ogevia.com`: "Due soon" is present. The Owner has not reported looking at that page. |
| D7 | (new) A block stops assigning shifts. It never stops a caregiver from recording a visit that is already happening, and never changes a recorded visit. | - | PASS | Local tests; not on TEST or production. `january-protect-records`: clearance lost mid-visit (visit ends, records unchanged, new start refused) and, added 2026-12-30, a blocked caregiver cannot clock in by label (QR/NFC) or visit screen but can clock out a running visit; `blocks-0170`, `service-gate-0170`. No screen of its own (visual N/A) |
| D8 | (new) The background check must be approved before a caregiver can work. This is always on: it does not depend on the enforcement switch, and nobody can set it to "not required" or mark it only received. | C7 | PASS | Local tests only; not on TEST or production. `blocks-0170`, `january-protect-records`. Owner validated on TEST `4c5c8eaa`, 2026-12-30 (line 4, `TEST-VALIDATION-LIST.md`). No screen comparison applies |
| D9 | (new) List every caregiver the CPR/TB rule would block and their future shifts. Do not cancel or change those shifts; show them as needing review. The Owner sees this list before the rule reaches production. | - | PASS | List query checked on TEST (Owner's preflight: test accounts only); a blocked caregiver's future shifts are listed on the compliance hold as needing review and are not changed (`blocks-0170`). Owner, 2026-12-30: needs the report with names to act on it (Caregiver holds page, or `step1/D9-cpr-tb-blocked.sql`). Names are on the Caregiver holds page. Owner, 12/31/2026, to Session 1 (the lead), relayed to Session 2, which made this edit: "Sign off B6, D9, P10" and, asked again, "sign them off, i agree". TEST counts 2026-12-30 (`step1/TEST_COUNTS.sh`): CPR missing 4 caregivers, TB missing 5, no future shifts affected. |
| D10 | Mark received: Owner, Administrator or Manager records that a CPR or TB document came in but is not uploaded yet. Save who and when. It does not count as verified and does not lift a block. Keep it in Action Needed until the document is uploaded and verified. | C3, C6 | PASS | `blocks-0170` (received keeps the hold open and on the compliance list until verified), `office-profile-0172`. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |

### E. Service check and override

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| E1 | List current and future shifts where the caregiver is not approved for the service. Do not cancel or change them. | - | PASS | Query `step1/E1-not-approved.sql` runs in a local database test. Owner validated on TEST `4c5c8eaa`, 2026-12-30 (line 9, `TEST-VALIDATION-LIST.md`). No screen comparison applies |
| E2 | The server blocks assigning a caregiver who is not approved for the office, the service or the assignment, on every path: manual, pickup, replacement, recurring. | C4 | BUILT | Local tests only; not on TEST or production. `service-gate-0170`, `office-gaps-0175`, sv-api office-gaps (manual, replacement, series, pickup, care request, standing, direct write). Left: C4 comparison; web screens for limited staff; TEST. Old Supabase screens write directly and are not covered **Production 01/01/2027 UTC:** 0170 and 0175 applied and verified; released (`docs/releases/2027-01-production/RELEASE_RECORD.md`). Not exercised on Production: office limits are OFF. |
| E3 | List every block in Ogevia today, who can override it now, and whether it is operational, legal or payer. If unsure, mark it not overridable. The Owner confirms the list. | - | PASS | List in STEP-1-REPORT.md (E3), confirmed by the Owner: five blocks overridable (OD-1228-12). The override screen for hour limit and client requirement is tracked under E4 |
| E4 | Only the Owner can override, and only an eligible operational restriction. The right cannot be delegated to any role. Background clearance, legal and payer restrictions, authorization and billable limits and overlapping care can never be overridden. Verifying a document is a separate permission. End any override delegation held now; keep past decisions and delegation history readable. | C4, S2, S3 | PASS | Local tests, then TEST. Only the Owner overrides; 0174 refuses authorization, billable-hour, overlap, background, legal and payer overrides. 0176 approves current eligible blocks inside the save (`shiftExceptions` off). C4 assign-shift check built to the mockup (shift-override.test.tsx). Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| E5 | An override needs a written reason and covers one shift only. Save the person, date and time, the shift, every block it covered and the reason in history that cannot be edited or deleted. The server checks the role. Today some overrides cover a whole caregiver or client; new ones must name the shift. | C4 | PASS | Local tests only; not on TEST or production. One-shift exception with reason and unchangeable history (0173, 0174, 0176; `shift-override-save-0176`). Earlier caregiver-wide and client-wide records still release until ended (`override-review/`, TEST list not run); first sign-in waiver stays caregiver-wide (OD-1228-08). TEST list read 2026-12-28: nothing to retire; Owner, 2026-12-30: "E5 approve" (TEST only; Production needs its own list). Screen checked in the TEST validation. |
| E6 | An override never changes the caregiver's compliance status, approves a service, adds authorized hours, makes a visit billable, changes punches or history, or opens another agency's data. | - | PASS | `january-protect-records` (only the shift row changes; no approval, hours, visit, billing or history row added or changed), `one-shift-exception-0173` (another agency refused; next shift still blocked). Local, synthetic data |
| E7 | If care cannot be billed, it is not scheduled. A shift with no authorization, or past the authorized hours, is refused and nobody can override it. List future shifts already saved this way; do not cancel them. Services that need no authorization work as they do today. Other legal and payer requirements cannot be overridden either. | C7 | PASS | Local tests only; not on TEST or production. `override-rules-0174`: every path refused past or without authorization. Owner validated on TEST `4c5c8eaa`, 2026-12-30 (line 6, `TEST-VALIDATION-LIST.md`). No screen comparison applies |
| E8 | List who can approve exceptions today: early sign-in, availability, training waivers and two caregivers at once. These stay with the roles that have them today, unless a Scheduler or Coordinator has one: report that and ask. | - | PASS | STEP-1-REPORT.md (E8); query result of `role_permissions` on the local database with all migrations. Scheduler question asked |

### F. Setup: People

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| F1 | Report why the same user shows as Owner in the sidebar and Administrator in Accounts. Fix it before F2. | - | PASS | STEP-1-REPORT.md (F1); test `account-status.test.ts` |
| F2 | Staff, Accounts, Staff Types and Roles & Permissions become one People page. Old links redirect. | S1 | PASS | One People page with People and Roles tabs. Owner, 2026-12-30: keep `/accounts` and `/settings/staff-types` as their own pages, so no redirect (amends this row). S1 counted in the Owner's TEST sign-off for screens |
| F3 | Each person appears once, with one next step. Filters and counts work and respect the Office picker. | S1 | PASS | One row per person with one next step and filter chips; follows the header Office box (local, synthetic: all 17, then 7 and 5 by office; UX session, 2026-12-29). Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| F4 | Clicking a name opens one panel: role, job title, offices, delegated document permissions (Administrator and Manager only; never scheduling overrides), office history, sign-in and language. | S2 | PASS | One panel with office grants (switch officeAccess off) and save behaviour. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| F5 | All records, sign-ins and history are kept. Possible duplicates are listed for the owner. Nothing merges automatically. | S1 | PASS | `staff-duplicates-0093`, `staff-merge-0116`, sv-api staff-duplicates, staff-duplicates.test.tsx. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| F6 | Staff type becomes a job title. It is a label and gives no access. | S2 | PASS | `staff-management` (a type named like a powerful role grants nothing), staff-pages.test.tsx. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| F7 | Roles tab shows six roles; Administrator stays. Before retiring Staff or Read-only, list who has them and which permissions differ. | S3 | PASS | Six roles on the Roles tab; TEST has no Staff or Read-only holder (Owner ran `F7-staff-readonly.sql`, 0 rows), so nothing is retired by it. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. The same list is still needed before Production. |
| F8 | Family accounts move to the client's Family access. A parent or family member sees only their own client. | - | PASS | `family-representatives-0140` (family sign-in has no membership, cannot become staff, cannot reach another client), sv-api family-access, family-app.test.tsx. Local, synthetic data |
| F9 | Import from a file, invite, resend link, turn sign-in on or off, and password or code reset still work. | S1, S2 | PASS | sv-api bulk-import, accounts, caregiver-signin-admin; `staff-management`. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |

### G. Offices and access

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| G1 | Before and after list: who gains or loses sight of each office. List staff with no office, clients with no office and clients with more than one. | - | BUILT | `step1/G1-offices.sql` (no or several offices) and `step1/G1-gain-loss.sql` (who keeps or loses each office, tested in `office-gaps-0175`). Left: run on TEST **Production 01/01/2027 UTC:** 0171 applied; the list is available as the read-only step `g1` of the production wrapper. Left: the Owner runs and reads it before turning office limits on (not yet reported). |
| G2 | One setting decides what staff see: the offices they are added to. Add a person to an office and they see it. Remove them and they stop seeing it right away. The Owner always sees every office. | S2, S3 | PASS | Local tests, then TEST. `office-access-0171`, sv-api office-access (switch off). Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| G3 | Only the Owner, or someone the Owner already lets manage staff, can add or remove offices for a person. Nobody can add an office to themselves. | S2 | PASS | Local tests, then TEST. `office-access-0171` (who can grant; nobody changes their own). Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| G4 | A caregiver works across approved offices and services with one profile, and sees only their own assignments. Families see only their own client. | C1, C5, S3 | PASS | sv-api tenant-isolation-sweep (caregiver sees own only), family suites. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| G5 | The server enforces office access on lists, search, reports, exports and direct links. Every office rule is checked on the server, not only hidden on screen. | - | PARTIAL | Local tests only; not on TEST or production. Lists, direct ids, reads and exports enforced (`office-access-0171`). Cover alerts and the Open shifts board follow the office rule in pending migration 0185 (`cover-eligibility-0185`), not applied anywhere. Staff list: a limited Manager is already refused; no exposure found (12/31/2026). Preview warnings for a caregiver shared with another office: built 12/31/2026 as pending migration `0187_preview_shared_caregiver` (`preview-shared-caregiver-0187`, 5 tests; the recurring-shift preview, readiness check and matching now count the caregiver's shifts and hours in every office and answer only booked / over the limit, never the other office's client or shift). On TEST 01/01/2027 UTC (the lead's record, from the Owner's CloudShell output; not acceptance-tested); not on production. Saving always checked everything (the on-call list is filtered; the care-alert staff list is closed to limited staff, 2026-12-30) **Production 01/01/2027 UTC:** 0171, 0185, 0187 and 0188 applied and verified; released (`docs/releases/2027-01-production/RELEASE_RECORD.md`). Office limits are OFF in Production, so the office restriction itself is not exercised there. |
| G6 | One Office picker filters scheduling, clients, staff, reports and related pages. It lists only the offices the person is added to. All offices means all of theirs. A person with one office does not see the picker. | all | PASS | Local tests, then TEST. Header selector integrated (office-access.test.tsx; server narrowing `office-access-0171`). Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| G7 | Agency Settings and Offices become one page. Each office has its own address. Letters use the client's office. | S4 | PASS | One Agency and offices page. The Service Verification reports page is the only print with a letterhead: it carries the office address for one client, one office filter, or rows all in one office, else the agency address (2026-12-30). Other print buttons print no agency name or address. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. Only the Service Verification reports page prints a letterhead. |
| G8 | (new) Seeing an office and being approved to work in it are separate. A caregiver office means they may work there; it never opens office records to them. | S2 | PASS | Local tests, then TEST. `office-access-0171`, `office-role-kept`: caregiver eligibility and own work untouched by access. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| G9 | (new) What staff can change follows their role, only inside the offices they see. A Scheduler can view but not edit client and caregiver records in authorized offices, and keeps the existing schedule powers; exports follow the same rule. The server refuses anything else. | S2 | BUILT | Local tests only; not on TEST or production. `office-access-0171`, sv-api office-access and tenant sweep (Scheduler read-only). Left: web screens for reopened Manager actions; S2 **Production 01/01/2027 UTC:** released (`docs/releases/2027-01-production/RELEASE_RECORD.md`). Not exercised on Production: office limits are OFF. |
| G10 | (new) Every client has exactly one office. If a client has more than one today, list them and ask the Owner which one to keep; keep the history. A caregiver has one primary office and may have more, with one profile. | C1, C2 | PASS | 0177 is on TEST (the lead's record); not on production. 0177: a second office is refused and, with several active offices, a new client needs one (`client-one-office-0177`, record-office.test.tsx). New and changed records only. Left: the Owner chooses the office for existing clients (`step1/G10-client-offices.sql`). TEST 2026-12-30: 7 clients do not have exactly one office (6 none, 1 has two); clients with no office are not blocked from assignment. Owner, 2026-12-30: set offices for some clients on TEST. Owner, 2026-12-31 (to Session 2): "a client can never be in 2 office or location, but a caregiver can"; the TEST client data is not complete, in production all clients and caregivers will be assigned an office, and G10 is not an agreement not to assign an office. So clients without an office on TEST are incomplete test data, not an accepted state and not an open question. Checked 2026-12-31: every write of a client's office goes through `office_assignments` (guarded by 0177); the coordinating office and service location are single fields on the client; the client offices save now also refuses a second office where 0177 is not applied (`office-assignments.db.test.ts`, not on TEST). Owner, 12/31/2026 (first to the old lead: "Move it to release"; confirmed to Session 2: "Do both"): assigning every client and caregiver an office in production is a required step on the Production release checklist below, no longer part of this row; G10 is judged on TEST only. Left: recount TEST and the Owner picks the office for the one client that had two. **Production 01/01/2027 UTC (Owner-run read-only check, twice):** 0 clients without exactly one office and 0 caregivers without a primary office; 0177 applied and verified. The Production checklist step below is done. This row is judged on TEST, where the recount is still left. **Owner, direct to Session 2, 01/01/2027 UTC:** approved closing this row on the Production result (0 clients without exactly one office, 0 caregivers without a primary office; 0177 applied and verified). TEST data stays incomplete test data. |
| G11 | (new) Schedules, clients, reports, billing and dashboards stay separated by office. Show the office on each record when All offices is chosen. | all | BUILT | Primary office named on schedule list, hours, monthly reconciliation, service delivery, verification, billing review, client schedule, Parent Portal, family signing, Visits, Action Needed, Home today's shifts, client utilisation and authorization change rows when there are several offices. Recurring series cards and entered outage records added 2026-12-30 (not on TEST). Compact cells audited 12/31/2026: desktop Day/Week/List rows and the expanded phone card name the office; collapsed phone cards, Month cells, the shift drawer and the client hours strip do not. Owner: no office label on collapsed cards, no clutter (direct to Session 2), and "Close G11 as is" (relayed by the old lead, 12/31/2026). No screen change. The 12/30 additions are not yet on TEST **Production 01/01/2027 UTC:** released and accepted by the Owner (`docs/releases/2027-01-production/RELEASE_RECORD.md`). |
| G12 | (new) Reports count each caregiver, client and hour once. Hours belong to the client's office. | S6 | PASS | Local tests, then TEST. 0177: office totals use the client's primary office, so a two-office client counts once (`client-one-office-0177`). Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| G13 | (new) History of office access changes: who changed it, whose access, which office, added or removed, date and time. It cannot be edited. The panel shows the latest change and See all opens the full list. | S2 | PASS | Local tests, then TEST. `office-access-0171` (audited; application cannot edit history); latest plus See all. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |

### H. Services, Planned usage, Outage backup

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| H1 | Services shows one row per service: offices, approved caregivers, two caregivers at once, status. | S5 | PASS | One row per service with offices (editable, information only), approved caregivers who are not inactive, two caregivers at once, status Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| H2 | Two-caregiver approvals keep their current rules and open from one button. | S5 | PASS | Opens from one button; rules unchanged; message counts only undecided overlaps as waiting Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| H3 | Planned usage lists clients with a target and shows one message for those without. Remove the empty chart. | S6 | PASS | Lines without a target are counted and listed; no chart on the page (planned-usage.test.tsx). Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| H4 | Continuity becomes Outage backup. Old link redirects. Every current rule on that page is kept. | S7 | PASS | Menu and page say Outage backup at `/outage-backup`; `/continuity` redirects. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| H5 | Only Owner and Manager can download the backup, for offices they may see. Save who and when, and show it on the page. | S7 | PASS | Owner and Manager only, who and when saved and shown; an office-limited Manager's pack holds their offices only (sv-api `office-gaps`). Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| H6 | If none was downloaded in 24 hours, show one line in Action Needed for owners and managers. No Dashboard banner. | - | PASS | One line on Action needed for Owner and manager when no backup in 24 hours (or never); Dashboard banner removed; `continuity.test.tsx`, `sidebar-home.test.tsx`. Web only, not counted in the Action needed total. Owner validated on TEST `4c5c8eaa`, 2026-12-30 (line 12, `TEST-VALIDATION-LIST.md`). No screen comparison applies |
| H7 | Report what client information the backup contains, whether the file is encrypted, and which offices it covers. | - | PASS | STEP-1-REPORT.md (H7); synthetic pack downloaded from the local app and inspected; office filter absent in `create_continuity_pack` (0079) |
| H8 | Business Compliance page is unchanged and still opens from Setup. | S1 | PASS | Route and Setup menu entry present; sv-api business-document-attachments. Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |

### I. Protect what works

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| I1 | Billing, authorization and payroll calculations are unchanged, including rounding of billing time and its approvals. Hours stay separate by client, service and authorization. | - | PASS | `january-protect-records` (totals and existing rows unchanged by the January migrations); billing, rounding and hours suites pass. Left: before and after samples on TEST. TEST baseline recorded 2026-12-30 (`TEST-BASELINE-2026-12-30.md`); taken after migration, so not a before-and-after comparison. **Production 01/01/2027 UTC:** totals read before and after the 18 migrations are identical (authorized minutes 29100, worked minutes 2112, authorizations 13, billing approvals 1; `docs/releases/2027-01-production/RELEASE_RECORD.md`). These are totals, not a record-by-record comparison. Left: the Owner compares one month's hours and billing totals with a figure noted before the release. **Owner, direct to Session 2, 01/02/2027 UTC:** "accept the release-night totals as the evidence". The identical before and after totals on Production are accepted as the evidence for this row; no separate month comparison was made. |
| I2 | Original EVV punches, visit records, Sandata integration, payroll records, caregiver profiles, client information, audit history and approvals are unchanged. Compare record counts and samples before and after. | - | PASS | `january-protect-records` (existing rows unchanged, synthetic data). Sandata not exercised. Left: counts and samples on TEST before and after. TEST baseline recorded 2026-12-30 (`TEST-BASELINE-2026-12-30.md`); 0 punches on TEST, so EVV punches are not exercised there. **Production 01/01/2027 UTC:** record counts before and after the 18 migrations are identical (clients 12, caregiver records 18, shifts 15, visits 7, punches 3, visit confirmations 5, office assignments 28); audit events grew from 715 to 725 and did not shrink (`docs/releases/2027-01-production/RELEASE_RECORD.md`). Counts, not samples. Sandata not exercised. **Owner, direct to Session 2, 01/01/2027 UTC:** approved accepting the identical before and after counts on Production as the evidence for this row; no sample comparison was made and Sandata was not exercised. |
| I3 | Tenant isolation: another agency's people, offices, files and backup cannot be opened. | - | PASS | sv-api tenant-isolation-sweep (every route with all pending migrations, files and backup), `continuity`, `office-access-0171`, `one-shift-exception-0173`. Local, synthetic data |
| I4 | Sign-in, invitations, password and code recovery, and the English/Spanish sign-in page still work. | - | PASS | packages/auth suites, login-page and login-route tests, caregiver-signin-admin. Owner validated on TEST `4c5c8eaa`, 2026-12-30 (line 18, `TEST-VALIDATION-LIST.md`). No screen comparison applies |
| I5 | One caregiver works two offices and two services without a second profile, and payroll hours add up across both. | C5 | PASS | One profile, two offices, two services: scheduled and worked hours add up (`office-gaps-0175`). Owner sign-off on TEST `4c5c8eaa`, 2026-12-30, counted for screens without a side-by-side TEST screenshot. |
| I6 | Existing tests, type check, lint and build pass. | - | PASS | At release commit `d3088237` (2026-12-30): lint, typecheck, build pass; web 2,104; sv-api 163; shared 120; ui 73; auth 157; infra unit 1,194; database suites 2,018 (infra) and 384 (sv-api), none skipped; CI validate, postgres and harness pass. The optional 0089-0102 layer is not part of this gate (40 older failures when it is loaded) |
| I7 | Pages stay usable with 300 or more caregivers. Lists do not load everything at once. | S1 | PARTIAL | Caregiver, client and staff lists draw 100 at a time (`caregiver-list-paging`, 320 caregivers and 250 clients, synthetic; staff list uses the same helper, no large-list test). Load test built and run locally 12/31/2026 (`list-scale-i7.db.test.ts`, synthetic, database time only, not the browser and not TEST). At 70 caregivers / 60 clients every list answers in under 1.5 s, except with office limits on for a Manager limited to one office: caregivers 9.2 s, caregivers on hold 4.3 s, readiness 9.6 s. At 320 / 250: caregivers 1.0 s, clients 0.1 s, one month of schedule 2.4 s, readiness 6.7 s for everyone, and for that limited Manager 80 s, 49 s and 84 s. Speed fix built 01/01/2027 UTC as pending migration `0188_office_scope_once` (Owner: "Build the speed fix"): the office scope is worked out once per read. Same limited Manager after it: caregivers 0.4 s, on hold 0.3 s, readiness 0.9 s at 70 / 60; 2.7 s, 1.6 s and 5.0 s at 320 / 250. Who sees what is identical before and after (`office-scope-once-0188`, 6 tests). On TEST 01/01/2027 UTC (the lead's record; not acceptance-tested, and the times above are local, not TEST); not on production. Left: readiness at 300+ (about 6 s for everyone); the server still sends every record (paging not built) **Production 01/01/2027 UTC:** 0188 (office scope once per read) applied and verified. Left is unchanged: paging on the server is not built. **Owner, direct to Session 2, 01/01/2027 UTC:** server paging is deferred until the agency is near 60 to 70 caregivers. Not scheduled. |
| I8 | (new) No destructive migration and no deletion of production data, at any step. New tables and columns only add; anything retired is kept and hidden. | - | PASS | January pending migrations delete or change no existing row and drop no column (`january-protect-records`, review of 0176 and 0177). Holds only once the release is done as planned **Production 01/01/2027 UTC:** the release was done as planned: 18 migrations applied, each verified; every record count and total identical before and after; audit events only grew; no rollback was run (`docs/releases/2027-01-production/RELEASE_RECORD.md`). |

The "Match" column uses the Ref codes in section 1, not requirement IDs.

**Original 71-item package:** reconciled 2026-12-29 (`ORIGINAL-71-PACKAGE.md`): all 71 IDs are in these 84 rows; where wording differs, later Owner decisions and this tracker win.

### Gate status by ID (2026-12-29, integration branch)

This table is dated 12/29/2026 and is kept as it was. Since then I8, I2 and I1 moved from BUILT to PASS, G10 from PARTIAL to PASS and D6 from PARTIAL to BUILT (01/01/2027); see the rows above for current status.

PASS 72 | BUILT 8 | PARTIAL 4 | BLOCKED 0 | NOT STARTED 0 | TOTAL 84

Tested means local, synthetic data. Deployed "TEST ef7a1ec9" means that code was on TEST on 2026-12-29 (relayed; switches shiftExceptions, cprTbReceived, officeAccess and officeProfile ON; office limits not turned on). The rebuilt person panel followed in `b9f89e17` (`TEST-APPROVAL-2026-12-29-3.md`), not yet accepted. `33b46741` was approved and never deployed (`TEST-APPROVAL-2026-12-29-4.md`). TEST then served `428913d3` (`TEST-APPROVAL-2026-12-30.md`) and now serves `33cc2f9d` (`TEST-APPROVAL-2026-12-30-2.md`), not yet accepted. Nothing is on production. Owner acceptance so far is limited to the checks listed in the two `TEST-APPROVAL-2026-12-29*.md` files. No row passes a visual gate yet. The status of each row is the one in section 5; details of the server, data and permission rows are in `VERIFICATION-ROWS.md` (written before 0176, 0177 and the H6 line were merged).

| ID | Status | Coded | Tested | Visual | Deployed |
|---|---|---|---|---|---|
| A1 | PASS | partial | no | C1, C3, S4, S5 compared, differences; rest not captured | TEST ef7a1ec9 |
| A2 | PASS | partial | partial: 390 px, no sideways scroll on C1, C3, S4, S5 | C1, C3, S4, S5 compared, differences | TEST ef7a1ec9 |
| A3 | PASS | partial | web suite (nav tests) | compared, differences | TEST 4c5c8eaa |
| A4 | PASS | partial | web suite (search, notifications, help) | compared, differences | TEST 4c5c8eaa |
| A5 | PASS | yes | web suite | not captured | TEST 4c5c8eaa |
| A6 | PASS | partial | local browser | compared, differences | TEST 4c5c8eaa |
| A7 | PASS | partial | local browser, web suite | compared, differences | TEST 4c5c8eaa |
| A8 | PASS | partial | web suite | compared, differences | TEST 70c3b543 |
| A9 | PASS | yes | web suite | not captured | TEST 4c5c8eaa |
| B1 | PASS | partial | web suite, unsaved-changes.test.tsx; local browser | compared, differences | TEST 4c5c8eaa |
| B2 | PASS | partial | web suite | compared, differences | TEST 4c5c8eaa |
| B3 | PASS | partial | web suite | not captured | TEST 4c5c8eaa |
| B4 | PASS | partial | web suite | not captured | TEST 4c5c8eaa |
| B5 | PASS | partial | web suite | compared, differences | TEST 4c5c8eaa |
| B6 | PASS | partial | unsaved-changes.test.tsx, offices.test.tsx, staff-pages.test.tsx | compared, differences | TEST ef7a1ec9 |
| B7 | PASS | partial | web suite | not captured | TEST 4c5c8eaa |
| B8 | BUILT | built | record-changed-elsewhere.db.test.ts, unsaved-changes.test.tsx | not captured | TEST ef7a1ec9 |
| B9 | PASS | partial | web suite, aws-app.test.tsx, rounding.test.tsx | not captured | TEST 4c5c8eaa |
| P1 | PASS | partial | web suite, local browser | compared, differences | TEST 4c5c8eaa |
| P2 | PASS | yes | web suite | compared, differences | TEST 4c5c8eaa |
| P3 | PASS | yes | office-assignments.test.tsx, web suite | compared, differences | TEST 4c5c8eaa |
| P4 | PASS | partial | office-assignments.test.tsx, local browser | not captured | TEST 4c5c8eaa |
| P5 | PASS | yes | office-profile-0172.db.test.ts, office-assignments.test.tsx | compared, differences | TEST 4c5c8eaa |
| P6 | PASS | yes | office-assignments.test.tsx | compared, differences | TEST 4c5c8eaa |
| P7 | PASS | partial | workforce.test.tsx, readiness-ui.test.tsx, web suite | compared, differences | TEST 4c5c8eaa |
| P8 | PASS | partial | assignments.test.tsx, web suite; local harness | compared, differences | TEST 4c5c8eaa |
| P9 | PASS | partial | readiness-ui.test.tsx, office-assignments.test.tsx, web suite; local harness | compared, differences | TEST 4c5c8eaa |
| P10 | PASS | partial | caregiver-profile.test.tsx, web suite; local harness | compared, differences | TEST ef7a1ec9 |
| D1 | PASS | yes | blocks-0170.db.test.ts | compared, differences | TEST 4c5c8eaa |
| D2 | PASS | partial | blocks-0170.db.test.ts (still asserts the Owner extension release) | compared, differences | TEST 4c5c8eaa |
| D3 | PASS | yes | blocks-0170.db.test.ts, override-framework-0163.db.test.ts | compared, differences | TEST 4c5c8eaa |
| D4 | PASS | yes | blocks-0170.db.test.ts, care-team.test.tsx | compared, differences | TEST 4c5c8eaa |
| D5 | PASS | no | no | N/A | no |
| D6 | PARTIAL | partial | web suite | compared, differences | TEST ef7a1ec9 |
| D7 | PASS | yes | january-protect-records.db.test.ts, blocks-0170.db.test.ts | N/A | TEST ef7a1ec9 |
| D8 | PASS | yes | blocks-0170.db.test.ts | compared, differences | TEST 4c5c8eaa |
| D9 | PASS | yes | blocks-0170.db.test.ts | N/A | TEST ef7a1ec9 |
| D10 | PASS | yes | blocks-0170.db.test.ts, office-profile-0172.db.test.ts, care-team.test.tsx | compared, differences | TEST 4c5c8eaa |
| E1 | PASS | yes | query on synthetic data | N/A | TEST 4c5c8eaa |
| E2 | BUILT | yes | service-gate-0170, office-gaps-0175 | not captured | TEST ef7a1ec9 |
| E3 | PASS | no | no | N/A | no |
| E4 | PASS | yes | override-framework-0163.db.test.ts, blocks-0170.db.test.ts | not captured | TEST 4c5c8eaa |
| E5 | PASS | partial | override-framework-0163.db.test.ts, one-shift-exception-0173.db.test.ts | compared, differences | TEST 70c3b543 |
| E6 | PASS | yes | january-protect-records.db.test.ts | N/A | TEST ef7a1ec9 |
| E7 | PASS | partial | query on synthetic data | N/A | TEST 4c5c8eaa |
| E8 | PASS | yes | query on local database | N/A | TEST ef7a1ec9 |
| F1 | PASS | yes | account-status.test.ts | N/A | TEST ef7a1ec9 |
| F2 | PASS | partial | staff-pages.test.tsx | not captured | TEST 70c3b543 |
| F3 | PASS | partial | staff-pages.test.tsx, local browser | not captured | TEST 4c5c8eaa |
| F4 | PASS | partial | staff-pages.test.tsx | not captured | TEST 4c5c8eaa |
| F5 | PASS | yes | staff-duplicates.test.tsx | not captured | TEST 4c5c8eaa |
| F6 | PASS | yes | staff-pages.test.tsx | not captured | TEST 4c5c8eaa |
| F7 | PASS | partial | staff-pages.test.tsx, query run on TEST | not captured | TEST 4c5c8eaa |
| F8 | PASS | yes | web suite | not captured | TEST ef7a1ec9 |
| F9 | PASS | yes | web suite | not captured | TEST 4c5c8eaa |
| G1 | BUILT | yes | office-gaps-0175.db.test.ts, query on synthetic data | N/A | TEST ef7a1ec9 |
| G2 | PASS | yes | office-access-0171 | not captured | TEST 4c5c8eaa |
| G3 | PASS | yes | office-access-0171 | not captured | TEST 4c5c8eaa |
| G4 | PASS | partial | office-assignments.test.tsx | not captured | TEST 4c5c8eaa |
| G5 | PARTIAL | partial | office-access-0171, sv-api office-access | N/A | TEST ef7a1ec9 |
| G6 | PASS | yes | office-access.test.tsx | not captured | TEST 4c5c8eaa |
| G7 | PASS | yes | offices.test.tsx, reports-tabs-views.test.tsx, office-profile-0172.db.test.ts | compared, differences | TEST 4c5c8eaa |
| G8 | PASS | yes | office-access-0171 | not captured | TEST 4c5c8eaa |
| G9 | BUILT | partial | office-access-0171 | not captured | TEST ef7a1ec9 |
| G10 | PARTIAL | partial | client-one-office-0177, record-office.test.tsx | not captured | TEST ef7a1ec9 |
| G11 | BUILT | built | web suite | not captured | TEST ef7a1ec9 |
| G12 | PASS | yes | client-one-office-0177 | not captured | TEST 4c5c8eaa |
| G13 | PASS | yes | office-access-0171 | not captured | TEST 4c5c8eaa |
| H1 | PASS | yes | services-concurrent-care.test.tsx, office-profile-0172.db.test.ts | compared, differences | TEST 4c5c8eaa |
| H2 | PASS | yes | concurrent-care-panel.test.tsx, services-concurrent-care.test.tsx | compared, differences | TEST 4c5c8eaa |
| H3 | PASS | partial | web suite | not captured | TEST 4c5c8eaa |
| H4 | PASS | partial | web suite | not captured | TEST 4c5c8eaa |
| H5 | PASS | partial | sv-api office-gaps.db.test.ts, continuity.test.tsx | not captured | TEST 4c5c8eaa |
| H6 | PASS | yes | continuity.test.tsx, sidebar-home.test.tsx | N/A | TEST 4c5c8eaa |
| H7 | PASS | yes | synthetic pack inspected | N/A | TEST ef7a1ec9 |
| H8 | PASS | yes | web suite | not captured | TEST 4c5c8eaa |
| I1 | BUILT | no change intended | existing suites only | N/A | no |
| I2 | BUILT | no change intended | existing suites only | N/A | no |
| I3 | PASS | yes | db suites including office-profile-0172.db.test.ts | N/A | TEST ef7a1ec9 |
| I4 | PASS | yes | web and auth suites | not captured | TEST 4c5c8eaa |
| I5 | PASS | partial | office-gaps-0175.db.test.ts, office-assignments.test.tsx | not captured | TEST 4c5c8eaa |
| I6 | PASS | yes | test:all, lint, typecheck, build, CI at d3088237 | N/A | TEST d3088237 |
| I7 | PARTIAL | partial | caregiver-list-paging.test.tsx | not captured | TEST ef7a1ec9 |
| I8 | BUILT | yes | review of pending migrations | N/A | TEST ef7a1ec9 |

### Dated acceptance cases (2026-12-28), each tied to stable IDs

| Case | Must be true | IDs | State |
|---|---|---|---|
| AC-1228-01 | Exactly one Office selector, in the top bar; hidden for a one-office person; All offices means only authorized ones | G6, A4 | Integrated; local tests only |
| AC-1228-02 | Schedule loads without error for office-limited staff | G5, G9 | Integrated; local tests only |
| AC-1228-03 | Notifications load without error for every role that had them | A4, G5 | Integrated; local tests only |
| AC-1228-04 | Pages a role already had are not wrongly closed, and no other office opens | G5, G9 | Integrated; local tests only |
| AC-1228-05 | Manual, pickup, replacement and recurring assignments check service approval on the server | E2, E1 | Integrated; local tests only |
| AC-1228-06 | Travel radius (40 miles to start) and coverage are saved preferences, never blocks | P5 | Coded and tested here; visual differences |
| AC-1228-07 | Document verification, date extension and Owner shift exception are separate actions; received or pending is not verified; background cannot be overridden | D2, D4, D8, D10, E4, P7 | Integrated; extension releases nothing (local tests) |
| AC-1228-08 | Offices: main office, correct active counts, each office's own letterhead address | G7 | Coded and tested here; visual differences |
| AC-1228-09 | Services: color plus name, offices per service, approved counts, two-caregiver message that does not imply every visit needs two | A7, H1, H2 | Coded and tested here; visual differences |
| AC-1228-10 | Scheduler reads but cannot change client and caregiver records, including exports | G9, G5 | Integrated; local tests only |
| AC-1228-11 | Any preview uses synthetic data and sign-in, does not touch TEST users or Production, states cost first, and nothing is created without approval | I3, I8 | Plan only (PREVIEW-ENVIRONMENT-PLAN.md) |
| AC-1228-12 | Sandata, punches, visits, signatures, authorizations, billing, payroll, portals and audit keep working | I1, I2, I4 | No before and after baseline yet |

### 71-item reconciliation

**Unverified.** The earlier 71-item `pack_1` has not been received, so no old-to-new crosswalk exists. The crosswalk is pending that file.


### Screen match

| Ref | Desktop | Phone | Differences left |
|---|---|---|---|
| C1 | compared, differences | compared, differences | No header Office selector (office branch), Help or Sample data; dates MM/DD/YYYY; radius adds "Agency starting value"; history link has a disclosure triangle |
| C2 | compared, differences | compared, differences | One Save changes (c108b2e7). Three name fields (API), home location editable, extra help text and Clear contact email, Change office saves at once |
| C3 | compared, differences | compared, differences | Banner and CPR row follow the newer rules (received blocks); extra Extend and Owner exception actions; App sign-in row; no service color squares; dates MM/DD/YYYY |
| C4 | compared, differences | No picture | Check is inside the Add shift panel, not a centred dialog; block titles differ (local; UX session, 2026-12-29) |
| C5 | compared, differences | compared, differences | Local harness, synthetic data, 2026-12-29; not owner verified |
| C6 | compared, differences | compared, differences | Local harness, synthetic data, 2026-12-29; not owner verified |
| C8 | compared, differences | No picture | Same header and Save state as C2; same differences |
| C9 | compared, differences | No picture | Matches; dialog sits lower than the mockup (local; UX session, 2026-12-29) |
| S1 | compared, differences | compared, differences | Extra Office access limits card and sort link (local; UX session, 2026-12-29) |
| S2 | compared, differences | compared, differences | Separate change forms and three office levels (kept by rule); no Language or Reset password (local; UX session, 2026-12-29) |
| S3 | compared, differences | compared, differences | Footnote in the info icon; values come from live data (local; UX session, 2026-12-29) |
| S4 | compared, differences | compared, differences | Column says Caregivers, not People (staff offices need 0171); counts note and Travel radius row added; letterhead footnote differs; no header Office selector |
| S5 | compared, differences | compared, differences | Service order alphabetical; message adds the two-caregiver explanation; no header Office selector |
| S6 | compared, differences | compared, differences | Month picker, per-row Edit plan, extra monitoring lines (local; UX session, 2026-12-29) |
| S7 | compared, differences | compared, differences | Step descriptions in info icons (local; UX session, 2026-12-29) |

## 6. Not in the mockup

List anything in the app today that the mockups do not show. Do not remove it.

| Where it is today | What it does | Your suggestion |
|---|---|---|
| Setup > All settings, and everything it opens | Index of every setting (SH-1) | Keep it under Setup |

## 7. Finished means

- All 84 requirements are PASS with evidence, and every screen matches. Anything else is not finished; say so plainly.
- Hand over one TEST walkthrough the owner can follow, covering owner, manager, scheduler and caregiver sign-ins.
- Before the CPR/TB rule reaches production, the Owner has seen the D9 list and confirmed the legal and payer check.
- Do not deploy to production. Wait for the owner's written approval.

## 8. What the code does today

Read from `main` at commit 88382526 on December 27, 2026. Code only; the settings in the live databases were not checked. Confirm each line before you rely on it. Paths are under `infra/aws/db`.

| Topic | Today | Source | Lines |
|---|---|---|---|
| CPR/TB | Missing or waiting for review is only a warning until the due date (30 days after hire, or an extension). After that it blocks only if the agency enforcement switch is on | 0088, 0123, 0163 `readiness_checks` | D2, D4 |
| Enforcement switch | One switch per agency turns on blocking for background, CPR and TB. Release records say it shipped off in production; current state unknown | 0042, 0055 `readiness_enforced` | D2, D8 |
| Background check | Approve for work always requires it. The block on each shift follows the switch above, and the Owner can set the requirement to `not_required` | 0088, 0163 | D3, D8 |
| CPR/TB override | Covers one caregiver and one document issue until revoked or the document changes. Not one shift | 0123 | E5 |
| Extending a date | Only the Owner can extend. It needs a hire date, a reason and a date within one year. Reuse it and add Administrator and Manager | 0055, 0088 `extend_cpr_tb_due_date` | D4 |
| Received, not uploaded | Does not exist | - | D10 |
| Client offices | A client can have a primary office and more | 0111 `office_assignments` | G10 |
| Override rights | The Owner can delegate six kinds of override to administrator, manager, scheduler or coordinator | 0163 `override_delegations` | E4 |
| Override scope | Recorded against a caregiver or a client, so one decision can cover many shifts | 0164 `override_active` calls | E5 |
| Authorization | An override allows a shift with no authorization or past the limit. It is saved unreserved and not billable | 0164 `create_shift` | E7 |
| Other exceptions | Administrator can approve before first sign-in; Administrator and Manager can approve two caregivers at once | 0103, 0161 | E8 |
| Override history | Reason, person and time are required. Rows cannot be edited or deleted. Reuse this | 0163 | E5 |
| Service approval | The check exists behind a separate switch that defaults to off | 0042, 0153 | E1, E2 |
| Offices | Names, address, county, primary and additional offices for clients and caregivers, with change history. Reuse this | 0110, 0111, 0112 | G7, G10 |
| Office access | Nothing limits who can see an office. The migration says these fields are for identification and filtering only | 0111 | G2 to G5, G8, G9 |
| Office filter | Separate filters on some pages (Clients, Caregivers, Billing review, Reports, Dashboard, authorization worklist). None on Schedule | `apps/web/src/aws` | G6 |
| Office on a shift | Only set when a cover alert needs it | 0113 `coordinating_office_id` | G10, G11 |
| Office totals | A client with two offices counts in both offices, so office totals can add up to more than the agency | 0132 | G12 |
| Visit start | A live visit start is refused when CPR/TB or background is blocked. That conflicts with D7: report it and ask before changing it | 0162 | D7 |

## Decision history: superseded wording (not active rules)

Source: `OWNER-CURRENT-DECISIONS-HANDOFF.md` (commit `0f08388c`).

- **D2, superseded 2026-12-28:** CPR or TB that is missing, expired or rejected blocks new shifts, from the first day and on every path that assigns one, without depending on the enforcement switch. It does not block when staff marked it received, when it is uploaded and waiting for review, or while an extended date has not passed. Close to expiry is only a warning.
- **D4, superseded 2026-12-28:** Owner, Administrator and Manager can extend a CPR or TB date with a new date and a reason. Scheduler and Coordinator cannot. Today only the Owner can. Every extension stays in history.
- **D10, superseded 2026-12-28:** (new) Mark received: Owner, Administrator or Manager records that a CPR or TB document came in but is not uploaded yet. Save who and when. It does not block shifts and does not count as verified. Keep it in Action Needed until the document is uploaded and verified. If the document is rejected, the block returns.
- **E4, superseded 2026-12-28:** The Owner can override an eligible operational block, and can give that right to an Administrator or a Manager, person by person. It is off until the Owner turns it on. Scheduler and Coordinator can never have it. End any delegation they hold now; keep past decisions and delegation history readable.
- **D3, superseded 2026-12-28:** Background check always blocks until authorized staff record it as passed or confirmed, with name and date. No role can override it, including the Owner. Enforced on the server on every path.
- **F4, superseded 2026-12-28:** Clicking a name opens one panel: role, job title, offices, overrides (Administrator and Manager only), office history, sign-in and language.
- **G9, superseded 2026-12-28:** (new) What staff can change follows their role, only inside the offices they see. The server refuses anything else.

Superseded mockup text (pictures are kept as approved; the rule above wins): C3 banner "New shifts are blocked until TB is received or a manager extends the date" (neither receipt nor extension releases a hold); C3 CPR "Received" row showing "No restriction"; S2 and S3 "Can override a block" for Administrators or Managers (Owner only); C4 wording offering "mark it received, extend the date" as ways to assign.

## Session split (recorded 2026-12-30)

The Owner's directives name "32 BUILT and six PARTIAL" per session but no row IDs, and neither session holds an Owner-written list. This split was proposed by Session 2 by evidence type and adopted by Session 1. The Owner can change it.

| Session | BUILT (32) | PARTIAL (6) |
|---|---|---|
| 1 (integration, pins, backend contracts, tracker) | D1-D4, D7-D10, E1, E2, E4, E5, E7, F5, G1-G4, G6, G8, G9, G12, G13, H2, H5, H6, I1, I2, I4, I5, I6, I8 | B8, B9, G5, G10, G11, I7 |
| 2 (visual, screenshots, responsive, interface checks) | A3-A9, B1-B7, P1-P10, F3, F6, F7, F9, H1, H3, H4, H8 | A1, A2, F2, F4, G7, D6 |

D7 and I6 left Session 1's BUILT list on 2026-12-30 (PASS).  B9 moved to BUILT on 2026-12-30, and Session 2's A1 and A2 to PASS. A row Session 2 has checked locally stays BUILT until its TEST and Owner acceptance gates are met.

## Production release checklist: required steps moved from tracker rows

These are required before or at the Production release. They are not optional and are not dropped; they are listed here because they can only be done in Production. Copy them into the release checklist (`docs/release-process/RELEASE_CHECKLIST_TEMPLATE.md`, section E) when the Production release is prepared.

| From row | Required step | Who | Decision |
|---|---|---|---|
| G10 | Assign every client exactly one office and every caregiver a primary office in Production. Run `step1/G10-client-offices.sql` (read-only) first to list clients without exactly one office; the list must be empty before the release is called complete. | Owner or office staff, in the app | Owner, 12/31/2026: "Move it to release" |

**Done in Production, 01/01/2027 UTC.** The Owner ran the read-only check from the production wrapper (step `g10`) twice on the release night: 0 clients without exactly one office, 0 caregivers without a primary office (`docs/releases/2027-01-production/RELEASE_RECORD.md`).
