# Original 71-item package (record only)

Pasted by the Owner on 2026-12-29 so it can be reconciled with the 84-row tracker (`OGEVIA-CLEANUP.md`).
It is historical: the tracker and later Owner decisions win wherever they differ, and nothing below is a new instruction.

---

Ogevia cleanup: build prompt and status tracker

You are working in the Ogevia repository. Build all 71 requirements below and make the screens match the mockups exactly. Do not skip, combine or quietly drop any requirement. This file replaces every earlier Ogevia cleanup prompt.

Goal: make Ogevia simpler to run. This is a cleanup, not a rebuild. Reuse the current stack, routes, data, components and working code. Add nothing that is not listed here.

1. Exact match

Each screen has a picture in mockups/png and a plain HTML copy in mockups/html. The HTML gives you the exact sizes, spacing, colors, font weights, icons and wording. Read it; do not estimate from the picture. Build with the app's own components. Do not paste the mockup HTML into the app, and do not carry its sample data into the code.

For each screen:

In TEST or local, set up synthetic data like the picture. Use the teal theme.

Capture the real page at the same size as the picture: 1440 x 900 for desktop; 390 wide and full page height for phone. Compare from below the TEST banner, or hide the banner for the capture.

Compare the two side by side and with an image diff. Save both, plus the diff, as evidence.

Fix every visible difference: layout, spacing, size, color, icon, wording, order.

Repeat until nothing visible differs. If one difference remains, the screen is FAIL, and you list the difference.

Only these may differ:

Real names, dates, counts and other data.

The "Sample data" label. Do not build it. Keep the TEST banner in TEST.

Text in [brackets] or marked "Not added yet", once real data exists.

If something exists in the app today but is not in a mockup: do not delete it and do not squeeze it in. Keep it working where it is, and list it under "Not in the mockup" in section 6 for the owner.

If a mockup conflicts with a rule below or with security: follow the rule, mark the line BLOCKED and explain.

Links such as Manage sign-in, Change status, Upload, Extend and Add office open the existing screens. Those screens keep their current design.

Reference

Ref	Screen	Desktop picture	Phone picture
C1	Caregiver Overview	C1-overview-desktop.png	C1-overview-phone.png
C2	Editing the profile	C2-edit-desktop.png	C2-edit-phone.png
C3	Readiness	C3-readiness-desktop.png	C3-readiness-phone.png
C4	Assign shift: service check and override	C4-assign-shift-check-desktop.png	-
C5	Assignments & availability	C5-assignments-desktop.png	C5-assignments-phone.png
C6	Documents	C6-documents-desktop.png	C6-documents-phone.png
C7	Save bar and status wording. A rules sheet, not a page to build	C7-save-and-status-rules-desktop.png	-
C8	Unsaved changes	C8-unsaved-changes-desktop.png	-
C9	Leave without saving	C9-leave-warning-desktop.png	-
S1	People	S1-people-desktop.png	S1-people-phone.png
S2	One person, one panel	S2-person-panel-desktop.png	S2-person-panel-phone.png
S3	Roles and access	S3-roles-desktop.png	S3-roles-phone.png
S4	Agency and offices	S4-agency-offices-desktop.png	S4-agency-offices-phone.png
S5	Services	S5-services-desktop.png	S5-services-phone.png
S6	Planned usage	S6-planned-usage-desktop.png	S6-planned-usage-phone.png
S7	Outage backup	S7-outage-backup-desktop.png	S7-outage-backup-phone.png

2. Status rules

Update this file as you work and commit it with the code. Use only these words:

Status	Meaning
NOT STARTED	No work yet
IN PROGRESS	Work has begun. Say what is left
PASS	Built and proven. Evidence is linked
FAIL	Tested and not right. Say what is wrong
BLOCKED	Cannot continue. Say exactly what you need and from whom

PASS needs evidence: a test name, a screenshot comparison, or a query result from a real run. "Code written" or "should work" is IN PROGRESS.

