// TEST_PARENT_PORTAL.sh: TEST-only preflight, a database step that stops at the FIRST failure, the rollback capture kept under HOME, and the deployed-version check. Fake aws, ledger and DB session; nothing real is touched.
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const TC = fileURLToPath(new URL("../../../docs/releases/2026-11-20-test-plan/toolchain/", import.meta.url));
const sh = (cmd: string, cwd?: string) => spawnSync("bash", ["-c", cmd], { encoding: "utf8", ...(cwd ? { cwd } : {}) });

function setup() {
  // the helper refuses any path that mentions "prd" or "production" (by design); a random folder name can contain "prd" by chance (CI hit "pp-7jpRDR"), so draw again until it cannot
  let dir = mkdtempSync(join(tmpdir(), "pp-"));
  while (/prd|production/i.test(dir)) { rmSync(dir, { recursive: true, force: true }); dir = mkdtempSync(join(tmpdir(), "pp-")); }
  const repo = join(dir, "repo"); const tc = join(dir, "tc"); const bin = join(dir, "bin"); const home = join(dir, "home");
  for (const d of [repo, tc, bin, home]) mkdirSync(d, { recursive: true });
  for (const m of ["0141_family_relationship_and_signing_authority", "0142_family_visit_signing", "0143_family_signing_reminders", "0144_user_language"]) {
    mkdirSync(join(repo, "infra/aws/db/pending/migrations"), { recursive: true }); mkdirSync(join(repo, "infra/aws/db/pending/rollback"), { recursive: true });
    writeFileSync(join(repo, `infra/aws/db/pending/migrations/${m}.sql`), "select 1;"); writeFileSync(join(repo, `infra/aws/db/pending/rollback/${m}.down.sql`), "select 1;");
  }
  sh("git init -q && git add -A && git -c user.email=t@t -c user.name=t commit -qm base", repo);
  const sha = sh("git rev-parse HEAD", repo).stdout.trim();
  cpSync(join(TC, "TEST_PARENT_PORTAL.sh"), join(tc, "TEST_PARENT_PORTAL.sh"));
  writeFileSync(join(tc, "PINS_0109.json"), JSON.stringify({ applicationCommit: sha }));
  // fake TEST_DB_SESSION.sh (runs the command; psql is faked) and fake ledger (logs; can fail on demand)
  writeFileSync(join(tc, "TEST_DB_SESSION.sh"), `#!/usr/bin/env bash\nif [[ "$1" == psql ]]; then echo "\${FAKE_DB:-ogevia_sv_test}|143|0140"; else "$@"; fi\n`);
  writeFileSync(join(tc, "TEST_PENDING_LEDGER.sh"), `#!/usr/bin/env bash
echo "$1 $2" >> "$LEDGER_LOG"
[[ "$1 $2" == "$FAIL_AT" ]] && { echo "STOP: simulated failure at $1 $2" >&2; exit 2; }
if [[ "$1" == verify ]]; then grep -q "^apply $2\\$" "$LEDGER_LOG" || [[ -f "$DONE_DIR/$2" ]] || exit 1; fi
exit 0\n`);
  writeFileSync(join(tc, "TEST_R2_N8_SWITCH.sh"), `#!/usr/bin/env bash
echo "$OGEVIA_SWITCH RT2N8_DIR=$RT2N8_DIR WORK=$WORK" >> "$SWITCH_LOG"
mkdir -p "$RT2N8_DIR"; [[ "$FAIL_SWITCH" == 1 ]] && { echo "STOP: simulated" >&2; exit 2; }
echo "API OK: new Handler code live, 400 routes, $OGEVIA_SWITCH ON"; echo "PASS the bundle carries commit $OGEVIA_RELEASE_COMMIT"; echo "PASS built for TEST"\n`);
  writeFileSync(join(bin, "aws"), `#!/usr/bin/env bash
case "$*" in
  *"sts get-caller-identity"*) echo "\${FAKE_ACCOUNT:-300094796789}";;
  *"describe-db-snapshots"*) echo '{"i":"ogevia-postgres","s":"available","t":"'"$(date -u -d '-10 min' +%Y-%m-%dT%H:%M:%SZ)"'"}';;
  *"describe-stacks"*"StackStatus"*) echo UPDATE_COMPLETE;;
  *"describe-stacks"*"WebOrigin"*) echo "https://site.example.test";;
  *) echo "UNEXPECTED AWS: $*" >&2; exit 9;;
esac\n`);
  writeFileSync(join(bin, "curl"), `#!/usr/bin/env bash\ncase "$*" in *index.html*) echo '<script src="assets/index-abc.js"></script>';; *assets/index-abc.js*) echo "x VITE_APP_VERSION:\\"$SERVED_SHA\\" VITE_APP_ENV:\\"test\\" y";; *) exit 9;; esac\n`);
  for (const f of [join(bin, "aws"), join(bin, "curl")]) chmodSync(f, 0o755);
  for (const t of ["psql"]) writeFileSync(join(bin, t), "#!/usr/bin/env bash\nexit 0\n"), chmodSync(join(bin, t), 0o755);
  return { dir, repo, tc, bin, home, sha, ledger: join(dir, "ledger.log"), switchLog: join(dir, "switch.log"), done: join(dir, "done") };
}
const run = (s: ReturnType<typeof setup>, args: string[], env: Record<string, string> = {}) => spawnSync("bash", [join(s.tc, "TEST_PARENT_PORTAL.sh"), ...args], {
  encoding: "utf8", env: { PATH: `${s.bin}:${process.env.PATH}`, HOME: s.home, REPO: s.repo, WORK: join(s.dir, "work"), OGEVIA_NO_CONFIRM: "1", OGEVIA_EXPECT_COMMIT: s.sha, OGEVIA_DEPLOY_APPROVAL: "APPR-1", OGEVIA_TEST_SNAPSHOT: "snap-1",
    OGEVIA_EXTRA_RECIPIENT: "a@example.com", LEDGER_LOG: s.ledger, SWITCH_LOG: s.switchLog, DONE_DIR: s.done, FAIL_AT: "", FAIL_SWITCH: "0", SERVED_SHA: s.sha, ...env } });
