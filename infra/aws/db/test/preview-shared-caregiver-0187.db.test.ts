// 0187: with office limits on, a schedule preview counts a shared caregiver's shifts and hours in an office the person cannot see, and shows none of that office's details. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, asActor, createTestDb, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const UP = readFileSync(new URL("0187_preview_shared_caregiver.sql", PENDING), "utf8");
const DOWN = readFileSync(new URL("../pending/rollback/0187_preview_shared_caregiver.down.sql", import.meta.url), "utf8");
let db: TestDb; let w: World; let today: string; let north = ""; let south = ""; let cN = ""; let cS = ""; let shared = ""; let shiftS = ""; let service = "";

const run = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
/** A read as the API runs it: the row scope is turned on first. */
const read = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => { await c.query("select ogevia_api.office_begin_read($1)", [null]); return (await c.query(sql, params)).rows as any[]; });
const q = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const day = async (n: number) => (await q("select to_char($1::date + $2::int, 'YYYY-MM-DD') d", [today, n]))[0].d as string;
const preview = async (a: Actor, d: string, from = "09:30", to = "10:30") =>
  (await read(a, "select outcome, local_date::text d from ogevia_api.preview_shift_series($1,$2,$3,$4,array[extract(dow from $5::date)::smallint],$6::time,$7::time,$5::date,$5::date)", [w.orgA, cN, service, shared, d, from, to]))[0];

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 7870);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql") && x < "0187_").sort()) await run(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db); service = w.serviceA;
  const office = async (name: string) => (await call(w.ownerA, "select ogevia_api.create_office($1,$2,null) as id", [w.orgA, name]))[0].id as string;
  north = await office("North"); south = await office("South");
  const client = async () => (await q("insert into ogevia.clients (organization_id) values ($1) returning id", [w.orgA]))[0].id as string;
  cN = await client(); cS = await client();
  shared = (await q("select id from ogevia.caregiver_records where organization_id = $1 and linked_user_id = $2", [w.orgA, w.caregiverA1.userId]))[0].id;
  await approveForService(db, w, w.caregiverA1, service);
  const assign = (type: string, id: string, primary: string, more: string[] = []) => call(w.ownerA, "select ogevia_api.set_person_offices($1,$2,$3,$4,$5::uuid[])", [w.orgA, type, id, primary, more]);
  await assign("client", cN, north); await assign("client", cS, south); await assign("caregiver", shared, south, [north]);
  for (const c of [cN, cS]) {
    await q(`insert into ogevia.client_authorizations (organization_id, client_id, service_id, payer, monthly_authorized_minutes, period_start, period_end) values ($1,$2,$3,'SYNTHETIC-PAYER',6000, $4::date - 40, $4::date + 200)`, [w.orgA, c, service, today]);
    await q("insert into ogevia.caregiver_assignments (organization_id, caregiver_user_id, client_id, service_id, effective_start) values ($1,$2,$3,$4,$5::date)", [w.orgA, w.caregiverA1.userId, c, service, today]);
  }
  shiftS = (await call(w.ownerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00','11:00',$5,null)", [w.orgA, cS, service, await day(5), shared]))[0].shift_id;
  await call(w.ownerA, "select ogevia_api.set_office_access($1,$2,$3,'edit')", [w.orgA, w.managerA.userId, north]);
  await call(w.ownerA, "select ogevia_api.set_office_access_enforcement($1,true)", [w.orgA]);
}, 240_000);
afterAll(async () => db?.drop());

describe("0187: previews for a caregiver shared with an office the person cannot see", () => {
  it("before 0187 the gap is real: the limited Manager cannot see the other office's shift, and the preview calls the caregiver free", async () => {
    expect((await read(w.managerA, "select shift_id from ogevia_api.list_shifts($1,$2::date,$2::date + 30,null)", [w.orgA, today])).map((r) => r.shift_id)).not.toContain(shiftS);
    expect((await preview(w.managerA, await day(5))).outcome).not.toBe("caregiver_conflict");
  });
  it("after 0187 the preview says the caregiver is already booked; the Owner sees the same answer", async () => {
    await run(UP);
    expect((await preview(w.managerA, await day(5))).outcome).toBe("caregiver_conflict");
    expect((await preview(w.ownerA, await day(5))).outcome).toBe("caregiver_conflict");
    expect((await preview(w.managerA, await day(5), "12:00", "13:00")).outcome).not.toBe("caregiver_conflict");   // a time that does not overlap is still free
  });
  it("hour limits count the other office's hours", async () => {
    await call(w.ownerA, "select ogevia_api.set_hour_limit($1,$2,180,null,'block','Synthetic: three hours a day')", [w.orgA, shared]);
    expect((await preview(w.managerA, await day(5), "12:00", "14:00")).outcome).toBe("over_hour_limit");   // 2 h in the other office + 2 h here > 3 h
    expect((await preview(w.managerA, await day(6), "12:00", "14:00")).outcome).not.toBe("over_hour_limit");
    await run(DOWN);
    expect((await preview(w.managerA, await day(5), "12:00", "14:00")).outcome).not.toBe("over_hour_limit");   // the gap again without 0187
    await run(UP);
    await call(w.ownerA, "select ogevia_api.set_hour_limit($1,$2,null,null,'block','Synthetic: lifted')", [w.orgA, shared]).catch(() => undefined);
  });
  it("the answer carries nothing from the other office, and the Manager still cannot read that shift or client", async () => {
    const rows = await read(w.managerA, "select to_jsonb(p) j from ogevia_api.preview_shift_series($1,$2,$3,$4,array[extract(dow from $5::date)::smallint],'09:30'::time,'10:30'::time,$5::date,$5::date) p", [w.orgA, cN, service, shared, await day(5)]);
    const text = JSON.stringify(rows);
    expect(text).not.toContain(cS); expect(text).not.toContain(shiftS);
    expect((await read(w.managerA, "select shift_id from ogevia_api.list_shifts($1,$2::date,$2::date + 30,null)", [w.orgA, today])).map((r) => r.shift_id)).not.toContain(shiftS);
    expect((await read(w.managerA, "select client_id from ogevia_api.list_clients($1)", [w.orgA])).map((r) => r.client_id)).not.toContain(cS);
    await expect(call(w.managerA, "select ogevia.caregiver_busy($1::uuid,$2::uuid,null::uuid,now(),now() + interval '1 day')", [w.orgA, shared])).rejects.toMatchObject({ code: "42501" });   // the helper is not callable by the application
  });
  it("the scope is on again after the helper returns, writes nothing, and rolls back and applies again", async () => {
    const after = await asActor(db, w.managerA.sub, async (c) => { await c.query("select ogevia_api.office_begin_read($1)", [null]);
      await c.query("select * from ogevia_api.preview_shift_series($1,$2,$3,$4,array[1::smallint],'09:30'::time,'10:30'::time,$5::date,$5::date + 6)", [w.orgA, cN, service, shared, today]);
      return (await c.query("select current_setting('ogevia.office_scope', true) s")).rows[0].s; });
    expect(after).toBe("on");
    const count = async () => (await q("select (select count(*) from ogevia.shifts)::int s, (select count(*) from ogevia.audit_events)::int a"))[0];
    const before = await count();
    await run(DOWN); await run(DOWN); await run(UP); await run(UP);
    expect(await count()).toEqual(before);
    expect((await preview(w.managerA, await day(5))).outcome).toBe("caregiver_conflict");
  });
});
