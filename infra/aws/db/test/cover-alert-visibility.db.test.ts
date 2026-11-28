// A caregiver who receives a cover-shift alert must be able to SEE that shift in "Open shifts" to pick it up. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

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
  w = await seedWorld(db, 700);
  today = await orgToday(db);
  for (const r of await admin("select id, caregiver_code from ogevia.caregiver_records where organization_id = $1", [w.orgA])) rec[r.caregiver_code] = r.id;
  await admin("update ogevia.organizations set slug = 'socal-care-services' where id = $1", [w.orgA]);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql") && x < "0124").sort()) await run(readFileSync(new URL(f, PENDING), "utf8"));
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

describe("alert and Open shifts agree", () => {
  it("every caregiver who is alerted for an open shift sees that same shift in their Open shifts list", async () => {
    const s = await openShiftFor([w.caregiverA1, w.caregiverA2]);
    const r = await q(w.managerA, "select ogevia_api.notify_cover_shift($1,$2,null) as r", [w.orgA, s.shift]).then((x) => x[0].r);
    expect(r).toMatchObject({ state: "done" });
    const who = await alerted(s.shift);
    expect(who.length).toBeGreaterThan(0);
    for (const a of [w.caregiverA1, w.caregiverA2]) {
      if (!who.includes(a.userId)) continue;
      const list = await listFor(a);
      expect(list.map((x: any) => x.shift_id), `alerted caregiver ${a.userId} cannot see the shift`).toContain(s.shift);
    }
  });
});

describe("the read-only diagnostic for a live alert", () => {
  it("runs on a real alert, names every recipient, and answers true for every condition when the shift IS visible", async () => {
    const s = await openShiftFor([w.caregiverA1, w.caregiverA2]);
    await q(w.managerA, "select ogevia_api.notify_cover_shift($1,$2,null)", [w.orgA, s.shift]);
    const sql = readFileSync(new URL("../../../../docs/releases/2026-11-28-release-2-test/DIAG_COVER_ALERT_VISIBILITY.sql", import.meta.url), "utf8").replace(/^\\set .*$/m, "");
    const parts = sql.split(/;\s*\n/).map((x) => x.trim()).filter((x) => x && !x.startsWith("--") || /select|with/i.test(x));
    const people = await db.admin.query(parts.find((p) => /with last_alert/.test(p)) + "");
    expect(people.rows.length).toBeGreaterThan(0);
    for (const row of people.rows) for (const [k, v] of Object.entries(row)) if (/^\d /.test(k)) expect(v, `${row.person}: ${k}`).toBe(true);
    expect(JSON.stringify(people.rows)).not.toMatch(/@|legal|first_name/i);
  });
});
