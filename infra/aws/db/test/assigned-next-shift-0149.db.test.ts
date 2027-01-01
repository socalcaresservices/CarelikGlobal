// 0149 (PENDING): the visit screen is told WHICH scheduled shift is next, so manual Start Service can use the verified punch path. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, asActor, createHelperShift, createTestDb, freshClient, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0149_assigned_clients_next_shift.down.sql", import.meta.url);
let db: TestDb; let w: World;
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1490);
  await approveForService(db, w, w.caregiverA1, w.serviceA);
  await approveForService(db, w, w.caregiverA2, w.serviceA);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
}, 300_000);
afterAll(async () => db?.drop());

describe("0149 list_assigned_visit_clients returns the next shift id", () => {
  it("returns the caregiver's own shift id, and the manual punch accepts it", async () => {
    await db.admin.query("update ogevia.shifts set status = 'cancelled' where caregiver_user_id = $1 and status = 'scheduled'", [w.caregiverA1.userId]);
    const f = await freshClient(db, w, w.caregiverA1, 600);
    await createHelperShift(db, w.orgA, w.caregiverA1.userId, f.client, f.service);
    const shift = (await db.admin.query("select id from ogevia.shifts where client_id = $1 and status = 'scheduled'", [f.client])).rows[0].id as string;
    const rows = await call(w.caregiverA1, "select * from ogevia_api.list_assigned_visit_clients($1)", [w.orgA]);
    const mine = rows.find((r: any) => r.client_id === f.client);
    expect(mine.next_scheduled_shift_id).toBe(shift);
    expect(mine.next_scheduled_service_id).toBe(f.service);
    const [r] = await call(w.caregiverA1, "select ogevia_api.record_punch(null,$1,'arrival',$2,null,null,null,null,gen_random_uuid(),false,'manual') as r", [w.orgA, shift]);
    expect(r.r.outcome).toBe("saved");
  });
  it("gives another caregiver no shift id for that client, and another agency sees nothing", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 600);
    await createHelperShift(db, w.orgA, w.caregiverA1.userId, f.client, f.service);
    const other = await call(w.caregiverA2, "select * from ogevia_api.list_assigned_visit_clients($1)", [w.orgA]);
    expect(other.find((r: any) => r.client_id === f.client)?.next_scheduled_shift_id ?? null).toBeNull();
    await expect(call(w.caregiverB1, "select * from ogevia_api.list_assigned_visit_clients($1)", [w.orgA])).resolves.toEqual([]);
  });
  it("rolls back to the previous shape", async () => {
    await runSql(readFileSync(DOWN, "utf8"));
    const rows = await call(w.caregiverA1, "select * from ogevia_api.list_assigned_visit_clients($1) limit 1", [w.orgA]);
    expect("next_scheduled_shift_id" in (rows[0] ?? {})).toBe(false);
  });
});
