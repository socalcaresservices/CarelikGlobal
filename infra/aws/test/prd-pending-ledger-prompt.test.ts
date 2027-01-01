// The confirmation prompt of PRD_PENDING_LEDGER.sh, run for real (only the prompt function; no AWS, no database).
// Two lessons from the January release night (01/01/2027):
// 1. Piped through tee by the wrapper, the prompt overtook the lines printed before it and the Owner mistyped three words. The prompt must come LAST.
// 2. The Owner asked for one word per reviewed batch. It must work for APPLY only, only inside the named range, and never replace a rollback or read confirmation.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const tool = readFileSync(join(root, "docs/releases/2026-11-20-test-plan/toolchain/PRD_PENDING_LEDGER.sh"), "utf8");
const wrapper = readFileSync(join(root, "docs/releases/2027-01-production/PRODUCTION_JANUARY_RELEASE.sh"), "utf8");
const fn = tool.match(/^typed\(\) \{\n[\s\S]*?\n\}$/m)![0];
const dir = mkdtempSync(join(tmpdir(), "prd-prompt-"));
const harness = join(dir, "harness.sh");
writeFileSync(harness, `stop() { echo "STOP: $*" >&2; exit 2; }\n${fn}\necho "line before the prompt"; typed "$WORD"; echo "ACCEPTED"\n`);
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const run = (env: Record<string, string>) => spawnSync("bash", [harness], { encoding: "utf8", env: { PATH: process.env.PATH ?? "", ...env } });
// a real terminal for /dev/tty, with the tool piped through tee exactly as the wrapper does
const viaTerminal = (env: string, typedWord: string) => spawnSync("script", ["-qec", `${env} bash ${harness} 2>&1 | tee ${join(dir, "log")}`, "/dev/null"], { encoding: "utf8", input: `${typedWord}\n` }).stdout.replaceAll("\r", "");

describe("PRD_PENDING_LEDGER.sh confirmation prompt", () => {
  it("piped through tee, the prompt comes after the lines printed before it, and the right word is accepted", () => {
    const out = viaTerminal("MODE=apply MIG=0175 WORD=PRODUCTION-APPLY-0175", "PRODUCTION-APPLY-0175");
    expect(out.indexOf("line before the prompt")).toBeGreaterThanOrEqual(0);
    expect(out.indexOf("Type exactly  PRODUCTION-APPLY-0175  to continue:")).toBeGreaterThan(out.indexOf("line before the prompt"));
    expect(out).toContain("ACCEPTED");
  });
  it("a wrong word is refused", () => {
    const out = viaTerminal("MODE=apply MIG=0175 WORD=PRODUCTION-APPLY-0175", "PRODUCTION-READ-0175");
    expect(out).toContain("STOP: confirmation not given"); expect(out).not.toContain("ACCEPTED");
  });
  it("the batch word stands in for apply inside its range, and says so", () => {
    const r = run({ MODE: "apply", MIG: "0175", WORD: "PRODUCTION-APPLY-0175", OGEVIA_BATCH_CONFIRMED: "PRODUCTION-APPLY-0170-TO-0188" });
    expect(r.status).toBe(0); expect(r.stdout).toContain("confirmed by the batch word PRODUCTION-APPLY-0170-TO-0188"); expect(r.stdout).toContain("ACCEPTED");
    for (const MIG of ["0170", "0188"]) expect(run({ MODE: "apply", MIG, WORD: "x", OGEVIA_BATCH_CONFIRMED: "PRODUCTION-APPLY-0170-TO-0188" }).status, MIG).toBe(0);
  });
  it("the batch word is refused outside its range and when it is not a range word", () => {
    for (const [MIG, word] of [["0169", "PRODUCTION-APPLY-0170-TO-0188"], ["0189", "PRODUCTION-APPLY-0170-TO-0188"], ["0175", "yes"], ["0175", "1"], ["0175", "PRODUCTION-APPLY-0175"]] as const) {
      const r = run({ MODE: "apply", MIG, WORD: "x", OGEVIA_BATCH_CONFIRMED: word });
      expect(r.status, `${MIG} ${word}`).toBe(2); expect(r.stderr).toContain("does not cover"); expect(r.stdout).not.toContain("ACCEPTED");
    }
  });
  it("rollback and read-only modes ignore the batch word and still ask", () => {
    for (const MODE of ["rollback", "verify", "probe"]) {
      const out = viaTerminal(`MODE=${MODE} MIG=0175 WORD=PRODUCTION-ROLLBACK-0175 OGEVIA_BATCH_CONFIRMED=PRODUCTION-APPLY-0170-TO-0188`, "nope");
      expect(out, MODE).toContain("Type exactly  PRODUCTION-ROLLBACK-0175  to continue:"); expect(out, MODE).toContain("STOP: confirmation not given"); expect(out, MODE).not.toContain("ACCEPTED");
    }
  });
  it("the wrapper asks for the batch word only with BATCH=1, names the range, and the Owner must type it", () => {
    expect(wrapper).toContain('if [[ "${BATCH:-}" == 1 ]]; then');
    expect(wrapper).toContain('WORD="PRODUCTION-APPLY-$FIRST-TO-${MIGS##* }"');
    expect(wrapper).toContain('read -r GOT < /dev/tty; [[ "$GOT" == "$WORD" ]] || { echo "STOP: confirmation not given"; exit 2; }');
    expect(wrapper.indexOf('export OGEVIA_BATCH_CONFIRMED="$WORD"')).toBeGreaterThan(wrapper.indexOf('read -r GOT < /dev/tty'));
    expect(wrapper.match(/OGEVIA_BATCH_CONFIRMED=/g)!.length).toBe(1);   // set in one place only, after the typed word
  });
});
