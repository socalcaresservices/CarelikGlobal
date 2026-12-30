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

## D. Visual and save-behaviour rows (Session 2)

To be added from Session 2: A3-A9, B1-B7, P1-P10, F3, F6, F7, F9, H1, H3, H4.
