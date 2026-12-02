// production-email-release.py against REAL synthesized templates: the reviewed email delta (function, bounce path, three Handler variables, accepted Handler code) and the egress endpoint-policy
// delta are accepted; anything wider is refused. Nothing touches AWS.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, it } from "vitest";
import { buildOgeviaApp } from "../lib/app.js";
import { ENVIRONMENTS, type OgeviaEnvironmentConfig } from "../lib/config.js";
import { newApp } from "./helpers.js";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const PLAN = join(ROOT, "infra/aws/scripts/production-email-release.py");
const ACC = "arn:aws:ses:us-west-2:300094796789:identity/";
const ADDRS = ["a.example@example.test", "b.example@example.test"];
const ALLOW = ADDRS.join(",");
const PRD_FN = "arn:aws:lambda:us-west-2:300094796789:function:Ogevia-prd-NotificationEmail";
type T = { Resources: Record<string, any>; [k: string]: any };
const prdWith = (email: boolean): OgeviaEnvironmentConfig => ({ ...ENVIRONMENTS.prd,
  features: { ...ENVIRONMENTS.prd.features, bulkImport: true, staffDuplicates: true, notifications: true, openShiftSms: true, serviceLocation: true, readinessOverrides: true, homeLabels: true, authorizationWorklist: true, signatureEmail: true, serviceAddresses: true, caregiverSignIn: true, coverageReadiness: true, seriesDecisions: true, importRollback: true, operationsReadiness: true },
  ...(email ? { notificationEmail: { from: "Ogevia <scheduling@ogevia.example>", replyTo: ADDRS[0], sesIdentityArn: ACC + "ogevia.example", allowedRecipients: ADDRS, recipientIdentityArns: ADDRS.map((a) => ACC + a), bounceHandling: true } } : {}) }) as unknown as OgeviaEnvironmentConfig;
const synthAll = (cfg: OgeviaEnvironmentConfig): Record<string, T> => Object.fromEntries(buildOgeviaApp(newApp(), cfg, "plan").map((p) => [p.stack.stackName, JSON.parse(JSON.stringify(Template.fromStack(p.stack).toJSON())) as T]));
const synthEgress = (email: boolean): T => {   // the TEST-owned shared stack, with production's config edited as the script's synthesis does
  const real = ENVIRONMENTS.prd; (ENVIRONMENTS as any).prd = prdWith(email);
  try { return synthAll(ENVIRONMENTS.prod)["Ogevia-prod-NetworkEgress"]!; } finally { (ENVIRONMENTS as any).prd = real; }
};
const clone = <X>(x: X): X => JSON.parse(JSON.stringify(x));
const keyOf = (t: T, type: string, prefix = "") => Object.keys(t.Resources).find((k) => t.Resources[k].Type === type && k.startsWith(prefix))!;
let dir = ""; let BASE: T, ON: T, LIVE: T, EG_BASE: T, EG_ON: T, EG_LIVE: T;
const file = (n: string, t: unknown) => { const p = join(dir, n); writeFileSync(p, JSON.stringify(t)); return p; };
const run = (...a: string[]) => { const r = spawnSync("python3", ["-I", PLAN, ...a], { encoding: "utf8", env: { ...process.env, OGEVIA_UX_SOURCE_ROOT: ROOT } }); return { code: r.status, out: r.stdout + r.stderr }; };
const delta = (live: T, base: T, on: T, test: T, allow = ALLOW) => run("delta", file("l.json", live), file("b.json", base), file("o.json", on), file("t.json", test), join(dir, "out.json"), allow);
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "prd-email-"));
  BASE = synthAll(prdWith(false))["Ogevia-prd-ServiceVerificationApi"]!; ON = synthAll(prdWith(true))["Ogevia-prd-ServiceVerificationApi"]!;
  LIVE = clone(BASE); LIVE.Resources[keyOf(LIVE, "AWS::Lambda::Function", "Handler")].Properties.Code.S3Key = "0".repeat(64) + ".zip";   // production still runs older code
  EG_BASE = synthEgress(false); EG_ON = synthEgress(true); EG_LIVE = clone(EG_BASE);
}, 300_000);