const done = (s: ReturnType<typeof setup>, ...ms: string[]) => { mkdirSync(s.done, { recursive: true }); for (const m of ms) writeFileSync(join(s.done, m), ""); };

describe("TEST_PARENT_PORTAL.sh", () => {
  it("preflight passes only for TEST: right account, right commit, clean tree, snapshot, DB name; and refuses each wrong one", () => {
    const s = setup();
    try {
      const ok = run(s, ["preflight"]); expect(ok.status, ok.stderr + ok.stdout).toBe(0); expect(ok.stdout).toContain("PREFLIGHT OK: TEST ONLY");
      expect(run(s, ["preflight"], { FAKE_ACCOUNT: "111111111111" }).stderr).toContain("not AWS account 300094796789");
      expect(run(s, ["preflight"], { OGEVIA_EXPECT_COMMIT: "0".repeat(40) }).stderr).toContain("not the release commit");
      expect(run(s, ["preflight"], { OGEVIA_EXPECT_COMMIT: "" }).stderr).toContain("OGEVIA_EXPECT_COMMIT");
      expect(run(s, ["preflight"], { PGDATABASE: "ogevia_prd" }).stderr).toContain("TEST only");
      expect(run(s, ["preflight"], { PGDATABASE: "other" }).stderr).toContain("must be ogevia_sv_test");
      expect(run(s, ["preflight"], { OGEVIA_DEPLOY_APPROVAL: "" }).stderr).toContain("OGEVIA_DEPLOY_APPROVAL");
      expect(run(s, ["preflight"], { OGEVIA_TEST_SNAPSHOT: "" }).stderr).toContain("OGEVIA_TEST_SNAPSHOT");
      expect(run(s, ["preflight"], { FAKE_DB: "ogevia_prd" }).stderr).toContain("not ogevia_sv_test");
      writeFileSync(join(s.repo, "infra/aws/db/pending/migrations/0144_user_language.sql"), "select 2;");
      expect(run(s, ["preflight"]).stderr).toContain("local changes");
    } finally { rmSync(s.dir, { recursive: true, force: true }); }
  });
  it("db runs probe, apply, verify for 0141 to 0144 in order and nothing else", () => {
    const s = setup();
    try {
      const r = run(s, ["db"]); expect(r.status, r.stderr + r.stdout).toBe(0);
      expect(readFileSync(s.ledger, "utf8").split("\n").filter((l) => l.startsWith("probe") || l.startsWith("apply")).join(",")).toBe("probe 0141,apply 0141,probe 0142,apply 0142,probe 0143,apply 0143,probe 0144,apply 0144");
      expect(r.stdout).toContain("DB DONE");
    } finally { rmSync(s.dir, { recursive: true, force: true }); }
  });
  it("db STOPS at the first failed migration: nothing after it runs, the exit is non-zero and the message says what state it left", () => {
    for (const [fail, mig] of [["apply 0142", "0142"], ["probe 0143", "0143"], ["verify 0141", "0141"]] as const) {
      const s = setup();
      try {
        const r = run(s, ["db"], { FAIL_AT: fail }); expect(r.status).toBe(1); expect(r.stderr).toContain(`STOPPED at ${mig}`);
        const log = readFileSync(s.ledger, "utf8"); const later = ["0141", "0142", "0143", "0144"].filter((m) => m > mig);
        const lines = log.split("\n");
        for (const m of later) expect(lines.filter((l) => l === `probe ${m}` || l === `apply ${m}`), `${fail}: ${m} must not be probed or applied`).toEqual([]);
        if (fail.startsWith("apply")) { expect(r.stderr).toContain("NOT applied"); expect(lines.filter((l) => l === `verify ${mig}`)).toHaveLength(1); }   // only the read-only "already applied?" check
        if (fail.startsWith("verify")) expect(r.stderr).toContain("rollback-db 0141");
      } finally { rmSync(s.dir, { recursive: true, force: true }); }
    }
  });
  it("db can be re-run after a stop: migrations already applied and verified are skipped, not re-applied", () => {
    const s = setup();
    try {
      done(s, "0141", "0142");
      const r = run(s, ["db"]); expect(r.status, r.stderr).toBe(0);
      const log = readFileSync(s.ledger, "utf8"); expect(log).not.toContain("apply 0141"); expect(log).not.toContain("apply 0142"); expect(log).toContain("apply 0143"); expect(log).toContain("apply 0144");
    } finally { rmSync(s.dir, { recursive: true, force: true }); }
  });
  it("deploy needs the database steps first, keeps the rollback capture under HOME (not /tmp), and confirms the version lines", () => {
    const s = setup();
    try {
      expect(run(s, ["deploy", "familySigning"]).stderr).toContain("run  bash");
      done(s, "0141", "0142", "0143", "0144");
      const r = run(s, ["deploy", "familySigning"]); expect(r.status, r.stderr + r.stdout).toBe(0);
      const line = readFileSync(s.switchLog, "utf8"); expect(line).toContain(`RT2N8_DIR=${s.home}/ogevia-rollback-refs/rt2n8-`); expect(line).toContain(`WORK=${s.dir}/work`);
      expect(line).not.toContain(`RT2N8_DIR=${s.dir}/work`); expect(r.stdout).toContain(`DEPLOYED AND VERSION CONFIRMED (this run): familySigning, release commit ${s.sha}`);
      expect(existsSync(join(s.home, "ogevia-rollback-refs", "parent-portal-progress.txt"))).toBe(true);
    } finally { rmSync(s.dir, { recursive: true, force: true }); }
  });
  it("rollback uses the capture of the requested switch, not the newest folder, and refuses when there is none", () => {
    const s = setup();
    try {
      done(s, "0141", "0142", "0143", "0144");
      const refs = join(s.home, "ogevia-rollback-refs");
      expect(run(s, ["rollback", "familySigning", "web"]).stderr).toContain("no recorded capture for familySigning");
      expect(run(s, ["deploy", "familySigning"]).status).toBe(0);
      spawnSync("sleep", ["1.1"]); // capture folders are named by the second
      expect(run(s, ["deploy", "language"]).status).toBe(0);
      const rec = (sw: string) => readFileSync(join(refs, `rt2n8-${sw}.done`), "utf8").trim().split(" ")[1] ?? "";
      const fs = rec("familySigning"), lang = rec("language"); expect(fs).not.toBe(lang);
      writeFileSync(s.switchLog, "");
      expect(run(s, ["rollback", "familySigning", "web"]).status).toBe(0);
      expect(readFileSync(s.switchLog, "utf8")).toContain(`familySigning RT2N8_DIR=${fs} `);
      writeFileSync(s.switchLog, "");
      expect(run(s, ["rollback", "language", "api"]).status).toBe(0);
      expect(readFileSync(s.switchLog, "utf8")).toContain(`language RT2N8_DIR=${lang} `);
      writeFileSync(s.switchLog, "");
      expect(run(s, ["rollback", "familySigning", "web"], { RT2N8_DIR: lang }).status).toBe(0);
      expect(readFileSync(s.switchLog, "utf8")).toContain(`RT2N8_DIR=${lang} `);
    } finally { rmSync(s.dir, { recursive: true, force: true }); }
  });
  it("a failed deploy exits non-zero, is not reported as deployed, and says where the capture is and how to roll back", () => {
    const s = setup();
    try {
      done(s, "0141", "0142", "0143", "0144");
      const r = run(s, ["deploy", "language"], { FAIL_SWITCH: "1" }); expect(r.status).toBe(1);
      expect(r.stdout + r.stderr).not.toContain("VERSION CONFIRMED"); expect(r.stderr).toContain("DEPLOY language FAILED"); expect(r.stderr).toContain("ogevia-rollback-refs/rt2n8-"); expect(r.stderr).toContain("rollback language web");
    } finally { rmSync(s.dir, { recursive: true, force: true }); }
  });
  it("confirm accepts only a deployed web build that carries the release commit", () => {
    const s = setup();
    try {
      expect(run(s, ["confirm"]).stdout).toContain("CONFIRMED");
      const bad = run(s, ["confirm"], { SERVED_SHA: "f".repeat(40) }); expect(bad.status).toBe(2); expect(bad.stderr).toContain("NOT the release commit");
    } finally { rmSync(s.dir, { recursive: true, force: true }); }
  });
  it("rollback-db accepts only the four migrations, one at a time", () => {
    const s = setup();
    try {
      expect(run(s, ["rollback-db", "0139"]).stderr).toContain("usage");
      const r = run(s, ["rollback-db", "0144"]); expect(r.status, r.stderr).toBe(0); expect(readFileSync(s.ledger, "utf8")).toContain("rollback 0144");
    } finally { rmSync(s.dir, { recursive: true, force: true }); }
  });
  it("low free space blocks a deploy but never a read-only check or a rollback, and a failed deploy keeps its full output", () => {
    const s = setup();
    try {
      done(s, "0141", "0142", "0143", "0144");
      const low = { OGEVIA_MIN_HOME_MB: "999999999" };
      expect(run(s, ["deploy", "familySigning"], low).stderr).toContain("less than 999999999 MB free");
      expect(run(s, ["confirm"], low).stdout).toContain("CONFIRMED");
      expect(run(s, ["rollback-db", "0144"], low).status).toBe(0);
      const r = run(s, ["deploy", "language"], { FAIL_SWITCH: "1" }); expect(r.status).toBe(1);
      expect(r.stderr).toContain("the full output is in"); expect(r.stderr).toContain("last 25 lines");
      const logs = join(s.home, "ogevia-rollback-refs", "logs"); const f = spawnSync("bash", ["-c", `ls ${logs}/deploy-language-*.log`], { encoding: "utf8" }).stdout.trim();
      expect(readFileSync(f, "utf8")).toContain("STOP: simulated");
    } finally { rmSync(s.dir, { recursive: true, force: true }); }
  });
});
