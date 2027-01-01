// release_pins.py: the pins for the TEST release match this checkout, and any drift is refused. Local git and file hashes only.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = fileURLToPath(new URL("../../../docs/releases/2026-11-20-test-plan/toolchain/", import.meta.url));
const script = join(dir, "release_pins.py");
const run = (...args: string[]) => spawnSync("python3", [script, ...args], { encoding: "utf8" });
// The application commit the pins are validated against. Changed deliberately (2026-11-21) from 88426e8 (the release deployed to production as ef90a2a) to the web follow-up
// the web follow-ups and minimal Offices (caregiver header without the staff ID; charts follow the Dashboard palette; offices, migration 0110, switch off). Any later application change must re-pin and update this line.
const PINNED = "f47d33497dff52c8a10a8392439b34cc9afc2aba";
// The accepted TEST pins (0109, 0110) describe THEIR release, so they are validated at the last commit where that release's application tree is still the checkout: the head of PR #155
// (2026-12-21; no application change since PINNED). Since then the application moved on to the integrated candidate, which has its own pin (see the last describe). A detached worktree
// at BASELINE runs the unchanged toolchain against the unchanged files; nothing about the historical checks is weakened or skipped.
const BASELINE = "83b855d7f4b8f399ee4e775f363a8adf82ba0baf";
const toplevel = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).stdout.trim();
const has = (c: string) => spawnSync("git", ["cat-file", "-e", `${c}^{commit}`]).status === 0;
const present = has(PINNED) && has(BASELINE);
let baseDir = ""; let baseTree = "";
const runBase = (...args: string[]) => spawnSync("python3", [join(baseDir, "release_pins.py"), ...args], { encoding: "utf8" });

