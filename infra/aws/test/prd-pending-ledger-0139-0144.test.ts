// PRD_PENDING_LEDGER.sh must cover the Parent Portal and Release 3 migrations 0139 to 0164 exactly as the TEST ledger tool (already applied and verified in TEST) does.
// Static checks only: the script is never run here and touches no AWS or database. It guards against a typo in a migration file name or a prerequisite list,
// which in production would stop a release night or, worse, let a migration run before what it needs.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const TC = join(root, "docs/releases/2026-11-20-test-plan/toolchain");
const prd = readFileSync(join(TC, "PRD_PENDING_LEDGER.sh"), "utf8");
const test = readFileSync(join(TC, "TEST_PENDING_LEDGER.sh"), "utf8");
const verify = readFileSync(join(TC, "VERIFY_PENDING.sql"), "utf8");

const entries = (src: string) => {
  const map = new Map<string, { stem: string; need: string }>();
  for (const m of src.matchAll(/^\s*(0\d{3})\) STEM=(\S+?);?\s+NEED="([^"]*)"/gm)) map.set(m[1]!, { stem: m[2]!.replace(/;$/, ""), need: m[3]! });
  return map;
};
const MIGRATIONS = ["0135", "0136", "0137", "0138", "0139", "0140", "0141", "0142", "0143", "0144", "0145", "0146", "0147", "0148", "0149", "0150", "0151", "0152", "0153", "0154", "0155", "0156", "0157", "0158", "0159", "0160", "0161", "0162", "0163", "0164", "0165", "0166", "0167", "0168", "0169", "0170", "0171", "0172", "0173", "0174", "0175", "0176", "0177", "0178", "0179", "0180", "0181", "0182", "0183", "0184", "0185", "0187", "0188"];

describe("PRD_PENDING_LEDGER.sh covers 0135 to 0188 (0186 held)", () => {
  const p = entries(prd); const t = entries(test);
  it("has an entry for every Parent Portal migration", () => { for (const m of MIGRATIONS) expect(p.has(m), m).toBe(true); });
  it("uses the same file name and prerequisites as the TEST ledger tool", () => { for (const m of MIGRATIONS) expect(p.get(m), m).toEqual(t.get(m)); });
  it("points at migration and rollback files that exist", () => {
    for (const m of MIGRATIONS) {
      const stem = p.get(m)!.stem;
      expect(existsSync(join(root, "infra/aws/db/pending/migrations", `${stem}.sql`)), `${stem}.sql`).toBe(true);
      expect(existsSync(join(root, "infra/aws/db/pending/rollback", `${stem}.down.sql`)), `${stem}.down.sql`).toBe(true);
    }
  });
  it("only requires migrations lower than itself, so strict numeric order is always possible", () => {
    for (const [m, e] of p) for (const n of e.need.split(/\s+/).filter(Boolean)) expect(Number(n), `${m} needs ${n}`).toBeLessThan(Number(m));
  });
  it("accepts 0188, refuses anything above it, and refuses the held 0186 by name", () => {
    expect(prd).toContain('migration must be one of 0113 to 0188 (0186 is held)');
    expect(prd).toContain('usage: probe|apply|verify|rollback <0113..0188>');
    expect(p.has("0188")).toBe(true);
    expect(p.has("0189")).toBe(false);
    expect(p.has("0186")).toBe(false);
    expect(prd).toContain('0186) stop "0186 (shift swap) is held: it is not approved for production and is not part of this release";;');
  });
  it("steps over only the held 0186 when it checks that every lower migration is applied, and no January migration needs it", () => {
    expect(prd).toContain('HELD=" 0186 "');
    expect(prd).toContain('[[ "$HELD" == *" $v "* ]] && continue;');
    for (const [m, e] of p) if (Number(m) >= 170) expect(e.need.split(/\s+/), m).not.toContain("0186");
  });
  it("keeps every production guard", () => {
    for (const guard of ["300094796789", "ogevia-prod-postgres", "PRODUCTION-APPLY-", "PRODUCTION-ROLLBACK-", "OGEVIA_PRD_SNAPSHOT", "OGEVIA_DEPLOY_APPROVAL", "ogevia_prd"]) expect(prd).toContain(guard);
  });
  it("has post-apply checks in VERIFY_PENDING.sql for each migration", () => { for (const m of MIGRATIONS) expect(verify, m).toContain(`'${m}'`); });
});

describe("PRD_PENDING_LEDGER.sh owner alignment (only with OGEVIA_ALIGN_OWNER=functions)", () => {
  const rows = [...prd.matchAll(/^\s*(0\d{3}(?:\|0\d{3})?)\) ALIGN_FN="([^"]*)";;/gm)];
  it("lists only functions that the named migration really replaces or drops", () => {
    expect(rows.length).toBeGreaterThan(5);
    // 0170 and later change functions from inside do-blocks too, so their lists are proven against a real database in db/test/prd-january-objects.db.test.ts.
    for (const r of rows) for (const mig of r[1]!.split("|").filter((x) => Number(x) < 170)) {
      const stem = entries(prd).get(mig)!.stem; const sql = readFileSync(join(root, "infra/aws/db/pending/migrations", `${stem}.sql`), "utf8").toLowerCase();
      for (const fn of r[2]!.split(" ")) expect(new RegExp(`(create or replace function|drop function(?: if exists)?)\\s+${fn.replace(".", "\\.")}\\s*\\(`).test(sql), `${mig} ${fn}`).toBe(true);
    }
  });
  it("is inside the transaction and off unless explicitly set", () => {
    expect(prd).toContain('"${OGEVIA_ALIGN_OWNER:-}" == functions');
    expect(prd.indexOf("ALIGN_FN=\"ogevia_api.list_missing_scheduled_visits\"")).toBeLessThan(prd.indexOf("pg_advisory_xact_lock($LOCK)\" \\\n      -c \"do"));
  });
});