A line is PASS only when all of it is done. If half is done, it is IN PROGRESS.

A line that shows a reference is not PASS until that screen matches.

If later work breaks a PASS, change it back to FAIL.

Never delete, reword or merge a line. Never mark one "not needed". Use BLOCKED and ask.

Every update to the owner looks like this:

PASS 0 | IN PROGRESS 0 | FAIL 0 | BLOCKED 0 | NOT STARTED 0 | TOTAL 71
Changed since last update: [ID, old status, new status, evidence]
FAIL and BLOCKED: [ID, reason, what you need]
Next: [IDs]

Then paste the full table from section 5. The counts must add up to 71.

3. Order of work

Look first, change nothing: D5, E1, E3, F1, G1, H7, and the list for F7. Report all of them together.

Fix wrong statuses: D1 to D4, D6.

Caregiver profile: sections B and P, with the shared parts of A.

Service check and override: E2, E4 to E6.

Setup and offices: F, G, H.

Prove everything: all of A and I, then recheck every PASS.

Keep going from one step to the next. If a line is BLOCKED, continue with the others.

4. Stop and ask first

Stop only for these: a database migration, deleting data or a feature, changing who can access what in shared TEST or production (show the G1 list first), or any production deployment. Say what is ready, what will change and how to undo it. Use synthetic data only.

After two failed tries with the same approach, find the cause or change approach. Do not repeat it.

5. Requirements and status

A. Look and layout (all screens)

ID	Requirement	Match	Status	Evidence or what is left
A1	Every screen in the Reference table matches its picture at 1440 x 900. Use the measurements, colors, type and wording from the matching HTML file.	all	NOT STARTED
A2	Every screen with a phone picture matches it at 390 wide. Wide tables scroll inside their own box; the page never scrolls sideways.	phone	NOT STARTED
A3	Sidebar matches: agency name, menu groups, Profile, Appearance, Sign out, collapse button. All current menu items still exist unless a line below merges them.	all	NOT STARTED
A4	Top bar matches: Office picker, Search, Notifications, Help.	all	NOT STARTED
A5	In narrow windows, show the sidebar or the Menu button, never both.	phone	NOT STARTED
A6	No "Saved" badges and no Edit button on every row, anywhere in these screens.	C1	NOT STARTED
A7	Service colors, caregiver color and status colors stay separate. Every color also has a text label.	C3, C5	NOT STARTED
A8	Wording matches the pictures. US spelling: "authorized".	all	NOT STARTED
A9	Existing light, dark and Appearance choices still work. Match the pictures in the teal theme.	all	NOT STARTED



B. Editing and saving

ID	Requirement	Match	Status	Evidence or what is left
B1	One Edit profile button edits all ordinary profile fields together.	C1, C2	NOT STARTED
B2	Save changes stays off until something changes. Then show "Unsaved changes".	C2, C8	NOT STARTED
B3	Show "Saving..." and block a second click while saving.	C7	NOT STARTED
B4	Show "Changes saved" only after the server confirms, then show the saved record from the server.	C7	NOT STARTED
B5	If saving fails, show "Unable to save. Your entries are still here." and keep every entry.	C7	NOT STARTED
B6	If only part saves, say which part saved and which did not.	C7	NOT STARTED
B7	Warn before leaving with unsaved changes: Keep editing or Discard changes.	C9	NOT STARTED
B8	If someone else changed the record first, do not overwrite it silently.	-	NOT STARTED
B9	The same save behavior is used on every edit screen in this work.	C7, S2	NOT STARTED



P. Caregiver profile

