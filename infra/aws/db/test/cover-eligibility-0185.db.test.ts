// 0185: automatic open-shift alerts follow approved availability; a manual send does not; with office limits on, nobody is alerted about or shown a shift they would be refused for. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, asActor, createTestDb, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
let db: TestDb; let w: World; let today: string; let office = "";
const rec: Record<string, string> = {};
const run = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const q = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const day = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
let next = 2;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 7850);
  await approveForService(db, w, w.caregiverA1, w.serviceA);
  await approveForService(db, w, w.caregiverA2, w.serviceA);
  today = await orgToday(db);
  for (const r of await admin("select id, caregiver_code from ogevia.caregiver_records where organization_id = $1", [w.orgA])) rec[r.caregiver_code] = r.id;
  await admin("update ogevia.organizations set slug = 'socal-care-services' where id = $1", [w.orgA]);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql") && x <= "0185_cover_eligibility.sql").sort()) await run(readFileSync(new URL(f, PENDING), "utf8"));
  office = await q(w.ownerA, "select ogevia_api.create_office($1,'Temecula Office',null) as id", [w.orgA]).then((r) => r[0].id);
  for (const code of ["CG-A1", "CG-A2"]) await q(w.managerA, "select ogevia_api.set_person_offices($1,'caregiver',$2,$3,'{}'::uuid[])", [w.orgA, rec[code], office]);
  await q(w.ownerA, "select ogevia_api.set_cover_notification_settings($1,true,true,false,48,25,'office','Open shift in {city} | {date} | {time}','Synthetic test')", [w.orgA]);
}, 240_000);
afterAll(async () => db?.drop());

async function openShiftFor(caregivers: Actor[], zip = true) {
  const f = await freshClient(db, w, caregivers[0]!, 20000, w.orgA, { before: 40, after: 40 });
  for (const a of caregivers.slice(1)) await admin("insert into ogevia.caregiver_assignments (organization_id, caregiver_user_id, client_id, service_id, effective_start) values ($1,$2,$3,$4,$5::date)", [w.orgA, a.userId, f.client, f.service, today]);
  if (zip) await admin("insert into ogevia.client_service_zip (organization_id, client_id, zip, city, set_by) values ($1,$2,$3,$4,$5)", [w.orgA, f.client, "92596", "Winchester", w.managerA.userId]);
  const d = day(next++);
  const shift = await q(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00'::time,'11:00'::time,null,null)", [w.orgA, f.client, f.service, d]).then((r) => r[0].shift_id as string);
  return { ...f, shift };
}
const alerted = async (shift: string) => (await admin("select distinct recipient_user_id from ogevia.user_notifications where shift_id = $1", [shift])).map((r) => r.recipient_user_id as string);
const listFor = (a: Actor) => q(a, "select * from ogevia_api.list_open_shifts($1)", [w.orgA]);

const DOWN = readFileSync(new URL("../pending/rollback/0185_cover_eligibility.down.sql", import.meta.url), "utf8");
const UP = readFileSync(new URL("0185_cover_eligibility.sql", PENDING), "utf8");
const auto = (shift: string) => admin("select ogevia.cover_notify($1,$2,$3,null,false) as r", [w.orgA, shift, office]).then((x) => x[0].r);   // the office is named because a later test adds a second one
const manual = (shift: string, by: Actor = w.managerA) => q(by, "select ogevia_api.notify_cover_shift($1,$2,null) as r", [w.orgA, shift]).then((x) => x[0].r);
const allWeek = JSON.stringify([0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start_local: "06:00", end_local: "20:00" })));

describe("0185: who an open-shift alert reaches", () => {
  it("automatic: only the caregiver whose approved availability covers the shift; no availability on file means no automatic alert", async () => {
    await q(w.ownerA, "select ogevia_api.set_availability_direct($1,$2,'weekly',$3::jsonb,$4::date,null,'Synthetic')", [w.orgA, rec["CG-A1"], allWeek, today]);
    const s = await openShiftFor([w.caregiverA1, w.caregiverA2]);
    expect(await auto(s.shift)).toMatchObject({ state: "done" });
    expect(await alerted(s.shift)).toEqual([w.caregiverA1.userId]);
  });
  it("manual: the office's own send also reaches the caregiver outside their availability", async () => {
    const s = await openShiftFor([w.caregiverA1, w.caregiverA2]);
    const mr = await manual(s.shift);
    expect(mr).toMatchObject({ state: "done" });
    expect((await alerted(s.shift)).sort()).toEqual([w.caregiverA1.userId, w.caregiverA2.userId].sort());
  });
  it("office limits on: a caregiver not assigned to the client's office is neither alerted nor shown the shift; limits off, as before", async () => {
    await q(w.ownerA, "select ogevia_api.set_cover_notification_settings($1,true,true,false,48,25,'agency','Open shift in {city} | {date} | {time}','Synthetic test')", [w.orgA]);
    const north = await q(w.ownerA, "select ogevia_api.create_office($1,'North Office',null) as id", [w.orgA]).then((r) => r[0].id as string);
    const s = await openShiftFor([w.caregiverA1, w.caregiverA2]);
    await q(w.ownerA, "select ogevia_api.set_person_offices($1,'client',$2,$3,'{}'::uuid[])", [w.orgA, s.client, north]);
    await q(w.ownerA, "select ogevia_api.set_office_access_enforcement($1,true)", [w.orgA]);
    expect((await manual(s.shift, w.ownerA)).notified ?? 0).toBe(0);   // the Owner sends it: limits never hide a shift from the Owner, yet no ineligible caregiver is reached
    expect(await alerted(s.shift)).toEqual([]);
    expect((await listFor(w.caregiverA1)).map((x: any) => x.shift_id)).not.toContain(s.shift);
    await q(w.ownerA, "select ogevia_api.set_office_access_enforcement($1,false)", [w.orgA]);
    expect((await listFor(w.caregiverA1)).map((x: any) => x.shift_id)).toContain(s.shift);
    expect(await manual(s.shift)).toMatchObject({ state: "done" });
    expect((await alerted(s.shift)).length).toBe(2);
  });
  it("rolls back to the earlier rule and applies again", async () => {
    await run(DOWN);
    const s = await openShiftFor([w.caregiverA1, w.caregiverA2]);
    await auto(s.shift);
    expect((await alerted(s.shift)).length).toBe(2);   // before 0185 availability was asked only when the agency enforced it
    await run(UP); await run(UP);
    const t = await openShiftFor([w.caregiverA1, w.caregiverA2]);
    await auto(t.shift);
    expect(await alerted(t.shift)).toEqual([w.caregiverA1.userId]);
  });
});
