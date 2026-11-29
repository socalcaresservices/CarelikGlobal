// diff_gate_rt2.py stage8f (emailRecipient) against REAL synthesized templates: the email function's allow-list gains ONE address at the end and its send permission gains that address's SES identity, and nothing else. Nothing touches AWS.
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
const ACC = "arn:aws:ses:us-west-2:300094796789:identity/";
const synth = (extras: string[]): T => {
  const addrs = ["admin.example.test", ...extras].map((x) => (x.includes("@") ? x : `${x}@example.test`));
  const cfg = { ...ENVIRONMENTS.prod, features: { ...ENVIRONMENTS.prod.features, requestCleanup: true, offices: true, officeAssignments: true, assignmentHistory: true, notifications: true },
    notificationEmail: { from: "Ogevia <scheduling@ogevia.example>", replyTo: addrs[0], sesIdentityArn: ACC + "ogevia.example", allowedRecipients: addrs, recipientIdentityArns: addrs.map((a) => ACC + a) } } as unknown as OgeviaEnvironmentConfig;
  const p = buildOgeviaApp(newApp(), cfg, "plan").find((x) => x.stack.stackName.endsWith("-ServiceVerificationApi"))!;
  return JSON.parse(JSON.stringify(Template.fromStack(p.stack).toJSON()));
};
type T = { Resources: Record<string, any>; [k: string]: any };
let dir = "";
const file = (name: string, t: T) => { const p = join(dir, name); writeFileSync(p, JSON.stringify(t)); return p; };
const run = (live: T, now: T, expect: "off" | "on" | "post") => {
  const r = spawnSync("python3", [GATE, "--stage", "stage8f", "--live", file("live.json", live), "--new", file("new.json", now), "--expect", expect], { encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr };
};
const clone = (t: T): T => JSON.parse(JSON.stringify(t));
let LIVE: T, ON: T;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rt2-gate8f-")); LIVE = synth(["footietree"]); ON = synth(["footietree", "gegemails"]); }, 180_000);
const emailFn = (t: T) => Object.entries(t.Resources).find(([k, r]) => r.Type === "AWS::Lambda::Function" && k.startsWith("EmailHandler"))![1] as any;
const emailPolicy = (t: T) => Object.entries(t.Resources).find(([k, r]) => r.Type === "AWS::IAM::ManagedPolicy" && k.startsWith("EmailPolicy"))![1] as any;

describe("stage8f gate", () => {
  it("the real templates differ in exactly the allow-list and the send permission", () => {
    expect(emailFn(LIVE).Properties.Environment.Variables.SES_ALLOWED_RECIPIENTS).toBe("admin.example.test@example.test,footietree@example.test");
    expect(emailFn(ON).Properties.Environment.Variables.SES_ALLOWED_RECIPIENTS.split(",")).toHaveLength(3);
  });
  it("accepts OFF (no difference), ON (one address added to both), and POST", () => {
    expect(run(LIVE, LIVE, "off").code).toBe(0);
    const on = run(LIVE, ON, "on"); expect(on.code, on.out).toBe(0);
    expect(run(ON, ON, "post").code).toBe(0);
  });
  it("refuses: two addresses added, an address added at the front, only one of the two changes, or a change to anything else", () => {
    const two = synth(["footietree", "gegemails", "third"]);
    expect(run(LIVE, two, "on").code).toBe(1);
    const front = clone(ON); const v = emailFn(front).Properties.Environment.Variables; const parts = v.SES_ALLOWED_RECIPIENTS.split(","); v.SES_ALLOWED_RECIPIENTS = [parts[0], parts[2], parts[1]].join(",");
    expect(run(LIVE, front, "on").code).toBe(1);
    const onlyList = clone(ON); emailPolicy(onlyList).Properties = clone(LIVE).Resources[Object.keys(LIVE.Resources).find((k) => k.startsWith("EmailPolicy"))!].Properties;
    expect(run(LIVE, onlyList, "on").code).toBe(1);
    const wide = clone(ON); emailPolicy(wide).Properties.PolicyDocument.Statement.find((s: any) => s.Sid === "SendFromOneIdentity").Action = "ses:*";
    expect(run(LIVE, wide, "on").code).toBe(1);
    const other = clone(ON); const role = Object.keys(other.Resources).find((x) => other.Resources[x].Type === "AWS::IAM::Role")!; other.Resources[role].Properties.Description = "changed";
    expect(run(LIVE, other, "on").code).toBe(1);
  });
});
