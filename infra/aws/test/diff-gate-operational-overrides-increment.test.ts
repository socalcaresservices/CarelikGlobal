// diff_gate_rt2.py stage8y: the operational override and care report increment on an environment where serviceDelivery is ALREADY ON. REAL templates synthesized from this repository; "live" is the same stack
// without the four operational-override and care-report routes and with the older Handler code. Nothing touches AWS.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, it } from "vitest";
import { buildOgeviaApp } from "../lib/app.js";
import { ENVIRONMENTS, type OgeviaEnvironmentConfig } from "../lib/config.js";
import { newApp } from "./helpers.js";

const GATE = fileURLToPath(new URL("../../../docs/releases/2026-11-20-test-plan/toolchain/diff_gate_rt2.py", import.meta.url));
const BUCKET = "cdk-hnb659fds-assets-300094796789-us-west-2";
const CC = new Set(["GET /v1/operational-overrides", "POST /v1/operational-overrides/commands", "GET /v1/care-reports", "POST /v1/care-reports/commands"]);
type T = { Resources: Record<string, any>; [k: string]: any };
const synth = (access: "owner" | "management" | "all"): T => {
  const cfg = { ...ENVIRONMENTS.prod, features: { ...ENVIRONMENTS.prod.features, requestCleanup: true, offices: true, officeAssignments: true, assignmentHistory: true, serviceDelivery: true, serviceDeliveryAccess: access } } as OgeviaEnvironmentConfig;
  const p = buildOgeviaApp(newApp(), cfg, "plan").find((x) => x.stack.stackName.endsWith("-ServiceVerificationApi"))!;
  return JSON.parse(JSON.stringify(Template.fromStack(p.stack).toJSON()));
};
const assets = (t: T, tag: string): T => {
  const c: T = JSON.parse(JSON.stringify(t));
  for (const [k, r] of Object.entries(c.Resources)) if (r.Type === "AWS::Lambda::Function" && (k.startsWith("Handler") || k.startsWith("IdentityHandler"))) {
    r.Properties.Code = { S3Bucket: BUCKET, S3Key: `${tag}-${k}.zip` }; r.Metadata = { ...(r.Metadata ?? {}), "aws:asset:path": `asset.${tag}` };
  }
  return c;
};
const withoutCc = (t: T): T => { const c: T = JSON.parse(JSON.stringify(t)); for (const [k, r] of Object.entries(c.Resources)) if (r.Type === "AWS::ApiGatewayV2::Route" && CC.has(r.Properties?.RouteKey)) delete c.Resources[k]; return c; };
let dir = "";
const gate = (live: T, now: T, expect: "on" | "post", access = "owner") => {
  const f = (n: string, t: T) => { const p = join(dir, n); writeFileSync(p, JSON.stringify(t)); return p; };
  const r = spawnSync("python3", [GATE, "--stage", "stage8y", "--live", f("l.json", live), "--new", f("n.json", now), "--expect", expect, "--sd-access", access], { encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr };
};
let LIVE_OWNER: T, NEW_OWNER: T, NEW_ALL: T;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "oo-inc-")); LIVE_OWNER = assets(withoutCc(synth("owner")), "old"); NEW_OWNER = assets(synth("owner"), "new"); NEW_ALL = assets(synth("all"), "new"); }, 120_000);

describe("diff_gate_rt2.py stage8y (Concurrent Care increment, serviceDelivery already ON)", () => {
  it("accepts exactly the four routes plus new Handler code, access staying owner", () => {
    const r = gate(LIVE_OWNER, NEW_OWNER, "on"); expect(r.out).toContain("EXPECTED-ONLY: YES (stage8y, on)"); expect(r.code).toBe(0);
  });
  it("accepts the access change to the value named with --sd-access, and refuses any other value", () => {
    expect(gate(LIVE_OWNER, NEW_ALL, "on", "all").code).toBe(0);
    expect(gate(LIVE_OWNER, NEW_ALL, "on", "owner").code).toBe(1);
    expect(gate(LIVE_OWNER, NEW_OWNER, "on", "all").code).toBe(1);
  });
  it("refuses a missing route, an extra resource and a changed unrelated resource", () => {
    const missing = JSON.parse(JSON.stringify(NEW_OWNER)) as T;
    for (const [k, r] of Object.entries(missing.Resources)) if (r.Type === "AWS::ApiGatewayV2::Route" && r.Properties?.RouteKey === "GET /v1/care-reports") delete missing.Resources[k];
    expect(gate(LIVE_OWNER, missing, "on").code).toBe(1);
    const extra = JSON.parse(JSON.stringify(NEW_OWNER)) as T; extra.Resources.Extra = { Type: "AWS::SQS::Queue", Properties: {} };
    expect(gate(LIVE_OWNER, extra, "on").code).toBe(1);
    const other = JSON.parse(JSON.stringify(NEW_OWNER)) as T; const h = Object.entries(other.Resources).find(([k, r]) => k.startsWith("Handler") && r.Type === "AWS::Lambda::Function")![1];
    h.Properties.Environment.Variables.EXTRA_VAR = "x";
    expect(gate(LIVE_OWNER, other, "on").code).toBe(1);
  });
  it("after deployment there must be no difference at all", () => {
    expect(gate(NEW_OWNER, NEW_OWNER, "post").code).toBe(0);
    expect(gate(LIVE_OWNER, NEW_OWNER, "post").code).toBe(1);
  });
});