ID	Requirement	Match	Status	Evidence or what is left
P1	Header shows name, color, employment status, hire type, office, assigned clients, approved services, items needing attention and compliance hold. Counts come from real data and open the right tab.	C1	NOT STARTED
P2	Overview has three parts: Contact and access, Employment, Offices and travel. All visible at 1440 x 900 without scrolling.	C1	NOT STARTED
P3	Sign-in, employment status and primary office keep their existing separate steps, opened by one link each.	C1	NOT STARTED
P4	Several additional offices and several preferred counties, each with a search box. Counties are optional and never block an assignment.	C2	NOT STARTED
P5	Travel radius and Travel coverage. SoCal Care Services starts at 40 miles. These are preferences, not blocks.	C1, C2	NOT STARTED
P6	Office history opens on demand with effective dates. Nothing is lost from the current history.	C1	NOT STARTED
P7	Readiness has one table for requirements and one for services. Remove the copy on the Assignments tab.	C3	NOT STARTED
P8	Assignments shows clients, service, weekly schedule, next visit, office and total weekly hours across all services and offices.	C5	NOT STARTED
P9	Weekly availability, availability requests, skills, preferences and identification color are visible without opening panels.	C5	NOT STARTED
P10	Documents and Readiness use the same data and always show the same status. Uploads, versions and history are kept.	C6	NOT STARTED



D. Status and compliance rules

ID	Requirement	Match	Status	Evidence or what is left
D1	One server-side result decides "Compliance hold". Every tab and the schedule read it. No more TB hold on one tab and no hold on another.	C1, C3	NOT STARTED
D2	CPR and TB only warn. They never block a shift, even when overdue.	C3	NOT STARTED
D3	Background check always blocks until authorized staff record it as passed or confirmed, with name and date. No role can override it, including the owner. Enforced on the server on every path.	C7	NOT STARTED
D4	A document or new date from a caregiver shows "Needs verification". The due date does not change until authorized staff verify it. Save who, when, old date and new date.	C3, C6	NOT STARTED
D5	Report where the CPR date 11/14/2027 came from. Do not change the record.	-	NOT STARTED
D6	Status words match the rules sheet: Current, Due soon, Not uploaded, Needs verification, Overdue, Not cleared, Not approved.	C7	NOT STARTED



E. Service check and override

ID	Requirement	Match	Status	Evidence or what is left
E1	List current and future shifts where the caregiver is not approved for the service. Do not cancel or change them.	-	NOT STARTED
E2	The server blocks assigning a caregiver to a service they are not approved for, on every path: manual, pickup, replacement, recurring.	C4	NOT STARTED
E3	List every block in Ogevia today and who can override it now.	-	NOT STARTED
E4	Owner or manager can override any operational block except the background check. Reason required. For that one shift or item only.	C4	NOT STARTED
E5	Save who overrode, when, which block and the reason. The server checks the role.	C4	NOT STARTED
E6	An override never approves a service, adds authorized hours, makes a visit billable, changes punches or history, or opens another agency's data.	-	NOT STARTED



F. Setup: People

ID	Requirement	Match	Status	Evidence or what is left
F1	Report why the same user shows as Owner in the sidebar and Administrator in Accounts. Fix it before F2.	-	NOT STARTED
F2	Staff, Accounts, Staff Types and Roles & Permissions become one People page. Old links redirect.	S1	NOT STARTED
F3	Each person appears once, with one next step. Filters and counts work and respect the Office picker.	S1	NOT STARTED
F4	Clicking a name opens one panel: role, job title, offices, office access, sign-in and language.	S2	NOT STARTED
F5	All records, sign-ins and history are kept. Possible duplicates are listed for the owner. Nothing merges automatically.	S1	NOT STARTED
F6	Staff type becomes a job title. It is a label and gives no access.	S2	NOT STARTED
F7	Roles tab shows five roles. Before retiring Administrator, Staff or Read-only, list who has them and which permissions differ.	S3	NOT STARTED
F8	Family accounts move to the client's Family access.	-	NOT STARTED
F9	Import from a file, invite, resend link, turn sign-in on or off, and password or code reset still work.	S1, S2	NOT STARTED



