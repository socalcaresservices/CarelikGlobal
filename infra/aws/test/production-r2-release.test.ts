// production-r2-release.{py,sh}: Release 2 production code/web steps. Nothing touches AWS; stand-in `aws`; the plan is exercised on synthetic templates.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const plan = join(root, "infra/aws/scripts/production-r2-release.py");
const sh = join(root, "infra/aws/scripts/production-r2-release.sh");
const ASSETS = "cdk-hnb659fds-assets-300094796789-us-west-2";
const tpl = (key: string, env = "prd", db = "ogevia_prd", routes = ["GET /v1/me"]) => ({
  Parameters: {},
  Resources: {
    Handler886CB40B: { Type: "AWS::Lambda::Function", Properties: { Runtime: "nodejs24.x", Code: { S3Bucket: ASSETS, S3Key: key },
      Environment: { Variables: { DB_NAME: db, OGEVIA_ENV: env, DB_HOST: "ogevia-prod-postgres.c50cageec7mv.us-west-2.rds.amazonaws.com", COGNITO_USER_POOL_ID: "us-west-2_FHJoX71ca" } } } },
    ...Object.fromEntries(routes.map((k, i) => [`R${i}`, { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: k } }])),
  },
});
const py = (args: string[]) => spawnSync("python3", ["-I", plan, ...args], { encoding: "utf8", env: { OGEVIA_UX_SOURCE_ROOT: root, PATH: process.env.PATH ?? "" } });
function files(live: unknown, test: unknown) {
  const d = mkdtempSync(join(tmpdir(), "r2plan-")); writeFileSync(join(d, "live.json"), JSON.stringify(live)); writeFileSync(join(d, "test.json"), JSON.stringify(test)); return d;
}

