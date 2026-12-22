// Owner decision 2026-12-22: SoCal Care's fixed 8 h / 40 h stays; every other agency configures its OWN limits; one agency's setting never reaches another. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

let db: TestDb; let w: World; let today: string; let recB1: string; let recA1: string;
const q = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const day = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const shiftB = (fx: { client: string; service: string }, date: string, s: string, e: string) =>
  q(w.managerB, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,$5::time,$6::time,$7,$8)", [w.orgB, fx.client, fx.service, date, s, e, recB1, randomUUID()]).then(() => "allowed", (x: any) => `refused:${x.code}`);
const shiftA = (fx: { client: string; service: string }, date: string, s: string, e: string) =>
  q(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,$5::time,$6::time,$7,$8)", [w.orgA, fx.client, fx.service, date, s, e, recA1, randomUUID()]).then(() => "allowed", (x: any) => `refused:${x.code}`);

beforeAll(async () => {
  db = await createTestDb(); w = await seedWorld(db, 100000); today = await orgToday(db);
  await db.admin.query("update ogevia.organizations set slug = 'socal-care-services' where id = $1", [w.orgA]);
  recB1 = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverB1.userId])).rows[0].id;
  recA1 = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA1.userId])).rows[0].id;
});
afterAll(async () => db?.drop());

describe("each agency has its own hour policy", () => {
  it("SoCal keeps the fixed 8 h / 40 h; another agency has none until it sets one, then enforces only its own", async () => {
    expect((await q(w.managerA, "select * from ogevia_api.get_work_hour_policy($1)", [w.orgA]))[0]).toMatchObject({ applies: true, max_daily_minutes: 480, max_weekly_minutes: 2400 });
    expect((await q(w.managerB, "select * from ogevia_api.get_work_hour_policy($1)", [w.orgB]))[0]).toMatchObject({ applies: false });
    const fa = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    const fb = await freshClient(db, w, w.caregiverB1, 100000, w.orgB, { before: 40, after: 60 });
    expect(await shiftB(fb, day(50), "06:00", "16:00")).toBe("allowed");           // no limit configured: a 10 h day is not blocked for B
    expect(await shiftA(fa, day(50), "06:00", "16:00")).toMatch(/^refused/);       // SoCal's fixed 8 h day holds
    // agency B sets its OWN default: 6 h a day, 30 h a week, blocking
    await q(w.managerB, "select ogevia_api.set_hour_limit($1,null,360,1800,'block','Synthetic: agency policy')", [w.orgB]);
    expect(await shiftB(fb, day(51), "08:00", "15:00")).toMatch(/^refused/);       // 7 h > 6 h
    expect(await shiftB(fb, day(51), "08:00", "14:00")).toBe("allowed");           // 6 h
    // B's setting did not reach SoCal: still 8 h / 40 h, nothing in A's list, and a 7 h day is fine for A
    expect((await q(w.managerA, "select * from ogevia_api.get_work_hour_policy($1)", [w.orgA]))[0]).toMatchObject({ applies: true, max_daily_minutes: 480, max_weekly_minutes: 2400, version: 1 });
    expect((await q(w.managerA, "select * from ogevia_api.list_hour_limits($1)", [w.orgA])).length).toBe(0);
    expect(await shiftA(fa, day(51), "08:00", "15:00")).toBe("allowed");
  });
  it("SoCal's setting cannot loosen the fixed policy, and cannot be edited into another agency", async () => {
    const fa = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await q(w.managerA, "select ogevia_api.set_hour_limit($1,null,720,4000,'block','Synthetic: try to loosen')", [w.orgA]);
    expect(await shiftA(fa, day(52), "05:00", "15:00")).toMatch(/^refused/);       // the fixed 8 h still wins
    await expect(q(w.managerB, "select ogevia_api.set_hour_limit($1,null,60,null,'block','Synthetic: cross agency')", [w.orgA])).rejects.toMatchObject({ code: "OGN04" });
  });
});