describe("production email delta (API stack)", () => {
  it("accepts exactly the reviewed delta and puts the TEST-accepted Handler code on the live template", () => {
    const r = delta(LIVE, BASE, ON, ON); expect(r.code, r.out).toBe(0);
    const out = JSON.parse(readFileSync(join(dir, "out.json"), "utf8")) as T;
    const h = keyOf(out, "AWS::Lambda::Function", "Handler");
    expect(out.Resources[h].Properties.Code).toEqual(ON.Resources[h].Properties.Code);
    expect(out.Resources[h].Properties.Environment.Variables.EMAIL_FUNCTION_NAME).toBe("Ogevia-prd-NotificationEmail");
    expect(Object.keys(out.Resources).length).toBe(Object.keys(LIVE.Resources).length + 14);
    expect(Object.values(out.Resources).filter((x: any) => x.Type === "AWS::ApiGatewayV2::Route").length).toBe(Object.values(LIVE.Resources).filter((x: any) => x.Type === "AWS::ApiGatewayV2::Route").length);
  });
  it("ignores the CDKMetadata resource that a real `cdk synth` adds and that differs between the two syntheses", () => {
    const base = clone(BASE), on = clone(ON); base.Resources.CDKMetadata = { Type: "AWS::CDK::Metadata", Properties: { Analytics: "v2:a" } }; on.Resources.CDKMetadata = { Type: "AWS::CDK::Metadata", Properties: { Analytics: "v2:b" } };
    const r = delta(LIVE, base, on, ON); expect(r.code, r.out).toBe(0);
  });
  it("refuses a different allow-list, an empty one, and a wildcard", () => {
    expect(delta(LIVE, BASE, ON, ON, "a.example@example.test,c.example@example.test").code).toBe(1);
    expect(delta(LIVE, BASE, ON, ON, "").code).toBe(1);
    expect(delta(LIVE, BASE, ON, ON, "*").code).toBe(1);
  });
  it("refuses code that is not the code deployed on TEST, an extra resource, a widened permission, an alarm action, an unencrypted topic and an extra Handler change", () => {
    const other = clone(ON); other.Resources[keyOf(other, "AWS::Lambda::Function", "Handler")].Properties.Code.S3Key = "1".repeat(64) + ".zip"; expect(delta(LIVE, BASE, ON, other).code).toBe(1);
    const extra = clone(ON); extra.Resources.ExtraTopic = { Type: "AWS::SNS::Topic", Properties: {} }; expect(delta(LIVE, BASE, extra, ON).code).toBe(1);
    const wide = clone(ON); wide.Resources[keyOf(wide, "AWS::IAM::ManagedPolicy", "EmailPolicy")].Properties.PolicyDocument.Statement[0].Action = "ses:*"; expect(delta(LIVE, BASE, wide, ON).code).toBe(1);
    const star = clone(ON); star.Resources[keyOf(star, "AWS::IAM::ManagedPolicy", "EmailPolicy")].Properties.PolicyDocument.Statement[0].Resource = "*"; expect(delta(LIVE, BASE, star, ON).code).toBe(1);
    const act = clone(ON); act.Resources[keyOf(act, "AWS::CloudWatch::Alarm")].Properties.AlarmActions = ["x"]; expect(delta(LIVE, BASE, act, ON).code).toBe(1);
    const nokey = clone(ON); delete nokey.Resources[keyOf(nokey, "AWS::SNS::Topic")].Properties.KmsMasterKeyId; expect(delta(LIVE, BASE, nokey, ON).code).toBe(1);
    const env = clone(ON); env.Resources[keyOf(env, "AWS::Lambda::Function", "Handler")].Properties.Environment.Variables.SMS_MODE = "live"; expect(delta(LIVE, BASE, env, ON).code).toBe(1);
  });
  it("refuses a live template that already has the Handler variables, or is not production, and a wrong route count", () => {
    const done = clone(LIVE); done.Resources[keyOf(done, "AWS::Lambda::Function", "Handler")].Properties.Environment.Variables.EMAIL_FUNCTION_NAME = "x"; expect(delta(done, BASE, ON, ON).code).toBe(1);
    const notPrd = clone(LIVE); notPrd.Resources[keyOf(notPrd, "AWS::Lambda::Function", "Handler")].Properties.Environment.Variables.DB_NAME = "ogevia_sv_test"; expect(delta(notPrd, BASE, ON, ON).code).toBe(1);
    expect(run("routes", file("o.json", ON), "1").code).toBe(1);
  });
  it("change set: accepts the reviewed shape, refuses a deletion, a replacement, an extra addition and a missing Handler change", () => {
    const adds = Object.entries({ "AWS::Logs::LogGroup": 1, "AWS::IAM::Role": 1, "AWS::IAM::ManagedPolicy": 1, "AWS::Lambda::Function": 1, "AWS::KMS::Key": 1, "AWS::KMS::Alias": 1, "AWS::SNS::Topic": 1, "AWS::SNS::TopicPolicy": 1, "AWS::SES::ConfigurationSet": 1, "AWS::SES::ConfigurationSetEventDestination": 1, "AWS::CloudWatch::Alarm": 2, "AWS::Lambda::Permission": 1, "AWS::SNS::Subscription": 1 })
      .flatMap(([type, n]) => Array.from({ length: n }, (_, i) => ({ ResourceChange: { Action: "Add", ResourceType: type, LogicalResourceId: `${type}${i}` } })));
    const mods = [{ ResourceChange: { Action: "Modify", ResourceType: "AWS::Lambda::Function", LogicalResourceId: "Handler886CB40B", Replacement: "False", Scope: ["Properties"], Details: [{ Target: { Attribute: "Properties", Name: "Environment" } }, { Target: { Attribute: "Properties", Name: "Code" } }] } },
      { ResourceChange: { Action: "Modify", ResourceType: "AWS::IAM::ManagedPolicy", LogicalResourceId: "HandlerPolicy7544C855", Replacement: "False", Scope: ["Properties"], Details: [] } }];
    const cs = (changes: unknown[]) => ({ Status: "CREATE_COMPLETE", ExecutionStatus: "AVAILABLE", Changes: changes });
    expect(run("changes", file("cs.json", cs([...adds, ...mods]))).code).toBe(0);
    expect(run("changes", file("cs.json", cs([...adds, ...mods, { ResourceChange: { Action: "Remove", ResourceType: "AWS::Lambda::Function", LogicalResourceId: "X" } }]))).code).toBe(1);
    expect(run("changes", file("cs.json", cs([...adds, { ResourceChange: { ...mods[0]!.ResourceChange, Replacement: "True" } }, mods[1]]))).code).toBe(1);
    expect(run("changes", file("cs.json", cs([...adds, { ResourceChange: { Action: "Add", ResourceType: "AWS::SNS::Topic", LogicalResourceId: "Extra" } }, ...mods]))).code).toBe(1);
    expect(run("changes", file("cs.json", cs([...adds, ...mods.slice(1)]))).code).toBe(1);
  });
});