it("patch replaces ONLY the Handler Code with the TEST asset and keeps the routes", () => {
  const d = files(tpl("old.zip"), tpl("new.zip", "prod", "ogevia_sv_test"));
  try {
    const r = py(["patch", join(d, "live.json"), join(d, "test.json"), join(d, "out.json"), "1"]);
    expect(r.status, r.stderr).toBe(0);
    const out = JSON.parse(readFileSync(join(d, "out.json"), "utf8"));
    expect(out.Resources.Handler886CB40B.Properties.Code.S3Key).toBe("new.zip");
    expect(out.Resources.Handler886CB40B.Properties.Environment.Variables.DB_NAME).toBe("ogevia_prd");
  } finally { rmSync(d, { recursive: true, force: true }); }
});
it("patch refuses a wrong route count, an already-current production, and a non-production live template", () => {
  const cases: Array<[unknown, string, string]> = [
    [tpl("old.zip"), "2", "route count"],
    [tpl("new.zip"), "1", "already on this code"],
    [tpl("old.zip", "prod", "ogevia_sv_test"), "1", "not the production Handler"],
  ];
  for (const [live, routes, why] of cases) {
    const d = files(live, tpl("new.zip", "prod", "ogevia_sv_test"));
    try { const r = py(["patch", join(d, "live.json"), join(d, "test.json"), join(d, "out.json"), routes]); expect(r.status, why).not.toBe(0); expect(r.stderr).toContain(why.split(" ")[0] === "route" ? "route count" : why); } finally { rmSync(d, { recursive: true, force: true }); }
  }
});
it("patch refuses TEST code that is not a CDK asset in the assets bucket", () => {
  const bad = tpl("new.zip", "prod", "ogevia_sv_test"); (bad.Resources.Handler886CB40B.Properties.Code as { S3Bucket: string }).S3Bucket = "some-other-bucket";
  const d = files(tpl("old.zip"), bad);
  try { expect(py(["patch", join(d, "live.json"), join(d, "test.json"), join(d, "out.json")]).status).not.toBe(0); } finally { rmSync(d, { recursive: true, force: true }); }
});
it("the shell script keeps every guard: typed confirmations, manual snapshot, ledger attestation, WORK under /tmp, code-only, switches stay off", () => {
  const s = readFileSync(sh, "utf8");
  for (const needle of ["DEPLOY-PRODUCTION-CODE", "ROLLBACK-PRODUCTION-CODE", "PUBLISH-PRODUCTION-WEB", "ROLLBACK-PRODUCTION-WEB", "OGEVIA_LEDGER_ATTESTED", "!= rds:*", "must be under /tmp", "must stay absent (404)", "not code-only", "wrong account"]) expect(s, needle).toContain(needle);
  expect(s).not.toMatch(/--no-verify|--force|OGEVIA_NO_CONFIRM|dangerously/i);
});
it("the shell script refuses before any AWS write when the account is wrong or WORK is outside /tmp", () => {
  const dir = mkdtempSync(join(tmpdir(), "r2sh-")); const bin = join(dir, "bin"), calls = join(dir, "calls"); mkdirSync(bin); writeFileSync(calls, "");
  writeFileSync(join(bin, "aws"), `#!/bin/sh\necho "aws $*" >> ${JSON.stringify(calls)}\ncase "$*" in *get-caller-identity*) echo 111111111111;; *) exit 9;; esac\n`); chmodSync(join(bin, "aws"), 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, REPO: root, OGEVIA_RELEASE_COMMIT: "0".repeat(40), OGEVIA_DEPLOY_APPROVAL: "owner-go-r2-001" };
  try {
    const a = spawnSync("bash", [sh, "code"], { encoding: "utf8", env: { ...env, WORK: "/home/x/work" } }); expect(a.status).toBe(2); expect(a.stderr).toContain("must be under /tmp");
    const w = join(tmpdir(), `r2work-${process.pid}`);
    const b = spawnSync("bash", [sh, "code"], { encoding: "utf8", env: { ...env, WORK: w } }); expect(b.status).toBe(2); expect(b.stderr).toContain("wrong account");
    expect(readFileSync(calls, "utf8").trim().split("\n")).toHaveLength(1); rmSync(w, { recursive: true, force: true });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- the switches step: delta of two syntheses of the same release commit applied onto the live production template ----
const stmt = { Sid: "ReplaceUnusedInvitationsAndVerifiedEmails", Effect: "Allow", Action: ["cognito-idp:AdminDeleteUser", "cognito-idp:AdminUpdateUserAttributes"], Resource: { "Fn::ImportValue": "Ogevia-prd-Auth:ExportsOutputFnGetAttUserPoolArn5165BB88" } };
const switchTemplates = (mutate?: (all: any) => void) => {
  const base: any = tpl("old.zip"); base.Resources.IdentityPolicyF3EE534F = { Type: "AWS::IAM::ManagedPolicy", Properties: { PolicyDocument: { Statement: [{ Sid: "A", Effect: "Allow", Action: ["x:y"], Resource: "*" }] } } };
  const all: any = JSON.parse(JSON.stringify(base));
  all.Resources.IdentityPolicyF3EE534F.Properties.PolicyDocument.Statement.push(stmt);
  Object.assign(all.Resources.Handler886CB40B.Properties.Environment.Variables, { COVER_ALERT_ADDRESS_RULES: "on", SERVICE_LOCATION: "on", SMS_MODE: "mock" });
  all.Resources.NewRoute1 = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: "GET /v1/home-labels" } };
  all.Resources.NotifySweep1 = { Type: "AWS::Events::Rule", Properties: { ScheduleExpression: "rate(5 minutes)" } };
  all.Resources.NotifySweepPermission1 = { Type: "AWS::Lambda::Permission", Properties: {} };
  mutate?.(all);
  return { base, all };
};
function sw(mutate?: (all: any) => void, expected = "1") {
  const { base, all } = switchTemplates(mutate); const live: any = JSON.parse(JSON.stringify(base));
  const d = mkdtempSync(join(tmpdir(), "r2sw-"));
  for (const [n, t] of Object.entries({ live, base, all })) writeFileSync(join(d, `${n}.json`), JSON.stringify(t));
  const r = py(["switches", join(d, "live.json"), join(d, "base.json"), join(d, "all.json"), join(d, "out.json"), expected]);
  const out = r.status === 0 ? JSON.parse(readFileSync(join(d, "out.json"), "utf8")) : null; rmSync(d, { recursive: true, force: true }); return { r, out };
}
it("switches: applying the delta to the live template equals the switches-ON synthesis (routes added, nothing removed)", () => {
  const { r, out } = sw(); expect(r.status, r.stderr).toBe(0); expect(r.stdout).toContain("adds 1 routes");
  expect(Object.keys(out.Resources)).toEqual(expect.arrayContaining(["NewRoute1", "NotifySweep1", "NotifySweepPermission1"]));
  expect(out.Resources.Handler886CB40B.Properties.Environment.Variables.SMS_MODE).toBe("mock");
});
it("switches: refuses a delta outside the reviewed shape", () => {
  const bad: Array<[string, (a: any) => void]> = [
    ["an added resource is outside", (a) => { a.Resources.Bucket1 = { Type: "AWS::S3::Bucket", Properties: {} }; }],
    ["gain exactly one statement", (a) => { a.Resources.IdentityPolicyF3EE534F.Properties.PolicyDocument.Statement.push({ Sid: "Z", Effect: "Allow", Action: ["s3:*"], Resource: "*" }); }],
    ["not the reviewed Cognito statement", (a) => { const s = a.Resources.IdentityPolicyF3EE534F.Properties.PolicyDocument.Statement; s[1] = { ...stmt, Action: ["cognito-idp:*"] }; }],
    ["environment delta", (a) => { a.Resources.Handler886CB40B.Properties.Environment.Variables.EXTRA = "x"; }],
    ["unexpected changed resources", (a) => { a.Resources.R0.Properties.RouteKey = "GET /v1/other"; }],
  ];
  for (const [why, m] of bad) { const { r } = sw(m); expect(r.status, why).not.toBe(0); expect(r.stderr, why).toContain(why); }
});
it("switches: refuses a wrong live route count and a production that already has a delta resource", () => {
  expect(sw(undefined, "5").r.status).not.toBe(0);
  const { base, all } = switchTemplates(); const live: any = JSON.parse(JSON.stringify(base)); live.Resources.NewRoute1 = all.Resources.NewRoute1;
  const d = mkdtempSync(join(tmpdir(), "r2sw2-"));
  try { for (const [n, t] of Object.entries({ live, base, all })) writeFileSync(join(d, `${n}.json`), JSON.stringify(t)); expect(py(["switches", join(d, "live.json"), join(d, "base.json"), join(d, "all.json"), join(d, "out.json")]).status).not.toBe(0); } finally { rmSync(d, { recursive: true, force: true }); }
});
it("switch-changes accepts additions of routes/rule/permission and modification of the Handler environment and identity policy only", () => {
  const cs = (extra: unknown[] = []) => ({ Status: "CREATE_COMPLETE", ExecutionStatus: "AVAILABLE", Changes: [
    { ResourceChange: { LogicalResourceId: "NewRoute1", ResourceType: "AWS::ApiGatewayV2::Route", Action: "Add" } },
    { ResourceChange: { LogicalResourceId: "NotifySweep1", ResourceType: "AWS::Events::Rule", Action: "Add" } },
    { ResourceChange: { LogicalResourceId: "Handler886CB40B", ResourceType: "AWS::Lambda::Function", Action: "Modify", Replacement: "False", Scope: ["Properties"], Details: [{ Target: { Attribute: "Properties", Name: "Environment" } }] } },
    { ResourceChange: { LogicalResourceId: "IdentityPolicyF3EE534F", ResourceType: "AWS::IAM::ManagedPolicy", Action: "Modify", Replacement: "False", Scope: ["Properties"], Details: [] } },
    ...extra ] });
  const d = mkdtempSync(join(tmpdir(), "r2cs-"));
  try {
    const run = (o: unknown) => { writeFileSync(join(d, "cs.json"), JSON.stringify(o)); return py(["switch-changes", join(d, "cs.json")]); };
    expect(run(cs()).status).toBe(0);
    expect(run(cs([{ ResourceChange: { LogicalResourceId: "X", ResourceType: "AWS::S3::Bucket", Action: "Add" } }])).status).not.toBe(0);
    expect(run(cs([{ ResourceChange: { LogicalResourceId: "Y", ResourceType: "AWS::ApiGatewayV2::Route", Action: "Remove" } }])).status).not.toBe(0);
    const repl = cs(); ((repl.Changes[2] as { ResourceChange: { Replacement: string } }).ResourceChange).Replacement = "True"; expect(run(repl).status).not.toBe(0);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
it("the shell script's switches step names the IAM permission in its confirmation and restores the config", () => {
  const s = readFileSync(sh, "utf8");
  for (const needle of ["ENABLE-PRODUCTION-RELEASE-2", "ROLLBACK-PRODUCTION-SWITCHES", "cognito-idp:AdminDeleteUser", "restore_config", "not restored to the release commit", "outside the reviewed shape"]) expect(s, needle).toContain(needle);
});

// ---- the careDecisions step: exactly ONE added API route ----
const DEC = "POST /v1/care-requests/{requestId}/decision";
function dec(mutate?: (on: any, live: any) => void, expected = "1") {
  const base: any = tpl("old.zip"); const on: any = JSON.parse(JSON.stringify(base)); const live: any = JSON.parse(JSON.stringify(base));
  on.Resources.DecisionRoute1 = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: DEC } };
  mutate?.(on, live);
  const d = mkdtempSync(join(tmpdir(), "r2dec-"));
  for (const [n, t] of Object.entries({ live, base, on })) writeFileSync(join(d, `${n}.json`), JSON.stringify(t));
  const r = py(["route-switch", join(d, "live.json"), join(d, "base.json"), join(d, "on.json"), join(d, "out.json"), expected]);
  const out = r.status === 0 ? JSON.parse(readFileSync(join(d, "out.json"), "utf8")) : null; rmSync(d, { recursive: true, force: true }); return { r, out };
}
it("route-switch adds exactly the one decision route to the live production template", () => {
  const { r, out } = dec(); expect(r.status, r.stderr).toBe(0);
  expect(out.Resources.DecisionRoute1.Properties.RouteKey).toBe(DEC);
  expect(Object.keys(out.Resources)).toHaveLength(Object.keys(tpl("x").Resources).length + 1);
});
it("route-switch refuses: another route, two routes, a changed resource, a wrong live count, a route already live", () => {
  expect(dec((on) => { on.Resources.DecisionRoute1.Properties.RouteKey = "GET /v1/other"; }).r.stderr).toContain("not the reviewed decision route");
  expect(dec((on) => { on.Resources.Extra = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: "GET /v1/x" } }; }).r.stderr).toContain("exactly one API route");
  expect(dec((on) => { on.Resources.Bucket1 = { Type: "AWS::S3::Bucket", Properties: {} }; }).r.stderr).toContain("exactly one API route");
  expect(dec((on) => { on.Resources.Handler886CB40B.Properties.Environment.Variables.EXTRA = "x"; }).r.stderr).toContain("changes an existing resource");
  expect(dec(undefined, "5").r.stderr).toContain("route count");
  expect(dec((_o, live) => { live.Resources.Old = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: DEC } }; }, "2").r.stderr).toContain("already exists");
});
it("route-switch-changes accepts one added route only", () => {
  const d = mkdtempSync(join(tmpdir(), "r2dcs-"));
  try {
    const add = { ResourceChange: { LogicalResourceId: "DecisionRoute1", ResourceType: "AWS::ApiGatewayV2::Route", Action: "Add" } };
    const run = (changes: unknown[]) => { writeFileSync(join(d, "cs.json"), JSON.stringify({ Status: "CREATE_COMPLETE", ExecutionStatus: "AVAILABLE", Changes: changes })); return py(["route-switch-changes", join(d, "cs.json")]); };
    expect(run([add]).status).toBe(0);
    expect(run([add, { ResourceChange: { LogicalResourceId: "Handler886CB40B", ResourceType: "AWS::Lambda::Function", Action: "Modify" } }]).status).not.toBe(0);
    expect(run([{ ResourceChange: { ...add.ResourceChange, Action: "Remove" } }]).status).not.toBe(0);
    expect(run([]).status).not.toBe(0);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
it("the shell script's decisions step: attests 0138, one typed word each way, restores the config, outside-shape change set is deleted", () => {
  const s = readFileSync(sh, "utf8");
  for (const needle of ["ENABLE-PRODUCTION-CARE-DECISIONS", "ROLLBACK-PRODUCTION-CARE-DECISIONS", "OGEVIA_LEDGER_ATTESTED:-}\" == 0138", "route-switch-changes", "decisions-rollback.template.json", "the checkout was not restored to the release commit"]) expect(s, needle).toContain(needle);
  const r = spawnSync("bash", [sh, "decisions"], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
  expect(r.status).not.toBe(0);
});

// ---- the Parent Portal step: EXACTLY the 25 reviewed API routes (familyAccess + familySigning + language) ----
const FAMILY = readFileSync(join(root, "infra/aws/lib/service-verification-api-stack.ts"), "utf8");
const cdkFamilyRoutes = [...FAMILY.matchAll(/method: apigw\.HttpMethod\.([A-Z]+), path: "([^"]+)", feature: "(familyAccess|familySigning|language)"/g)].map((m) => `${m[1]} ${m[2]}`);
function fam(mutate?: (on: any, live: any) => void, expected = "1", routes: string[] = cdkFamilyRoutes) {
  const base: any = tpl("old.zip"); const on: any = JSON.parse(JSON.stringify(base)); const live: any = JSON.parse(JSON.stringify(base));
  routes.forEach((k, i) => { on.Resources[`FamRoute${i}`] = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: k } }; });
  mutate?.(on, live);
  const d = mkdtempSync(join(tmpdir(), "r2fam-"));
  for (const [n, t] of Object.entries({ live, base, on })) writeFileSync(join(d, `${n}.json`), JSON.stringify(t));
  const r = py(["family-switch", join(d, "live.json"), join(d, "base.json"), join(d, "on.json"), join(d, "out.json"), expected]);
  const out = r.status === 0 ? JSON.parse(readFileSync(join(d, "out.json"), "utf8")) : null; rmSync(d, { recursive: true, force: true }); return { r, out };
}
it("the plan's 25 reviewed routes are exactly the CDK routes gated by familyAccess, familySigning and language (drift guard)", () => {
  expect(cdkFamilyRoutes).toHaveLength(25);
  const src = readFileSync(plan, "utf8");
  const listed = [...src.slice(src.indexOf("FAMILY_ROUTES = [")).split("]\n")[0]!.matchAll(/'((?:GET|POST|PUT|PATCH|DELETE) [^']+)'/g)].map((m) => m[1]);
  expect([...listed].sort()).toEqual([...cdkFamilyRoutes].sort());
});
it("family-switch adds exactly the 25 reviewed routes to the live production template", () => {
  const { r, out } = fam(undefined, "1"); expect(r.status, r.stderr).toBe(0);
  expect(Object.keys(out.Resources)).toHaveLength(Object.keys(tpl("x").Resources).length + 25);
});
it("family-switch refuses: a missing route, an extra route, another resource, a changed resource, a wrong live count, a route already live", () => {
  expect(fam(undefined, "1", cdkFamilyRoutes.slice(1)).r.stderr).toContain("not exactly the 25 reviewed");
  expect(fam((on) => { on.Resources.Extra = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: "GET /v1/other" } }; }).r.stderr).toContain("not exactly the 25 reviewed");
  expect(fam((on) => { on.Resources.Bucket1 = { Type: "AWS::S3::Bucket", Properties: {} }; }).r.stderr).toContain("other than API routes");
  expect(fam((on) => { on.Resources.Handler886CB40B.Properties.Environment.Variables.EXTRA = "x"; }).r.stderr).toContain("change an existing resource");
  expect(fam(undefined, "5").r.stderr).toContain("route count");
  expect(fam((_o, live) => { live.Resources.Old = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: cdkFamilyRoutes[0] } }; }, "2").r.stderr).toContain("already exists");
});
it("family-switch-changes accepts exactly 25 added routes and nothing else", () => {
  const d = mkdtempSync(join(tmpdir(), "r2fcs-"));
  try {
    const add = (i: number) => ({ ResourceChange: { LogicalResourceId: `FamRoute${i}`, ResourceType: "AWS::ApiGatewayV2::Route", Action: "Add" } });
    const adds = Array.from({ length: 25 }, (_, i) => add(i));
    const run = (changes: unknown[]) => { writeFileSync(join(d, "cs.json"), JSON.stringify({ Status: "CREATE_COMPLETE", ExecutionStatus: "AVAILABLE", Changes: changes })); return py(["family-switch-changes", join(d, "cs.json")]); };
    expect(run(adds).status).toBe(0);
    expect(run(adds.slice(1)).status).not.toBe(0);
    expect(run([...adds.slice(1), { ResourceChange: { LogicalResourceId: "Handler886CB40B", ResourceType: "AWS::Lambda::Function", Action: "Modify" } }]).status).not.toBe(0);
    expect(run([...adds.slice(1), { ResourceChange: { ...add(0).ResourceChange, Action: "Remove" } }]).status).not.toBe(0);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
it("the shell script's family step: attests 0144, one typed word each way, restores the config, outside-shape change set is deleted", () => {
  const s = readFileSync(sh, "utf8");
  for (const needle of ["ENABLE-PRODUCTION-PARENT-PORTAL", "ROLLBACK-PRODUCTION-PARENT-PORTAL", "OGEVIA_LEDGER_ATTESTED:-}\" == 0144", "family-switch-changes", "family-rollback.template.json", "the checkout was not restored to the release commit", "OGEVIA_EXPECT_ROUTES + 25"]) expect(s, needle).toContain(needle);
  const r = spawnSync("bash", [sh, "family"], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
  expect(r.status).not.toBe(0);
});
it("the code step accepts the 0144 attestation and then expects the family routes ABSENT (the Release 2 routes are live)", () => {
  const s = readFileSync(sh, "utf8");
  for (const needle of ['== 0133 || "${OGEVIA_LEDGER_ATTESTED:-}" == 0144', "/v1/family/me /v1/me/language /v1/family-signing/settings", "the family switches are OFF"]) expect(s, needle).toContain(needle);
});
it("the family step's config edit matches the real production features line exactly once and none of the three switches is already on", () => {
  const cfg = readFileSync(join(root, "infra/aws/lib/config.ts"), "utf8");
  const m = cfg.match(/(envName: "prd",\n {2}features: \{[^}]*)\}/g);
  expect(m).toHaveLength(1);
  for (const sw of ["familyAccess", "familySigning", "language"]) expect(m![0], sw).not.toContain(sw);
});

// Pilot runbook Revision 2: the release can name its own Handler asset when TEST runs a different build (patch 6th argument; handlerkey checks it against the release synth).
const PIN = "a".repeat(64) + ".zip";
it("patch with a pinned asset key installs THAT asset, ignores the TEST asset, and still changes the Handler Code only", () => {
  const d = files(tpl("old.zip"), tpl("b".repeat(64) + ".zip", "prod", "ogevia_sv_test"));
  try {
    const r = py(["patch", join(d, "live.json"), join(d, "test.json"), join(d, "out.json"), "1", PIN]);
    expect(r.status, r.stderr).toBe(0);
    const out = JSON.parse(readFileSync(join(d, "out.json"), "utf8"));
    expect(out.Resources.Handler886CB40B.Properties.Code).toEqual({ S3Bucket: ASSETS, S3Key: PIN });
    const live = JSON.parse(readFileSync(join(d, "live.json"), "utf8"));
    live.Resources.Handler886CB40B.Properties.Code = out.Resources.Handler886CB40B.Properties.Code;
    expect(out).toEqual(live);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
it("patch refuses a malformed pinned asset key and a pinned key equal to what production already runs", () => {
  const d = files(tpl(PIN), tpl("new.zip", "prod", "ogevia_sv_test"));
  try {
    for (const bad of ["new.zip", "A".repeat(64) + ".zip", "a".repeat(63) + ".zip", "../" + "a".repeat(64) + ".zip", "a".repeat(64) + ".zip.evil"]) {
      const r = py(["patch", join(d, "live.json"), join(d, "test.json"), join(d, "out.json"), "1", bad]);
      expect(r.status, bad).not.toBe(0); expect(r.stderr).toContain("pinned Handler asset key");
    }
    const same = py(["patch", join(d, "live.json"), join(d, "test.json"), join(d, "out.json"), "1", PIN]);
    expect(same.status).not.toBe(0); expect(same.stderr).toContain("already on this code");
  } finally { rmSync(d, { recursive: true, force: true }); }
});
it("handlerkey passes only when the release synth produces exactly the pinned asset", () => {
  const d = files(tpl(PIN), tpl("x.zip"));
  try {
    expect(py(["handlerkey", join(d, "live.json"), PIN]).status).toBe(0);
    const bad = py(["handlerkey", join(d, "live.json"), "b".repeat(64) + ".zip"]);
    expect(bad.status).not.toBe(0); expect(bad.stderr).toContain("is not the pinned asset");
  } finally { rmSync(d, { recursive: true, force: true }); }
});
it("the code step documents and wires OGEVIA_HANDLER_ASSET_KEY (shape check, synth compare, pinned patch) without touching the TEST-asset path", () => {
  const t = readFileSync(sh, "utf8");
  expect(t).toContain('[[ "$OGEVIA_HANDLER_ASSET_KEY" =~ ^[0-9a-f]{64}\\.zip$ ]]');
  expect(t).toContain('python3 -I "$PLAN" handlerkey "$SYNC/$STACK.template.json" "$OGEVIA_HANDLER_ASSET_KEY"');
  expect(t).toContain('"$OGEVIA_EXPECT_ROUTES" "$OGEVIA_HANDLER_ASSET_KEY"');
  expect(t).toContain('python3 -I "$PLAN" patch "$CAP/live.template.json" "$CAP/test.template.json" "$CAP/candidate.template.json" "$OGEVIA_EXPECT_ROUTES"\n  fi');
});