G. Offices and access

ID	Requirement	Match	Status	Evidence or what is left
G1	Before and after list: who gains or loses access to which office. List clients and staff with no office.	-	NOT STARTED
G2	Owner and Manager see every office.	S3	NOT STARTED
G3	Scheduler sees assigned offices, or every office if an owner grants it to that person. Off by default. Removing it takes effect right away. Save who changed it and when.	S2, S3	NOT STARTED
G4	Coordinator sees assigned offices. Caregiver sees only their own shifts and records.	S3	NOT STARTED
G5	The server enforces office access on lists, search, reports, exports and direct links.	-	NOT STARTED
G6	The Office picker works on every page and lists only offices the person may see. A person in two offices counts once.	all	NOT STARTED
G7	Agency Settings and Offices become one page. Each office has its own address. Letters use the client's office.	S4	NOT STARTED



H. Services, Planned usage, Outage backup

ID	Requirement	Match	Status	Evidence or what is left
H1	Services shows one row per service: offices, approved caregivers, two caregivers at once, status.	S5	NOT STARTED
H2	Two-caregiver approvals keep their current rules and open from one button.	S5	NOT STARTED
H3	Planned usage lists clients with a target and shows one message for those without. Remove the empty chart.	S6	NOT STARTED
H4	Continuity becomes Outage backup. Old link redirects. Every current rule on that page is kept.	S7	NOT STARTED
H5	Only Owner and Manager can download the backup. Save who and when, and show it on the page.	S7	NOT STARTED
H6	If none was downloaded in 24 hours, show one line in Action Needed for owners and managers. No Dashboard banner.	-	NOT STARTED
H7	Report what client information the backup contains, whether the file is encrypted, and which offices it covers.	-	NOT STARTED
H8	Business Compliance page is unchanged and still opens from Setup.	S1	NOT STARTED



I. Protect what works

ID	Requirement	Match	Status	Evidence or what is left
I1	Billing, authorization and payroll calculations are unchanged. Hours stay separate by client, service and authorization.	-	NOT STARTED
I2	Original punches, Sandata workflows, audit history and management approvals are unchanged.	-	NOT STARTED
I3	Tenant isolation: another agency's people, offices, files and backup cannot be opened.	-	NOT STARTED
I4	Sign-in, invitations, password and code recovery, and the English/Spanish sign-in page still work.	-	NOT STARTED
I5	One caregiver works two offices and two services without a second profile, and payroll hours add up across both.	C5	NOT STARTED
I6	Existing tests, type check, lint and build pass.	-	NOT STARTED
I7	Pages stay usable with 300 or more caregivers. Lists do not load everything at once.	S1	NOT STARTED



The "Match" column uses the Ref codes in section 1, not requirement IDs.

Screen match

Ref	Desktop	Phone	Differences left
C1	NOT STARTED	NOT STARTED
C2	NOT STARTED	NOT STARTED
C3	NOT STARTED	NOT STARTED
C4	NOT STARTED	No picture
C5	NOT STARTED	NOT STARTED
C6	NOT STARTED	NOT STARTED
C8	NOT STARTED	No picture
C9	NOT STARTED	No picture
S1	NOT STARTED	NOT STARTED
S2	NOT STARTED	NOT STARTED
S3	NOT STARTED	NOT STARTED
S4	NOT STARTED	NOT STARTED
S5	NOT STARTED	NOT STARTED
S6	NOT STARTED	NOT STARTED
S7	NOT STARTED	NOT STARTED



6. Not in the mockup

List anything in the app today that the mockups do not show. Do not remove it.

Where it is today

What it does

Your suggestion







7. Finished means

All 71 requirements are PASS with evidence, and every screen matches. Anything else is not finished; say so plainly.

Hand over one TEST walkthrough the owner can follow, covering owner, manager, scheduler and caregiver sign-ins.

Do not deploy to production. Wait for the owner's written approval.
