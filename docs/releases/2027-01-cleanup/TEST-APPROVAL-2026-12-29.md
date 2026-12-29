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

## Run progress (relayed by the same session; not seen by the lead)
- The Owner is running it. Step 2 (januaryCode, `de47e966`) deployed; post-deploy check OK with the ledger at 0169.
- Preflight: D9 9 rows (test accounts only, one existing shift); E1 0 and 0.
- Step 3 (snapshot, 0170-0177) and step 4: given to the Owner, **not confirmed**.
