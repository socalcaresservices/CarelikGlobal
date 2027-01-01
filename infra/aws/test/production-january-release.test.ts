// The January production release wrapper (docs/releases/2027-01-production/PRODUCTION_JANUARY_RELEASE.sh). Static checks only: it is never run here and touches no AWS or database.
// It guards the things that would hurt on a release night: a migration missing from the list or out of order, the held shift swap slipping in, a step that skips the snapshot.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const file = join(root, "docs/releases/2027-01-production/PRODUCTION_JANUARY_RELEASE.sh");
const sh = readFileSync(file, "utf8");
const TC = join(root, "docs/releases/2026-11-20-test-plan/toolchain");
const ledger = readFileSync(join(TC, "PRD_PENDING_LEDGER.sh"), "utf8");
const plan = readFileSync(join(root, "docs/releases/2027-01-production/PRODUCTION_PLAN.md"), "utf8");
const migs = sh.match(/^MIGS="([^"]+)"$/m)![1]!.split(" ");
const step = (name: string) => { const m = sh.match(new RegExp(`^${name}\\)[\\s\\S]*?;;$`, "m")); expect(m, name).not.toBeNull(); return m![0]; };

describe("PRODUCTION_JANUARY_RELEASE.sh", () => {
  it("is valid bash and refuses to run without the release commit, or with a short one", () => {
    expect(spawnSync("bash", ["-n", file]).status).toBe(0);
    expect(spawnSync("bash", [file, "counts"], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } }).status).not.toBe(0);
    const short = spawnSync("bash", [file, "counts"], { encoding: "utf8", env: { PATH: process.env.PATH ?? "", REL: "397c6b80" } });
    expect(short.status).toBe(2); expect(short.stdout).toContain("full 40-character");
  });
  it("applies exactly the January migrations the production ledger tool knows, in ascending order, without the held 0186", () => {
    const known = [...ledger.matchAll(/^\s*(01[78]\d)\) STEM=/gm)].map((m) => m[1]);
    expect(migs).toEqual(known); expect(migs).toHaveLength(18);
    expect(migs).toEqual([...migs].sort()); expect(migs).not.toContain("0186");
    expect(migs[0]).toBe("0170"); expect(migs.at(-1)).toBe("0188");
    for (const m of migs) expect(existsSync(join(root, "infra/aws/db/pending/migrations")) && ledger.includes(`${m}) STEM=${m}_`), m).toBe(true);
  });
  it("the migrations step needs the snapshot, hands functions over inside each transaction, and stops at the first migration that is not applied and verified", () => {
    const s = step("migrations");
    for (const needle of ["snap;", "export OGEVIA_ALIGN_OWNER=functions OGEVIA_ALIGN_TABLE_OWNER=tables", "PRD_PENDING_LEDGER.sh apply $m", 'grep -q "^VERIFIED $m after apply\\.$"', "exit 2", "PRD_PENDING_LEDGER.sh verify 0188", "FROM"]) expect(s, needle).toContain(needle);
    expect(ledger).toContain('echo "VERIFIED $MIG after apply."');
  });
  it("the code step runs only the reviewed January change set, after 0188 verifies, with the snapshot, the TEST code hash and the live route count", () => {
    const s = step("code");
    for (const needle of ["snap;", "OGEVIA_EXPECT_JS_SHA256:?", "OGEVIA_EXPECT_ROUTES:?", "PRD_PENDING_LEDGER.sh verify 0188 >/dev/null && OGEVIA_LEDGER_ATTESTED=0188 bash $S january"]) expect(s, needle).toContain(needle);
    expect(sh).not.toMatch(/cdk deploy|shiftSwap/);
  });
  it("every read-only step uses the reviewed read-only tool, and the rollbacks use the existing ones", () => {
    for (const [name, f] of [["audit", "PRD_OWNERSHIP_AUDIT.sql"], ["preflight", "PRD_JANUARY_PREFLIGHT.sql"], ["counts", "PRD_JANUARY_COUNTS.sql"], ["g10", "PRD_G10_CLIENT_OFFICES.sql"], ["g1", "PRD_G1_OFFICE_GAIN_LOSS.sql"]] as const) {
      expect(step(name)).toContain(`bash $TC/PRD_READONLY_SQL.sh ${f}`); expect(existsSync(join(TC, f)), f).toBe(true);
    }
    expect(step("rollback-web")).toContain("bash $S rollback-web"); expect(step("rollback-code")).toContain("bash $S rollback-january");
    const rb = step("rollback-migrations"); expect(rb).toContain("sort -r"); expect(rb).toContain("PRD_PENDING_LEDGER.sh rollback $m");
  });
  it("setup refuses a commit that is not on main and checks the pin the repository test names", () => {
    const s = step("setup");
    for (const needle of ["git merge-base --is-ancestor \"$REL\" origin/main", "integrated_pins.py check --pins", "release-pins.test.ts", "pnpm install --frozen-lockfile"]) expect(s, needle).toContain(needle);
  });
  it("the runbook names every step of the script, says office limits stay off and the swap is held, and claims nothing was run", () => {
    for (const name of ["setup", "audit", "preflight", "counts", "snapshot", "hash", "routes", "migrations", "code", "web", "verify", "g1", "g10", "rollback-web", "rollback-code", "rollback-migrations"]) expect(plan, name).toMatch(new RegExp(`bash \\$P ${name}\\b`));
    for (const needle of ["NOT RUN", "Office limits stay OFF", "0186", "DEPLOY-PRODUCTION-JANUARY", "PUBLISH-PRODUCTION-WEB", "PRODUCTION-APPLY-0170"]) expect(plan, needle).toContain(needle);
    expect(plan).not.toMatch(/EVV compliant|HIPAA compliant/i);
  });
  it("setup checks the CURRENT pin (the one the pin test names INTEGRATED), not an older one listed in the same file", () => {
    // Found 01/01/2027 after the merge: the step took the first pin name in release-pins.test.ts, which is a superseded one, and would have stopped with PINS DO NOT MATCH.
    const line = sh.split("\n").find((l) => l.trimStart().startsWith("PIN=$("))!;
    const r = spawnSync("bash", ["-c", `${line.trim()}; echo "$PIN"`], { cwd: root, encoding: "utf8" });
    const current = readFileSync(join(root, "infra/aws/test/release-pins.test.ts"), "utf8").match(/^const INTEGRATED = "(PROPOSED_INTEGRATED_PINS_[0-9a-f]{8}\.json)"/m)![1]!;
    expect(r.stdout.trim()).toBe(current);
    expect(existsSync(join(root, "docs/releases/2026-12-21-service-delivery-utilisation", current))).toBe(true);
    expect(sh).toContain('echo "STOP: could not read the current pin from release-pins.test.ts"');
  });
});
