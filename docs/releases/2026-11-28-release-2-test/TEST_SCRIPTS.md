# Release 2: TEST scripts (synthetic data only, TEST only)

Use these while you test. Each script has the steps for one sign-in role, what you should see, and one read-only command that prints the database evidence. Paste that output (and a screenshot only where a step says so) and I will mark the acceptance rows from it. Nothing here touches production.

**Before you start (once, in CloudShell):**
```bash
cd /tmp/ogevia && git pull --ff-only && git log -1 --oneline     # if /tmp/ogevia is gone: gh auth login --web, then clone and check out claude/amazing-clarke-8b309z
E="bash docs/releases/2026-11-20-test-plan/toolchain/TEST_ACCEPTANCE_EVIDENCE.sh"
$E state
```
`state` prints what is switched on. Expect every `0128` to `0132` line "present" once 0132 is applied (until then the 0132 line says MISSING; that is correct) and "readiness checks: OFF" until script 2. Hard-reload the app (Ctrl+Shift+R) before each script so you are not on the old page.

Role names: **Admin** = admin.ogevia@gmail.com (organization owner). **Manager**, **Scheduler** = your synthetic manager and scheduler users. **Caregiver** = TEST-CG-01 unless a step names another.

---

## Script 1: availability requests in Needs action (rows 43 to 48)
| # | Who | Do | You should see |
|---|---|---|---|
| 1 | Admin | Dashboard, Needs action | "Availability requests", **0 pending** |
| 2 | Caregiver | My availability, request a change (any hours different from the approved ones), send | "Request sent" |
| 3 | Admin | Refresh the Dashboard | **1 pending**, link "Review requests"; Notifications has **one** new "Availability request to review" |
| 4 | Admin | Open that notification | the Availability requests page with that exact request highlighted |
| 5 | Admin | Mark it read, mark all read, archive it | the Dashboard still says **1 pending** every time |
| 6 | Admin | Approve it | the Dashboard count drops to 0 |
| 7 | Caregiver | Send two more requests. Admin declines one (a note is required); the Caregiver withdraws the other | the count drops by one each time |
| 8 | Manager, Scheduler | Dashboard and Notifications | no Availability requests row, no notification |

Evidence after step 3, after step 5, and at the end: `$E availability`
Expect after 3: `pending requests | 1`, one `notifications per reviewer` row for the Admin's role with `unread 1`, and **no** `duplicate notifications` row. After 5: still `pending requests | 1`, the Admin's row shows read or archived. At the end: `pending requests | 0` and each request's status approved, declined or withdrawn.

## Script 2: turn on readiness checks (row 49)
**Prerequisite (Admin):** Care Team, TEST-CG-01, Readiness: **CPR current and verified, TB current and verified**, no other item missing. If anything is missing, stop: activating now would block that caregiver.
| # | Who | Do | You should see |
|---|---|---|---|
| 1 | Admin | Care Team, Readiness, read the report of affected future shifts | the list of shifts that would be affected |
| 2 | Admin | **Activate readiness checks**, type a reason, confirm | "Active"; Add shift no longer says "Not blocking yet" |

Evidence: `$E readiness` (expect your reason and `ACTIVE since ...`) and `$E state` (expect `readiness checks | ACTIVE since ...`). Screenshot: the Readiness card showing Active.

