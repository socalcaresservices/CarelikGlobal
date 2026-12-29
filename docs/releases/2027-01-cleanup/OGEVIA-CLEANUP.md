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
| NOT STARTED | No work yet |
| IN PROGRESS | Work has begun. Say what is left |
| PASS | Built and proven. Evidence is linked |
| FAIL | Tested and not right. Say what is wrong |
| BLOCKED | Cannot continue. Say exactly what you need and from whom |

- **PASS needs evidence:** a test name, a screenshot comparison, or a query result from a real run. "Code written" or "should work" is IN PROGRESS.
- A line is PASS only when all of it is done. If half is done, it is IN PROGRESS.
- A line that shows a reference is not PASS until that screen matches.
- If later work breaks a PASS, change it back to FAIL.
- Never delete or merge a line. Never mark one "not needed". Use BLOCKED and ask. Reword a line only when a newer Owner decision supersedes it, and keep the old wording in the Decision history.

**Every update to the owner looks like this:**

```
PASS 0 | IN PROGRESS 0 | FAIL 0 | BLOCKED 0 | NOT STARTED 0 | TOTAL 84
Changed since last update: [ID, old status, new status, evidence]
FAIL and BLOCKED: [ID, reason, what you need]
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

### A. Look and layout (all screens)

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| A1 | Every screen in the Reference table matches its picture at 1440 x 900. Use the measurements, colors, type and wording from the matching HTML file. | all | IN PROGRESS | C1, C3, S4, S5 compared at 1440 on this branch with differences left (Screen match table). Other screens not captured |
| A2 | Every screen with a phone picture matches it at 390 wide. Tables become stacked cards, so nothing is hidden to the side. | phone | IN PROGRESS | 390 px captures of C1 (long, empty, edit), C3, S4, S5 show 0 px sideways scroll; long names and several counties wrap. Other screens not captured |
| A3 | Sidebar matches: agency name, menu groups, Profile, Appearance, Sign out, collapse button. All current menu items still exist unless a line below merges them. | all | IN PROGRESS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. Left: compare on every screen |
| A4 | Top bar matches: Office picker, Search, Notifications, Help. | all | IN PROGRESS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. Office picker: branch claude/january-office-access. Help shows only where a page has help text |
| A5 | In narrow windows, show the sidebar or the Menu button, never both. | phone | IN PROGRESS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. Left: capture narrow widths |
| A6 | No "Saved" badges and no Edit button on every row, anywhere in these screens. | C1 | IN PROGRESS | No Saved badges on C1 or C3 captures; editors open from one Edit profile button. Left: check the other screens |
| A7 | Service colors, caregiver color and status colors stay separate. Every color also has a text label. | C3, C5 | IN PROGRESS | Service color plus name on Services (S5). Caregiver color and status chips carry text. C5 shows service color plus name and caregiver color dot plus name. Left: swatches on the Readiness services table (service-approvals.tsx, service-gate track) |
| A8 | Wording matches the pictures. US spelling: "authorized". | all | IN PROGRESS | Readiness, Offices and Services wording updated. Left: dates show MM/DD/YYYY where mockups show "Nov 23, 2026"; compare the other screens |
| A9 | Existing light, dark and Appearance choices still work. Match the pictures in the teal theme. | all | IN PROGRESS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. Left: capture light, dark and teal |

### B. Editing and saving

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| B1 | One Edit profile button edits all ordinary profile fields together. | C1, C2 | IN PROGRESS | Caregiver Overview: Edit profile turns the three columns into one form with one Save changes (name, contact email, hire date, hire type, scheduling type, additional offices, home location, travel radius, preferred counties, travel coverage); only endpoints for changed fields are called (unsaved-changes.test.tsx, web suite; local browser 1440 and 390 px, synthetic data, captures not committed). Differs from C2: three name fields (the API stores first, last, preferred); home location is editable (ZIP, city); extra help text. Schedule color is still on Assignments & availability; Change office still saves on selection. Left: owner check |
| B2 | Save changes stays off until something changes. Then show "Unsaved changes". | C2, C8 | IN PROGRESS | Caregiver Overview form: one header with Unsaved changes, Cancel and Save changes, off until something differs from the saved record, counties and additional offices included (unsaved-changes.test.tsx, office-assignments.test.tsx; checked in the local browser). Left: Change office, sign-in, employment status, schedule color and other edit screens save as before |
| B3 | Show "Saving..." and block a second click while saving. | C7 | IN PROGRESS | New forms show "Saving..." and block a second click; not all edit screens checked |
| B4 | Show "Changes saved" only after the server confirms, then show the saved record from the server. | C7 | IN PROGRESS | New forms show "Changes saved" only after the server answers and reload the saved record; other forms use their own messages |
| B5 | If saving fails, show "Unable to save. Your entries are still here." and keep every entry. | C7 | IN PROGRESS | Caregiver Overview form: keeps every unsaved entry, shows the words with the server's reason per part, and offers Try again (unsaved-changes.test.tsx). Left: Change office, sign-in, employment status, schedule color, clearing the contact email and other edit screens are unchanged |
| B6 | If only part saves, say which part saved and which did not. | C7 | IN PROGRESS | Caregiver Overview form: names the parts saved and not saved, never says Changes saved, keeps what did not save and retries only that (unsaved-changes.test.tsx; local browser with a simulated 500 on counties). Left: other edit screens |
| B7 | Warn before leaving with unsaved changes: Keep editing or Discard changes. | C9 | IN PROGRESS | Caregiver profile editors listed in B2 warn (Keep editing / Discard changes) on links, tab change, Back/Forward, Cancel, Close location, organization switch, sign out, and reload/close (browser's own prompt). Manage sign-in and employment status forms, client pages and other edit screens do not warn |
| B8 | If someone else changed the record first, do not overwrite it silently. | - | NOT STARTED | Not built (AUDIT-2026-12-28) |
| B9 | The same save behavior is used on every edit screen in this work. | C7, S2 | NOT STARTED | Each form still has its own state and messages |

### P. Caregiver profile

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| P1 | Header shows name, color, employment status, hire type, assigned clients, approved services, items needing attention and compliance hold. Offices show only when the caregiver has more than one. Counts come from real data and open the right tab. | C1 | IN PROGRESS | Header shows name, color, status, hire type, offices and four figures (C1 capture). Left: offices only when more than one and each count opening its tab not checked |
| P2 | Overview has three parts: Contact and access, Employment, Offices and travel. All visible at 1440 x 900 without scrolling. | C1 | IN PROGRESS | Three parts visible at 1440x900 (C1 capture) |
| P3 | Sign-in, employment status and primary office keep their existing separate steps, opened by one link each. | C1 | IN PROGRESS | One link each for sign-in, status and primary office |
| P4 | Several additional offices and several preferred counties, each with a search box. Counties are optional and never block an assignment. | C2 | IN PROGRESS | Several offices and counties with one profile; no search boxes (C2) |
| P5 | Travel radius and Travel coverage. SoCal Care Services starts at 40 miles. These are preferences, not blocks. | C1, C2 | IN PROGRESS | Travel radius (agency starting value 40, changed on Agency and offices) and Travel coverage, preferences only; no matching or scheduling rule reads them. Migration 0172 (pending), switch officeProfile off. Left: C2 edit layout |
| P6 | Office history opens on demand with effective dates. Nothing is lost from the current history. | C1 | IN PROGRESS | "Office history (n)" opens on demand with date and person; the list also holds county and color changes; newest 50 |
| P7 | Readiness has one table for requirements and one for services. Remove the copy on the Assignments tab. | C3 | IN PROGRESS | One requirements table and one services table. Copy removed from Assignments on branch (workforce.test.tsx updated to match the mockup). caregiver-qualifications.tsx is now unused, not deleted. Left: owner check |
| P8 | Assignments shows clients, service, weekly schedule, next visit and total weekly hours across all services and offices. The Office column shows only when the caregiver has more than one office. | C5 | IN PROGRESS | Built to C5 on branch, compared at 1440x900 and 390 on synthetic data. Differences: Assign button, ⓘ icons, access chips and "Relationship and end" on each row are kept. Left: owner check |
| P9 | Weekly availability, availability requests, skills, preferences and identification color are visible without opening panels. | C5 | IN PROGRESS | Built to C5 on branch. "Scheduling preferences" shows the travel radius and coverage (the only preference the API holds). Left: owner check |
| P10 | Documents and Readiness use the same data and always show the same status. Uploads, versions and history are kept. | C6 | IN PROGRESS | Built to C6 on branch: status, date and verifier come from the same readiness items as Readiness. Differences: no version-history route in the API, so "Show file versions" lists only the current version number and date; "Upload document" opens the Documents page. Left: owner check. An upload waiting for review links to document review. |

### D. Status and compliance rules

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| D1 | One server-side result decides "Compliance hold". Every tab and the schedule read it and show the same answer. | C1, C3 | IN PROGRESS | Migration 0170 (local tests): the server hold no longer waits for the enforcement switch and uses the same CPR/TB rule as scheduling. Left: every tab reads it, screens to mockups |
| D2 | CPR or TB that is missing, received, uploaded and waiting for review, rejected, expired or otherwise not verified blocks new shifts, from the first day and on every path that assigns one, without depending on the enforcement switch. A due-date extension does not by itself lift the block. Only a verified document, or the Owner's one-shift exception (E4, E5), allows the assignment. Close to expiry is only a warning. | C3, C4, C7 | IN PROGRESS | Integrated build 2001d8b7, local tests (database suites 1,987 and 374); 0170-0175 not applied to TEST or production. Missing, received, waiting, rejected, expired or unverified CPR/TB blocks new shifts and, since 0174, planned and active standing assignments, with the enforcement switch off. Extensions release nothing. The Owner one-shift exception (0173, switch `shiftExceptions` off) allows the one chosen shift. A planned assignment is checked when created, not again when it activates; each new shift is still checked, and activation is not blocked (it could stop an approval or first sign-in). Left: mockup match, release |
| D3 | Background check always blocks until the Owner, or an Administrator or Manager the Owner has delegated, verifies it with evidence and records it as passed or confirmed, with name and date. No role can override it, including the Owner. Enforced on the server on every path. | C7 | IN PROGRESS | Migration 0170 (local tests): a background check that is not approved blocks every new shift with the switch off. Left: standing assignments (unchanged), visit start (D7), release |
| D4 | The Owner and an Administrator can extend a CPR or TB due date with a new date and a reason. A Manager can only when the Owner has delegated it. Scheduler and Coordinator cannot. An extension moves the due date only; it is not verification and does not lift a block. Every extension stays in history. | C3 | IN PROGRESS | Integrated build 2001d8b7, local tests (database suites 1,987 and 374); 0170-0175 not applied to TEST or production. Owner and Administrator extend; a Manager only when the Owner delegates it; no extension, including the Owner's, lifts a block. Left: Extend panel to mockup C3, release |
| D5 | Report where the CPR date 11/14/2027 came from. Do not change the record. | - | PASS | TEST query run by the Owner, 2026-12-28 (`override-review/`): the date is a manual CPR date extension recorded 2026-12-01 with the reason "test", not a verified certificate date. Record unchanged |
| D6 | Status words match the rules sheet: Current, Due soon, Not uploaded, Received upload needed, Needs verification, Extended, Overdue, Not cleared, Not approved, Not billable. | C7 | IN PROGRESS | C3 words used on Readiness (Received upload needed, Needs verification, Extended, Overdue). "Not cleared" and the other screens not checked |
| D7 | (new) A block stops assigning shifts. It never stops a caregiver from recording a visit that is already happening, and never changes a recorded visit. | - | IN PROGRESS | Migration 0170 (local tests): only an inactive profile or a background check not approved refuses a new live visit; other blocks are flagged. Missing authorization still refuses. Left: end-to-end start paths, release |
| D8 | (new) The background check must be approved before a caregiver can work. This is always on: it does not depend on the enforcement switch, and nobody can set it to "not required" or mark it only received. | C7 | IN PROGRESS | Migration 0170 (local tests): the background rule cannot be set to "not required"; Mark received is CPR and TB only. Left: visit start (D7), standing assignments, screens |
| D9 | (new) List every caregiver the CPR/TB rule would block and their future shifts. Do not cancel or change those shifts; show them as needing review. The Owner sees this list before the rule reaches production. | - | IN PROGRESS | Query `step1/D9-cpr-tb-blocked.sql` runs on synthetic data. Left: run on TEST, show the Owner the list, mark shifts as needing review |
| D10 | Mark received: Owner, Administrator or Manager records that a CPR or TB document came in but is not uploaded yet. Save who and when. It does not count as verified and does not lift a block. Keep it in Action Needed until the document is uploaded and verified. | C3, C6 | IN PROGRESS | Who and when saved and now shown on Readiness; received does not lift the block. Button needs switch cprTbReceived; name and date need officeProfile (0172). C6 shows "Received, upload needed". Left: Action Needed lists only holds and blocked shifts, so keeping a received, non-blocking document there needs a database change (not made) |

### E. Service check and override

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| E1 | List current and future shifts where the caregiver is not approved for the service. Do not cancel or change them. | - | IN PROGRESS | Query `step1/E1-not-approved.sql` (shifts and standing assignments) runs in a local database test. Left: run on TEST |
| E2 | The server blocks assigning a caregiver who is not approved for the office, the service or the assignment, on every path: manual, pickup, replacement, recurring. | C4 | IN PROGRESS | Integrated build 2001d8b7, local tests (database suites 1,987 and 374); 0170-0175 not applied to TEST or production. Service approval required on manual, replacement, pickup, series, care request and standing paths (0170); caregiver office and office service offering checked on new assignments (0175, only while office limits are on; a client or caregiver with no office is not blocked). Left: web screens for limited staff, release |
| E3 | List every block in Ogevia today, who can override it now, and whether it is operational, legal or payer. If unsure, mark it not overridable. The Owner confirms the list. | - | PASS | List in STEP-1-REPORT.md (E3), confirmed by the Owner: five blocks overridable (OD-1228-12). The override screen for hour limit and client requirement is tracked under E4 |
| E4 | Only the Owner can override, and only an eligible operational restriction. The right cannot be delegated to any role. Background clearance, legal and payer restrictions, authorization and billable limits and overlapping care can never be overridden. Verifying a document is a separate permission. End any override delegation held now; keep past decisions and delegation history readable. | C4, S2, S3 | IN PROGRESS | Integrated build 2001d8b7, local tests (database suites 1,987 and 374); 0170-0175 not applied to TEST or production. Only the Owner overrides; delegating scheduling overrides is refused. 0174 refuses authorization, billable-hour, overlap, background, legal and payer overrides, and earlier records of those kinds release nothing. Left: S2 and S3 compared, release 0176 (local only, unapplied, `shiftExceptions` off): the Owner approves every current eligible block inside the save when creating a one-time shift, assigning a caregiver or changing its time; one reason, one atomic transaction; non-overridable blocks show no action. Not offered for series, make-up shifts, care-request assignment or pickup confirmation. Release pin not regenerated. |
| E5 | An override needs a written reason and covers one shift only. Save the person, date and time, the shift, every block it covered and the reason in history that cannot be edited or deleted. The server checks the role. Today some overrides cover a whole caregiver or client; new ones must name the shift. | C4 | IN PROGRESS | Integrated build 2001d8b7, local tests (database suites 1,987 and 374); 0170-0175 not applied to TEST or production. One-shift exception with reason and unchangeable history (0173); new hours and client-requirement decisions must name one future shift (0174; Owner records them from Assign, "Allow for this shift", where `shiftExceptions` is on, local tests only). Earlier caregiver-wide and client-wide records still release until ended: see `override-review/` (TEST list not yet run; nothing revoked). The first sign-in waiver stays caregiver-wide by Owner decision OD-1228-08. Left: TEST list and retirement approval, screen check, release 0176 (local only): each approval names that one shift, its time and caregiver; changing time or caregiver ends it (kept in history) and needs a new one. New tests: shift-override-save-0176.db.test.ts. |
| E6 | An override never changes the caregiver's compliance status, approves a service, adds authorized hours, makes a visit billable, changes punches or history, or opens another agency's data. | - | IN PROGRESS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. No dedicated acceptance test |
| E7 | If care cannot be billed, it is not scheduled. A shift with no authorization, or past the authorized hours, is refused and nobody can override it. List future shifts already saved this way; do not cancel them. Services that need no authorization work as they do today. Other legal and payer requirements cannot be overridden either. | C7 | IN PROGRESS | Integrated build 2001d8b7, local tests (database suites 1,987 and 374); 0170-0175 not applied to TEST or production. Authorization overrides are refused (0174), so a new shift needs authorized hours on every path. Query `step1/E7-unbillable-shifts.sql` lists shifts already saved; not run on TEST. Left: TEST run, release |
| E8 | List who can approve exceptions today: early sign-in, availability, training waivers and two caregivers at once. These stay with the roles that have them today, unless a Scheduler or Coordinator has one: report that and ask. | - | PASS | STEP-1-REPORT.md (E8); query result of `role_permissions` on the local database with all migrations. Scheduler question asked |

### F. Setup: People

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| F1 | Report why the same user shows as Owner in the sidebar and Administrator in Accounts. Fix it before F2. | - | PASS | STEP-1-REPORT.md (F1); test `account-status.test.ts` |
| F2 | Staff, Accounts, Staff Types and Roles & Permissions become one People page. Old links redirect. | S1 | IN PROGRESS | One People page with People and Roles tabs (78de65e7). Staff Types and Accounts routes still exist; redirects not checked |
| F3 | Each person appears once, with one next step. Filters and counts work and respect the Office picker. | S1 | IN PROGRESS | One row per person with one next step and filter chips; Office picker pending (office track) |
| F4 | Clicking a name opens one panel: role, job title, offices, delegated document permissions (Administrator and Manager only; never scheduling overrides), office history, sign-in and language. | S2 | IN PROGRESS | One panel partly built (78de65e7). Delegated document permissions and office grants are not in it yet |
| F5 | All records, sign-ins and history are kept. Possible duplicates are listed for the owner. Nothing merges automatically. | S1 | IN PROGRESS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. |
| F6 | Staff type becomes a job title. It is a label and gives no access. | S2 | IN PROGRESS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. |
| F7 | Roles tab shows six roles; Administrator stays. Before retiring Staff or Read-only, list who has them and which permissions differ. | S3 | IN PROGRESS | Roles compared and query written (`step1/F7-staff-readonly.sql`). Left: who holds them on TEST, and the Roles tab |
| F8 | Family accounts move to the client's Family access. A parent or family member sees only their own client. | - | IN PROGRESS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. Left: exercise in a running app |
| F9 | Import from a file, invite, resend link, turn sign-in on or off, and password or code reset still work. | S1, S2 | IN PROGRESS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. Left: exercise in a running app |

### G. Offices and access

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| G1 | Before and after list: who gains or loses sight of each office. List staff with no office, clients with no office and clients with more than one. | - | IN PROGRESS | Query `step1/G1-offices.sql` runs on synthetic data. Left: run on TEST, and the gain/loss list |
| G2 | One setting decides what staff see: the offices they are added to. Add a person to an office and they see it. Remove them and they stop seeing it right away. The Owner always sees every office. | S2, S3 | IN PROGRESS | Coded on branch claude/january-office-access (0171, not integrated here, not verified by this update). |
| G3 | Only the Owner, or someone the Owner already lets manage staff, can add or remove offices for a person. Nobody can add an office to themselves. | S2 | IN PROGRESS | Coded on branch claude/january-office-access (0171, not integrated here, not verified by this update). |
| G4 | A caregiver works across approved offices and services with one profile, and sees only their own assignments. Families see only their own client. | C1, C5, S3 | IN PROGRESS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. |
| G5 | The server enforces office access on lists, search, reports, exports and direct links. Every office rule is checked on the server, not only hidden on screen. | - | IN PROGRESS | Integrated build 2001d8b7, local tests (database suites 1,987 and 374); 0170-0175 not applied to TEST or production. Office access (0171) and remaining gaps (0175) are integrated and tested; coverage and gaps in OFFICE-ACCESS-0171-COVERAGE.md. Some actions stay closed to limited staff (manual visit and punch writes, family access, agency settings). Left: web screens, release |
| G6 | One Office picker filters scheduling, clients, staff, reports and related pages. It lists only the offices the person is added to. All offices means all of theirs. A person with one office does not see the picker. | all | IN PROGRESS | Coded on branch claude/january-office-access (0171, not integrated here, not verified by this update). This branch still shows page-level Office filters and no header selector |
| G7 | Agency Settings and Offices become one page. Each office has its own address. Letters use the client's office. | S4 | IN PROGRESS | One Agency and offices page, main office, per-office letterhead preview; a printed report for one client carries that office's address. Left: other printed pages and reports covering several clients use the agency address |
| G8 | (new) Seeing an office and being approved to work in it are separate. A caregiver office means they may work there; it never opens office records to them. | S2 | IN PROGRESS | Coded on branch claude/january-office-access (0171, not integrated here, not verified by this update). |
| G9 | (new) What staff can change follows their role, only inside the offices they see. A Scheduler can view but not edit client and caregiver records in authorized offices, and keeps the existing schedule powers; exports follow the same rule. The server refuses anything else. | S2 | IN PROGRESS | Integrated build 2001d8b7, local tests (database suites 1,987 and 374); 0170-0175 not applied to TEST or production. Schedulers are view-only on client and caregiver records in authorized offices (0171), server-enforced. Left: web screens for reopened Manager actions, mockup match, release |
| G10 | (new) Every client has exactly one office. If a client has more than one today, list them and ask the Owner which one to keep; keep the history. A caregiver has one primary office and may have more, with one profile. | C1, C2 | IN PROGRESS | Coded on branch claude/january-office-rows (0177 pending, not applied anywhere); local web and database suites pass. New and changed records only: a second office is refused, and with several active offices a new client (form or file import) is refused without one. A file import takes the office chosen in the header box. Left: the Owner chooses the office for existing clients (step1/G10-client-offices.sql) |
| G11 | (new) Schedules, clients, reports, billing and dashboards stay separated by office. Show the office on each record when All offices is chosen. | all | IN PROGRESS | Same branch: the primary office is named on schedule list, hours, monthly reconciliation, service delivery, verification, billing review and client schedule rows when the agency has more than one office; web suite passes. Left: calendar and other views not audited; not seen on TEST |
| G12 | (new) Reports count each caregiver, client and hour once. Hours belong to the client's office. | S6 | NOT STARTED | Office totals still count a two-office client twice (0132) |
| G13 | (new) History of office access changes: who changed it, whose access, which office, added or removed, date and time. It cannot be edited. The panel shows the latest change and See all opens the full list. | S2 | IN PROGRESS | Coded on branch claude/january-office-access (0171, not integrated here, not verified by this update). |

### H. Services, Planned usage, Outage backup

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| H1 | Services shows one row per service: offices, approved caregivers, two caregivers at once, status. | S5 | IN PROGRESS | One row per service with offices (editable, information only), approved caregivers who are not inactive, two caregivers at once, status |
| H2 | Two-caregiver approvals keep their current rules and open from one button. | S5 | IN PROGRESS | Opens from one button; rules unchanged; message counts only undecided overlaps as waiting |
| H3 | Planned usage lists clients with a target and shows one message for those without. Remove the empty chart. | S6 | IN PROGRESS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. |
| H4 | Continuity becomes Outage backup. Old link redirects. Every current rule on that page is kept. | S7 | IN PROGRESS | Menu says Outage backup; address is still /continuity |
| H5 | Only Owner and Manager can download the backup, for offices they may see. Save who and when, and show it on the page. | S7 | IN PROGRESS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. Office limit not applied |
| H6 | If none was downloaded in 24 hours, show one line in Action Needed for owners and managers. No Dashboard banner. | - | IN PROGRESS | One line on Action needed for Owner and manager when no backup in 24 hours (or never); Dashboard banner removed; `continuity.test.tsx`, `sidebar-home.test.tsx`. Web only, not counted in the Action needed total. Left: owner check, release |
| H7 | Report what client information the backup contains, whether the file is encrypted, and which offices it covers. | - | PASS | STEP-1-REPORT.md (H7); synthetic pack downloaded from the local app and inspected; office filter absent in `create_continuity_pack` (0079) |
| H8 | Business Compliance page is unchanged and still opens from Setup. | S1 | IN PROGRESS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. |

### I. Protect what works

| ID | Requirement | Match | Status | Evidence or what is left |
|---|---|---|---|---|
| I1 | Billing, authorization and payroll calculations are unchanged, including rounding of billing time and its approvals. Hours stay separate by client, service and authorization. | - | IN PROGRESS | No migration on this branch alters billing, visit or payroll data. No before and after counts or samples taken |
| I2 | Original EVV punches, visit records, Sandata integration, payroll records, caregiver profiles, client information, audit history and approvals are unchanged. Compare record counts and samples before and after. | - | IN PROGRESS | No migration on this branch alters billing, visit or payroll data. No before and after counts or samples taken |
| I3 | Tenant isolation: another agency's people, offices, files and backup cannot be opened. | - | IN PROGRESS | Organization checks on every new function; cross-agency cases refused in tests, and the API cross-tenant sweep covers the 0172 routes. Backup and files not re-tested |
| I4 | Sign-in, invitations, password and code recovery, and the English/Spanish sign-in page still work. | - | IN PROGRESS | Coded per AUDIT-2026-12-28 and later UI commits; not re-checked in this update. |
| I5 | One caregiver works two offices and two services without a second profile, and payroll hours add up across both. | C5 | IN PROGRESS | One profile with two offices; hours across services not tested end to end |
| I6 | Existing tests, type check, lint and build pass. | - | IN PROGRESS | Integrated build 2001d8b7: lint, typecheck, build pass; web 2,046; sv-api 163; shared 120; ui 73; auth 157; infra unit 1,185; database suites 1,987 and 374; release pin 11/11 after pushing. Left: repeat at the release commit |
| I7 | Pages stay usable with 300 or more caregivers. Lists do not load everything at once. | S1 | NOT STARTED | Staff and caregiver lists still load everything |
| I8 | (new) No destructive migration and no deletion of production data, at any step. New tables and columns only add; anything retired is kept and hidden. | - | IN PROGRESS | 0170 to 0172 are unapplied; 0172 only adds. 0111 assignment rows are deleted on change with audit |

The "Match" column uses the Ref codes in section 1, not requirement IDs.

### Gate status by ID (2026-12-28, screens branch)

PASS 5 | IN PROGRESS 71 | FAIL 0 | BLOCKED 0 | NOT STARTED 8 | TOTAL 84

Tested means local, synthetic data. Deployed is "no" for every row: nothing in this cleanup is on TEST or production. No row passes a visual gate yet. Work on other branches is named and was not re-run here.

| ID | Status | Coded | Tested | Visual | Deployed |
|---|---|---|---|---|---|
| A1 | IN PROGRESS | partial | no | C1, C3, S4, S5 compared, differences; rest not captured | no |
| A2 | IN PROGRESS | partial | partial: 390 px, no sideways scroll on C1, C3, S4, S5 | C1, C3, S4, S5 compared, differences | no |
| A3 | IN PROGRESS | partial | web suite (nav tests) | compared, differences | no |
| A4 | IN PROGRESS | partial | web suite (search, notifications, help) | compared, differences | no |
| A5 | IN PROGRESS | yes | web suite | not captured | no |
| A6 | IN PROGRESS | partial | web suite | compared, differences | no |
| A7 | IN PROGRESS | partial | services-concurrent-care.test.tsx (S5 colors), web suite | compared, differences | no |
| A8 | IN PROGRESS | partial | web suite | compared, differences | no |
| A9 | IN PROGRESS | yes | web suite | not captured | no |
| B1 | IN PROGRESS | partial | web suite, unsaved-changes.test.tsx; local browser | compared, differences | no |
| B2 | IN PROGRESS | partial | unsaved-changes.test.tsx, office-assignments.test.tsx; local browser | compared, differences | no |
| B3 | IN PROGRESS | partial | web suite | not captured | no |
| B4 | IN PROGRESS | partial | web suite | not captured | no |
| B5 | IN PROGRESS | partial | unsaved-changes.test.tsx, web suite | compared, differences | no |
| B6 | IN PROGRESS | partial | unsaved-changes.test.tsx; local browser | compared, differences | no |
| B7 | IN PROGRESS | partial | unsaved-changes.test.tsx (organization switch and sign out not tested; not checked in a real browser) | not captured | no |
| B8 | NOT STARTED | no | no | N/A | no |
| B9 | NOT STARTED | no | no | not captured | no |
| P1 | IN PROGRESS | partial | web suite | compared, differences | no |
| P2 | IN PROGRESS | yes | web suite | compared, differences | no |
| P3 | IN PROGRESS | yes | office-assignments.test.tsx, web suite | compared, differences | no |
| P4 | IN PROGRESS | partial | office-assignments.test.tsx | not captured | no |
| P5 | IN PROGRESS | yes | office-profile-0172.db.test.ts, office-assignments.test.tsx | compared, differences | no |
| P6 | IN PROGRESS | yes | office-assignments.test.tsx | compared, differences | no |
| P7 | IN PROGRESS | partial | workforce.test.tsx, readiness-ui.test.tsx, web suite | compared, differences | no |
| P8 | IN PROGRESS | partial | assignments.test.tsx, web suite; local harness | compared, differences | no |
| P9 | IN PROGRESS | partial | readiness-ui.test.tsx, office-assignments.test.tsx, web suite; local harness | compared, differences | no |
| P10 | IN PROGRESS | partial | caregiver-profile.test.tsx, web suite; local harness | compared, differences | no |
| D1 | IN PROGRESS | yes | blocks-0170.db.test.ts | compared, differences | no |
| D2 | IN PROGRESS | partial | blocks-0170.db.test.ts (still asserts the Owner extension release) | compared, differences | no |
| D3 | IN PROGRESS | yes | blocks-0170.db.test.ts, override-framework-0163.db.test.ts | compared, differences | no |
| D4 | IN PROGRESS | yes | blocks-0170.db.test.ts, care-team.test.tsx | compared, differences | no |
| D5 | PASS | no | no | N/A | no |
| D6 | IN PROGRESS | partial | web suite | compared, differences | no |
| D7 | IN PROGRESS | yes | blocks-0170.db.test.ts | N/A | no |
| D8 | IN PROGRESS | yes | blocks-0170.db.test.ts | compared, differences | no |
| D9 | IN PROGRESS | yes | query on synthetic data | N/A | no |
| D10 | IN PROGRESS | yes | blocks-0170.db.test.ts, office-profile-0172.db.test.ts, care-team.test.tsx | compared, differences | no |
| E1 | IN PROGRESS | yes | query on synthetic data | N/A | no |
| E2 | IN PROGRESS | yes, on branch claude/january-service-gate | that branch's service-gate-0170.db.test.ts (not run here) | not captured | no |
| E3 | PASS | no | no | N/A | no |
| E4 | IN PROGRESS | yes | override-framework-0163.db.test.ts, blocks-0170.db.test.ts | not captured | no |
| E5 | IN PROGRESS | partial | override-framework-0163.db.test.ts, one-shift-exception-0173.db.test.ts | compared, differences | no |
| E6 | IN PROGRESS | partial | web and db suites | N/A | no |
| E7 | IN PROGRESS | partial | query on synthetic data | N/A | no |
| E8 | PASS | yes | query on local database | N/A | no |
| F1 | PASS | yes | account-status.test.ts | N/A | no |
| F2 | IN PROGRESS | partial | staff-pages.test.tsx | not captured | no |
| F3 | IN PROGRESS | partial | staff-pages.test.tsx | not captured | no |
| F4 | IN PROGRESS | partial | staff-pages.test.tsx | not captured | no |
| F5 | IN PROGRESS | yes | staff-duplicates.test.tsx | not captured | no |
| F6 | IN PROGRESS | yes | staff-pages.test.tsx | not captured | no |
| F7 | IN PROGRESS | partial | staff-pages.test.tsx, query on synthetic data | not captured | no |
| F8 | IN PROGRESS | yes | web suite | not captured | no |
| F9 | IN PROGRESS | yes | web suite | not captured | no |
| G1 | IN PROGRESS | yes | query on synthetic data | N/A | no |
| G2 | IN PROGRESS | yes, on branch claude/january-office-access | that branch's tests (not run here) | not captured | no |
| G3 | IN PROGRESS | yes, on branch claude/january-office-access | that branch's tests (not run here) | not captured | no |
| G4 | IN PROGRESS | partial | office-assignments.test.tsx | not captured | no |
| G5 | IN PROGRESS | partial, on branch claude/january-office-access | that branch's tests (not run here) | N/A | no |
| G6 | IN PROGRESS | partial, on branch claude/january-office-access | that branch's tests (not run here) | not captured | no |
| G7 | IN PROGRESS | yes | offices.test.tsx, reports-tabs-views.test.tsx, office-profile-0172.db.test.ts | compared, differences | no |
| G8 | IN PROGRESS | partial, on branch claude/january-office-access | that branch's tests (not run here) | not captured | no |
| G9 | IN PROGRESS | partial, on branch claude/january-office-access | that branch's tests (not run here) | not captured | no |
| G10 | NOT STARTED | no | no | not captured | no |
| G11 | IN PROGRESS | partial | web suite | not captured | no |
| G12 | NOT STARTED | no | no | not captured | no |
| G13 | IN PROGRESS | yes, on branch claude/january-office-access | that branch's tests (not run here) | not captured | no |
| H1 | IN PROGRESS | yes | services-concurrent-care.test.tsx, office-profile-0172.db.test.ts | compared, differences | no |
| H2 | IN PROGRESS | yes | concurrent-care-panel.test.tsx, services-concurrent-care.test.tsx | compared, differences | no |
| H3 | IN PROGRESS | partial | web suite | not captured | no |
| H4 | IN PROGRESS | partial | web suite | not captured | no |
| H5 | IN PROGRESS | partial | web suite | not captured | no |
| H6 | IN PROGRESS | yes | continuity.test.tsx, sidebar-home.test.tsx | N/A | no |
| H7 | PASS | yes | synthetic pack inspected | N/A | no |
| H8 | IN PROGRESS | yes | web suite | not captured | no |
| I1 | IN PROGRESS | no change intended | existing suites only | N/A | no |
| I2 | IN PROGRESS | no change intended | existing suites only | N/A | no |
| I3 | IN PROGRESS | yes | db suites including office-profile-0172.db.test.ts | N/A | no |
| I4 | IN PROGRESS | yes | web and auth suites | not captured | no |
| I5 | IN PROGRESS | partial | office-assignments.test.tsx | not captured | no |
| I6 | IN PROGRESS | partial | see evidence | N/A | no |
| I7 | NOT STARTED | no | no | not captured | no |
| I8 | IN PROGRESS | yes | review of pending migrations | N/A | no |

### Dated acceptance cases (2026-12-28), each tied to stable IDs

| Case | Must be true | IDs | State |
|---|---|---|---|
| AC-1228-01 | Exactly one Office selector, in the top bar; hidden for a one-office person; All offices means only authorized ones | G6, A4 | Office branch; not integrated |
| AC-1228-02 | Schedule loads without error for office-limited staff | G5, G9 | Office branch; not integrated |
| AC-1228-03 | Notifications load without error for every role that had them | A4, G5 | Office branch; not integrated |
| AC-1228-04 | Pages a role already had are not wrongly closed, and no other office opens | G5, G9 | Office branch; not integrated |
| AC-1228-05 | Manual, pickup, replacement and recurring assignments check service approval on the server | E2, E1 | Service-gate branch; office approval part open |
| AC-1228-06 | Travel radius (40 miles to start) and coverage are saved preferences, never blocks | P5 | Coded and tested here; visual differences |
| AC-1228-07 | Document verification, date extension and Owner shift exception are separate actions; received or pending is not verified; background cannot be overridden | D2, D4, D8, D10, E4, P7 | Screen here; Owner extension still releases in code |
| AC-1228-08 | Offices: main office, correct active counts, each office's own letterhead address | G7 | Coded and tested here; visual differences |
| AC-1228-09 | Services: color plus name, offices per service, approved counts, two-caregiver message that does not imply every visit needs two | A7, H1, H2 | Coded and tested here; visual differences |
| AC-1228-10 | Scheduler reads but cannot change client and caregiver records, including exports | G9, G5 | Office branch; not integrated |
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
| C4 | NOT STARTED | No picture | |
| C5 | compared, differences | compared, differences | Local harness, synthetic data, 2026-12-29; not owner verified |
| C6 | compared, differences | compared, differences | Local harness, synthetic data, 2026-12-29; not owner verified |
| C8 | compared, differences | No picture | Same header and Save state as C2; same differences |
| C9 | NOT STARTED | No picture | |
| S1 | NOT STARTED | NOT STARTED | |
| S2 | NOT STARTED | NOT STARTED | |
| S3 | NOT STARTED | NOT STARTED | |
| S4 | compared, differences | compared, differences | Column says Caregivers, not People (staff offices need 0171); counts note and Travel radius row added; letterhead footnote differs; no header Office selector |
| S5 | compared, differences | compared, differences | Service order alphabetical; message adds the two-caregiver explanation; no header Office selector |
| S6 | NOT STARTED | NOT STARTED | |
| S7 | NOT STARTED | NOT STARTED | |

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
