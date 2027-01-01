// TEST_R2_N8_SWITCH.sh, switch emailBounce: the TEST-config edit the script applies for synthesis turns bounceHandling on only for this switch (and keeps it on for later switches), and never touches the
// features it does not own. The edit is the script's own embedded Python, extracted and run on a copy of the real config.ts. Nothing touches AWS.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { prdConfigBeforeReleases } from "./helpers.js";

const TC = fileURLToPath(new URL("../../../docs/releases/2026-11-20-test-plan/toolchain/", import.meta.url));
const CONFIG = fileURLToPath(new URL("../lib/config.ts", import.meta.url));
const script = readFileSync(join(TC, "TEST_R2_N8_SWITCH.sh"), "utf8");
const py = /edit_config\(\) \{ python3 - [^\n]*<<'PY'\n([\s\S]*?)\nPY\n/.exec(script)![1]!;
const F_OLD = "features: { staffManagement: true, signInOverride: true, bulkImport: true, staffDuplicates: false },";

function edit(on: "true" | "false", sw: string, earlier: string): string {
  const dir = mkdtempSync(join(tmpdir(), "n8-bounce-")); const cfg = join(dir, "config.ts"); writeFileSync(cfg, prdConfigBeforeReleases(readFileSync(CONFIG, "utf8")));
  const r = spawnSync("python3", ["-", cfg, on, F_OLD, "arn:aws:ses:us-west-2:300094796789:identity/ogevia.com", "admin.example@example.test", "arn:aws:ses:us-west-2:300094796789:identity/admin.example@example.test", "cg.example@example.test", "", sw, earlier, "owner"], { input: py, encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  return readFileSync(cfg, "utf8");
}
const EARLIER = "homeLabels,signatureEmail";

describe("emailBounce TEST config edit", () => {
  it("ON adds bounceHandling inside notificationEmail and does not add emailBounce as a feature", () => {
    const s = edit("true", "emailBounce", EARLIER);
    expect(s).toMatch(/notificationEmail: \{[^}]*recipientIdentityArns: \[[^\]]*\], bounceHandling: true \}/);
    expect(s).not.toContain("emailBounce: true");
    expect(s).toContain("homeLabels: true"); expect(s).toContain("signatureEmail: true");
  });
  it("OFF (the rollback assembly) has no bounceHandling", () => {
    expect(edit("false", "emailBounce", EARLIER)).not.toContain(", bounceHandling: true");
  });
  it("stays ON for later switches once emailBounce is listed as already on, and a later switch is added normally", () => {
    const s = edit("true", "importRollback", `${EARLIER},emailBounce`);
    expect(s).toContain(', bounceHandling: true'); expect(s).toContain("importRollback: true"); expect(s).not.toContain("emailBounce: true");
    expect(edit("true", "importRollback", EARLIER)).not.toContain(", bounceHandling: true");
  });
});
