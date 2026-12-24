// Rollbacks of 0164, 0163, 0162 apply cleanly in reverse order, remove what they added, and the migrations re-apply. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, seedWorld, type TestDb } from "./harness.js";

const UP = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/", import.meta.url);
let db: TestDb;
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const up = (n: string) => runSql(readFileSync(new URL(readdirSync(UP).find((f) => f.startsWith(n))!, UP), "utf8"));
const down = (n: string) => runSql(readFileSync(new URL(readdirSync(DOWN).find((f) => f.startsWith(n))!, DOWN), "utf8"));
const has = async (rel: string) => (await db.admin.query("select to_regclass($1) r", [rel])).rows[0].r !== null;
const fnExists = async (name: string) => (await db.admin.query("select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname || '.' || p.proname = $1", [name])).rows[0].n > 0;

beforeAll(async () => { db = await createTestDb({ includeLiveTest: true }); await seedWorld(db, 2000); for (const f of readdirSync(UP).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, UP), "utf8")); }, 240_000);
afterAll(async () => db?.drop());

describe("rollback", () => {
  it("0164, then 0163, then 0162 roll back cleanly and remove their objects", async () => {
    await down("0164"); expect(await fnExists("ogevia_api.list_scheduling_exceptions")).toBe(false);
    await down("0163");
    for (const t of ["ogevia.operational_override_decisions", "ogevia.override_delegations", "ogevia.organization_work_hour_policies", "ogevia.worker_requirement_rules"]) expect(await has(t)).toBe(false);
    expect((await db.admin.query("select count(*)::int n from ogevia.permissions where key = 'overrides.manage'")).rows[0].n).toBe(0);
    await down("0162");
    for (const t of ["ogevia.visit_continuity_flags", "ogevia.care_delivery_reports"]) expect(await has(t)).toBe(false);
  });
  it("the migrations apply again after a rollback", async () => {
    await up("0162"); await up("0163"); await up("0164");
    expect(await has("ogevia.care_delivery_reports")).toBe(true);
    expect(await has("ogevia.operational_override_decisions")).toBe(true);
    expect(await fnExists("ogevia_api.list_scheduling_exceptions")).toBe(true);
  });
});
