// 0188: the office scope is worked out once per read. What each person sees is identical before and after; the kept answer is dropped when its key changes. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, asActor, createTestDb, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const UP = readFileSync(new URL("0188_office_scope_once.sql", PENDING), "utf8");
const DOWN = readFileSync(new URL("../pending/rollback/0188_office_scope_once.down.sql", import.meta.url), "utf8");
let db: TestDb; let w: World; let today: string; let north = ""; let south = ""; let cN = ""; let cS = ""; let shared = ""; let onlyS = "";

const run = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const q = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const READS: Array<[string, string, (o: string) => unknown[]]> = [
  ["clients", "select client_id id from ogevia_api.list_clients($1) order by 1", (o) => [o]],
  ["caregivers", "select caregiver_record_id id from ogevia_api.list_caregivers($1) order by 1", (o) => [o]],
  ["shifts", "select shift_id id from ogevia_api.list_shifts($1,$2::date,$2::date + 30,null) order by 1", (o) => [o, today]],
  ["on hold", "select ogevia_api.list_caregivers_on_hold($1) id", (o) => [o]],
  ["readiness", "select ogevia_api.get_readiness_status($1) id", (o) => [o]],
];
/** Everything one person reads, as the API runs a read (row scope first), optionally with an office chosen in the header. */
async function everything(a: Actor, office: string | null) {
  const out: Record<string, unknown> = {};
  for (const [name, sql, params] of READS) out[name] = await asActor(db, a.sub, async (c) => { await c.query("select ogevia_api.office_begin_read($1)", [office]); return (await c.query(sql, params(w.orgA))).rows.map((r: any) => r.id); }).catch((e: any) => `refused: ${e.code} ${e.message}`);   // a list the person may not open is part of what they see
  return out;
}
const people = (): Array<[string, Actor, string | null]> => [["Owner", w.ownerA, null], ["Owner, North chosen", w.ownerA, north], ["Manager, North only", w.managerA, null], ["Scheduler, both offices", w.schedulerA, null], ["Scheduler, South chosen", w.schedulerA, south], ["Caregiver", w.caregiverA1, null]];
const snapshot = async () => { const out: Record<string, unknown> = {}; for (const [name, a, office] of people()) out[name] = await everything(a, office); return out; };

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 7880);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql") && x < "0188_").sort()) await run(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
  const office = async (name: string) => (await call(w.ownerA, "select ogevia_api.create_office($1,$2,null) as id", [w.orgA, name]))[0].id as string;
  north = await office("North"); south = await office("South");
  const client = async () => (await q("insert into ogevia.clients (organization_id) values ($1) returning id", [w.orgA]))[0].id as string;
  cN = await client(); cS = await client();
  shared = (await q("select id from ogevia.caregiver_records where organization_id = $1 and linked_user_id = $2", [w.orgA, w.caregiverA1.userId]))[0].id;
  onlyS = (await q("select id from ogevia.caregiver_records where organization_id = $1 and linked_user_id = $2", [w.orgA, w.caregiverA2.userId]))[0].id;
  await approveForService(db, w, w.caregiverA1, w.serviceA); await approveForService(db, w, w.caregiverA2, w.serviceA);
  const assign = (type: string, id: string, primary: string, more: string[] = []) => call(w.ownerA, "select ogevia_api.set_person_offices($1,$2,$3,$4,$5::uuid[])", [w.orgA, type, id, primary, more]);
  await assign("client", cN, north); await assign("client", cS, south); await assign("caregiver", shared, south, [north]); await assign("caregiver", onlyS, south);
  for (const [c, a] of [[cN, w.caregiverA1], [cS, w.caregiverA1], [cS, w.caregiverA2]] as const) {
    await q(`insert into ogevia.client_authorizations (organization_id, client_id, service_id, payer, monthly_authorized_minutes, period_start, period_end) values ($1,$2,$3,'SYNTHETIC-PAYER',6000, $4::date - 40, $4::date + 200) on conflict do nothing`, [w.orgA, c, w.serviceA, today]).catch(() => undefined);
    await q("insert into ogevia.caregiver_assignments (organization_id, caregiver_user_id, client_id, service_id, effective_start) values ($1,$2,$3,$4,$5::date)", [w.orgA, a.userId, c, w.serviceA, today]);
  }
  const shift = (c: string, cg: string, n: number, from: string) => call(w.ownerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date + $5::int,$6::time,$6::time + interval '1 hour',$7,null)", [w.orgA, c, w.serviceA, today, n, from, cg]);
  await shift(cN, shared, 3, "09:00"); await shift(cS, shared, 4, "09:00"); await shift(cS, onlyS, 5, "13:00");
  await call(w.ownerA, "select ogevia_api.set_office_access($1,$2,$3,'edit')", [w.orgA, w.managerA.userId, north]);
  for (const o of [north, south]) await call(w.ownerA, "select ogevia_api.set_office_access($1,$2,$3,'view')", [w.orgA, w.schedulerA.userId, o]);
  await call(w.ownerA, "select ogevia_api.set_office_access_enforcement($1,true)", [w.orgA]);
}, 240_000);
afterAll(async () => db?.drop());

