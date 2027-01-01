# Audit 2027-01, item 4: visible fixes (web only)

Status: implemented and automated-tested. **Not deployed, not seen on TEST.** No server, database or infrastructure change.

| Finding | Change | Evidence |
|---|---|---|
| U1 settings pages hard to find | "All settings" link at the foot of the menu for office roles; Sign-in accounts listed on that page. Menu lines and tab order unchanged | `settings-hub-page.test.tsx` fails if a `/settings/` route is not listed; `sidebar-home.test.tsx` |
| S7 "EVV" and Sandata wording | Removed from interface text | `no-evv-wording.test.ts` |
| U9 early warning in phone time | Uses agency time, like the shift card | `visit-timing.test.ts` (also run under three time zones) |
| U9 no warning on the start screen | Same early warning above Start visit | `service-verification-page.test.tsx`; local copy at 390x844: Start stays above the bottom bar (ends 777 px, bar at 779) |

Not done:
- **Confirm visit button position on a phone:** not checked. The local run stopped before that screen (synthetic caregiver blocked by the background-check rule).
- **V13 (shift shown, but "not on your schedule"):** locally, starting 2 hours early is treated by the server as unscheduled and asks for a reason. Probably the same thing the audit saw; not confirmed on TEST. Server rule unchanged.
- The local test copy (`harness:setup`) stops at migration 0107, behind the application (audit R2).
