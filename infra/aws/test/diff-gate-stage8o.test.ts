// diff_gate_rt2.py stage8o (email bounce and complaint handling, 0134) against REAL synthesized templates: exactly the bounce resources, the email function's configuration-set variable and permission,
// and the Handler's EMAIL_EVENTS_TOPIC_ARN; anything else is refused. Nothing touches AWS.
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
type T = { Resources: Record<string, any>; [k: string]: any };
const synth = (bounce: boolean): T => {
  const addrs = ["admin.example.test@example.test", "cg.example.test@example.test"];
  const cfg = { ...ENVIRONMENTS.prod, features: { ...ENVIRONMENTS.prod.features, requestCleanup: true, offices: true, officeAssignments: true, assignmentHistory: true, notifications: true },
    notificationEmail: { from: "Ogevia <scheduling@ogevia.example>", replyTo: addrs[0], sesIdentityArn: ACC + "ogevia.example", allowedRecipients: addrs, recipientIdentityArns: addrs.map((a) => ACC + a), ...(bounce ? { bounceHandling: true } : {}) } } as unknown as OgeviaEnvironmentConfig;
  const p = buildOgeviaApp(newApp(), cfg, "plan").find((x) => x.stack.stackName.endsWith("-ServiceVerificationApi"))!;
  return JSON.parse(JSON.stringify(Template.fromStack(p.stack).toJSON()));
};
let dir = ""; let LIVE: T, ON: T;
const file = (name: string, t: T) => { const p = join(dir, name); writeFileSync(p, JSON.stringify(t)); return p; };
const run = (live: T, now: T, expect: "off" | "on" | "post") => { const r = spawnSync("python3", [GATE, "--stage", "stage8o", "--live", file("live.json", live), "--new", file("new.json", now), "--expect", expect], { encoding: "utf8" }); return { code: r.status, out: r.stdout + r.stderr }; };
const clone = (t: T): T => JSON.parse(JSON.stringify(t));
const keyOf = (t: T, type: string, prefix = "") => Object.keys(t.Resources).find((k) => t.Resources[k].Type === type && k.startsWith(prefix))!;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rt2-gate8o-")); LIVE = synth(false); ON = synth(true); }, 180_000);

describe("stage8o gate (bounce handling)", () => {
  it("accepts OFF (no difference), ON (exactly the bounce changes) and POST", () => {
    expect(run(LIVE, LIVE, "off").code).toBe(0);
    const on = run(LIVE, ON, "on"); expect(on.code, on.out).toBe(0);
    expect(run(ON, ON, "post").code).toBe(0);
  });
  it("refuses the bounce template as OFF, and a difference after deployment", () => {
    expect(run(LIVE, ON, "off").code).toBe(1);
    expect(run(LIVE, ON, "post").code).toBe(1);
  });
  it("refuses an extra resource, a missing piece, an alarm with an action, a topic without a key, and a widened permission", () => {
    const extra = clone(ON); extra.Resources.EmailExtraTopic = { Type: "AWS::SNS::Topic", Properties: { KmsMasterKeyId: "x" } }; expect(run(LIVE, extra, "on").code).toBe(1);
    const noDest = clone(ON); delete noDest.Resources[keyOf(noDest, "AWS::SES::ConfigurationSetEventDestination")]; expect(run(LIVE, noDest, "on").code).toBe(1);
    const act = clone(ON); act.Resources[keyOf(act, "AWS::CloudWatch::Alarm")].Properties.AlarmActions = ["arn:aws:sns:us-west-2:300094796789:x"]; expect(run(LIVE, act, "on").code).toBe(1);
    const nokey = clone(ON); delete nokey.Resources[keyOf(nokey, "AWS::SNS::Topic")].Properties.KmsMasterKeyId; expect(run(LIVE, nokey, "on").code).toBe(1);
    const wide = clone(ON); wide.Resources[keyOf(wide, "AWS::IAM::ManagedPolicy", "EmailPolicy")].Properties.PolicyDocument.Statement.find((s: any) => s.Sid === "SendFromOneIdentity").Action = "ses:*"; expect(run(LIVE, wide, "on").code).toBe(1);
    const wild = clone(ON); const st = wild.Resources[keyOf(wild, "AWS::IAM::ManagedPolicy", "EmailPolicy")].Properties.PolicyDocument.Statement.find((s: any) => s.Sid === "SendFromOneIdentity"); st.Resource = [...st.Resource, "*"]; expect(run(LIVE, wild, "on").code).toBe(1);
  });
  it("refuses another change to the Handler environment, the email function, or any other resource", () => {
    const env = clone(ON); env.Resources[keyOf(env, "AWS::Lambda::Function", "Handler")].Properties.Environment.Variables.SMS_MODE = "live"; expect(run(LIVE, env, "on").code).toBe(1);
    const fn = clone(ON); fn.Resources[keyOf(fn, "AWS::Lambda::Function", "EmailHandler")].Properties.Environment.Variables.SES_ALLOWED_RECIPIENTS += ",x@example.test"; expect(run(LIVE, fn, "on").code).toBe(1);
    const other = clone(ON); const role = keyOf(other, "AWS::IAM::Role"); other.Resources[role].Properties.Description = "changed"; expect(run(LIVE, other, "on").code).toBe(1);
    const topicArn = clone(ON); topicArn.Resources[keyOf(topicArn, "AWS::Lambda::Function", "Handler")].Properties.Environment.Variables.EMAIL_EVENTS_TOPIC_ARN = "arn:aws:sns:us-west-2:300094796789:other"; expect(run(LIVE, topicArn, "on").code).toBe(1);
  });
});