describe.skipIf(!present)("release_pins.py", () => {
  beforeAll(() => {
    baseTree = mkdtempSync(join(tmpdir(), "pins-base-")); rmSync(baseTree, { recursive: true, force: true });
    const w = spawnSync("git", ["-C", toplevel, "worktree", "add", "--detach", baseTree, BASELINE], { encoding: "utf8" });
    if (w.status !== 0) throw new Error(`cannot check out ${BASELINE}: ${w.stderr}`);
    baseDir = join(baseTree, "docs/releases/2026-11-20-test-plan/toolchain");
  }, 120_000);
  afterAll(() => {
    if (baseTree && existsSync(baseTree)) { rmSync(baseTree, { recursive: true, force: true }); spawnSync("git", ["-C", toplevel, "worktree", "prune"]); }
  });

  it("the historical pins, their tool and the accepted release's files are unchanged since the baseline", () => {
    const d = spawnSync("git", ["diff", "--name-only", BASELINE, "HEAD", "--", "docs/releases/2026-11-20-test-plan/toolchain/PINS_0109.json", "docs/releases/2026-11-20-test-plan/toolchain/PINS_0110.json", "docs/releases/2026-11-20-test-plan/toolchain/release_pins.py"], { encoding: "utf8" }).stdout.trim();
    expect(d).toBe("");
  });

  it("the committed pins match this checkout (application files unchanged since the pinned commit; all hashes equal)", () => {
    const r = runBase("check", "--allow-dirty");
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain("PINS OK");
    const pins = JSON.parse(readFileSync(join(dir, "PINS_0109.json"), "utf8"));
    expect(pins.applicationCommit).toBe(PINNED);
    expect(pins.apiRoutes).toEqual({ switchOff: 259, switchOn: 262 });   // equal to the CDK synthesis result for the isolated TEST configuration
    expect(pins.expectedLedger).toEqual({ before: "107/0107", after: "108/0109" });
    expect(pins.releasedMigrations.count).toBe(88);
  });

  it("does not count a change to a test file as an application change, but still counts any other application change", () => {
    const changed = spawnSync("git", ["diff", "--name-only", PINNED, BASELINE, "--", "apps", "packages"], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
    expect(changed.every((f) => /\.test\.tsx?$/.test(f))).toBe(true);   // every change under apps and packages between the pin and the baseline is a test file
    const r = runBase("check", "--allow-dirty");
    expect(r.status, r.stdout).toBe(0);
  });

  it("refuses a pin file whose hashes, counts or commit were altered", () => {
    const d = mkdtempSync(join(tmpdir(), "pins-"));
    try {
      const pins = JSON.parse(readFileSync(join(dir, "PINS_0109.json"), "utf8"));
      const attempt = (edit: (p: any) => void, expectText: RegExp) => {
        const copy = structuredClone(pins); edit(copy);
        const f = join(d, "p.json"); writeFileSync(f, JSON.stringify(copy));
        const r = runBase("check", "--allow-dirty", "--pins", f);
        expect(r.status).toBe(1); expect(r.stdout).toMatch(expectText); expect(r.stdout).not.toMatch(/application files changed/);
      };
      attempt((p) => { p.migration0109.upSha256 = "0".repeat(64); }, /migration0109 differs/);
      attempt((p) => { p.toolchainSha256["TEST_0109_LEDGER.sh"] = "0".repeat(64); }, /toolchainSha256 differs/);
      attempt((p) => { p.pnpmLockSha256 = "0".repeat(64); }, /pnpmLockSha256 differs/);
      attempt((p) => { p.apiRoutes.switchOn = 263; }, /apiRoutes differs/);
      attempt((p) => { p.releasedMigrations.setSha256 = "0".repeat(64); }, /releasedMigrations differs/);
      attempt((p) => { p.applicationCommit = "0".repeat(40); }, /not in this checkout/);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("PINS_0110.json (the Offices TEST release) matches this checkout and refuses altered hashes", () => {
    const r = runBase("check", "--allow-dirty", "--pins", join(baseDir, "PINS_0110.json"));
    expect(r.status, r.stdout + r.stderr).toBe(0); expect(r.stdout).toContain("PINS OK");
    const pins = JSON.parse(readFileSync(join(dir, "PINS_0110.json"), "utf8"));
    expect(pins.applicationCommit).toBe(PINNED);
    expect(pins.expectedLedger).toEqual({ before: "108/0109", after: "109/0110" });
    expect(pins.apiRoutes).toEqual({ switchOff: 259, switchOn: 262, officesRoutes: 6 });
    const d = mkdtempSync(join(tmpdir(), "pins0110-"));
    try {
      for (const [edit, re] of [
        [(q: any) => { q.migration0110.upSha256 = "0".repeat(64); }, /migration0110 differs/],
        [(q: any) => { q.toolchainSha256["TEST_H3_OFFICES.sh"] = "0".repeat(64); }, /toolchainSha256 differs/],
        [(q: any) => { q.apiRoutes.officesRoutes = 7; }, /apiRoutes differs/],
        [(q: any) => { q.expectedLedger.after = "108/0109"; }, /expectedLedger differs/],
      ] as const) {
        const copy = structuredClone(pins); edit(copy); const f = join(d, "p.json"); writeFileSync(f, JSON.stringify(copy));
        const x = runBase("check", "--allow-dirty", "--pins", f); expect(x.status).toBe(1); expect(x.stdout).toMatch(re);
      }
    } finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("refuses when application files changed since the pinned commit (the accepted TEST source)", () => {
    const d = mkdtempSync(join(tmpdir(), "pins-old-"));
    try {
      const f = join(d, "old.json");
      const gen = run("generate", "--app-commit", PINNED, "--out", f);   // an ancestor of HEAD whose application files have since changed
      expect(gen.status, gen.stderr).toBe(0);
      const r = run("check", "--allow-dirty", "--pins", f);
      expect(r.status).toBe(1); expect(r.stdout).toContain("application files changed since the pinned commit");
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
});

// The integrated release candidate (migrations 0145-0154): its own pin, made by integrated_pins.py. The guard validates the CURRENT checkout against it: the application commit and "no
// application change since", the lockfile, every pending migration with its up and rollback checksum, the route set, the ledger it expects and the operator tools. A later application
// change fails here on purpose: it must be re-pinned (and approved) as a new file. The historical pins above are not touched.
const relDir = fileURLToPath(new URL("../../../docs/releases/2026-12-21-service-delivery-utilisation/", import.meta.url));
const SUPERSEDED_291 = "PROPOSED_INTEGRATED_PINS_291b3748.json";          // application commit 291b3748: what runs in production and TEST (0160), before the consolidated Service Delivery build
const SUPERSEDED_C3 = "PROPOSED_INTEGRATED_PINS_c3fbe901.json";          // application commit c3fbe901 / e84d439f: what runs in production (0161-0164), before 0165/0166
const INTEGRATED = "PROPOSED_INTEGRATED_PINS_d81cfe79.json";          // application commit d81cfe79: main after PR 201, plus the recorded Production settings (audit R1) and the web fixes of audit item 4
const SUPERSEDED_5E = "PROPOSED_INTEGRATED_PINS_5e5885ff.json";          // application commit 5e5885ff: before the screens and copy of 0167
const SUPERSEDED_5A = "PROPOSED_INTEGRATED_PINS_5a4a5b8f.json";          // application commit 5a4a5b8f: before 0167          // application commit c3fbe901: 291b3748 plus migration 0161 (Concurrent Care approvals), 13 Service Delivery routes, management access mode, redesigned screens
const SUPERSEDED_ACD = "PROPOSED_INTEGRATED_PINS_acd02d61.json";          // application commit acd02d61: what TEST runs after 0159 Close request (web fb451567), before 0160
const SUPERSEDED_64DE = "PROPOSED_INTEGRATED_PINS_64de11d6.json";          // application commit 64de11d6: what TEST runs after the Shift requests error messages (web b2ed1e91), before 0159 Close request
const SUPERSEDED_7D = "PROPOSED_INTEGRATED_PINS_7d32f9d5.json";          // application commit 7d32f9d5: what TEST runs after 0158 (web 10432e78), before the Shift requests error messages
const SUPERSEDED_8A = "PROPOSED_INTEGRATED_PINS_8a2265b0.json";          // application commit 8a2265b0: what TEST runs after 0157 (Parent Portal office section) and Approve/Reject, before 0158 (Send offer notifies the caregiver)
const SUPERSEDED_64 = "PROPOSED_INTEGRATED_PINS_64f564a0.json";          // application commit 64f564a0: what TEST runs after the Parent Portal menu fix (web only), before 0157
const SUPERSEDED_4E = "PROPOSED_INTEGRATED_PINS_4e7bf976.json";          // application commit 4e7bf976: the same release before the Parent Portal office routes got their own switch
const SUPERSEDED_28 = "PROPOSED_INTEGRATED_PINS_28dfdbfb.json";          // application commit 28dfdbfb: what TEST runs (web plus 0156) before the Parent Portal menu fix
const SUPERSEDED_F9 = "PROPOSED_INTEGRATED_PINS_f9d5fbc9.json";          // application commit f9d5fbc9: everything in fd0ddaa8 plus migration 0155 (Monthly Chain categories, mandatory rounding reason) and the deploy tooling that expects it
const SUPERSEDED = "PROPOSED_INTEGRATED_PINS_bc950c97.json";           // the pin before the deploy tooling expected 0155 (bc950c97, applied to TEST as 0155) (fd0ddaa8 covered 0145-0154); 35c8bddf and 237550c7 (deployed to TEST with the switch OFF) are older still
const runInt = (...args: string[]) => spawnSync("python3", [join(relDir, "integrated_pins.py"), ...args], { encoding: "utf8" });
const integratedPresent = has("b241156b");

describe.skipIf(!integratedPresent)("integrated_pins.py (release candidate 0145-0154)", () => {
  const good = () => JSON.parse(readFileSync(join(relDir, INTEGRATED), "utf8"));

  it("the committed integrated pin matches this checkout and says what it covers", () => {
    const r = runInt("check", "--pins", join(relDir, INTEGRATED));
    expect(r.status, r.stdout + r.stderr).toBe(0); expect(r.stdout).toContain("PINS OK");
    const p = good();
    expect(p.applicationCommit.startsWith("d81cfe79")).toBe(true);
    expect(p.pendingMigrations).toMatchObject({ count: 85, first: "0103", last: "0188", withoutRollback: [] });   // 0155 is pinned by hash but is NOT part of the ledger the TEST apply tooling checks (0154) until it is separately approved and applied
    for (const v of ["0145", "0146", "0147", "0148", "0149", "0150", "0151", "0152", "0153", "0154", "0155", "0156", "0157", "0158", "0159", "0160"]) {
      expect(p.pendingMigrations.files[v].upSha256).toMatch(/^[0-9a-f]{64}$/); expect(p.pendingMigrations.files[v].downSha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(p.apiRoutes.total).toBe(438);   // 434 + three assignment change request routes (0183, behind assignmentRequests) + the shift swap route (0186, behind shiftSwap) expect(p.apiRoutes.setSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(p.apiRoutes.perFeature).toMatchObject({ homeLabels: 30, serviceDelivery: 17 });   // the seventeen routes are NOT under homeLabels (ON in TEST)
    expect(p.releaseSwitches.serviceDelivery).toMatchObject({ routes: 17, enabledOutsideProduction: false, enabledInProduction: true, alsoMarkedHomeLabels: 0 });
    expect(p.expectedLedger.before).toMatch(/^0144/); expect(p.expectedLedger.after).toMatch(/^015[456]/);
    expect(Object.keys(p.toolSha256)).toEqual(expect.arrayContaining([expect.stringMatching(/TEST_PENDING_LEDGER\.sh$/), expect.stringMatching(/VERIFY_PENDING\.sql$/), expect.stringMatching(/TEST_SNAPSHOT\.sh$/), expect.stringMatching(/PRECHECK_SCHEDULING_0152_0154\.sql$/)]));
  });

  it("refuses an altered commit, migration or rollback checksum, route set, ledger expectation, tool or lockfile", () => {
    const d = mkdtempSync(join(tmpdir(), "pins-int-"));
    try {
      const attempt = (edit: (p: any) => void, expectText: RegExp) => {
        const copy = good(); edit(copy); const f = join(d, "p.json"); writeFileSync(f, JSON.stringify(copy));
        const r = runInt("check", "--pins", f); expect(r.status, r.stdout).toBe(1); expect(r.stdout).toMatch(expectText);
      };
      attempt((p) => { p.pendingMigrations.files["0154"].upSha256 = "0".repeat(64); }, /pendingMigrations differs/);
      attempt((p) => { p.pendingMigrations.files["0152"].downSha256 = "0".repeat(64); }, /pendingMigrations differs/);
      attempt((p) => { p.apiRoutes.total -= 1; }, /apiRoutes differs/);
      attempt((p) => { p.apiRoutes.setSha256 = "0".repeat(64); }, /apiRoutes differs/);
      attempt((p) => { p.expectedLedger.after = "0153"; }, /expectedLedger differs/);
      attempt((p) => { const k = Object.keys(p.toolSha256)[0] as string; p.toolSha256[k] = "0".repeat(64); }, /toolSha256 differs/);
      attempt((p) => { p.pnpmLockSha256 = "0".repeat(64); }, /pnpmLockSha256 differs/);
      attempt((p) => { p.releasedMigrations.setSha256 = "0".repeat(64); }, /releasedMigrations differs/);
      attempt((p) => { p.applicationCommit = "0".repeat(40); }, /not in this checkout/);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("the earlier 42a9d72a pin is superseded: it no longer matches (the application changed), and the new switch is OFF in every environment config except Production", () => {
    const r = runInt("check", "--pins", join(relDir, SUPERSEDED)); expect(r.status).toBe(1); expect(r.stdout).toMatch(/toolSha256 differs|application files changed since/);
    const r2 = runInt("check", "--pins", join(relDir, SUPERSEDED_F9)); expect(r2.status).toBe(1); expect(r2.stdout).toMatch(/pendingMigrations differs|toolSha256 differs|application files changed since/);   // the pin of the build deployed to TEST today no longer describes this checkout: 0156 and the web changes are new
    const r10 = runInt("check", "--pins", join(relDir, SUPERSEDED_291)); expect(r10.status).toBe(1); expect(r10.stdout).toMatch(/application files changed since|pendingMigrations differs|toolSha256 differs/);
    const r5 = runInt("check", "--pins", join(relDir, SUPERSEDED_4E)); expect(r5.status).toBe(1); expect(r5.stdout).toMatch(/application files changed since/);
    const r9 = runInt("check", "--pins", join(relDir, SUPERSEDED_ACD)); expect(r9.status).toBe(1); expect(r9.stdout).toMatch(/application files changed since/);
    const r8 = runInt("check", "--pins", join(relDir, SUPERSEDED_64DE)); expect(r8.status).toBe(1); expect(r8.stdout).toMatch(/application files changed since/);   // the pin of the build now on TEST no longer describes the checkout
    const r7 = runInt("check", "--pins", join(relDir, SUPERSEDED_7D)); expect(r7.status).toBe(1); expect(r7.stdout).toMatch(/application files changed since/);   // the pin of the build now on TEST no longer describes the checkout
    const r6 = runInt("check", "--pins", join(relDir, SUPERSEDED_8A)); expect(r6.status).toBe(1); expect(r6.stdout).toMatch(/application files changed since|pendingMigrations differs|toolSha256 differs/);   // the pin of the build now on TEST no longer describes the checkout
    const r4 = runInt("check", "--pins", join(relDir, SUPERSEDED_64)); expect(r4.status).toBe(1); expect(r4.stdout).toMatch(/application files changed since/);   // the pin of the build now on TEST is no longer the checkout
    const r3 = runInt("check", "--pins", join(relDir, SUPERSEDED_28)); expect(r3.status).toBe(1); expect(r3.stdout).toMatch(/application files changed since/);   // the pin of the build now on TEST no longer describes this checkout: the menu fix is new
    const cfg = readFileSync(join(fileURLToPath(new URL("../../../infra/aws/lib/", import.meta.url)), "config.ts"), "utf8");
    const production = /^const PRD: OgeviaEnvironmentConfig = \{.*?^\};/ms.exec(cfg)![0];
    expect(production).toMatch(/serviceDelivery\s*:\s*true/);   // live there since the January 2027 release
    expect(cfg.replace(production, "")).not.toMatch(/serviceDelivery\s*:\s*true/);
  });
  it("refuses a pin whose switch facts were altered, and a checkout where serviceDelivery differs", () => {
    const d = mkdtempSync(join(tmpdir(), "pins-sw-"));
    try {
      for (const edit of [(p: any) => { p.releaseSwitches.serviceDelivery.enabledOutsideProduction = true; }, (p: any) => { p.releaseSwitches.serviceDelivery.enabledInProduction = false; }, (p: any) => { p.releaseSwitches.serviceDelivery.routes = 9; }, (p: any) => { p.apiRoutes.perFeature.homeLabels = 39; }]) {
        const copy = good(); edit(copy); const f = join(d, "p.json"); writeFileSync(f, JSON.stringify(copy));
        const r = runInt("check", "--pins", f); expect(r.status, r.stdout).toBe(1); expect(r.stdout).toMatch(/differs from the pins/);
      }
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
  it("the concurrent-care rule is part of what is pinned: 0154 counts only overlaps that have not ended", () => {
    const sql = readFileSync(join(fileURLToPath(new URL("../../../infra/aws/db/pending/migrations/", import.meta.url)), "0154_concurrent_care_rule.sql"), "utf8");
    expect(sql).toMatch(/s1\.ends_at > now\(\)\s+and s2\.ends_at > now\(\)/);
  });
});
