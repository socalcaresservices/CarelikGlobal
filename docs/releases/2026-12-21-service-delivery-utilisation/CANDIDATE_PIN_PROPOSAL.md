# Proposed candidate release pin (NOT active)

**Use `PROPOSED_INTEGRATED_PINS_c3cae3b7.json`.** It is made by `integrated_pins.py` for application commit `c3cae3b7`, the final application state of the integrated release. It pins:

- the application commit, and "no application file changed since it" (test files excluded; docs may change);
- the lockfile and the released-migration set;
- every pending migration 0103–0154 (51 files) with the sha256 of its up script and of its rollback script (none lacks a rollback);
- the full API route list: 395 routes, a set hash, and counts per feature;
- the ledger the release expects before (0144) and after (0154);
- the operator tools that apply and verify it (`TEST_PENDING_LEDGER.sh`, `VERIFY_PENDING.sql`, `TEST_DB_SESSION.sh`, the CloudShell prechecks and snapshot script).

`python3 integrated_pins.py check --pins <file>` passes on this checkout. It fails if a migration hash or a route count is altered (both tested), or if an application file changes.

**Superseded:** `PROPOSED_CANDIDATE_PINS_d9fb229b.json` (made with the older `release_pins.py`) must not be approved. That generator only knows the 0109/0110 releases: expected ledger 107 to 108/0109, the 0109 toolchain, route counts only, no hashes for 0110–0154. It is kept for the record.

- Not read by the guard. `PINS_0109.json`, `PINS_0110.json` and `release_pins.py` are unchanged; the guard is not weakened.
- The 4 `release-pins.test.ts` failures on PR #158 remain by design until the owner decides how the guard should read the integrated pin. Activating a pin, or changing what the guard reads, needs separate owner approval.
- Docs-only commits after `c3cae3b7` are allowed. Any application file change after it means regenerating the pin.