## Script 3: scheduling enforcement and the one-shift override (rows 50 to 58)
Set up once: TEST-CG-01 has approved weekly availability that **includes Monday 1:00 to 3:00 PM and excludes 9:00 to 11:00 PM**. Use a client with enough authorized hours.
| # | Who | Do | You should see |
|---|---|---|---|
| 1 | Admin | Schedule, Add shift: that client and service, **TEST-CG-01**, a Monday, **9:00 PM to 11:00 PM** | "Blocked: Outside approved hours."; Schedule shift is off |
| 2 | Admin | **Save as an open shift (no caregiver) instead** | saved unassigned, under Unfilled |
| 3 | Admin | Choose a caregiver on that shift: TEST-CG-01 | blocked, same reason, Assign off |
| 4 | Manager, Scheduler | repeat step 3 | blocked and **no override button** |
| 5 | Admin | Override availability, type a reason, then Assign | covered; the shift shows "Assigned with Admin override (availability was No Match): <reason>" |
| 6 | Admin | another 9 to 11 PM shift on another day | blocked again |
| 7 | Admin | Change time of an assigned shift into 9 to 11 PM | the same blocked message; the shift keeps its time |
| 8 | Admin | a shift **1:00 PM to 3:00 PM** for TEST-CG-01 | assigned normally, no override |
| 9 | Admin | an overlapping shift; a shift for a client with too few authorized hours; (with an expired CPR on another synthetic caregiver) | each refused with its own words, override or not |
| 10 | Admin | Add shift **4:50 AM to 3:00 AM** | "22 hr 10 min long and ends the next day": tick the box to continue, or fix the time |

Evidence after step 5 and at the end: `$E override`
Expect one override row for TEST-CG-01 with your reason, `authorized_by_role` = organization_owner, the hours of that one shift, `used_count 1`, and an audit row. After step 6 there is **no** second override row.

## Script 4: repeating shifts (rows 59 and 60)
| # | Who | Do | You should see |
|---|---|---|---|
| 1 | Admin | Schedule, repeating shifts: weekly for TEST-CG-01, **9:00 PM to 11:00 PM**, several weeks | the dates that fit are saved; "N repeating dates need a decision"; nothing is assigned for them yet |
| 2 | Manager | decide: one date **Leave open**, one date **Skip** | the list can be decided; **Override is not offered** to a Manager |
| 3 | Admin | decide a third date: **Override** with a reason | that one date is assigned and shows the reason |
| 4 | Admin | the list | empty |

Evidence: `$E series`. Expect one row per date with `decision` unassigned, skip, override, the override row having your reason and the Admin's role, and no `NOT DECIDED YET` left.

## Script 5: sign-in and contact corrections (rows 29 to 38, and the Manage sign-in repair)
| # | Who | Do | You should see |
|---|---|---|---|
| 1 | Admin | Care Team, the caregiver that said "no sign-in to change", Manage sign-in, Change sign-in email, use `gegemails@yahoo.com`, send | "waiting for the caregiver to confirm"; the caregiver still signs in with the old email |
| 2 | Admin | Cancel that request | the waiting message goes |
| 3 | Admin | the "wrong email" pending caregiver: Change invitation email to an address you can read | "New invitation sent. The old invitation no longer works."; the new email arrives; the old temporary password is refused |
| 4 | Admin | Cancel invitation, then invite again | the record, assignments and history are unchanged |
| 5 | Admin | the active caregiver: Contact email, Edit, Save, hard-reload; then Clear; then add one again | the saved value stays after reload (also when signed in as Manager); cleared shows "Not recorded" |
| 6 | Admin | Manage, Send verification to a new address (`footietree@gmail.com` or `gegemails@yahoo.com`) | "Waiting for the caregiver to confirm" |
| 7 | Caregiver | open the emailed link on a phone, signed out; sign in with the CURRENT email; Confirm new email | confirmed; the caregiver signs in with the NEW email and the same password; shifts and history are still there; the old email no longer signs in |
| 8 | Caregiver | open the same link again | "not valid for the account you are signed in with, or it has expired or was already used" |
| 9 | Admin | Remove app access (reason) on a synthetic caregiver | that caregiver cannot sign in; record, shifts and documents stay |

Evidence after steps 1, 3, 6, 7 and 9: `$E signin`
Expect: after 1 and 6 a `sign-in email change` row `WAITING for the caregiver`; after 7 `CONFIRMED` with a time; after 3 the invitation row shows the new masked address and a higher `send_count`; the `contact email on file` rows match what you set.

## Script 6: shift alerts and the mailbox (the 4:46 AM question)
| # | Who | Do | You should see |
|---|---|---|---|
| 1 | Admin | create an open shift starting within 24 hours | within about 5 minutes the caregiver's notification and an email |
| 2 | you | search `gegemails@yahoo.com` (all folders, including Spam) and `footietree@gmail.com` for the **subject** "Open shift in <city> ..." | tell me per message: inbox, spam, or not found; sender should be Ogevia <scheduling@ogevia.com> |