describe("production email egress delta (TEST-owned endpoint policy)", () => {
  it("adds exactly the production email function ARN to the Lambda endpoint policy", () => {
    const r = run("egress-delta", file("el.json", EG_LIVE), file("eb.json", EG_BASE), file("eo.json", EG_ON), join(dir, "eout.json"), PRD_FN); expect(r.code, r.out).toBe(0);
    const out = JSON.parse(readFileSync(join(dir, "eout.json"), "utf8")) as T; const id = keyOf(out, "AWS::EC2::VPCEndpoint", "LambdaEndpoint");
    expect(out.Resources[id].Properties.PolicyDocument.Statement[0].Resource).toContain(PRD_FN);
    expect(Object.keys(out.Resources)).toEqual(Object.keys(EG_LIVE.Resources));
  });
  it("refuses another ARN, an already-admitted function, and any other egress change", () => {
    expect(run("egress-delta", file("el.json", EG_LIVE), file("eb.json", EG_BASE), file("eo.json", EG_ON), join(dir, "x.json"), PRD_FN.replace("prd", "zzz")).code).toBe(1);
    const done = clone(EG_LIVE); done.Resources[keyOf(done, "AWS::EC2::VPCEndpoint", "LambdaEndpoint")].Properties.PolicyDocument.Statement[0].Resource.push(PRD_FN);
    expect(run("egress-delta", file("el.json", done), file("eb.json", EG_BASE), file("eo.json", EG_ON), join(dir, "x.json"), PRD_FN).code).toBe(1);
    const sg = clone(EG_ON); sg.Resources[keyOf(sg, "AWS::EC2::SecurityGroup")].Properties.GroupDescription = "changed";
    expect(run("egress-delta", file("el.json", EG_LIVE), file("eb.json", EG_BASE), file("eo.json", sg), join(dir, "x.json"), PRD_FN).code).toBe(1);
  });
  it("change set: one in-place endpoint modification only", () => {
    const one = (o: object) => ({ Status: "CREATE_COMPLETE", ExecutionStatus: "AVAILABLE", Changes: [{ ResourceChange: { Action: "Modify", ResourceType: "AWS::EC2::VPCEndpoint", LogicalResourceId: "L", Replacement: "False", Scope: ["Properties"], Details: [{ Target: { Attribute: "Properties", Name: "PolicyDocument" } }], ...o } }] });
    expect(run("egress-changes", file("c.json", one({}))).code).toBe(0);
    expect(run("egress-changes", file("c.json", one({ Replacement: "True" }))).code).toBe(1);
    expect(run("egress-changes", file("c.json", one({ Details: [{ Target: { Attribute: "Properties", Name: "SubnetIds" } }] }))).code).toBe(1);
    expect(run("egress-changes", file("c.json", { Status: "CREATE_COMPLETE", ExecutionStatus: "AVAILABLE", Changes: [] })).code).toBe(1);
  });
});

