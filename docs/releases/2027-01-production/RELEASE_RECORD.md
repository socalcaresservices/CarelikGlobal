# January release: Production release record

**Status: RELEASED to Production on 01/01/2027 UTC (evening of 12/31/2026 Pacific) and ACCEPTED by the Owner in the app.**

Run by the Owner in AWS CloudShell from `489c3a1f2f7734ea4e5ddb31959b3902d04adbe3` (main, after PR 193 and PR 196), following `PRODUCTION_PLAN.md`. Session 2 gave the steps and read the output the Owner pasted; Session 2 has no Production access and ran nothing there.

## Owner decisions (typed by the Owner in Session 2)

- "ask the lead to merge the release branch to main" (the Owner then merged PR 193 and PR 196 themselves on GitHub).
- "yes, take over as my single session" (all instructions and Production steps come from Session 2).
- "go", in answer to: "Do you give the GO to release the January release to Production as listed above?" The list: 18 migrations after a snapshot; two tables change owner inside 0171; the API code accepted on TEST plus 20 routes turning on the five features together, office limits off; the website from `489c3a1f`.

## What ran, in order (evidence: CloudShell output pasted by the Owner)

| Step | Result |
|---|---|
| setup | `PINS OK`, `JANUARY-SETUP-DONE` (pin `PROPOSED_INTEGRATED_PINS_3795489c.json`) |
| audit (read-only) | Admin-owned: 11 functions, 5 tables. Of the tables, only `client_qr_cards` and `missing_visit_reason_labels` are changed by this release. |
| preflight (read-only) | Ledger `168/0169`, 0 January migrations. Two tables not owned by `ogevia_owner`, both "hand-over will proceed" (`ogevia_admin` acts as `ogevia_owner`). Two functions to hand over (`set_caregiver_zip`, `set_client_service_zip`). |
| g10 (read-only) | 0 clients without exactly one office; 0 caregivers without a primary office. |
| counts before | See table below. |
| snapshot | `ogevia-prd-january-202701010429`, available, encrypted, manual. |
| hash | TEST Handler code `595ab2c84f64aa25c2249a139afd88856b0f5d69a3aed5139f652c26452cfc17`. |
| migrations | 0170-0185, 0187, 0188 applied and verified. Final verify: ledger `186/0188`, prerequisites missing none, lower migrations missing none, `VERIFIED 0188`, `JANUARY-MIGRATIONS-DONE`. Three runs stopped on a mistyped confirmation word (at 0173, 0181, 0182); each refusal changed nothing and the run was resumed with `FROM=`. |
| counts after | Identical except audit events (715 to 725). |
| routes | 415 live before the code step. |
| code | Change set added exactly the 20 reviewed routes and updated only the Handler code; deployed Handler matches the TEST-accepted code; 435 routes; 401 without a token on the new routes. |
| web | Built from `489c3a1f`; bundle carries the production sign-in pool and nothing of TEST; `PRODUCTION WEB PUBLISHED`. |
| verify | 401 on the listed routes, 404 on `POST /v1/shift-swaps` (held), 435 routes. |

### Record counts (I1/I2)

| Record | Before | After |
|---|---|---|
| clients | 12 | 12 |
| caregiver records | 18 | 18 |
| shifts | 15 | 15 |
| visits | 7 | 7 |
| punches | 3 | 3 |
| visit confirmations | 5 | 5 |
| authorizations | 13 | 13 |
| billing approvals | 1 | 1 |
| office assignments | 28 | 28 |
| audit events (may only grow) | 715 | 725 |
| authorized minutes | 29100 | 29100 |
| worked minutes | 2112 | 2112 |

## State after the release

- Production database ledger: 186 rows, last 0188. 0186 (shift swap) not applied; its route answers 404.
- `ogevia.client_qr_cards` and `ogevia.missing_visit_reason_labels` are now owned by `ogevia_owner`; `ogevia_admin` keeps every right on them (done inside 0171's transaction).
- Office limits: OFF. They are turned on only by the Owner, in the app, after reading the G1 list (`bash $P g1`).
- Rollback material: snapshot above; the code and web rollback files are in the CloudShell session's `/tmp/prdwork/january`, which a CloudShell restart clears. The web backup folder name was printed by the `web` step and is not recorded here (NOT CAPTURED).

## Owner acceptance

Owner, typed in Session 2 after checking app.ogevia.com: "i see it, all 4passed". The four checks: sign-in works; Caregivers, Clients and the Schedule open and show what they showed before; Office access (People, office staff tab, card under the table) shows limits Off; the shift swap action does not appear.

## Not verified here

- Old API code with the new database between the migration and code steps was inferred safe, not proven; no problem was reported during the window.

## Follow-ups found during the release (all four DONE afterwards, at the Owner's request "fix the four follow-ups from the release"; tooling only, nothing run on Production)

1. The migrations step prints the "Type exactly ..." prompt before the snapshot and access-window lines, which invites typing slips. Cause: the wrapper pipes the tool through `tee`.
2. `PRD_JANUARY_PREFLIGHT.sql` still labels the two handed-over tables "(expect no rows)".
3. The website tool's prompt says "every switch stays OFF", which was not true for this release.
4. The Owner asked whether the typed confirmations can be automated. Declined for this release (it is a safeguard); a single confirmation per reviewed batch can be proposed separately.

What was done for each: (1) the migration tool sends its prompt down the same stream as its other lines when it is piped, so the prompt appears last; (2) the label now reads "expect only the two the tool hands over"; (3) the website prompt now says the step turns no route on or off; (4) opt-in `BATCH=1` on the wrapper's `migrations` step: the Owner types one word naming the range, and the tool accepts it for APPLY only, for migrations inside that range. Each migration still runs in its own transaction, is verified, and the run stops at the first failure. Without `BATCH=1` nothing changes.
