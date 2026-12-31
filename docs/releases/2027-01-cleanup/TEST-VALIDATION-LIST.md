# TEST validation list

On https://demo.ogevia.com, with **test records only**. Mark each line Yes or No. A "No" needs only the line number and what you saw.

No database change or new switch is needed: 0170-0177 and the switches are already on TEST. The one thing not on is **office limits**, which you turn on in part C and can turn off again.

**Before you start:** two offices; test caregivers A (CPR or TB not verified), B (background not approved) and C (fully cleared); a test client with a small authorization; a test Manager and a test Scheduler sign-in.

## A. Shifts and blocks (sign in as Owner)

| # | Rows | Do this | It passes when | Yes/No |
|---|---|---|---|---|
| 1 | D1 | Open caregiver A. Look at each tab, then Caregiver holds, then try to schedule A | All show the same hold | |
| 2 | D2 | Schedule: give A a new shift | Refused, and says why | |
| 3 | E4, E5 | Override that block with a reason, then give A a second shift | First shift saves; the second is refused again | |
| 4 | D3, D8 | Schedule B | Refused; "Cannot be overridden" | |
| 5 | E2 | Give C a shift for a service C is not approved for | Refused | |
| 6 | E7 | Give C a shift past the client's authorized hours | Refused, "Not billable", no override | |
| 7 | D4 | On A's Readiness, extend the CPR or TB date with a reason, then schedule A | Date moves and shows in history; the shift is still refused | |
| 8 | D10 | On A's Readiness, press Mark received, then open Action needed | Shows who and when; A is still blocked; the item stays in Action needed | |
| 9 | E1 | Open Action needed or the caregiver's shifts for someone not approved for a service | Their existing shifts are listed and unchanged | |
| 10 | D3, E4 | Sign in as Manager; repeat line 2 | No override is offered | |

## B. Other checks

| # | Rows | Do this | It passes when | Yes/No |
|---|---|---|---|---|
| 11 | H2 | Open a test client; approve two caregivers at once | One button opens it; approval works as before | |
| 12 | H5, H6 | Before downloading, open Action needed. Then Setup, Outage backup, Download backup | One line says no recent backup; it goes after the download, and the page shows who and when | |
| 13 | H8 | Setup, Business Compliance | Opens and looks as before | |
| 14 | F5 | People, Possible duplicates (if shown) | Records are listed; nothing merged by itself | |
| 15 | I5 | Give C shifts in two offices and two services; open Reports hours | One profile; the hours add up | |
| 16 | G12 | With All offices chosen, compare a report total with the two office totals | Each client and hour counted once | |
| 17 | G4 | Sign in as a test caregiver | Only their own assignments | |
| 18 | I4 | Sign out; use "forgot password" for a test sign-in; open the sign-in page in Spanish | The code arrives and sign-in works | |

## C. Office access (turn limits on, check, turn off)

People, Office access limits, Turn limits on. Give the test Manager and Scheduler one office only.

| # | Rows | Do this | It passes when | Yes/No |
|---|---|---|---|---|
| 19 | G2, G6 | Sign in as the Manager; open Clients, Caregivers, Schedule, Reports | Only that office's records; no other office offered | |
| 20 | G3 | As the Manager, try to add an office to yourself | Not possible | |
| 21 | G9 | As the Scheduler, open a client and a caregiver | Can view, cannot edit; scheduling still works | |
| 22 | G8 | As Owner, give a caregiver a second office, without granting the Manager that office | The Manager still cannot see that office's records | |
| 23 | G13 | As Owner, open the person's Office history, See all | Each change shows who, whose, which office, when | |
| 24 | all | Turn limits off | Everything is visible again | |

## Not checked from a screen

| Row | What is needed |
|---|---|
| G1 | The before-and-after gain/loss query (`step1/G1-gain-loss.sql`), run before turning limits on |
| I1, I2, I8 | Counts and samples immediately before and after a Production release (its own approval) |

## D. Screens and saving


### Whole app

| # | Rows | Open | Do this | It passes when | Yes/No |
|---|---|---|---|---|---|
| 25 | A3 | Any page | Look at the side menu | Agency name, eight menu lines, then Profile, Appearance, Sign out and a collapse button | |
| 26 | A4 | Any page | Look at the top bar | Office picker, Search, Notifications; Help only where a page has help text | |
| 27 | A5 | Any page | Narrow the window slowly, or use a phone | Side menu or a Menu button, never both; no sideways scrolling | |
| 28 | A6 | A caregiver, People, Planned usage | Scan the page | No "Saved" badges and no Edit on every row (Agency and offices, and Services, keep one Edit per row, as drawn) | |
| 29 | A7 | A caregiver, Readiness; Setup, Services | Look at colored squares and chips | Every color has a word beside it | |
| 30 | A8 | Reports, Hours; Planned usage | Read the headings | "Authorized" and "authorization", never "authorised" | |
| 31 | A9 | Appearance | Switch each choice, then back | Stays readable each time; the choice is kept after reload | |

### Saving (a test caregiver)