describe("0188: the office scope worked out once per read", () => {
  let before: Record<string, unknown>;
  it("the setup really narrows: the North-only Manager reads fewer clients, caregivers and shifts than the Owner", async () => {
    before = await snapshot();
    const owner = before["Owner"] as any; const manager = before["Manager, North only"] as any;
    expect(manager.clients).toContain(cN); expect(manager.clients).not.toContain(cS);
    expect(manager.caregivers).toContain(shared); expect(manager.caregivers).not.toContain(onlyS);
    expect(manager.shifts.length).toBe(1); expect(owner.shifts.length).toBe(3);
  });
  it("after 0188 every person reads exactly what they read before, with or without an office chosen", async () => {
    await run(UP);
    expect(await snapshot()).toEqual(before);
  });
  it("the row rules still point at the four functions, and the kept answer is in use", async () => {
    const rules = await q("select count(*)::int n from pg_policy p where p.polname = 'office_scope' and pg_get_expr(p.polqual, p.polrelid) ~ '_live'");
    expect(rules[0].n).toBe(0);
    const kept = await asActor(db, w.managerA.sub, async (c) => { await c.query("select ogevia_api.office_begin_read($1)", [null]);
      return (await c.query("select current_setting('ogevia.scope_key', true) k, current_setting('ogevia.scope_kept_clients', true) clients")).rows[0]; });
    expect(kept.k).toBe(`${w.managerA.userId}|`); expect(kept.clients).toContain(cN); expect(kept.clients).not.toContain(cS);
  });
  it("choosing another office after the read began drops the kept answer: the lists follow the new choice, never the old one", async () => {
    const ids = await asActor(db, w.schedulerA.sub, async (c) => { await c.query("select ogevia_api.office_begin_read($1)", [north]);
      const first = (await c.query("select client_id id from ogevia_api.list_clients($1)", [w.orgA])).rows.map((r: any) => r.id);
      await c.query("select ogevia_api.office_select($1)", [south]);
      const second = (await c.query("select client_id id from ogevia_api.list_clients($1)", [w.orgA])).rows.map((r: any) => r.id);
      return { first, second }; });
    expect(ids.first).toContain(cN); expect(ids.first).not.toContain(cS);
    expect(ids.second).toContain(cS); expect(ids.second).not.toContain(cN);
  });
  it("one person's kept answer is never another's: a second person in a new request reads their own", async () => {
    expect((await everything(w.managerA, null)).clients).not.toContain(cS);
    expect((await everything(w.ownerA, null)).clients).toContain(cS);
  });
  it("the application cannot run the helpers itself, nothing is written, and it rolls back and applies again", async () => {
    for (const f of ["scope_remember()", "scope_clients_live()", "scope_kept('clients')"]) await expect(call(w.managerA, `select ogevia.${f}`)).rejects.toMatchObject({ code: "42501" });
    const count = async () => (await q("select (select count(*) from ogevia.audit_events)::int a, (select count(*) from ogevia.office_assignments)::int o"))[0];
    const n = await count();
    await run(DOWN); expect(await snapshot()).toEqual(before);
    await run(DOWN); await run(UP); await run(UP);
    expect(await snapshot()).toEqual(before);
    expect(await count()).toEqual(n);
  });
});
