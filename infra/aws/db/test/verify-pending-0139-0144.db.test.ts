// The TEST toolchain's read-only verification (VERIFY_PENDING.sql) for 0139 and 0140: "absent" before they are applied, every check true when "present" (only the ledger row is missing in a test database), "absent" again after the rollback scripts.
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_URL, createTestDb, type TestDb } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const ROLLBACK = new URL("../pending/rollback/", import.meta.url);
const VERIFY = new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/VERIFY_PENDING.sql", import.meta.url).pathname;
let db: TestDb;
const run = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const verify = (mig: string, expect: "present" | "absent") => {
  const u = new URL(ADMIN_URL); u.pathname = `/${db.name}`;
  const r = spawnSync("psql", ["-X", "-At", "-F", "|", "-v", `mig=${mig}`, "-v", `expect=${expect}`, "-f", VERIFY, u.toString()], { encoding: "utf8" });
  const lines = r.stdout.split("\n").filter((l) => l.includes("|"));
  return { stderr: r.stderr, rows: lines.length, failing: lines.filter((l) => l.includes("|f|")) };
};

beforeAll(async () => { db = await createTestDb({ includeLiveTest: true }); }, 180_000);
afterAll(async () => db?.drop());

describe("VERIFY_PENDING.sql for 0139 to 0144", () => {
  it("is 'absent' before, 'present' after applying (only the ledger row fails in a test database), and 'absent' again after the rollbacks", async () => {
    for (const m of ["0139", "0140", "0141", "0142", "0143", "0144"]) { const a = verify(m, "absent"); expect(a.stderr).toBe(""); expect(a.failing, m).toEqual([]); }
    for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await run(readFileSync(new URL(f, PENDING), "utf8"));
    const p9 = verify("0139", "present"); expect(p9.stderr).toBe(""); expect(p9.failing).toEqual(["ledger row 0139 present|f|"]); expect(p9.rows).toBeGreaterThanOrEqual(2);
    const p0 = verify("0140", "present"); expect(p0.stderr).toBe(""); expect(p0.failing).toEqual(["ledger row 0140 present|f|"]); expect(p0.rows).toBeGreaterThanOrEqual(3 + 20 * 4);
    const p1 = verify("0141", "present"); expect(p1.stderr).toBe(""); expect(p1.failing).toEqual(["ledger row 0141 present|f|"]); expect(p1.rows).toBeGreaterThanOrEqual(3);
    const p4 = verify("0144", "present"); expect(p4.stderr).toBe(""); expect(p4.failing).toEqual(["ledger row 0144 present|f|"]); expect(p4.rows).toBeGreaterThanOrEqual(3);
    await run(readFileSync(new URL("0144_user_language.down.sql", ROLLBACK), "utf8"));
    expect(verify("0144", "absent").failing).toEqual([]);
    const p3 = verify("0143", "present"); expect(p3.stderr).toBe(""); expect(p3.failing).toEqual(["ledger row 0143 present|f|"]); expect(p3.rows).toBeGreaterThanOrEqual(3);
    await run(readFileSync(new URL("0143_family_signing_reminders.down.sql", ROLLBACK), "utf8"));
    expect(verify("0143", "absent").failing).toEqual([]);
    const p2 = verify("0142", "present"); expect(p2.stderr).toBe(""); expect(p2.failing).toEqual(["ledger row 0142 present|f|"]); expect(p2.rows).toBeGreaterThanOrEqual(3);
    await run(readFileSync(new URL("0142_family_visit_signing.down.sql", ROLLBACK), "utf8"));
    expect(verify("0142", "absent").failing).toEqual([]);
    await run(readFileSync(new URL("0141_family_relationship_and_signing_authority.down.sql", ROLLBACK), "utf8"));
    expect(verify("0141", "absent").failing).toEqual([]);
    await run(readFileSync(new URL("0140_family_representatives.down.sql", ROLLBACK), "utf8"));
    expect(verify("0140", "absent").failing).toEqual([]);
    expect(verify("0140", "present").failing.length).toBeGreaterThan(1);
    await run(readFileSync(new URL("0139_family_request_overlap_and_alert_dedupe.down.sql", ROLLBACK), "utf8"));
    expect(verify("0139", "absent").failing).toEqual([]);
  }, 180_000);
});
