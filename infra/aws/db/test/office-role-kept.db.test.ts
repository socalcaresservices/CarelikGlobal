// A caregiver who also holds an office role (0101, live on TEST) keeps that role's permissions through every pending migration and its rollback. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const ROLLBACK = new URL("../pending/rollback/", import.meta.url);
let db: TestDb; let w: World; let dual: Actor; let before: Held;

interface Held { allowed: string[]; listed: string[]; role: string }

const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const q = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);

/** What the server allows (has_permission, asked for every known key) and what it tells the screens (get_my_context). */
async function held(): Promise<Held> {
  const keys = (await q("select distinct permission_key k from ogevia.role_permissions order by 1")).map((r) => r.k as string);
  const c = await db.admin.connect();
  let allowed: string[];
  try {
    await c.query("begin");
    await c.query("set local role ogevia_owner");
    await c.query("select ogevia_api.begin_request($1, gen_random_uuid())", [dual.sub]);
    allowed = (await c.query("select k from unnest($2::text[]) k where ogevia.has_permission($1, k) order by 1", [w.orgA, keys])).rows.map((r) => r.k as string);
    await c.query("commit");
  } finally { c.release(); }
  const mine = (await call(dual, "select * from ogevia_api.get_my_context()")).find((r: any) => r.organization_id === w.orgA);
  return { allowed, listed: [...mine.permissions].sort(), role: mine.role };
}

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 7300);
  dual = w.caregiverA1;
  await q("update ogevia.organization_memberships set caregiver_office_role = 'manager' where organization_id = $1 and user_id = $2", [w.orgA, dual.userId]);
  const files = readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort();
  for (const f of files.filter((x) => Number(x.slice(0, 4)) < 170)) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  before = await held();   // TEST as it is today (0169)
  for (const f of files.filter((x) => Number(x.slice(0, 4)) >= 170)) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
}, 180_000);
afterAll(async () => db?.drop());

describe("a caregiver with office role Manager", () => {
  it("keeps every permission after all migrations", async () => {
    expect(before.role).toBe("manager");
    expect(before.allowed).toEqual(before.listed);
    expect(before.allowed).toContain("shifts.manage");
    const after = await held();
    expect(after.role).toBe("manager");
    expect(after.allowed).toEqual(expect.arrayContaining(before.allowed));
    expect(after.listed).toEqual(after.allowed);
  });

  it("with office limits on is limited like a Manager, can be granted an office, and keeps their own caregiver work", async () => {
    const office = async (name: string) => (await call(w.ownerA, "select ogevia_api.create_office($1,$2,null) as id", [w.orgA, name]))[0].id as string;
    const north = await office("North"); const south = await office("South");
    const client = async (officeId: string) => {
      const id = (await q("insert into ogevia.clients (organization_id) values ($1) returning id", [w.orgA]))[0].id as string;
      await call(w.ownerA, "select ogevia_api.set_person_offices($1,'client',$2,$3,'{}')", [w.orgA, id, officeId]);
      return id;
    };
    const cNorth = await client(north); const cSouth = await client(south);
    const record = (await q("select id from ogevia.caregiver_records where organization_id = $1 and linked_user_id = $2", [w.orgA, dual.userId]))[0].id as string;
    const shift = (await q(`insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_user_id, caregiver_record_id, starts_at, ends_at, status, created_by)
        values ($1,$2,$3,$4,$5, now() - interval '3 days', now() - interval '3 days' + interval '1 hour', 'scheduled', $6) returning id`, [w.orgA, cSouth, w.serviceA, dual.userId, record, w.ownerA.userId]))[0].id as string;
    await call(w.ownerA, "select ogevia_api.set_office_access_enforcement($1,true)", [w.orgA]);
    try {
      await expectPgError(call(dual, "select ogevia_api.office_route_gate(true)"), "OGA03");
      await expectPgError(call(dual, "select ogevia_api.office_record_gate('client',$1,false)", [cSouth]), "OGN04");
      expect(await call(w.ownerA, "select ogevia_api.set_office_access($1,$2,$3,'edit') as r", [w.orgA, dual.userId, north])).toEqual([{ r: "set" }]);
      await call(dual, "select ogevia_api.office_record_gate('client',$1,true)", [cNorth]);
      await expectPgError(call(dual, "select ogevia_api.office_record_gate('client',$1,false)", [cSouth]), "OGN04");
      expect(await call(dual, "select ogevia_api.office_own_work('shift',$1) as ok", [shift])).toEqual([{ ok: true }]);
      expect(await call(w.managerA, "select ogevia_api.office_own_work('shift',$1) as ok", [shift])).toEqual([{ ok: false }]);
      const own = await asActor(db, dual.sub, async (c) => {
        await c.query("select ogevia_api.office_begin_read(null)");
        return (await c.query("select shift_id from ogevia_api.list_my_shifts($1)", [w.orgA])).rows.map((r) => r.shift_id as string);
      });
      expect(own).toContain(shift);
    } finally {
      await call(w.ownerA, "select ogevia_api.set_office_access_enforcement($1,false)", [w.orgA]);
    }
  });

  it("keeps the same permissions after the pending migrations 0170 onward are rolled back", async () => {
    const files = readdirSync(ROLLBACK).filter((x) => x.endsWith(".down.sql") && Number(x.slice(0, 4)) >= 170).sort().reverse();
    for (const f of files) {
      await runSql(readFileSync(new URL(f, ROLLBACK), "utf8"));
      if (f.startsWith("0171_")) expect((await held()).allowed, f).toEqual(expect.arrayContaining(before.allowed));
    }
    expect(await held()).toEqual(before);
  });
});
