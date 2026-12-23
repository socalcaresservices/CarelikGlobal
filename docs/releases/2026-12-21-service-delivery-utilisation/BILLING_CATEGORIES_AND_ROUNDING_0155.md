# Monthly Chain categories and duration-based rounding (migration 0155)

Status (2026-12-22): **implemented and tested locally. NOT applied to any database, NOT deployed, NOT merged. Payable rounding is NOT activated.**
Owner direction: "Ogevia must never confuse recorded service, management approval and actual billing eligibility."

## 1. The four facts that were being confused
| Fact | Where it lives | What it means | What it does NOT mean |
|---|---|---|---|
| **Recorded service** | `service_visits` (clock in/out, worked minutes) | What the caregiver did | Not billable |
| **Signature / confirmation** | `visit_confirmations`; visit status `signed` vs `administrator_review` | The client (or representative) confirmed, or did not | Not an approval |
| **Reviewer acceptance** | `visit_review_decisions` (`accept_capped_billable`, `accept_late_confirmation`) | A person decided the visit may be billed (billing **eligible**: state *Ready for billing review*) | Not an approval for billing |
| **Management approval** | `billing_approvals` (`approved_minutes`, rate, amount) | A person with `billing.approve` approved minutes for billing | Not submission, not payment |

`visit_billing_state()` is the single source for eligibility: a visit is eligible when it is signed **or** has an active accepting decision. The rounding rule is a **fifth, separate** line (`billing_rounding_adjustments`); it never edits a visit, a clock time or an approval.

## 2. The December visits (VERIFIED from your read-only trace, 2026-12-22)
| Visit | Date | Status | Worked | On-visit billable | Accepted late | Approved | $ |
|---|---|---|---|---|---|---|---|
| …RSP-201226-1003-FC | 20 Dec | in review | 4 | **0** | **4** | 4 | 2.13 |
| …RSP-201226-1207-DD | 20 Dec | in review | 1 | 1 | 0 | 1 | 0.53 |
| …RSP-211226-1154-79 | 21 Dec | in review | 1 | 1 | 0 | — | — |
| …RSP-221226-1159-1D | 22 Dec | in review | 1 | 1 | 0 | 1 | 0.53 |

* **Why the 4-minute visit shows billable (VERIFIED).** Its own billable minutes are 0 (no signature at the visit). A person recorded an active `accept_late_confirmation` decision for 4 minutes, which made it eligible; a person then approved 4 minutes (4 min x $32.00/hr = $2.13). Nothing is defective in the arithmetic. What was missing is a policy that says a 4-minute visit is not billable. The intended policy (nearest 15 minutes) does exactly that, but **no rounding policy exists on TEST** (rounding adjustment = 0), so nothing rounded it.
* **The two 1-minute approvals (VERIFIED 2026-12-23 from TEST trace section D, after 0155 was applied).** `…1207-DD` holds an active `accept_capped_billable` decision (2026-12-22 20:12 UTC) and `…1159-1D` another (20:10 UTC); `…1154-79` has no decision and no approval, so it is correctly still unbillable. The 4-minute visit holds an active `accept_late_confirmation` for 4 minutes (2026-12-20 18:13 UTC) and its approval followed 90 seconds later. All three approvals therefore rest on a person's recorded acceptance, as designed. Earlier text:  The approval function refuses a visit in review unless an accepting decision exists. These two have no late-confirmation decision, so each must hold an `accept_capped_billable` decision (was INFERRED, now confirmed). Under the Hours definitions an accepted visit that is still in review stays **Pending**, which is why Hours showed 3 pending while two of those minutes were already approved. The new Chain column shows that part separately ("accepted by a reviewer"); it is not moved into Billable.
* **No existing record is changed.** The approvals stay; they would be offset by a separate approved rounding line only after payer verification (section 5).

Decision query (read-only, prints visit numbers only; run in CloudShell as before, prints one row per visit/decision):
```
cloudshell/TEST_READONLY_BILLING_TRACE.sh <from> <to>     # sections A-C (already run)
```
and, for the decisions on the two 1-minute visits, the `TEST_READONLY_BILLING_TRACE.sql` section D added with this change.

