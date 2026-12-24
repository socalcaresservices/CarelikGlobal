# Consolidated TEST acceptance checklist (one deployment, one pass)

Status: PREPARED. Nothing deployed. Previously recorded Owner passes are preserved and not retested: Concurrent Care configuration, Scheduled vs Delivered report, Service Delivery and Planned Usage navigation under Reports, Planned Usage target-saving action displayed, existing production functionality.
Result words: PASS Owner accepted / PASS automated / FAIL / BLOCKED / N/A / Pending Owner acceptance. Everything below starts as **Pending Owner acceptance** (automated results noted).

Setup (TEST only): `SERVICE_DELIVERY_ACCESS=all` on TEST so the manager and caregiver functions can be exercised; run `08_seed_service_delivery_synthetic.sql` (synthetic clients "SD Synthetic A-D"); `09_remove_...` undoes it. No production change.

| # | Area | Steps (TEST) | Expected | Automated |
|---|---|---|---|---|
| 1 | Concurrent Care approvals | Settings > Services > Concurrent care: add a standing approval for SD Synthetic A (reason not preselected) | Saved with dates, max overlap, approver; seven reasons listed; Other/Emergency need an explanation | PASS automated |
| 2 | Overlap enforcement | Schedule SD Synthetic D (second caregiver, same time as A) before and after the approval | Refused before; allowed after; identical duplicate and same-caregiver double booking stay refused | PASS automated |
| 3 | Urgent overlap | Record an urgent overlap; sign in as another manager and decide it | Management notified at once; reminders/escalation after the threshold; requester cannot self-approve | PASS automated |
| 4 | Billing classes | Leave Pending; then decide Nonbillable on one, Payer-authorized (with evidence) on another | Pending/Nonbillable cannot be approved for billing; Payer-authorized needs billing.approve + evidence; authorization hours not consumed by nonbillable time; payroll hours unchanged | PASS automated |
| 5 | Action Needed | Open Action needed as an owner | "Concurrent care approvals" section with count and overdue; link opens the approvals | PASS automated |
| 6 | Planned Usage | Reports > Planned usage, SD Synthetic B | KPIs, chart, compact rows; Edit plan saves 80 h; refresh shows the saved target | PASS automated; refresh persistence Pending Owner acceptance |
| 7 | Service Delivery | Reports > Service delivery | KPIs with denominators, groups, filters; no horizontal scroll at phone width | PASS automated; phone check Pending Owner acceptance |
| 8 | Same-day time change | Caregiver starts SD Synthetic A early or late; open Service delivery > Time change | Reason saved; history shows who recorded; schedule and visit times unchanged | PASS automated |
| 9 | Caregiver pickup decisions | Caregiver phone: open the pickup list for SD Synthetic C | List loads (access mode `all`); accept/decline unchanged | Pending Owner acceptance |
| 10 | Unscheduled visit | Caregiver starts an unscheduled visit | Labeled provisional, reason required, authorization effect shown | Pending Owner acceptance |
| 11 | Access separation | `management` mode: manager sees office routes; caregiver routes closed | As described | PASS automated |
| 12 | Audit | Reporting > Audit, prefix `concurrent_care.` and `service_visit.` | Entries for steps 1-8 | PASS automated (entries counted); screen Pending Owner acceptance |
| 13 | Care not stopped (0162) | As a scheduler/manager, schedule a caregiver for a client with another caregiver already booked at that time (service without an approval) | Shift is saved; Action Needed shows "Approval needed"; nothing blocks the visit | Pending Owner acceptance (automated tests pass on scratch Postgres) |
| 14 | Caregiver reports care | Caregiver phone: My Schedule > "Record care I delivered"; pick SD Synthetic client, reason, Start report, then Finish report | Report is saved with the server time; "Waiting for the office"; no billing or authorization appears | Pending Owner acceptance |
| 15 | Review a care report | Owner/manager: Action Needed > Care exceptions to review > choose an outcome, add a note, Save review | Report shows as reviewed with your outcome; it is never billable; no authorization is created | Pending Owner acceptance |
| 16 | Authorization shortfall decision | Schedule a shift longer than the remaining authorized time; use the "Record decision" panel with a reason; save the shift | Shift is saved with no reservation; reserved hours do not exceed what is authorized; the decision shows who, when and why | Pending Owner acceptance |
| 17 | Caregiver overlap decision | Schedule a caregiver who has an overlapping shift; record a decision; save | Shift saved; decision recorded; revoking it is possible via the API | Pending Owner acceptance |
| 18 | Who can decide | Owner settings in Action Needed: tick a family for a role; sign in as that role | That role sees the panel for that family only; others do not | Pending Owner acceptance |
| 19 | Work-hour limits | Owner: set mode Block, 8 h/day, 40 h/week, with a reason; try to over-book a caregiver; then record a decision | Blocked without a decision; allowed with one; Warn mode only warns | Pending Owner acceptance |
| 20 | Worker requirements | Check "Worker requirements" list for a caregiver whose clearance is missing vs. one whose paperwork is missing | The two are labeled separately; legally required clearance is never overridable | Pending Owner acceptance (needs real rules entered by the Owner) |

## 80-hour example: reconciliation (VERIFIED identities, one UNKNOWN)
- Projected 6:08 = 8 min used + 6 h scheduled ahead. Projected 8% = 368 / 4,800 min of the 80 h planned target. Potential unused 73:52 = 80:00 - 6:08. All consistent.
- Remaining 55:57 comes from the authorization-level summary (`authorized = billable + rounding + pending + reserved + remaining`): 24:03 is already used or reserved from other service months/lines. Its source needs one read-only TEST query (reservations and pending hours for that lineage); UNKNOWN until run.
- "Billable 4 min" contradicts the approved single-4-minute-visit-unbillable rule unless it is an aggregate of several short visits (rounding applies to the total). No rule was changed; Owner to confirm which visit(s) produced it.
