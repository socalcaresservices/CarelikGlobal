// TEST_POST_DEPLOY_CHECK.sh with stand-in `aws`, `curl` and database session tools. Read-only; checks the served web build, the API, the ten serviceDelivery routes (OFF = 404) and the ledger.
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const REL = "docs/releases/2026-12-21-service-delivery-utilisation/cloudshell";
const COMMIT = "a".repeat(40);

function setup(opts: { newRoutesLive?: boolean; bundleCommit?: string; db?: string; handlerDb?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pdc-"));
  const sh = join(dir, REL); const tc = join(dir, "docs/releases/2026-11-20-test-plan/toolchain"); const bin = join(dir, "bin"); const log = join(dir, "calls");
  for (const d of [sh, tc, bin]) mkdirSync(d, { recursive: true });
  writeFileSync(log, "");
  copyFileSync(join(root, REL, "TEST_POST_DEPLOY_CHECK.sh"), join(sh, "TEST_POST_DEPLOY_CHECK.sh"));
  writeFileSync(join(tc, "TEST_DB_SESSION.sh"), `#!/usr/bin/env bash\necho "db $*" >> ${JSON.stringify(log)}\necho ${JSON.stringify(opts.db ?? "ogevia_sv_test|163|0164|20")}\n`);
  writeFileSync(join(bin, "aws"), `#!/usr/bin/env bash
echo "aws $*" >> ${JSON.stringify(log)}
line="$*"
case "$line" in
  *"sts get-caller-identity"*) echo 300094796789;;
  *"describe-stacks"*"ApiUrl"*) echo https://api.example.test;;
  *"describe-stacks"*"WebOrigin"*) echo https://web.example.test;;
  *"list-stack-resources"*) echo '{"StackResourceSummaries":[{"ResourceType":"AWS::Lambda::Function","LogicalResourceId":"Handler886CB40B","PhysicalResourceId":"fn"}]}';;
  *"get-function-configuration"*) echo '{"DB_NAME":${JSON.stringify(opts.handlerDb ?? "ogevia_sv_test")},"SMS_MODE":"mock"}';;
  *) echo "UNEXPECTED AWS CALL: $line" >&2; exit 9;;
esac
`);
  const live = opts.newRoutesLive ? "401" : "404";
  writeFileSync(join(bin, "curl"), `#!/usr/bin/env bash
url=""; for x in "$@"; do [[ "$x" == http* ]] && url="$x"; done
case "$url" in
  https://api.example.test/v1/utilisation|https://api.example.test/v1/service-delivery|https://api.example.test/v1/service-concurrent-care|https://api.example.test/v1/my-pickup-decisions|*/time-changes|*/visit-punch/unscheduled|*/concurrent-care|*/concurrent-care/hours|*/concurrent-care/commands|*/operational-overrides|*/operational-overrides/commands|*/care-reports|*/care-reports/commands|*/time-change|*/utilisation/settings|*/utilisation/plans) echo -n ${live};;
  */cpr-tb/*|*/office-access|*/office-access/*|*/office-profile|*/services/*/offices|*/travel-preference|*/shift-exceptions|*/shift-exceptions/*|*/shift-override|*/shift-override/preview|*/assignment-change-requests|*/assignment-change-requests/*|*/shift-swaps) echo -n 404;;
  https://api.example.test/*) echo -n 401;;
  https://web.example.test/index.html) echo '<script src="/assets/index-abc.js"></script>';;
  https://web.example.test/assets/index-abc.js) echo 'x={VITE_APP_VERSION:"${opts.bundleCommit ?? COMMIT}",VITE_APP_ENV:"test"}';;
  https://web.example.test/config.json) echo '{}';;
  *) echo "UNEXPECTED CURL: $*" >&2; exit 9;;
esac
`);
  for (const f of ["aws", "curl"]) chmodSync(join(bin, f), 0o755);
  const run = (...args: string[]) => spawnSync("bash", [join(sh, "TEST_POST_DEPLOY_CHECK.sh"), ...args], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  return { dir, run, log };
}

describe("TEST_POST_DEPLOY_CHECK.sh", () => {
  it("OFF state: passes when the routes before still require a sign-in, the new routes answer 404, the build is this commit and the ledger ends at 0164", () => {
    const s = setup();
    try {
      const r = s.run(COMMIT, "off"); expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(r.stdout).toContain("POST-DEPLOY CHECK OK"); expect(r.stdout).toContain("GET /v1/utilisation: 404"); expect(r.stdout).toContain("POST /v1/visit-punch: 401");
      expect(r.stdout).toContain("the served bundle carries commit " + COMMIT); expect(r.stdout).toContain("the Handler targets ogevia_sv_test");
      const calls = readFileSync(s.log, "utf8");
      const verbs = calls.split("\n").filter((l) => l.startsWith("aws ")).map((l) => l.replace(/--cli-\S+ \S+ /g, "").split(" ")[2]);   // aws <service> <verb>
      expect(new Set(verbs)).toEqual(new Set(["get-caller-identity", "describe-stacks", "list-stack-resources", "get-function-configuration"]));   // read-only verbs only
      expect(calls).not.toMatch(/ledger (apply|rollback)/);
    } finally { rmSync(s.dir, { recursive: true, force: true }); }
  });
  it("accepts a ledger that ends at 0167 once 0165-0167 are applied", () => {
    const s = setup({ db: "ogevia_sv_test|166|0167|20" });
    try { const r = s.run(COMMIT, "off"); expect(r.stdout).toContain("ledger last 0164, 0167, 0168 or 0169"); expect(r.stdout).not.toContain("unexpected ledger result"); } finally { rmSync(s.dir, { recursive: true, force: true }); }
  });
  it("accepts a ledger that ends at 0169 once 0165-0169 are applied", () => {
    const s = setup({ db: "ogevia_sv_test|168|0169|20" });
    try { const r = s.run(COMMIT, "off"); expect(r.stdout).toContain("ledger last 0164, 0167, 0168 or 0169"); expect(r.stdout).not.toContain("unexpected ledger result"); } finally { rmSync(s.dir, { recursive: true, force: true }); }
  });
  it("accepts a ledger that ends at 0168 once 0165-0168 are applied", () => {
    const s = setup({ db: "ogevia_sv_test|167|0168|20" });
    try { const r = s.run(COMMIT, "off"); expect(r.stdout).toContain("ledger last 0164, 0167, 0168 or 0169"); expect(r.stdout).not.toContain("unexpected ledger result"); } finally { rmSync(s.dir, { recursive: true, force: true }); }
  });
  it("fails when a new route is live while the switch must be OFF, when the bundle is another commit, when the Handler or ledger database is not TEST, or when the ledger is wrong", () => {
    for (const [o, text] of [
      [{ newRoutesLive: true }, "GET /v1/utilisation: 401 (expected 404)"], [{ bundleCommit: "b".repeat(40) }, "the served bundle is not commit"],
      [{ handlerDb: "ogevia_prd" }, "the Handler database is not ogevia_sv_test"], [{ db: "ogevia_sv_test|153|0154|10" }, "unexpected ledger result"],
    ] as const) {
      const s = setup(o);
      try { const r = s.run(COMMIT, "off"); expect(r.status, r.stdout).toBe(1); expect(r.stdout).toContain(text); expect(r.stdout).toContain("POST-DEPLOY CHECK FAILED"); } finally { rmSync(s.dir, { recursive: true, force: true }); }
    }
  });
  it("ON state expects the ten routes to require a sign-in; bad arguments are refused", () => {
    const s = setup({ newRoutesLive: true });
    try {
      expect(s.run(COMMIT, "on").status).toBe(0);
      expect(s.run("abc", "off").status).toBe(2); expect(s.run(COMMIT, "maybe").status).toBe(2);
    } finally { rmSync(s.dir, { recursive: true, force: true }); }
  });
});

describe("TEST_POST_DEPLOY_CHECK.sh: January cleanup (0170-0177)", () => {
  it("accepts a ledger that ends at 0170 to 0177 and expects the January switches to answer 404", () => {
    for (const db of ["ogevia_sv_test|169|0170|20", "ogevia_sv_test|176|0177|20", "ogevia_sv_test|178|0179|20", "ogevia_sv_test|179|0180|20", "ogevia_sv_test|180|0181|20", "ogevia_sv_test|181|0182|20", "ogevia_sv_test|182|0183|20", "ogevia_sv_test|183|0184|20", "ogevia_sv_test|184|0185|20", "ogevia_sv_test|185|0186|20", "ogevia_sv_test|186|0187|20", "ogevia_sv_test|187|0188|20"]) {
      const s = setup({ db });
      try { const r = s.run(COMMIT, "off"); expect(r.status, r.stdout + r.stderr).toBe(0); expect(r.stdout).toContain("officeAccess GET /v1/office-access: 404"); expect(r.stdout).not.toContain("unexpected ledger result"); } finally { rmSync(s.dir, { recursive: true, force: true }); }
    }
  });
  it("fails when a switch named ON still answers 404", () => {
    const s = setup();
    const was = process.env.OGEVIA_SWITCHES_ON; process.env.OGEVIA_SWITCHES_ON = "homeLabels,officeProfile";
    try { const r = s.run(COMMIT, "off"); expect(r.status).toBe(1); expect(r.stdout).toContain("officeProfile GET /v1/office-profile: 404 (expected 401)"); expect(r.stdout).toContain("PASS officeAccess GET /v1/office-access: 404"); }
    finally { if (was === undefined) delete process.env.OGEVIA_SWITCHES_ON; else process.env.OGEVIA_SWITCHES_ON = was; rmSync(s.dir, { recursive: true, force: true }); }
  });
});
