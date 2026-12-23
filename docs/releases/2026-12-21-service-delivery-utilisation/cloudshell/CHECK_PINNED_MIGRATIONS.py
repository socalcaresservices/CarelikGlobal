#!/usr/bin/env python3
"""READ-ONLY. Compares the migration and rollback files in THIS checkout with the sha256 values in the approved integrated pin. Works in a sparse checkout (needs infra/aws/db/pending and the pin file only).
  python3 CHECK_PINNED_MIGRATIONS.py ../PROPOSED_INTEGRATED_PINS_42a9d72a.json <repo root>
Exit 0 only if every pinned up and down file matches."""
import hashlib, json, pathlib, sys
pins = json.loads(pathlib.Path(sys.argv[1]).read_text()); root = pathlib.Path(sys.argv[2]) / "infra/aws/db/pending"
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
bad = 0
for v, f in sorted(pins["pendingMigrations"]["files"].items()):
    up = root / "migrations" / f["file"]; down = root / "rollback" / f["file"].replace(".sql", ".down.sql")
    ok = up.exists() and down.exists() and sha(up) == f["upSha256"] and sha(down) == f["downSha256"]
    bad += 0 if ok else 1
    if v >= "0145" or not ok: print(("OK   " if ok else "FAIL ") + v)
print(f"{len(pins['pendingMigrations']['files'])} migrations checked, {bad} failing")
sys.exit(1 if bad else 0)
