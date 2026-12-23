# AWS TEST: web and API deployed from 848c4798 (2026-12-23, owner-run in CloudShell)

Release commit `848c479810ef4d19bc458f91fae2a75fbec4486b` (application commit `f9d5fbc96722cafc67b9d54bfde165f74c76e43e`, pin `PROPOSED_INTEGRATED_PINS_f9d5fbc9.json`, `PINS OK`). Authorised by the owner on 2026-12-23: TEST only.

| Item | Result (from the owner's pasted CloudShell output) |
|---|---|
| Deploy | `RELEASE 2 STAGE 8 COMPLETE (TEST): serviceDelivery OFF (no new route) (382 routes), web serves 848c4798…`; database not changed by the script; email and live texting unchanged; production not touched |
| Rollback reference | `~/ogevia-rollback-refs/rt2n8-serviceDelivery-202612230244` |
| Post-deploy check | first runs failed (3) because CloudShell's credential service returned 500 (web address lookup and ledger read); the section 1-3 checks passed. After credentials recovered the full check ended `POST-DEPLOY CHECK OK`: API 401 without token, Handler targets `ogevia_sv_test`, SMS mock, eight earlier routes 401, ten serviceDelivery routes 404, served bundle carries the release commit and is built for TEST, `config.json` served, ledger `ogevia_sv_test|154|0155|11` |

Not done: the owner's own screen check (December Chain/Hours/Calendar/Billing review, office, caregiver and parent smoke checks); turning `serviceDelivery` on; any rounding policy (payer rule UNKNOWN); merging PR #159; production.
Rollback: `OGEVIA_SWITCH=serviceDelivery bash docs/releases/2026-11-20-test-plan/toolchain/TEST_R2_N8_SWITCH.sh rollback-web`, then `rollback-api`, with the same exported variables.
