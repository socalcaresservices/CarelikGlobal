// 0151 (PENDING): a caregiver sees only her OWN recent decided pickup requests; no reason, no client, nobody else's. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, asActor, createTestDb, orgToday, expectPgError, freshClient, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0151_my_pickup_decisions.down.sql", import.meta.url);
let db: TestDb; let w: World;
const call = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
let shift: string; const rec: Record<string, string> = {};

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1800);
  await approveForService(db, w, w.caregiverA1, w.serviceA);
  await approveForService(db, w, w.caregiverA2, w.serviceA);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  for (const r of (await db.admin.query("select id, caregiver_code from ogevia.caregiver_records where organization_id = $1", [w.orgA])).rows) rec[r.caregiver_code] = r.id;
  const today = await orgToday(db);
  const day = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const f = await freshClient(db, w, w.caregiverA1, 20000, w.orgA, { before: 40, after: 40 });
  await db.admin.query("insert into ogevia.caregiver_assignments (organization_id, caregiver_user_id, client_id, service_id, effective_start) values ($1,$2,$3,$4,$5::date)", [w.orgA, w.caregiverA2.userId, f.client, f.service, today]);
  const open = async (n: number) => (await call(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00','11:00',null,null)", [w.orgA, f.client, f.service, day(n)]))[0].shift_id as string;
  const ask = async (a: Actor, sh: string) => { await call(a, "select ogevia_api.pickup_open_shift($1,$2,null)", [w.orgA, sh]); return (await db.admin.query("select id from ogevia.shift_pickup_requests where shift_id = $1 and requested_by = $2 and status = 'pending'", [sh, a.userId])).rows[0].id as string; };
  shift = await open(3);
  const r1 = await ask(w.caregiverA1, shift); await ask(w.caregiverA2, shift);
  await call(w.managerA, "select ogevia_api.confirm_shift_pickup($1,$2,null)", [w.orgA, (await db.admin.query("select id from ogevia.shift_pickup_requests where shift_id = $1 and requested_by = $2", [shift, w.caregiverA2.userId])).rows[0].id]);
  void r1;
  const s2 = await open(4);
  const r2 = await ask(w.caregiverA1, s2);
  await call(w.managerA, "select ogevia_api.decline_shift_pickup($1,$2,'Private office note',null)", [w.orgA, r2]);
  const c = await db.admin.connect();
  try {
    await c.query("set session_replication_role = replica");   // an old decided row, seeded directly
    await c.query(`insert into ogevia.shift_pickup_requests (organization_id, shift_id, caregiver_record_id, requested_by, status, decided_at, decision_reason) values ($1,$2,$3,$4,'declined', now() - interval '30 days', 'Old note')`, [w.orgA, s2, rec["CG-A1"], w.caregiverA1.userId]);
    await c.query("reset session_replication_role");
  } finally { c.release(); }
}, 180_000);
afterAll(async () => { await db?.drop(); });

describe("list_my_pickup_decisions", () => {
  it("returns only the caller's own decided requests from the last 14 days, newest first, with no reason or client", async () => {
    const mine = await call(w.caregiverA1, "select * from ogevia_api.list_my_pickup_decisions($1)", [w.orgA]);
    expect(mine.map((r) => r.status).sort()).toEqual(["declined", "superseded"]);
    expect(Object.keys(mine[0]).sort()).toEqual(["decided_at", "ends_at", "service_name", "shift_id", "starts_at", "status"]);
    const other = await call(w.caregiverA2, "select * from ogevia_api.list_my_pickup_decisions($1)", [w.orgA]);
    expect(other.map((r) => r.status)).toEqual(["confirmed"]);
  });
  it("refuses an office role, another agency, and anonymous use", async () => {
    await expectPgError(call(w.managerA, "select * from ogevia_api.list_my_pickup_decisions($1)", [w.orgA]), "OGA03");
    await expect(call(w.managerB, "select * from ogevia_api.list_my_pickup_decisions($1)", [w.orgA])).rejects.toThrow();
    expect((await db.admin.query("select has_function_privilege('public', 'ogevia_api.list_my_pickup_decisions(uuid)', 'execute') as p")).rows[0].p).toBe(false);
  });
  it("rolls back cleanly", async () => {
    await runSql(readFileSync(DOWN, "utf8"));
    expect((await db.admin.query("select to_regprocedure('ogevia_api.list_my_pickup_decisions(uuid)') as f")).rows[0].f).toBeNull();
  });
});
