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

// ---- the Parent Portal step: EXACTLY the 28 reviewed API routes (familyAccess + familySigning + language + parentPortalOffice) ----
const FAMILY = readFileSync(join(root, "infra/aws/lib/service-verification-api-stack.ts"), "utf8");
const cdkFamilyRoutes = [...FAMILY.matchAll(/method: apigw\.HttpMethod\.([A-Z]+), path: "([^"]+)", feature: "(familyAccess|familySigning|language|parentPortalOffice)"/g)].map((m) => `${m[1]} ${m[2]}`);
function fam(mutate?: (on: any, live: any) => void, expected = "1", routes: string[] = cdkFamilyRoutes) {
  const base: any = tpl("old.zip"); const on: any = JSON.parse(JSON.stringify(base)); const live: any = JSON.parse(JSON.stringify(base));
  routes.forEach((k, i) => { on.Resources[`FamRoute${i}`] = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: k } }; });
  mutate?.(on, live);
  const d = mkdtempSync(join(tmpdir(), "r2fam-"));
  for (const [n, t] of Object.entries({ live, base, on })) writeFileSync(join(d, `${n}.json`), JSON.stringify(t));
  const r = py(["family-switch", join(d, "live.json"), join(d, "base.json"), join(d, "on.json"), join(d, "out.json"), expected]);
  const out = r.status === 0 ? JSON.parse(readFileSync(join(d, "out.json"), "utf8")) : null; rmSync(d, { recursive: true, force: true }); return { r, out };
}
it("the plan's 28 reviewed routes are exactly the CDK routes gated by familyAccess, familySigning, language and parentPortalOffice (drift guard)", () => {
  expect(cdkFamilyRoutes).toHaveLength(28);
  const src = readFileSync(plan, "utf8");
  const block = (marker: string) => src.slice(src.indexOf(marker)).split("]\n")[0]!;
  const listed = [...(block("FAMILY_ROUTES = [") + block("FAMILY_ROUTES += [")).matchAll(/'((?:GET|POST|PUT|PATCH|DELETE) [^']+)'/g)].map((m) => m[1]);
  expect([...listed].sort()).toEqual([...cdkFamilyRoutes].sort());
});
it("family-switch adds exactly the 28 reviewed routes to the live production template", () => {
  const { r, out } = fam(undefined, "1"); expect(r.status, r.stderr).toBe(0);
  expect(Object.keys(out.Resources)).toHaveLength(Object.keys(tpl("x").Resources).length + 28);
});
it("family-switch refuses: a missing route, an extra route, another resource, a changed resource, a wrong live count, a route already live", () => {
  expect(fam(undefined, "1", cdkFamilyRoutes.slice(1)).r.stderr).toContain("not exactly the 28 reviewed");
  expect(fam((on) => { on.Resources.Extra = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: "GET /v1/other" } }; }).r.stderr).toContain("not exactly the 28 reviewed");
  expect(fam((on) => { on.Resources.Bucket1 = { Type: "AWS::S3::Bucket", Properties: {} }; }).r.stderr).toContain("other than API routes");
  expect(fam((on) => { on.Resources.Handler886CB40B.Properties.Environment.Variables.EXTRA = "x"; }).r.stderr).toContain("change an existing resource");
  expect(fam(undefined, "5").r.stderr).toContain("route count");
  expect(fam((_o, live) => { live.Resources.Old = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: cdkFamilyRoutes[0] } }; }, "2").r.stderr).toContain("already exists");
});
it("family-switch-changes accepts exactly 28 added routes and nothing else", () => {
  const d = mkdtempSync(join(tmpdir(), "r2fcs-"));
  try {
    const add = (i: number) => ({ ResourceChange: { LogicalResourceId: `FamRoute${i}`, ResourceType: "AWS::ApiGatewayV2::Route", Action: "Add" } });
    const adds = Array.from({ length: 28 }, (_, i) => add(i));
    const run = (changes: unknown[]) => { writeFileSync(join(d, "cs.json"), JSON.stringify({ Status: "CREATE_COMPLETE", ExecutionStatus: "AVAILABLE", Changes: changes })); return py(["family-switch-changes", join(d, "cs.json")]); };
    expect(run(adds).status).toBe(0);
    expect(run(adds.slice(1)).status).not.toBe(0);
    expect(run([...adds.slice(1), { ResourceChange: { LogicalResourceId: "Handler886CB40B", ResourceType: "AWS::Lambda::Function", Action: "Modify" } }]).status).not.toBe(0);
    expect(run([...adds.slice(1), { ResourceChange: { ...add(0).ResourceChange, Action: "Remove" } }]).status).not.toBe(0);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
it("the shell script's family step: attests 0160, one typed word each way, restores the config, outside-shape change set is deleted", () => {
  const s = readFileSync(sh, "utf8");
  for (const needle of ["ENABLE-PRODUCTION-PARENT-PORTAL", "ROLLBACK-PRODUCTION-PARENT-PORTAL", "OGEVIA_LEDGER_ATTESTED:-}\" == 0160", "parentPortalOffice: true", "family-switch-changes", "family-rollback.template.json", "the checkout was not restored to the release commit", "OGEVIA_EXPECT_ROUTES + 28"]) expect(s, needle).toContain(needle);
  const r = spawnSync("bash", [sh, "family"], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
  expect(r.status).not.toBe(0);
});
it("the code step accepts the 0144 (pilot) and 0160 (full release) attestations and then expects the family and office routes ABSENT (the Release 2 routes are live)", () => {
  const s = readFileSync(sh, "utf8");
  for (const needle of ['== 0133 || "${OGEVIA_LEDGER_ATTESTED:-}" == 0144 || "${OGEVIA_LEDGER_ATTESTED:-}" == 0160 || "${OGEVIA_LEDGER_ATTESTED:-}" == 0164', "/v1/family/me /v1/me/language /v1/family-signing/settings /v1/family-office/parents", "the family switches are OFF"]) expect(s, needle).toContain(needle);
});
it("the family step is spent: the script still finds the production features line, and its four switches are on, so it refuses to run again", () => {
  const cfg = readFileSync(join(root, "infra/aws/lib/config.ts"), "utf8");
  const m = cfg.match(/(envName: "prd",\n {2}features: \{[^}]*)\}/g);
  expect(m).toHaveLength(1);
  for (const sw of ["familyAccess", "familySigning", "language", "parentPortalOffice"]) expect(m![0], sw).toContain(`${sw}: true`);
});

// ---- the serviceDelivery step (Owner-only pilot mode): EXACTLY the 10 reviewed API routes + the one Handler variable SERVICE_DELIVERY_ACCESS=owner ----
const cdkSdRoutes = [...FAMILY.matchAll(/method: apigw\.HttpMethod\.([A-Z]+), path: "([^"]+)", feature: "serviceDelivery"/g)].map((m) => `${m[1]} ${m[2]}`);
function sd(mutate?: (on: any, live: any) => void, expected = "1", routes: string[] = cdkSdRoutes, env: Record<string, string> = { SERVICE_DELIVERY_ACCESS: "owner" }) {
  const base: any = tpl("old.zip"); const on: any = JSON.parse(JSON.stringify(base)); const live: any = JSON.parse(JSON.stringify(base));
  routes.forEach((k, i) => { on.Resources[`SdRoute${i}`] = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: k } }; });
  Object.assign(on.Resources.Handler886CB40B.Properties.Environment.Variables, env);
  mutate?.(on, live);
  const d = mkdtempSync(join(tmpdir(), "r2sd-"));
  for (const [n, x] of Object.entries({ live, base, on })) writeFileSync(join(d, `${n}.json`), JSON.stringify(x));
  const r = py(["sd-switch", join(d, "live.json"), join(d, "base.json"), join(d, "on.json"), join(d, "out.json"), expected]);
  const out = r.status === 0 ? JSON.parse(readFileSync(join(d, "out.json"), "utf8")) : null; rmSync(d, { recursive: true, force: true }); return { r, out };
}
it("the plan's 17 serviceDelivery routes are exactly the CDK routes gated by serviceDelivery (drift guard)", () => {
  expect(cdkSdRoutes).toHaveLength(17);
  const src = readFileSync(plan, "utf8");
  const listed = [...src.slice(src.indexOf("SD_ROUTES = [")).split("]\n")[0]!.matchAll(/'((?:GET|POST|PUT|PATCH|DELETE) [^']+)'/g)].map((m) => m[1]);
  expect([...listed].sort()).toEqual([...cdkSdRoutes].sort());
  expect(readFileSync(join(root, "infra/aws/lib/service-verification-api-stack.ts"), "utf8")).toContain('SERVICE_DELIVERY_ACCESS: config.features.serviceDeliveryAccess ?? "owner"');
});
it("sd-switch adds exactly the 17 routes and the one Handler variable to the live production template", () => {
  const { r, out } = sd(undefined, "1"); expect(r.status, r.stderr).toBe(0);
  expect(Object.keys(out.Resources)).toHaveLength(Object.keys(tpl("x").Resources).length + 17);
  expect(out.Resources.Handler886CB40B.Properties.Environment.Variables.SERVICE_DELIVERY_ACCESS).toBe("owner");
});
it("sd-switch refuses: a missing or extra route, another resource, the wrong mode, a second variable, a wrong live count, a route already live", () => {
  expect(sd(undefined, "1", cdkSdRoutes.slice(1)).r.stderr).toContain("not exactly the 17 reviewed");
  expect(sd((on) => { on.Resources.Extra = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: "GET /v1/other" } }; }).r.stderr).toContain("not exactly the 17 reviewed");
  expect(sd((on) => { on.Resources.Bucket1 = { Type: "AWS::S3::Bucket", Properties: {} }; }).r.stderr).toContain("other than API routes");
  expect(sd(undefined, "1", cdkSdRoutes, { SERVICE_DELIVERY_ACCESS: "all" }).r.stderr).toContain("environment delta is not exactly");
  expect(sd(undefined, "1", cdkSdRoutes, { SERVICE_DELIVERY_ACCESS: "owner", EXTRA: "x" }).r.stderr).toContain("environment delta is not exactly");
  expect(sd((on) => { on.Resources.Handler886CB40B.Properties.MemorySize = 999; }).r.stderr).toContain("more than the one environment variable");
  expect(sd(undefined, "5").r.stderr).toContain("route count");
  expect(sd((_o, live) => { live.Resources.Old = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: cdkSdRoutes[0] } }; }, "2").r.stderr).toContain("already exists");
  expect(sd((_o, live) => { live.Resources.Handler886CB40B.Properties.Environment.Variables.SERVICE_DELIVERY_ACCESS = "owner"; }).r.stderr).toContain("already has SERVICE_DELIVERY_ACCESS");
});
it("sd-switch-changes accepts exactly 17 added routes and a Handler environment-only modification, and nothing else", () => {
  const d = mkdtempSync(join(tmpdir(), "r2sdcs-"));
  try {
    const add = (i: number) => ({ ResourceChange: { LogicalResourceId: `SdRoute${i}`, ResourceType: "AWS::ApiGatewayV2::Route", Action: "Add" } });
    const handler = { ResourceChange: { LogicalResourceId: "Handler886CB40B", ResourceType: "AWS::Lambda::Function", Action: "Modify", Replacement: "False", Scope: ["Properties"], Details: [{ Target: { Attribute: "Properties", Name: "Environment" } }] } };
    const adds = Array.from({ length: 17 }, (_, i) => add(i));
    const run = (changes: unknown[]) => { writeFileSync(join(d, "cs.json"), JSON.stringify({ Status: "CREATE_COMPLETE", ExecutionStatus: "AVAILABLE", Changes: changes })); return py(["sd-switch-changes", join(d, "cs.json")]); };
    expect(run([...adds, handler]).status).toBe(0);
    expect(run([...adds, handler, { ResourceChange: { LogicalResourceId: "HandlerEmailEventsTopic66876120", ResourceType: "AWS::SNS::Subscription", Action: "Modify", Replacement: "Conditional" } }]).status).toBe(0);   // reviewed dynamic dependent (found live on production)
    expect(run([...adds, handler, { ResourceChange: { LogicalResourceId: "OtherSubscription", ResourceType: "AWS::SNS::Subscription", Action: "Modify", Replacement: "Conditional" } }]).status).not.toBe(0);
    expect(run(adds).status).not.toBe(0);                                   // the Handler modification must be present
    expect(run([...adds.slice(1), handler]).status).not.toBe(0);            // 9 routes
    expect(run([...adds, { ResourceChange: { ...handler.ResourceChange, Details: [{ Target: { Attribute: "Properties", Name: "Code" } }] } }]).status).not.toBe(0);
    expect(run([...adds, { ResourceChange: { ...handler.ResourceChange, Replacement: "True" } }]).status).not.toBe(0);
    expect(run([...adds, handler, { ResourceChange: { LogicalResourceId: "IdentityPolicyX", ResourceType: "AWS::IAM::ManagedPolicy", Action: "Modify", Replacement: "False" } }]).status).not.toBe(0);
    expect(run([...adds, handler, { ResourceChange: { ...add(0).ResourceChange, LogicalResourceId: "Gone", Action: "Remove" } }]).status).not.toBe(0);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
it("the shell script's servicedelivery step: owner-only, attests 0164, one typed word each way, restores the config, outside-shape change set is deleted", () => {
  const s = readFileSync(sh, "utf8");
  for (const needle of ["ENABLE-PRODUCTION-SERVICE-DELIVERY-OWNER-ONLY", "ROLLBACK-PRODUCTION-SERVICE-DELIVERY", "OGEVIA_LEDGER_ATTESTED:-}\" == 0164", "sd-switch-changes", "servicedelivery-rollback.template.json", "the checkout was not restored to the release commit", `OGEVIA_EXPECT_ROUTES + ${cdkSdRoutes.length}`, "/v1/operational-overrides /v1/care-reports; do", "serviceDelivery: true", "rollback-servicedelivery)"]) expect(s, needle).toContain(needle);
  expect(s).not.toContain('serviceDeliveryAccess: "all"');
  const r = spawnSync("bash", [sh, "servicedelivery"], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
  expect(r.status).not.toBe(0);
});
it("the servicedelivery step is spent: the script still finds the production features line, and serviceDelivery is on, so it refuses to run again", () => {
  const cfg = readFileSync(join(root, "infra/aws/lib/config.ts"), "utf8");
  const m = cfg.match(/(envName: "prd",\n {2}features: \{[^}]*)\}/g);
  expect(m).toHaveLength(1); expect(m![0]).toContain("serviceDelivery: true");
});

// ---- the datamanagement step (0165-0167): TEST Handler code + EXACTLY 12 reviewed routes, one change set ----
const cdkDmRoutes = [...FAMILY.matchAll(/method: apigw\.HttpMethod\.([A-Z]+), path: "([^"]+)"(?:, feature: "homeLabels")?/g)].map((m) => `${m[1]} ${m[2]}`)
  .filter((r) => ["POST /v1/visit-exceptions/bulk-resolve", "GET /v1/caregiver-employment", "GET /v1/caregivers/{caregiverRecordId}/employment-status", "POST /v1/caregivers/{caregiverRecordId}/employment-status", "POST /v1/shift-actions/bulk-cancel", "POST /v1/shift-actions/archive", "POST /v1/shift-actions/restore", "POST /v1/authorizations/{authorizationId}/void", "POST /v1/authorizations/{authorizationId}/restore", "GET /v1/clients/{clientId}/closure-impact", "POST /v1/clients/{clientId}/close-service", "GET /v1/records-history"].includes(r));
function dm(mutate?: (test: any, live: any) => void, expected = "1", routes: string[] = cdkDmRoutes) {
  const live: any = tpl("old.zip"); const test: any = tpl("new.zip", "prod", "ogevia_sv_test");
  routes.forEach((k, i) => { test.Resources[`DmRoute${i}`] = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: k, Target: { "Fn::Join": ["", ["integrations/", { Ref: "Integ1" }]] } } }; });
  test.Resources.Integ1 = live.Resources.Integ1 = { Type: "AWS::ApiGatewayV2::Integration", Properties: {} };
  mutate?.(test, live);
  const d = mkdtempSync(join(tmpdir(), "r2dm-"));
  for (const [n, x] of Object.entries({ live, test })) writeFileSync(join(d, `${n}.json`), JSON.stringify(x));
  const r = py(["dm-deploy", join(d, "live.json"), join(d, "test.json"), join(d, "out.json"), expected]);
  const out = r.status === 0 ? JSON.parse(readFileSync(join(d, "out.json"), "utf8")) : null; rmSync(d, { recursive: true, force: true }); return { r, out };
}
it("the plan's 12 data management routes are exactly the 12 CDK routes (drift guard)", () => {
  expect(cdkDmRoutes).toHaveLength(12);
  const src = readFileSync(plan, "utf8");
  const listed = [...src.slice(src.indexOf("DM_ROUTES = [")).split("]\n")[0]!.matchAll(/'((?:GET|POST|PUT|PATCH|DELETE) [^']+)'/g)].map((m) => m[1]);
  expect([...listed].sort()).toEqual([...cdkDmRoutes].sort());
});
it("dm-deploy puts the TEST Handler code on live and adds exactly the 12 routes; nothing else changes", () => {
  const { r, out } = dm(); expect(r.status, r.stderr).toBe(0);
  expect(out.Resources.Handler886CB40B.Properties.Code.S3Key).toBe("new.zip");
  expect(out.Resources.Handler886CB40B.Properties.Environment.Variables.DB_NAME).toBe("ogevia_prd");
  expect(Object.keys(out.Resources)).toHaveLength(Object.keys(tpl("x").Resources).length + 1 + 12);
});
it("dm-deploy refuses: a missing or extra route, a wrong live count, a route already live, a dangling reference", () => {
  expect(dm(undefined, "1", cdkDmRoutes.slice(1)).r.stderr).toContain("not hold exactly the 12");
  expect(dm((_t, live) => { live.Resources.Old = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: cdkDmRoutes[0] } }; }, "2").r.stderr).toContain("already exists");
  expect(dm(undefined, "9").r.stderr).toContain("route count");
  expect(dm((_t, live) => { delete live.Resources.Integ1; }).r.stderr).toContain("do not exist in production");
});
it("dm-changes accepts exactly 12 added routes and a Handler Code-only modification, and nothing else", () => {
  const d = mkdtempSync(join(tmpdir(), "r2dmcs-"));
  try {
    const add = (i: number) => ({ ResourceChange: { LogicalResourceId: `DmRoute${i}`, ResourceType: "AWS::ApiGatewayV2::Route", Action: "Add" } });
    const handler = { ResourceChange: { LogicalResourceId: "Handler886CB40B", ResourceType: "AWS::Lambda::Function", Action: "Modify", Replacement: "False", Scope: ["Properties"], Details: [{ Target: { Attribute: "Properties", Name: "Code" } }] } };
    const adds = Array.from({ length: 12 }, (_, i) => add(i));
    const run = (changes: unknown[]) => { writeFileSync(join(d, "cs.json"), JSON.stringify({ Status: "CREATE_COMPLETE", ExecutionStatus: "AVAILABLE", Changes: changes })); return py(["dm-changes", join(d, "cs.json")]); };
    expect(run([...adds, handler]).status).toBe(0);
    expect(run(adds).status).not.toBe(0);
    expect(run([...adds.slice(1), handler]).status).not.toBe(0);
    expect(run([...adds, { ResourceChange: { ...handler.ResourceChange, Details: [{ Target: { Attribute: "Properties", Name: "Environment" } }] } }]).status).not.toBe(0);
    expect(run([...adds, { ResourceChange: { ...handler.ResourceChange, Replacement: "True" } }]).status).not.toBe(0);
    expect(run([...adds, handler, { ResourceChange: { LogicalResourceId: "IdentityPolicyX", ResourceType: "AWS::IAM::ManagedPolicy", Action: "Modify", Replacement: "False" } }]).status).not.toBe(0);
    expect(run([...adds, handler, { ResourceChange: { ...add(0).ResourceChange, LogicalResourceId: "Gone", Action: "Remove" } }]).status).not.toBe(0);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
it("the shell script's datamanagement step: attests 0167, typed words each way, deletes an out-of-shape change set, rollback restores the saved template", () => {
  const s = readFileSync(sh, "utf8");
  for (const needle of ["DEPLOY-PRODUCTION-DATA-MANAGEMENT", "ROLLBACK-PRODUCTION-DATA-MANAGEMENT", "OGEVIA_LEDGER_ATTESTED:-}\" == 0167", "dm-changes", "datamanagement-rollback.template.json", "OGEVIA_EXPECT_ROUTES + 12", "the change set is outside the reviewed shape"]) expect(s, needle).toContain(needle);
  const r = spawnSync("bash", [sh, "datamanagement"], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
  expect(r.status).not.toBe(0);
});

// ---- the january step (0170-0185, 0187, 0188; 0186 held): TEST Handler code + EXACTLY 20 reviewed routes, one change set ----
const cdkJanRoutes = [...FAMILY.matchAll(/method: apigw\.HttpMethod\.([A-Z]+), path: "([^"]+)", feature: "(cprTbReceived|officeAccess|officeProfile|shiftExceptions|assignmentRequests)"/g)].map((m) => `${m[1]} ${m[2]}`);
function jan(mutate?: (test: any, live: any) => void, expected = "1", routes: string[] = cdkJanRoutes) {
  const live: any = tpl("old.zip"); const test: any = tpl("new.zip", "prod", "ogevia_sv_test");
  routes.forEach((k, i) => { test.Resources[`JanRoute${i}`] = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: k, Target: { "Fn::Join": ["", ["integrations/", { Ref: "Integ1" }]] } } }; });
  test.Resources.Integ1 = live.Resources.Integ1 = { Type: "AWS::ApiGatewayV2::Integration", Properties: {} };
  mutate?.(test, live);
  const d = mkdtempSync(join(tmpdir(), "r2jan-"));
  for (const [n, x] of Object.entries({ live, test })) writeFileSync(join(d, `${n}.json`), JSON.stringify(x));
  const r = py(["jan-deploy", join(d, "live.json"), join(d, "test.json"), join(d, "out.json"), expected]);
  const out = r.status === 0 ? JSON.parse(readFileSync(join(d, "out.json"), "utf8")) : null; rmSync(d, { recursive: true, force: true }); return { r, out };
}
it("the plan's 20 January routes are exactly the CDK routes of the five January switches, and the held shift-swap route is not one of them (drift guard)", () => {
  expect(cdkJanRoutes).toHaveLength(20);
  const src = readFileSync(plan, "utf8");
  const listed = [...src.slice(src.indexOf("JAN_ROUTES = [")).split("]\n")[0]!.matchAll(/'((?:GET|POST|PUT|PATCH|DELETE) [^']+)'/g)].map((m) => m[1]);
  expect([...listed].sort()).toEqual([...cdkJanRoutes].sort());
  expect(listed).not.toContain("POST /v1/shift-swaps");
  expect(src).toContain("JAN_HELD = ['POST /v1/shift-swaps']");
  expect([...FAMILY.matchAll(/path: "([^"]+)", feature: "shiftSwap"/g)].map((m) => m[1])).toEqual(["/v1/shift-swaps"]);
});
it("jan-deploy puts the TEST Handler code on live and adds exactly the 20 routes; no variable or other resource changes", () => {
  const { r, out } = jan(); expect(r.status, r.stderr).toBe(0);
  expect(out.Resources.Handler886CB40B.Properties.Code.S3Key).toBe("new.zip");
  expect(out.Resources.Handler886CB40B.Properties.Environment).toEqual(tpl("x").Resources.Handler886CB40B.Properties.Environment);
  expect(Object.keys(out.Resources)).toHaveLength(Object.keys(tpl("x").Resources).length + 1 + 20);
});
it("jan-deploy refuses: a missing route, a wrong live count, a route already live, a dangling reference, and the held shift-swap route on TEST or production", () => {
  expect(jan(undefined, "1", cdkJanRoutes.slice(1)).r.stderr).toContain("not hold exactly the 20");
  expect(jan((_t, live) => { live.Resources.Old = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: cdkJanRoutes[0] } }; }, "2").r.stderr).toContain("already exists");
  expect(jan(undefined, "9").r.stderr).toContain("route count");
  expect(jan((_t, live) => { delete live.Resources.Integ1; }).r.stderr).toContain("do not exist in production");
  const swap = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: "POST /v1/shift-swaps" } };
  expect(jan((test) => { test.Resources.Swap = swap; }).r.stderr).toContain("held shift-swap route exists on TEST");
  expect(jan((_t, live) => { live.Resources.Swap = swap; }, "2").r.stderr).toContain("held shift-swap route exists on production");
});
it("jan-changes accepts exactly 20 added routes and a Handler Code-only modification, and nothing else", () => {
  const d = mkdtempSync(join(tmpdir(), "r2jancs-"));
  try {
    const add = (i: number) => ({ ResourceChange: { LogicalResourceId: `JanRoute${i}`, ResourceType: "AWS::ApiGatewayV2::Route", Action: "Add" } });
    const handler = { ResourceChange: { LogicalResourceId: "Handler886CB40B", ResourceType: "AWS::Lambda::Function", Action: "Modify", Replacement: "False", Scope: ["Properties"], Details: [{ Target: { Attribute: "Properties", Name: "Code" } }] } };
    const adds = Array.from({ length: 20 }, (_, i) => add(i));
    const run = (changes: unknown[]) => { writeFileSync(join(d, "cs.json"), JSON.stringify({ Status: "CREATE_COMPLETE", ExecutionStatus: "AVAILABLE", Changes: changes })); return py(["jan-changes", join(d, "cs.json")]); };
    expect(run([...adds, handler]).status).toBe(0);
    expect(run(adds).status).not.toBe(0);
    expect(run([...adds.slice(1), handler]).status).not.toBe(0);
    expect(run([...adds, add(20), handler]).status).not.toBe(0);
    expect(run([...adds, { ResourceChange: { ...handler.ResourceChange, Details: [{ Target: { Attribute: "Properties", Name: "Environment" } }] } }]).status).not.toBe(0);
    expect(run([...adds, handler, { ResourceChange: { LogicalResourceId: "IdentityPolicyX", ResourceType: "AWS::IAM::ManagedPolicy", Action: "Modify", Replacement: "False" } }]).status).not.toBe(0);
    expect(run([...adds, handler, { ResourceChange: { ...add(0).ResourceChange, LogicalResourceId: "Gone", Action: "Remove" } }]).status).not.toBe(0);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
it("the shell script's january step: attests 0188, typed words each way, deletes an out-of-shape change set, checks the held route is absent, rollback restores the saved template", () => {
  const s = readFileSync(sh, "utf8");
  for (const needle of ["DEPLOY-PRODUCTION-JANUARY", "ROLLBACK-PRODUCTION-JANUARY", "OGEVIA_LEDGER_ATTESTED:-}\" == 0188", "jan-deploy", "jan-changes", "january-rollback.template.json", "OGEVIA_EXPECT_ROUTES + 20", "the held shift-swap route answers on production", "Office limits stay OFF"]) expect(s, needle).toContain(needle);
  const block = s.slice(s.indexOf("\njanuary)\n"), s.indexOf("\nservicedelivery)\n"));
  for (const guard of ["snapshot_gate; priv_check", "the live template changed since the capture", "the change set is outside the reviewed shape", "the TEST stack changed during the production step"]) expect(block, guard).toContain(guard);
  expect(block).not.toMatch(/datamanagement|DATA-MANAGEMENT/);
  const r = spawnSync("bash", [sh, "january"], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
  expect(r.status).not.toBe(0);
});

// ---- the sdaccess step: change ONLY SERVICE_DELIVERY_ACCESS from owner to management or all ----
function sdAccess(mode: string, mutate?: (live: any) => void, expected = String(cdkSdRoutes.length + 1)) {
  const live: any = tpl("old.zip");
  cdkSdRoutes.forEach((k, i) => { live.Resources[`SdRoute${i}`] = { Type: "AWS::ApiGatewayV2::Route", Properties: { RouteKey: k } }; });
  live.Resources.Handler886CB40B.Properties.Environment.Variables.SERVICE_DELIVERY_ACCESS = "owner";
  mutate?.(live);
  const d = mkdtempSync(join(tmpdir(), "r2sda-"));
  writeFileSync(join(d, "live.json"), JSON.stringify(live));
  const r = py(["sd-access", join(d, "live.json"), mode, join(d, "out.json"), expected]);
  const out = r.status === 0 ? JSON.parse(readFileSync(join(d, "out.json"), "utf8")) : null; rmSync(d, { recursive: true, force: true }); return { r, out, live };
}
it("sd-access changes only the one Handler variable, to management or all", () => {
  for (const mode of ["all", "management"]) {
    const { r, out, live } = sdAccess(mode); expect(r.status, r.stderr).toBe(0);
    expect(out.Resources.Handler886CB40B.Properties.Environment.Variables.SERVICE_DELIVERY_ACCESS).toBe(mode);
    const back = JSON.parse(JSON.stringify(out)); back.Resources.Handler886CB40B.Properties.Environment.Variables.SERVICE_DELIVERY_ACCESS = "owner";
    expect(back).toEqual(live);                                   // nothing else differs
  }
});
it("sd-access refuses: another mode, a Handler not in Owner-only mode, a missing serviceDelivery route, a wrong live route count, a non-production Handler", () => {
  expect(sdAccess("everyone").r.stderr).toContain("the mode must be one of");
  expect(sdAccess("owner").r.stderr).toContain("the mode must be one of");
  expect(sdAccess("all", (l) => { delete l.Resources.Handler886CB40B.Properties.Environment.Variables.SERVICE_DELIVERY_ACCESS; }).r.stderr).toContain("not in the Owner-only mode");
  expect(sdAccess("all", (l) => { l.Resources.Handler886CB40B.Properties.Environment.Variables.SERVICE_DELIVERY_ACCESS = "all"; }).r.stderr).toContain("not in the Owner-only mode");
  expect(sdAccess("all", (l) => { delete l.Resources.SdRoute0; }).r.stderr).toContain("not all live");
  expect(sdAccess("all", undefined, "5").r.stderr).toContain("route count");
  expect(sdAccess("all", (l) => { l.Resources.Handler886CB40B.Properties.Environment.Variables.DB_NAME = "ogevia_sv_test"; }).r.stderr).toContain("not the production Handler");
});
it("sd-access-changes accepts exactly one Handler environment modification and nothing else", () => {
  const d = mkdtempSync(join(tmpdir(), "r2sdacs-"));
  try {
    const handler = { ResourceChange: { LogicalResourceId: "Handler886CB40B", ResourceType: "AWS::Lambda::Function", Action: "Modify", Replacement: "False", Scope: ["Properties"], Details: [{ Target: { Attribute: "Properties", Name: "Environment" } }] } };
    const run = (changes: unknown[]) => { writeFileSync(join(d, "cs.json"), JSON.stringify({ Status: "CREATE_COMPLETE", ExecutionStatus: "AVAILABLE", Changes: changes })); return py(["sd-access-changes", join(d, "cs.json")]); };
    expect(run([handler]).status).toBe(0);
    expect(run([]).status).not.toBe(0);
    expect(run([handler, { ResourceChange: { LogicalResourceId: "SdRouteX", ResourceType: "AWS::ApiGatewayV2::Route", Action: "Add" } }]).status).not.toBe(0);
    const sns = { ResourceChange: { LogicalResourceId: "HandlerEmailEventsTopic66876120", ResourceType: "AWS::SNS::Subscription", Action: "Modify", Replacement: "Conditional" } };
    expect(run([handler, sns]).status).toBe(0);                                // the reviewed dynamic dependent of the Handler ARN
    expect(run([handler, { ResourceChange: { ...sns.ResourceChange, LogicalResourceId: "OtherSubscription" } }]).status).not.toBe(0);
    expect(run([{ ResourceChange: { ...handler.ResourceChange, Details: [{ Target: { Attribute: "Properties", Name: "Code" } }] } }]).status).not.toBe(0);
    expect(run([{ ResourceChange: { ...handler.ResourceChange, Replacement: "True" } }]).status).not.toBe(0);
    expect(run([handler, { ResourceChange: { LogicalResourceId: "IdentityPolicyX", ResourceType: "AWS::IAM::ManagedPolicy", Action: "Modify", Replacement: "False" } }]).status).not.toBe(0);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
it("the shell script's sdaccess step: attests 0164, typed words each way, outside-shape change set is deleted, refuses to run without its inputs", () => {
  const s = readFileSync(sh, "utf8");
  for (const needle of ["SET-PRODUCTION-SERVICE-DELIVERY-ACCESS", "ROLLBACK-PRODUCTION-SERVICE-DELIVERY-ACCESS", 'OGEVIA_LEDGER_ATTESTED:-}" == 0164', "sd-access-changes", "sdaccess-rollback.template.json", "rollback-sdaccess)"]) expect(s, needle).toContain(needle);
  const r = spawnSync("bash", [sh, "sdaccess"], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
  expect(r.status).not.toBe(0);
});