| # | Rows | Open | Do this | It passes when | Yes/No |
|---|---|---|---|---|---|
| 32 | B1 | Caregivers, a caregiver, Overview | Click "Edit profile" | The columns become one form with one "Save changes" | |
| 33 | B2 | Same form | Change nothing, then change Travel radius | "Save changes" is off at first; "Unsaved changes" appears after the change | |
| 34 | B3 | Same form | Click "Save changes" | Button reads "Saving..." and cannot be clicked twice | |
| 35 | B4 | Same form | Wait, then reload | "Changes saved", and the new value is still there | |
| 36 | B5 | Any edit form | Go offline, change a field, save | "Unable to save. Your entries are still here." and the entry is kept | |
| 37 | B6 | Edit profile | Change two fields where one cannot save (hard to force by hand; skip if you cannot) | The message names which part saved and which did not | |
| 38 | B7 | Edit profile with a change made | Click another menu line | "Leave without saving?"; "Keep editing" keeps the entry | |

### Caregiver profile

| # | Rows | Open | Do this | It passes when | Yes/No |
|---|---|---|---|---|---|
| 39 | P1 | A caregiver | Click each of the four header figures | Assigned clients opens Assignments & availability; the other three open Readiness | |
| 40 | P2 | Overview on a desktop | Do not scroll | "Contact and access", "Employment", "Offices and travel" all visible | |
| 41 | P3 | Overview | Find "Manage sign-in", "Change status", "Change office" | One link each; each opens its own step | |
| 42 | P4 | Edit profile | Type in "Search offices to add" and "Search counties to add" | Several can be added; each has its own search box | |
| 43 | P5 | Overview | Read Travel radius and Travel coverage | 40 miles, "Agency starting value", unless changed | |
| 44 | P6 | Overview | Click "Office history (n)" | A dated list opens; closed until clicked | |
| 45 | P7 | Readiness, then Assignments & availability | Compare | Readiness has requirement and service tables; Assignments does not repeat them | |
| 46 | P8 | Assignments & availability (caregiver with clients) | Read the table | Client, Service, Weekly schedule, Next visit and the week's scheduled hours; Office only with several offices | |
| 47 | P9 | Assignments & availability | Scroll | Weekly availability, requests, skills, preferences and color visible without opening anything | |
| 48 | P10 | Readiness, then Documents | Compare CPR and TB | The same status word on both | |

### People and setup

| # | Rows | Open | Do this | It passes when | Yes/No |
|---|---|---|---|---|---|
| 49 | F3 | Setup, People | Read the "All" count; change the Office picker | Each person once (press "Show more" past 100); picking an office shortens the list and counts | |
| 50 | F6 | People, click a staff name | Read "Job title" | A label only; changing it changes no access | |
| 51 | F7 | People, Roles | Count the roles | Six roles, including Administrator | |
| 52 | F9 | People | "Import from a file"; turn a test sign-in off and on; send an invite; reset a password or code | Each works (reset was not checked locally) | |
| 53 | H1 | Setup, Services | Read the table | One row per service: Offered at, Approved caregivers, Two caregivers at once, Status | |
| 54 | H3 | Planned usage | Read the page | Clients with a target listed; one message counts those without; no empty chart | |
| 55 | H4 | Add /continuity after the site address | Press Enter | Lands on Outage backup | |
| 56 | G7 | Reports, Service Verification reports | Narrow to one client or one office, then Print preview | That office's name and address; across offices, the agency address | |
| 57 | F4 | People, click a Manager or Administrator | Read the panel | "Approve background checks" and "Extend CPR/TB dates" show Allowed or Not allowed | |

H8 is line 13. Screen labels are as on `4aec2d41`; part D was run locally by Session 2 on synthetic data, not on TEST. About 35 minutes.

## E. Verify Visit, EOR and latest fixes (after `0178` and `0179` are on TEST)

Also needed: a test EOR caregiver on Flexible scheduling with no shift, and a test Direct Hire caregiver.

| # | Rows | Do this | It passes when | Yes/No |
|---|---|---|---|---|
| 58 | Verify Visit | As a test caregiver, open Verify Visit and choose the client; start, then end | Authorized, Used and Available show before and after; after ending, Used goes up by the visit and the three add up | |
| 59 | Verify Visit | Give a test caregiver 8 worked hours today (test records), then try to start another visit | Refused with "Call the office"; no 8 or 40 hour limit is named | |
| 60 | Verify Visit | End a visit that runs past 8 hours | The real end time is kept; the office sees "Over limit" | |
| 61 | EOR | As the EOR Flexible caregiver with no shift, start and end a visit | No reason is asked and no routine review | |
| 62 | EOR | As the Direct Hire caregiver with no shift, start a visit | A reason is still asked and the office reviews it | |
| 63 | B8 | Open one caregiver's hire type in two tabs; save in the first, then in the second | The second says someone else changed the record; nothing is overwritten | |
| 64 | D6 | Open Readiness for a record with an expired CPR or TB | It reads "Overdue" | |
| 65 | G11 | With All offices chosen, open a recurring series and an entered outage record | Each shows its office | |

