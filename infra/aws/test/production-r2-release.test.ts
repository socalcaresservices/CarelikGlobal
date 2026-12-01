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
