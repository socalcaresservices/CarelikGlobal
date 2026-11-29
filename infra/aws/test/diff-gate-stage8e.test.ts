// diff_gate_rt2.py stage8e (caregiverSignIn) against REAL synthesized templates: exactly the nine routes, new code assets, and exactly ONE added identity-policy statement. Nothing touches AWS.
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
type T = { Resources: Record<string, any>; [k: string]: any };
const synth = (caregiverSignIn: boolean): T => {
  const cfg = { ...ENVIRONMENTS.prod, features: { ...ENVIRONMENTS.prod.features, caregiverSignIn } } as OgeviaEnvironmentConfig;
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
let dir = "";
const file = (name: string, t: T) => { const p = join(dir, name); writeFileSync(p, JSON.stringify(t)); return p; };
const run = (live: T, now: T, expect: "off" | "on" | "post") => {
  const r = spawnSync("python3", [GATE, "--stage", "stage8e", "--live", file("live.json", live), "--new", file("new.json", now), "--expect", expect], { encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr };
};
let LIVE: T, OFF: T, ON: T;
const policy = (t: T) => Object.entries(t.Resources).find(([k, r]) => r.Type === "AWS::IAM::ManagedPolicy" && k.startsWith("IdentityPolicy"))![1] as any;
const clone = (t: T): T => JSON.parse(JSON.stringify(t));
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rt2-gate8e-")); LIVE = assets(synth(false), "old"); OFF = assets(synth(false), "new"); ON = assets(synth(true), "new"); }, 180_000);

describe("stage8e gate", () => {
  it("accepts: OFF (code assets only), ON (nine routes + one identity statement), and POST (no difference)", () => {
    expect(run(LIVE, OFF, "off").code).toBe(0);
    const on = run(LIVE, ON, "on"); expect(on.code, on.out).toBe(0); expect(on.out).toContain("routes added: 9");
    expect(run(ON, ON, "post").code).toBe(0);
  });
  it("refuses an identity policy that gained any other action, a second statement, or a different resource", () => {
    const wide = clone(ON); policy(wide).Properties.PolicyDocument.Statement.find((s: any) => s.Sid === "ReplaceUnusedInvitationsAndVerifiedEmails").Action.push("cognito-idp:AdminSetUserPassword");
    expect(run(LIVE, wide, "on").code).toBe(1);
    const two = clone(ON); policy(two).Properties.PolicyDocument.Statement.push({ Sid: "More", Effect: "Allow", Action: ["cognito-idp:AdminAddUserToGroup"], Resource: "*" });
    expect(run(LIVE, two, "on").code).toBe(1);
    const star = clone(ON); policy(star).Properties.PolicyDocument.Statement.find((s: any) => s.Sid === "ReplaceUnusedInvitationsAndVerifiedEmails").Resource = "*";
    expect(run(LIVE, star, "on").code).toBe(1);
  });
  it("refuses the identity policy changing while the switch is OFF, a missing route, or any other changed resource", () => {
    const sneaky = clone(OFF); policy(sneaky).Properties.PolicyDocument.Statement.push({ Sid: "Sneaky", Effect: "Allow", Action: ["cognito-idp:AdminDeleteUser"], Resource: "*" });
    expect(run(LIVE, sneaky, "off").code).toBe(1);
    const fewer = clone(ON); const k = Object.keys(fewer.Resources).find((x) => fewer.Resources[x].Type === "AWS::ApiGatewayV2::Route" && fewer.Resources[x].Properties.RouteKey === "POST /v1/me/signin-email/{token}/confirm")!; delete fewer.Resources[k];
    expect(run(LIVE, fewer, "on").code).toBe(1);
    const other = clone(ON); const role = Object.keys(other.Resources).find((x) => other.Resources[x].Type === "AWS::IAM::Role")!; other.Resources[role].Properties.Description = "changed";
    expect(run(LIVE, other, "on").code).toBe(1);
  });
});
