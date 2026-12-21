# Release-guard re-pin — for owner approval (PREPARED, NOT APPLIED)

**Why:** `release_pins.py` pins the TEST application commit (`e5f24f9c35b0`). PR #157 changes application files
(sv-api routes, web QR/home labels, migrations 0145–0149), so the 3 pin tests in `infra/aws/test/release-pins.test.ts`
fail by design. That is the guard doing its job: it stops a TEST release from silently using different code than was pinned.

**Proposed change (3 files, 3 lines; precedent: commit `884a0848`)** — `REPIN_90234e0.patch` in this folder:
- `PINS_0109.json`, `PINS_0110.json`: `applicationCommit` → `90234e0efb25c3b0ed140fdfebd4484abb962af9`
- `infra/aws/test/release-pins.test.ts`: `PINNED` → same SHA

`90234e0` is the last non-test application commit on this branch (VERIFIED with `git log` over the guard's APP_PATHS). Later commits
(`37a090b4`, `4cc4d608`, `f3f812e1`) touch only tests/docs, which the guard ignores.

**Checked locally (VERIFIED, scratch run, then reverted):**
- `release_pins.py generate` for 0109 and 0110: only `applicationCommit` changed; lockfile, migration-set, route counts (259/262), ledger and toolchain hashes are identical.
- `release_pins.py check --allow-dirty`: `PINS OK`.
- `vitest release-pins.test.ts`: 4 of 5 pass. The 5th ("older accepted TEST source", commit `6cbab00`) fails identically **without** the re-pin in this checkout because `6cbab00` is not an ancestor of this branch; CI did not flag it in the earlier run. Unrelated to this change.

**What it does NOT do:** no deploy, no migration, no AWS contact. It does not change which migrations are in TEST.

**Timing:** apply only after the last application change. Any later app-file edit re-breaks the guard and needs a new pin.
Until applied, PR #157's `postgres` check stays red on those 3 tests only.

**Decision needed:** approve committing the re-pin (to PR #157's branch) once application work is final.
Apply with: `git apply docs/releases/2026-12-21-service-delivery-utilisation/REPIN_90234e0.patch`