describe("production-email-release.sh config edit (the script's own synthesis step)", () => {
  const script = readFileSync(join(ROOT, "infra/aws/scripts/production-email-release.sh"), "utf8");
  const py = /edit_config\(\) \{ python3 -I - [^\n]*<<'PY'\n([\s\S]*?)\nPY\n/.exec(script)![1]!;
  const edit = (on: string): { code: number | null; text: string } => {
    const cfg = join(mkdtempSync(join(tmpdir(), "prd-edit-")), "config.ts"); copyFileSync(join(ROOT, "infra/aws/lib/config.ts"), cfg);
    const r = spawnSync("python3", ["-I", "-", cfg, on, "SoCal Care Services <admin@socalcareservices.com>", "admin@socalcareservices.com", "arn:aws:ses:us-west-2:300094796789:identity/admin@socalcareservices.com", "admin@socalcareservices.com,socalcaresservices@gmail.com"], { input: py, encoding: "utf8" });
    return { code: r.status, text: readFileSync(cfg, "utf8") };
  };
  it("the words the script passes to synth_to (on, off) are the words the edit understands: ON adds the email block and bounce handling, OFF adds none", () => {
    const passed = [...script.matchAll(/synth_to "\$E[GM]\/(base|all)" (on|off) /g)].map((m) => `${m[1]}:${m[2]}`);
    expect(new Set(passed)).toEqual(new Set(["base:off", "all:on"]));
    const on = edit("on"); expect(on.code).toBe(0); expect(on.text).toContain("bounceHandling: true"); expect(on.text).toContain('allowedRecipients: ["admin@socalcareservices.com", "socalcaresservices@gmail.com"]');
    const off = edit("off"); expect(off.code).toBe(0); expect(off.text).not.toContain("bounceHandling: true"); expect(off.text).toContain("operationsReadiness: true");
  });
  it("refuses any other word instead of silently doing nothing", () => { expect(edit("true").code).not.toBe(0); expect(edit("").code).not.toBe(0); });
});
