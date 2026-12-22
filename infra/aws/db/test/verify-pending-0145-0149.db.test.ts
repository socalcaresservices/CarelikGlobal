// VERIFY_PENDING.sql for 0145 to 0150 (service delivery, same-day time change, utilisation, three ways in, next scheduled shift): "absent" before they are applied, every check true when "present"
// (only the ledger row fails: a test database has no ledger), and "absent" again after the rollback scripts, newest first. The earlier pending migrations (0103 to 0144) are applied first, in order.
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_URL, createTestDb, type TestDb } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const ROLLBACK = new URL("../pending/rollback/", import.meta.url);
const VERIFY = new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/VERIFY_PENDING.sql", import.meta.url).pathname;
const NEW = ["0145_service_delivery_classification", "0146_same_day_time_change", "0147_utilisation_projection", "0148_three_ways_in", "0149_assigned_clients_next_shift", "0150_unscheduled_manual_punch", "0151_my_pickup_decisions", "0152_no_duplicate_shift", "0153_service_checks_need_reviewed_approvals", "0154_concurrent_care_rule"];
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

describe("VERIFY_PENDING.sql for 0145 to 0149", () => {
  it("is 'absent' before, 'present' after applying (ledger row aside), and 'absent' again after the rollbacks (newest first)", async () => {
    for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql") && x.slice(0, 4) <= "0144").sort()) await run(readFileSync(new URL(f, PENDING), "utf8"));
    const mig = NEW.map((n) => n.slice(0, 4));
    for (const m of mig) { const a = verify(m, "absent"); expect(a.stderr, m).toBe(""); expect(a.failing, m).toEqual([]); expect(a.rows, m).toBeGreaterThanOrEqual(2); }
    for (const n of NEW) await run(readFileSync(new URL(`${n}.sql`, PENDING), "utf8"));
    for (const m of mig) { const p = verify(m, "present"); expect(p.stderr, m).toBe(""); expect(p.failing, m).toEqual([`ledger row ${m} present|f|`]); expect(p.rows, m).toBeGreaterThanOrEqual(m === "0149" || m === "0150" || ["0151", "0152", "0153", "0154"].includes(m) ? 2 : 3); }
    expect(verify("0147", "absent").failing.length).toBeGreaterThan(1);                                    // the check is not vacuous: "absent" fails once the objects exist
    for (const n of [...NEW].reverse()) await run(readFileSync(new URL(`${n}.down.sql`, ROLLBACK), "utf8"));
    for (const m of mig) { const a = verify(m, "absent"); expect(a.stderr, m).toBe(""); expect(a.failing, m).toEqual([]); }
  }, 240_000);
});
