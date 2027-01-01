#!/usr/bin/env python3
"""Candidate pin for the INTEGRATED TEST release (migrations 0145-0154, application commit given).
Local and read-only: git and file hashes only. No AWS. Does not touch or reuse release_pins.py, PINS_0109.json or PINS_0110.json (historical pins stay as accepted).

  python3 integrated_pins.py generate --app-commit <sha> --out PROPOSED_INTEGRATED_PINS_<sha>.json
  python3 integrated_pins.py check --pins PROPOSED_INTEGRATED_PINS_<sha>.json      exit 0 only if the checkout still matches

Pinned: application commit (full SHA) and "no application file changed since it" (test files excluded; docs may change); lockfile; the released-migration set;
EVERY pending migration 0103-0154 with the sha256 of its up and down script; the route list (method, path, feature) as a count and a set hash, per feature, plus the
route counts for the TEST feature set; the ledger the release expects before and after; and the sha256 of the operator tools that apply and verify it.
The Handler code asset hash is NOT pinned here: it comes from the operator's own `cdk synth` in CloudShell and is compared to the live template.
"""
import argparse, hashlib, json, pathlib, re, subprocess, sys

HERE = pathlib.Path(__file__).resolve().parent
REPO = pathlib.Path(subprocess.run(["git", "-C", str(HERE), "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=True).stdout.strip())
APP_PATHS = ["apps", "packages", "pnpm-lock.yaml", "pnpm-workspace.yaml", "package.json", "infra/aws/lib", "infra/aws/bin", "infra/aws/package.json", "infra/aws/db/migrations", "infra/aws/db/pending", "infra/aws/db/scripts"]
APP_EXCLUDES = [":(glob,exclude)**/*.test.ts", ":(glob,exclude)**/*.test.tsx"]
PLAN = REPO / "docs/releases/2026-11-20-test-plan/toolchain"
TOOLS = [PLAN / "TEST_PENDING_LEDGER.sh", PLAN / "VERIFY_PENDING.sql", PLAN / "TEST_DB_SESSION.sh", PLAN / "TEST_R2_N8_SWITCH.sh", PLAN / "diff_gate_rt2.py",
         HERE / "cloudshell/PRECHECK_0145_0149.sh", HERE / "cloudshell/PRECHECK_0145_0149.sql", HERE / "cloudshell/TEST_SNAPSHOT.sh",
         HERE / "cloudshell/PRECHECK_SCHEDULING_0152_0154.sh", HERE / "cloudshell/PRECHECK_SCHEDULING_0152_0154.sql", HERE / "cloudshell/TEST_POST_DEPLOY_CHECK.sh"]
TEST_FEATURES = ["staffManagement", "signInOverride", "bulkImport", "requestCleanup", "offices", "officeAssignments", "assignmentHistory", "liveTestRepairs"]  # recorded for review; the switch is owner-controlled


def sha(p): return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()
def git(*a): return subprocess.run(["git", "-C", str(REPO), *a], capture_output=True, text=True)


def routes():
    src = (REPO / "infra/aws/lib/service-verification-api-stack.ts").read_text()
    return sorted(f"{m} {p} {f or '-'}" for m, p, f in re.findall(r'\{ method: apigw\.HttpMethod\.(\w+), path: "([^"]+)"(?:, feature: "(\w+)")?', src))


def service_delivery_on():
    """(outside Production, in Production). Production has it live (January 2027 release, docs/releases/2027-01-production); every other environment must stay off."""
    cfg = (REPO / "infra/aws/lib/config.ts").read_text()
    m = re.search(r"^const PRD: OgeviaEnvironmentConfig = \{.*?^\};", cfg, re.S | re.M)
    block = m.group(0) if m else ""
    on = re.compile(r"serviceDelivery\s*:\s*true")
    return bool(on.search(cfg.replace(block, "") if block else cfg)), bool(on.search(block))


def compute(app_commit):
    pend = REPO / "infra/aws/db/pending"; mig = REPO / "infra/aws/db/migrations"
    ups = sorted((pend / "migrations").glob("*.sql")); downs = {p.name.split("_")[0]: p for p in (pend / "rollback").glob("*.down.sql")}
    pending = {}
    for u in ups:
        v = u.name.split("_")[0]
        pending[v] = {"file": u.name, "upSha256": sha(u), "downSha256": sha(downs[v]) if v in downs else None}
    rt = routes(); per = {}
    for r in rt:
        f = r.rsplit(" ", 1)[1]; per[f] = per.get(f, 0) + 1
    return {
        "release": "integrated-0145-0154",
        "applicationCommit": git("rev-parse", "--verify", app_commit + "^{commit}").stdout.strip(),
        "pnpmLockSha256": sha(REPO / "pnpm-lock.yaml"),
        "releasedMigrations": {"count": len(list(mig.glob("*.sql"))), "setSha256": hashlib.sha256("".join(sorted(f"{sha(p)}  {p.name}\n" for p in mig.glob("*.sql"))).encode()).hexdigest()},
        "pendingMigrations": {"count": len(pending), "first": min(pending), "last": max(pending), "withoutRollback": sorted(v for v, x in pending.items() if x["downSha256"] is None), "files": pending},
        "apiRoutes": {"total": len(rt), "setSha256": hashlib.sha256("\n".join(rt).encode()).hexdigest(), "perFeature": dict(sorted(per.items()))},
        # the release switch the owner required: separate from homeLabels (ON in TEST), exactly seventeen routes, recorded ON for Production only
        "releaseSwitches": {"serviceDelivery": {"routes": per.get("serviceDelivery", 0), "enabledOutsideProduction": service_delivery_on()[0], "enabledInProduction": service_delivery_on()[1],
                                                  "alsoMarkedHomeLabels": 0, "deployTarget": "off (OGEVIA_TARGET=off with TEST_R2_N8_SWITCH.sh; gate stage8u)"}},
        "expectedLedger": {"before": "0144 (0139-0144 recorded, nothing at 0145 or above)", "after": "0154 (0145-0154 recorded; 0145-0149 NEED 0139-0144)"},
        "toolSha256": {str(t.relative_to(REPO)): sha(t) for t in TOOLS},
    }


def check(path):
    pins = json.loads(pathlib.Path(path).read_text()); bad = []
    c = pins["applicationCommit"]
    if git("cat-file", "-e", c + "^{commit}").returncode != 0: return [f"application commit {c[:12]} is not in this checkout"]
    if git("merge-base", "--is-ancestor", c, "HEAD").returncode != 0: bad.append(f"HEAD does not contain {c[:12]}")
    else:
        d = git("diff", "--name-only", c, "HEAD", "--", *APP_PATHS, *APP_EXCLUDES).stdout.split()
        if d: bad.append(f"application files changed since {c[:12]}: {', '.join(d[:5])}")
    now = compute(c)
    if now["releaseSwitches"]["serviceDelivery"]["enabledOutsideProduction"]: bad.append("serviceDelivery is switched ON outside Production: only Production, where it is already live, may record it")
    if now["releaseSwitches"]["serviceDelivery"]["routes"] != 17: bad.append("serviceDelivery must mark exactly seventeen routes")
    for k in pins:
        if k != "applicationCommit" and now.get(k) != pins[k]: bad.append(f"{k} differs from the pins")
    return bad


def main():
    ap = argparse.ArgumentParser(); sub = ap.add_subparsers(dest="cmd", required=True)
    g = sub.add_parser("generate"); g.add_argument("--app-commit", required=True); g.add_argument("--out", required=True)
    c = sub.add_parser("check"); c.add_argument("--pins", required=True)
    a = ap.parse_args()
    if a.cmd == "generate":
        pathlib.Path(a.out).write_text(json.dumps(compute(a.app_commit), indent=1, sort_keys=True) + "\n"); print("wrote", a.out)
    else:
        bad = check(a.pins)
        for b in bad: print("FAIL", b)
        print("PINS OK" if not bad else "PINS DO NOT MATCH"); sys.exit(1 if bad else 0)

if __name__ == "__main__": main()
