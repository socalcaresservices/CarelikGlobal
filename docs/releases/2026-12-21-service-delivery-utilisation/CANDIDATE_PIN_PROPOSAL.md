# Proposed candidate release pin (NOT active)

`PROPOSED_CANDIDATE_PINS_222a0558.json` was generated with `release_pins.py generate --app-commit 222a0558` for the integrated application state (migrations 0145–0154). It is a proposal only.

- Not read by the guard; `PINS_0109.json`, `PINS_0110.json` and the accepted pins are unchanged; the guard is not weakened.
- The 4 `release-pins.test.ts` failures on PR #158 remain by design until the owner approves a pin.
- If any application file changes after 222a0558 the proposal must be regenerated. Activation (replacing the pin the guard reads) needs separate owner approval.
