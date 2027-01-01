// diff_gate_rt2.py stage9a-9f (January cleanup; 9f = assignment change requests, 0183): REAL templates synthesized from this repository, as TEST is today (serviceDelivery ON) and with one January switch turned on. Nothing touches AWS.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, it } from "vitest";
import { buildOgeviaApp } from "../lib/app.js";
import { ENVIRONMENTS, type OgeviaEnvironmentConfig } from "../lib/config.js";
import { newApp } from "./helpers.js";

const TC = fileURLToPath(new URL("../../../docs/releases/2026-11-20-test-plan/toolchain/", import.meta.url));
const STAGES = { cprTbReceived: ["stage9b", 1], officeAccess: ["stage9c", 4], officeProfile: ["stage9d", 6], shiftExceptions: ["stage9e", 6], assignmentRequests: ["stage9f", 3], shiftSwap: ["stage9g", 1] } as const;
type Switch = keyof typeof STAGES;
const SWITCHES = Object.keys(STAGES) as Switch[];
type T = { Resources: Record<string, any>; [k: string]: any };
const synth = (extra: Partial<Record<Switch, boolean>>): T => {
  const cfg = { ...ENVIRONMENTS.prod, features: { ...ENVIRONMENTS.prod.features, serviceDelivery: true, serviceDeliveryAccess: "all", ...extra } } as OgeviaEnvironmentConfig;
  const p = buildOgeviaApp(newApp(), cfg, "plan").find((x) => x.stack.stackName.endsWith("-ServiceVerificationApi"))!;
  return JSON.parse(JSON.stringify(Template.fromStack(p.stack).toJSON()));
};
let dir = ""; let base: T; const on = {} as Record<Switch, T>;
const gate = (stage: string, live: T, now: T, expectMode: "off" | "on" | "post") => {
  const f = (n: string, t: T) => { const p = join(dir, n); writeFileSync(p, JSON.stringify(t)); return p; };
  const r = spawnSync("python3", [join(TC, "diff_gate_rt2.py"), "--stage", stage, "--live", f("l.json", live), "--new", f("n.json", now), "--expect", expectMode, "--sd-access", "all"], { encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr };
};
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "jan-gate-")); base = synth({}); for (const s of SWITCHES) on[s] = synth({ [s]: true }); }, 240_000);

describe("diff_gate_rt2.py January cleanup stages", () => {
  it.each(SWITCHES)("%s: its stage accepts exactly its own routes, and only when turned on", (s) => {
    const [stage, n] = STAGES[s];
    const r = gate(stage, base, on[s], "on"); expect(r.out).toContain(`routes added: ${n} `); expect(r.code, r.out).toBe(0);
    expect(gate(stage, base, base, "off").code).toBe(0);
    expect(gate(stage, base, on[s], "off").code).toBe(1);
    expect(gate(stage, on[s], on[s], "post").code).toBe(0);
    expect(gate("stage9a", base, on[s], "on").code).toBe(1);   // the code-only stage turns nothing on
  });
  it("refuses another switch's routes", () => { expect(gate("stage9c", base, on.officeProfile, "on").code).toBe(1); });
  it("the switch script names each switch with the same stage and route count", () => {
    const sh = readFileSync(join(TC, "TEST_R2_N8_SWITCH.sh"), "utf8");
    for (const [s, [stage, n]] of Object.entries(STAGES)) expect(sh).toMatch(new RegExp(`\\n  ${s}\\)\\s+STAGE=${stage}; NEW_ROUTES=${n};`));
  });
});
