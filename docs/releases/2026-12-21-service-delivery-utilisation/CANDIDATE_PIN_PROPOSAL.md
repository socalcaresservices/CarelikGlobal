# Proposed candidate release pin (NOT active)

**Use `PROPOSED_INTEGRATED_PINS_42a9d72a.json`.** It is made by `integrated_pins.py` for application commit `42a9d72a`, the final application state of the integrated release. It pins:

- the application commit, and "no application file changed since it" (test files excluded; docs may change);
- the lockfile and the released-migration set;
- every pending migration 0103–0154 (51 files) with the sha256 of its up script and of its rollback script (none lacks a rollback);
- the full API route list: 395 routes, a set hash, and counts per feature;
- the ledger the release expects before (0144) and after (0154);
- the operator tools that apply and verify it (`TEST_PENDING_LEDGER.sh`, `VERIFY_PENDING.sql`, `TEST_DB_SESSION.sh`, the CloudShell prechecks and snapshot script).

`python3 integrated_pins.py check --pins <file>` passes on this checkout. It fails if a migration hash or a route count is altered (both tested), or if an application file changes.

**Superseded:** `PROPOSED_CANDIDATE_PINS_d9fb229b.json` (made with the older `release_pins.py`) must not be approved. That generator only knows the 0109/0110 releases: expected ledger 107 to 108/0109, the 0109 toolchain, route counts only, no hashes for 0110–0154. It is kept for the record.

- APPROVED by the owner on 2026-12-22 as the inactive release-candidate baseline, together with a guard update. `test/release-pins.test.ts` now (1) runs the unchanged historical pins and tool against a detached checkout of their baseline commit `83b855d7` (the last commit where that release's tree is still the checkout) and asserts the pin files and `release_pins.py` are unchanged since, and (2) validates this checkout against `PROPOSED_INTEGRATED_PINS_42a9d72a.json` with `integrated_pins.py` (commit, migration and rollback checksums, routes, ledger, tools, the 0154 past-overlap rule) and refuses each kind of tampering. No test was skipped or weakened; the `PINNED` commit line is unchanged.
- `PINS_0109.json`, `PINS_0110.json` and `release_pins.py` are unchanged; the guard is not weakened.
- Any later application change fails the integrated check on purpose: it needs a new pin file and a new approval.
- Docs-only commits after `42a9d72a` are allowed. Any application file change after it means regenerating the pin.