## 3. Before and after (December, one authorization, 7 minutes worked)
| Figure | BEFORE (Chain) | BEFORE (Hours) | AFTER (Chain, Hours unchanged) |
|---|---|---|---|
| Billable (signed) | n/a | 0 (blank) | **0** |
| Accepted late | n/a | 4 (inside Billable) | **4** |
| Billable total (signed + accepted late) | **7** ("Billable incl. in review") | 4 | **4**, equal to Hours |
| Pending review | hidden inside Billable | 3 (Pending) | **3**, never in Billable |
| of which accepted by a reviewer (eligible, not yet counted as Billable) | not shown | not shown | **2** (VERIFIED: the two capped-billable decisions) |
| Approved by a person | 6 | 6 | 6 (4 + 1 + 1; unchanged) |
| Combined "visit minutes" (kept only in exports, relabelled) | 7 | n/a | 7 = 0 + 4 + 3 (reconciles) |
| Rounding adjustment | 0 | 0 | 0 (no policy active) |
| Authorized = Billable + Rounding + Pending + Reserved + Left | 600 = 4 + 0 + 3 + 0 + 593 | same | same (equation unchanged) |

Same fix elsewhere: the Calendar summary "All services" total used the combined figure (7 per row) while its rows showed Billable (4); it now sums Billable. The monthly calendar, reconciliation and chain CSVs no longer contain a column called plain "Billable (min)" for the combined figure; they say "Visit minutes: signed + accepted late + pending review (min)" and "Billable: signed + accepted late (min)".

## 4. What 0155 changes (and does not)
* `get_monthly_chain_report`: new columns appended (`signed_minutes`, `late_accepted_minutes`, `pending_review_minutes`, `pending_reviewer_accepted_minutes`, `categories_ok`). The check `categories_ok` is true only when signed + accepted late = Hours Billable and the reviewer-accepted part never exceeds Pending review. Nothing removed, nothing recalculated, no table touched.
* `approve_billing_rounding_adjustment`: the reason is mandatory (3+ characters). The adjustment already records approver (`approved_by`), original minutes (`base_minutes`), approved minutes (`proposed_minutes`), reason (`notes`, now required), time (`approved_at`), policy version and an audit event.
* Rollback: `pending/rollback/0155_chain_categories_and_rounding_reason.down.sql` (logic only, no data). Tested.
* Web: Chain columns, Billing review rounding (reason field per adjustment, one shared reason with "Approve all N", each recorded separately), Calendar total, CSV headers.

## 5. Rounding: intended policy, and what is NOT turned on
Intended policy (owner direction): never change clock-in/out; actual duration per visit; multiples of 15 need no adjustment; otherwise propose the **nearest** 15; a manager approves with a reason; **4 minutes rounds to 0, not 15**.
VERIFIED by tests: 4 -> 0, 1 -> 0, 8 -> 15, 22 -> 15, 23 -> 30, 280 (4 h 40) -> 285 (4 h 45); an exact 15 is refused as "no adjustment"; reason mandatory; unsigned or unaccepted visits cannot be rounded; rounding up never passes the authorization; clock times and worked minutes are byte-identical after approval; a voided adjustment keeps its approver, reason and void reason.
**Payer requirement: UNKNOWN.** I have not confirmed what your payer allows, and Ogevia will not infer it. A policy takes effect only when the Administrator records the **payer rule reference and its date** (the server refuses otherwise). To switch it on in TEST you need: (1) the payer's written billing-unit rule, (2) whether it rounds per visit or per day, (3) its effective date. Until then no policy exists and nothing is proposed, which is the correct default.
Per-visit vs daily-total: the existing policy supports both; the owner wording ("total service duration ... per visit") is configured as **per visit**.
Not built: an explicit "decline" record for a proposal. A proposal that is not approved stays proposed; an approved one can be voided with a reason (kept forever). Say if you want a decline record.

## 6. Tests
`infra/aws/db/test/chain-categories-0155.db.test.ts` (16): December shape, acceptance vs approval vs signature, categories never fold Pending into Billable, equation holds, nearest-15 rounding cases, reason, unsigned refused, permissions, voids, authorization limit, no policy, rollback. `apps/sv-api/test/chain-csv-categories.test.ts`, web `monthly-chain-categories`, `rounding` (reason, approve-all), `calendar-summary-totals`.

## 7. TEST apply and acceptance (OWNER-RUN; I cannot reach AWS)
1. Approve applying 0155 to TEST only (not applied; separate approval).
2. After applying: open Reports > Monthly reconciliation for December; expect Billable (signed) 0, Accepted late 4, Pending review 3, Checks "Adds up".
3. Only after the payer rule is confirmed: Settings > Billing rounding > Nearest, 15 min, per visit, with the rule reference and date; then Billing review > Rounding shows the 4-minute visit proposed at 0 and the 1-minute visits at 0. Approve with a reason. Do **not** do step 3 on production data without the payer confirmation.
