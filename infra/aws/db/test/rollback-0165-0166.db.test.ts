// Rollbacks of 0167, 0166 and 0165 apply cleanly in reverse order, remove what they added, restore the earlier exception functions, and the migrations re-apply. SYNTHETIC data only.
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

const colExists = async (t: string, c: string) => (await db.admin.query("select count(*)::int n from information_schema.columns where table_schema || '.' || table_name = $1 and column_name = $2", [t, c])).rows[0].n > 0;
describe("rollback 0165 / 0166", () => {
  it("0166 then 0165 roll back cleanly and remove their objects; the old exception list still answers", async () => {
    await down("0167");
    expect(await fnExists("ogevia_api.bulk_cancel_shifts")).toBe(false);
    expect(await fnExists("ogevia_api.list_records_history")).toBe(false);
    expect(await colExists("ogevia.shifts", "archived_at")).toBe(false);
    expect(await fnExists("ogevia_api.list_shifts")).toBe(true);                      // the 0075 definition is back
    await down("0166");
    expect(await has("ogevia.caregiver_employment_history")).toBe(false);
    expect(await colExists("ogevia.caregiver_records", "employment_status")).toBe(false);
    expect(await fnExists("ogevia_api.set_caregiver_employment_status")).toBe(false);
    expect(await fnExists("ogevia_api.system_apply_due_employment")).toBe(false);
    expect(await fnExists("ogevia_api.set_caregiver_employment")).toBe(true);        // the 0030 hire-type function is untouched
    await down("0165");
    expect(await fnExists("ogevia_api.bulk_resolve_visit_exceptions")).toBe(false);
    expect(await fnExists("ogevia.vv_close_exception")).toBe(false);
    expect(await colExists("ogevia.visit_exceptions", "resolution_code")).toBe(false);
    expect(await fnExists("ogevia_api.list_visit_exceptions")).toBe(true);           // the earlier definition is restored
    expect(await fnExists("ogevia_api.flag_overdue_visits")).toBe(true);
  });
  it("the migrations apply again after a rollback", async () => {
    await up("0165"); await up("0166"); await up("0167");
    expect(await colExists("ogevia.shifts", "archived_at")).toBe(true);
    expect(await fnExists("ogevia_api.list_records_history")).toBe(true);
    expect(await colExists("ogevia.visit_exceptions", "resolution_code")).toBe(true);
    expect(await has("ogevia.caregiver_employment_history")).toBe(true);
    expect(await fnExists("ogevia_api.set_caregiver_employment_status")).toBe(true);
  });
});
