// The TEST toolchain's read-only verification (VERIFY_PENDING.sql) for 0124 to 0133: "absent" before they are applied, every check true when "present", "absent" again after the rollback scripts. Only 0103 to 0133 are applied here: later migrations (for example 0143) depend on objects 0124 creates, so the 0124 rollback is only valid once they are rolled back first (verify-pending-0139-0144 covers that order).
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

describe("VERIFY_PENDING.sql for 0124 to 0133", () => {
  it("is 'absent' before, 'present' after applying, and 'absent' again after the rollback scripts", async () => {
    for (const m of ["0124", "0125", "0126", "0127", "0128", "0129", "0130", "0131", "0132", "0133"]) { const a = verify(m, "absent"); expect(a.stderr).toBe(""); expect(a.failing, m).toEqual([]); expect(a.rows).toBeGreaterThanOrEqual(m === "0129" || m === "0132" || m === "0133" ? 2 : 3); }
    for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql") && x.slice(0, 4) <= "0133").sort()) await run(readFileSync(new URL(f, PENDING), "utf8"));
    const p4 = verify("0124", "present"); expect(p4.stderr).toBe(""); expect(p4.failing).toEqual(["ledger row 0124 present|f|"]); expect(p4.rows).toBe(13 + 34 * 4 + 1);   // only the ledger row fails (a test database has none); 13 tables; per function: exists, definer+search_path, no PUBLIC execute, app role execute
    const p5 = verify("0125", "present"); expect(p5.stderr).toBe(""); expect(p5.failing).toEqual(["ledger row 0125 present|f|"]); expect(p5.rows).toBe(5);
    const p6 = verify("0126", "present"); expect(p6.stderr).toBe(""); expect(p6.failing).toEqual(["ledger row 0126 present|f|"]); expect(p6.rows).toBe(21);
    const p3 = verify("0133", "present"); expect(p3.stderr).toBe(""); expect(p3.failing).toEqual(["ledger row 0133 present|f|"]); expect(p3.rows).toBe(2);
    // 0145 to 0148 (service delivery, same-day time change, utilisation, three ways in) sit on top: newest first
    for (const d of ["0148_three_ways_in", "0147_utilisation_projection", "0146_same_day_time_change", "0145_service_delivery_classification"]) await run(readFileSync(new URL(d + ".down.sql", ROLLBACK), "utf8"));
    await run(readFileSync(new URL("0133_shift_length_limit.down.sql", ROLLBACK), "utf8"));                  // 0133 first: the newest
    expect(verify("0133", "absent").failing).toEqual([]);
    expect(verify("0133", "present").failing.length).toBeGreaterThan(1);
    const p2 = verify("0132", "present"); expect(p2.stderr).toBe(""); expect(p2.failing).toEqual(["ledger row 0132 present|f|"]); expect(p2.rows).toBe(2);
    await run(readFileSync(new URL("0132_dashboard_hours_by_office.down.sql", ROLLBACK), "utf8"));           // 0132 first: the newest; it restores the 0079 two-argument function
    expect(verify("0132", "absent").failing).toEqual([]);
    expect(verify("0132", "present").failing.length).toBeGreaterThan(1);
    const p1 = verify("0131", "present"); expect(p1.stderr).toBe(""); expect(p1.failing).toEqual(["ledger row 0131 present|f|"]); expect(p1.rows).toBe(1 + 1 + 2 * 4);
    await run(readFileSync(new URL("0131_series_date_decisions.down.sql", ROLLBACK), "utf8"));              // 0131 first: the newest
    expect(verify("0131", "absent").failing).toEqual([]);
    expect(verify("0131", "present").failing.length).toBeGreaterThan(1);
    const p0 = verify("0130", "present"); expect(p0.stderr).toBe(""); expect(p0.failing).toEqual(["ledger row 0130 present|f|"]); expect(p0.rows).toBe(1 + 4 + 1);
    await run(readFileSync(new URL("0130_availability_requests_attention.down.sql", ROLLBACK), "utf8"));   // 0130 first: the newest
    expect(verify("0130", "absent").failing).toEqual([]);
    expect(verify("0130", "present").failing.length).toBeGreaterThan(1);
    const p9 = verify("0129", "present"); expect(p9.stderr).toBe(""); expect(p9.failing).toEqual(["ledger row 0129 present|f|"]); expect(p9.rows).toBe(2);
    await run(readFileSync(new URL("0129_signin_change_without_invitation.down.sql", ROLLBACK), "utf8"));   // 0129 first: the newest; it restores the 0127 definition
    expect(verify("0129", "absent").failing).toEqual([]);
    expect(verify("0129", "present").failing.length).toBeGreaterThan(1);
    const p8 = verify("0128", "present"); expect(p8.stderr).toBe(""); expect(p8.failing).toEqual(["ledger row 0128 present|f|"]); expect(p8.rows).toBe(1 + 4 + 9 * 4);
    await run(readFileSync(new URL("0128_coverage_readiness.down.sql", ROLLBACK), "utf8"));             // 0128 first: the newest
    expect(verify("0128", "absent").failing).toEqual([]);
    expect(verify("0128", "present").failing.length).toBeGreaterThan(1);
    const p7 = verify("0127", "present"); expect(p7.stderr).toBe(""); expect(p7.failing).toEqual(["ledger row 0127 present|f|"]); expect(p7.rows).toBe(1 + 1 + 12 * 4);
    await run(readFileSync(new URL("0127_caregiver_signin_admin.down.sql", ROLLBACK), "utf8"));         // 0127 first: the newest
    expect(verify("0127", "absent").failing).toEqual([]);
    expect(verify("0127", "present").failing.length).toBeGreaterThan(1);
    await run(readFileSync(new URL("0126_service_address_history.down.sql", ROLLBACK), "utf8"));        // 0126 next: it depends on 0124
    expect(verify("0126", "absent").failing).toEqual([]);
    expect(verify("0126", "present").failing.length).toBeGreaterThan(1);
    // a half-applied state is caught: without the worklist function "present" fails
    await run(readFileSync(new URL("0125_authorization_worklist.down.sql", ROLLBACK), "utf8"));
    expect(verify("0125", "present").failing.length).toBeGreaterThan(1);
    expect(verify("0125", "absent").failing).toEqual([]);
    await run(readFileSync(new URL("0124_nfc_qr_visit_verification.down.sql", ROLLBACK), "utf8"));
    expect(verify("0124", "absent").failing).toEqual([]);
    expect(verify("0124", "present").failing.length).toBeGreaterThan(1);
  });
});
