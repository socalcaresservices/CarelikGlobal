# Second TEST release approval (relayed)

**Source:** relayed by session_01FCn44NfFsnLfLX4KUJS9DK, which reports the Owner replied "Approve TEST ef7a1ec9" at about 19:30 UTC on 2026-12-29. The lead has not heard it from the Owner directly.

| Item | Value |
|---|---|
| Scope | TEST only. No Production. Turning office limits on for an agency is not included |
| Commit | `ef7a1ec9b0792bc6e8ad7fc2d15c520e4aeeb2ca` |
| Steps | "Next TEST release" in `TEST-RELEASE.md`: januaryCode, then `cprTbReceived`, `officeAccess`, `officeProfile` |
| Migrations | None |
| Condition | All CI checks pass on the commit |
| Not covered | Any later commit, including the rebuilt S2 person panel |

Status: approved as relayed.

## Result (relayed by the same session; output not seen by the lead)
- The Owner ran it. TEST serves `ef7a1ec9`. Switches ON now include `shiftExceptions`, `cprTbReceived`, `officeAccess` and `officeProfile` (432 routes). No database change.
- Final check: `POST-DEPLOY CHECK OK (release ef7a1ec9, serviceDelivery on)`.
- Office limits are not turned on. Production untouched and not approved.
- **Resource headroom:** synth during the `officeAccess` deploy reported `Ogevia-prod-ServiceVerificationApi` at 460 resources; the CloudFormation limit is 500. Count resources before adding any route. No infrastructure change without the Owner's approval.

## Owner acceptance on TEST ("all passed", relayed 2026-12-29)
| Check | Covers part of |
|---|---|
| Schedule color views | master checklist section 5 (views; not configurable service colors) |
| Out-of-date caregiver office or county save refused | B8 |
| Travel radius saves and is kept after refresh | P5 |
| CPR/TB marked received still blocks | D10, D2 |
| Schedule, Caregivers, Clients, Offices load; nobody lost access | no single row |

No screenshot comparison was done. No row is accepted as a whole.
