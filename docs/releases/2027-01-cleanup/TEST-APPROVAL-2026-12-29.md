# TEST release approval

**Source:** relayed by session_01FCn44NfFsnLfLX4KUJS9DK, which reports the Owner replied "Approve TEST release" on 2026-12-29. The lead has not heard it from the Owner directly; confirm before the operator runs it.

| Item | Value |
|---|---|
| Scope | TEST only. No Production |
| Commit | `de47e966` |
| Pin | `PROPOSED_INTEGRATED_PINS_ecf7c4f7.json` (checked: PINS OK at `de47e966`; CI green) |
| Steps | 1 to 4 of `TEST-RELEASE.md`: januaryCode, migrations 0170-0177, `shiftExceptions` ON; other January switches OFF |
| Operator and time window | Not yet named |
| Not covered | Any later commit |

Status: approved. **Confirmed by the Owner directly to the lead on 2026-12-29** ("test, approve test release"), for `de47e966`.


## Result (relayed by session_01FCn44NfFsnLfLX4KUJS9DK; output not seen by the lead)
- `de47e966` deployed (januaryCode). Migrations 0170-0177 applied, each VERIFIED (ledger 176 rows, last 0177). Snapshot `ogevia-test-pre-0145-202612291651`. `shiftExceptions` ON (421 routes). Other January switches OFF.
- Step 2 post-deploy check OK, and the final check after step 4: `POST-DEPLOY CHECK OK (release de47e966, serviceDelivery on)`, run by the Owner. 12-point checklist: only the items below.
- Before step 3: D9 listed 9 rows (test accounts only, one existing shift); E1 0 and 0.
- Production untouched and not approved. Commits after `de47e966` are not on TEST.

## Owner acceptance on TEST ("all passed", relayed 2026-12-29)
| Check | Covers part of |
|---|---|
| CPR/TB-unverified caregiver blocked; Owner asked for a reason | D2, E5 |
| Override and assign saves one shift; the next is blocked | E3, E5 |
| Background not passed is refused with no override | D3 |
| Edit profile warns on leaving and shows "Changes saved" | B4, B7 (that screen only) |
| Schedule, Caregivers, Clients, People load on computer and phone | no single row |

No screenshot comparison was done. No row is accepted as a whole.
