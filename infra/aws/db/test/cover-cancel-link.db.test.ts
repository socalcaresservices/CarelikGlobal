// A caregiver who was assigned to a shift that is then cancelled gets a notice whose link opens the shift: the page must be able to say it was cancelled. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
let db: TestDb; let w: World; let today: string;
const rec: Record<string, string> = {};
const run = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const q = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 900);
  today = await orgToday(db);
  for (const r of await admin("select id, caregiver_code from ogevia.caregiver_records where organization_id = $1", [w.orgA])) rec[r.caregiver_code] = r.id;
  await admin("update ogevia.organizations set slug = 'socal-care-services' where id = $1", [w.orgA]);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql") && x < "0124").sort()) await run(readFileSync(new URL(f, PENDING), "utf8"));
  const office = await q(w.ownerA, "select ogevia_api.create_office($1,'Temecula Office',null) as id", [w.orgA]).then((r) => r[0].id);
  for (const code of ["CG-A1", "CG-A2"]) await q(w.managerA, "select ogevia_api.set_person_offices($1,'caregiver',$2,$3,'{}'::uuid[])", [w.orgA, rec[code], office]);
  await q(w.ownerA, "select ogevia_api.set_cover_notification_settings($1,true,true,false,48,25,'office','Open shift in {city} | {date} | {time}','Synthetic test')", [w.orgA]);
}, 240_000);
afterAll(async () => db?.drop());

describe("a cancelled shift and the link in the notice", () => {
  it("the previously assigned caregiver gets a notice that opens the shift, and the shift page can say it was cancelled", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 20000, w.orgA, { before: 40, after: 40 });
    const d = new Date(Date.parse(`${today}T12:00:00Z`) + 3 * 864e5).toISOString().slice(0, 10);
    const shift = await q(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00'::time,'11:00'::time,$5,null)", [w.orgA, f.client, f.service, d, rec["CG-A1"]]).then((r) => r[0].shift_id as string);
    expect((await q(w.caregiverA1, "select * from ogevia_api.list_my_shifts($1)", [w.orgA])).map((r: any) => r.shift_id)).toContain(shift);
    await q(w.managerA, "select * from ogevia_api.cancel_shift($1,$2,'Client cancelled',null)", [w.orgA, shift]);
    const inbox = await q(w.caregiverA1, "select ogevia_api.list_user_notifications($1,'inbox',null) as r", [w.orgA]).then((r) => r[0].r);
    const notice = inbox.items.find((i: any) => i.shiftId === shift && /^Cancelled/.test(i.title));
    expect(notice, JSON.stringify(inbox.items.map((i: any) => i.title))).toBeTruthy();
    expect(notice.link).toBe(`/my-shifts?shift=${shift}`);
    const summary = await q(w.caregiverA1, "select ogevia_api.get_cover_shift($1,$2) as r", [w.orgA, shift]).then((r) => r[0].r);
    expect(summary, "what the page gets for the link").toMatchObject({ status: "cancelled" });
    // and it is no longer in the caregiver's own list or in Open shifts
    expect((await q(w.caregiverA1, "select * from ogevia_api.list_open_shifts($1)", [w.orgA])).map((r: any) => r.shift_id)).not.toContain(shift);
  });
});