Evidence: `$E alerts` (each alert with `email_status sent` and `provider_accepted true` means the app and the provider did their part; only the mailbox can show receipt).

## Script 7: NFC sticker on a real phone (R52)
Follow `NFC_DEVICE_RUN.md` (a real tap is the only NFC pass; opening the link or the QR is a separate test). After each visit: `$E nfc`
Expect a `tap` row per tap (source label, intent arrival or departure, outcome saved), the visit with `status` and `signed`, and for the unsigned-checkout step an open `visit exception` or the visit listed under Checked out without signature in the app.

## Script 8: Dashboard and Reports (R51, and 0132 once it is applied)
Browser only, after the web build is published. Hard-reload first.
| # | Who | Do | You should see |
|---|---|---|---|
| 1 | Admin, Manager | Dashboard, Needs action | each chip shows a number; click a chip: the headline follows it; View all opens that group |
| 2 | Admin, Manager | Dashboard, Location | "All locations", each office, "No office"; choosing one changes the hours figures and a note says what it covers (needs 0132 applied; before that the figures show "unavailable", never zero) |
| 3 | Admin, Manager | Reports | five tabs, one section at a time; Hours: Chart and Table; Location filter |
| 4 | Admin | click a total (Authorized) | the rows behind it open and add up to it |
| 5 | Admin | Settings, Appearance, Colors: change, open Reports | the chart colours follow without a reload |
| 6 | Admin | the 22-hour shift check from script 3 step 10 | the confirmation box |

Reconciliation any time: `bash docs/releases/2026-11-20-test-plan/toolchain/TEST_ACCEPTANCE_EVIDENCE.sh all` and the earlier `CHECK_DASHBOARD_RECONCILIATION.sql`.

---

## Script 9: the server-side shift-length limit (0133), acceptance test
Run after RUNBOOK 2j. Hard-reload the app first (Ctrl+Shift+R). Pass means **all six** checks pass.

| # | Who | Do | You must see |
|---|---|---|---|
| 1 | CloudShell | `bash docs/releases/2026-11-20-test-plan/toolchain/TEST_SHIFT_LENGTH_PROBE.sh` | **`PASS: the database refused a 22-hour shift written directly. Nothing was kept.`** (this is the proof that no screen or route is needed to enforce it) |
| 2 | Admin | Schedule, Add shift: any client and service, **8:00 AM to 8:00 PM** (exactly 12 hours) | no warning; the shift saves |
| 3 | Admin | Add shift **8:00 AM to 8:01 PM** | the amber box "12 hr 1 min long"; Schedule shift stays off until you tick it |
| 4 | Admin | Add shift **4:50 AM to 3:00 AM**, tick the box, Schedule shift | saves as 22 hr 10 min; Admin sees the shift in the list |
| 5 | Admin | Change time on a 2-hour shift to **6:00 AM to 7:00 PM**; then to 6:00 AM to 7:00 PM again after ticking the box; then back to 9:00 to 11:00 | unticked: not saved; ticked: saves; the normal time saves with no box |
| 6 | CloudShell | `bash docs/releases/2026-11-20-test-plan/toolchain/TEST_ACCEPTANCE_EVIDENCE.sh shiftlength` | `guards installed (expect 2) | 2`; a `confirmed long shift (audit)` row for step 4 (22 h 10 min = 1330 minutes, role organization_owner) and one for the 13-hour change in step 5 (780 minutes); **no** audit row for step 2 or the 9 to 11 change; every `shift over 12 hours` row older than today shows `confirmed_in_audit f` (they pre-date the limit and were not touched) |

**Also for the record (not part of pass/fail):** a repeating shift 4:50 AM to 3:00 AM (Script 4's form) asks for the same box and, once confirmed, writes a `shift_series.long_confirmed` audit row. If any check fails, paste the output of check 1 and check 6; do not retry the shift more than once.
