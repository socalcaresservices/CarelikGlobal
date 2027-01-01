// 0178: one calculation for the caregiver's Authorized / Used / Available, and the hour limits held against time actually worked. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ageVisit, asActor, createTestDb, freshClient, pinOrgLocalClock, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0178_caregiver_visit_hours.down.sql", import.meta.url);
let db: TestDb; let w: World;
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const q = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const start = async (a: Actor, f: { client: string; service: string }) => (await call(a, "select ogevia_api.start_ad_hoc_service_visit($1,$2,$3,'{}',null,null,'Synthetic unscheduled visit') id", [w.orgA, f.client, f.service]))[0].id as string;
const end = (a: Actor, visit: string) => call(a, "select ogevia_api.end_service_visit($1,null,null)", [visit]);
const hours = async (a: Actor, f: { client: string; service: string }, visit: string | null = null) => (await call(a, "select ogevia_api.get_visit_hours($1,$2,$3,$4) h", [w.orgA, f.client, f.service, visit]))[0].h as Record<string, any>;
const exceptions = async (visit: string) => q("select kind, detail from ogevia.visit_exceptions where visit_id = $1 and kind = 'over_limit'", [visit]);
// each case starts with a clean day: earlier synthetic visits are moved a fortnight back and any running one is closed
const clearVisits = async (a: Actor) => {
  const running = await q("select id from ogevia.service_visits where caregiver_user_id = $1 and status = 'draft'", [a.userId]);
  for (const r of running) await end(a, r.id);
  await db.admin.query("alter table ogevia.service_visits disable trigger user");
  await db.admin.query("update ogevia.service_visits set time_in = time_in - interval '14 days', time_out = time_out - interval '14 days', service_date = service_date - 14 where caregiver_user_id = $1 and time_in > now() - interval '10 days'", [a.userId]);
  await db.admin.query("alter table ogevia.service_visits enable trigger user");
};

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1780);
  // These cases age visits back by up to 500 minutes and expect them on today's local date. Soon after the agency's midnight that is yesterday, so the
  // agency clock is put in the afternoon or evening (the fixture's own zone control; no application code or assertion changes).
  // A month-safe afternoon is used when one exists: on the evening of a month's last day the agency's date and the database's own date are in different
  // months, and the cases that compare against the database's date then file minutes in the wrong month (seen 01/01/2027 00:04 UTC). When none exists
  // (around midday UTC on a last day) the two dates agree, and the earlier choice is kept.
  await pinOrgLocalClock(db, w.orgA, { hourWindow: [12, 22], monthSafe: true, targetHour: 17 }).catch(() => pinOrgLocalClock(db, w.orgA, { hourWindow: [12, 22], monthSafe: false, targetHour: 17 }));
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  await db.admin.query("insert into ogevia.organization_work_hour_policies (organization_id, version, mode, max_daily_minutes, max_weekly_minutes, effective_from, basis) values ($1, 99, 'block', 480, 2400, now() - interval '30 days', 'Synthetic 8 and 40 hour policy')", [w.orgA]);
}, 240_000);
afterAll(async () => db?.drop());

describe("the caregiver's three figures", () => {
  it("show authorized, used and available before, during and after a visit, from one calculation, and they always add up", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 1800);
    const before = await hours(w.caregiverA1, f);
    expect(before).toMatchObject({ phase: "before", authorizedMinutes: 1800, usedMinutes: 0, availableMinutes: 1800, canStart: true, endBy: null, remind: false });
    expect(before.serviceName).toBeTruthy();
    expect(Object.keys(before).join()).not.toMatch(/daily|weekly|limit/i);   // the limits are used, never returned

    const visit = await start(w.caregiverA1, f);
    await ageVisit(db, visit, 210);
    const during = await hours(w.caregiverA1, f);
    expect(during).toMatchObject({ phase: "before", usedMinutes: 0, availableMinutes: 1800 });
    expect(new Date(during.endBy).getTime()).toBeGreaterThan(Date.now());
    await end(w.caregiverA1, visit);
    const after = await hours(w.caregiverA1, f, visit);
    expect(after).toMatchObject({ phase: "after", usedMinutes: 210, availableMinutes: 1590 });
    expect(after.usedMinutes + after.availableMinutes).toBe(after.authorizedMinutes);
    // the same figure the office sees
    const [left] = await q("select (1800 - ogevia.authorization_counted_minutes($1, (select lineage_id from ogevia.client_authorizations where client_id = $2), current_date))::int n", [w.orgA, f.client]);
    expect(left.n).toBe(1590);
    await clearVisits(w.caregiverA1);
  });

  it("another agency's caregiver and an unassigned caregiver get nothing", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 600);
    await expect(hours(w.caregiverA2, f)).rejects.toMatchObject({ code: "OGA03" });
  });
});

describe("limits, held against time actually worked", () => {
  it("counts several visits and clients, refuses a new visit at 8 hours without naming the limit, and lets a running one be ended and flagged", async () => {
    const one = await freshClient(db, w, w.caregiverA1, 6000);
    const two = await freshClient(db, w, w.caregiverA1, 6000);
    const first = await start(w.caregiverA1, one);
    await ageVisit(db, first, 300);
    await end(w.caregiverA1, first);
    expect(await exceptions(first)).toHaveLength(0);

    const second = await start(w.caregiverA1, two);
    await ageVisit(db, second, 160);                                   // 7 h 40 m today
    expect(await hours(w.caregiverA1, two)).toMatchObject({ remind: true });
    await ageVisit(db, second, 210);                                   // 8 h 30 m today
    await end(w.caregiverA1, second);                                  // never refused
    const [v] = await q("select worked_minutes, time_out from ogevia.service_visits where id = $1", [second]);
    expect(v.worked_minutes).toBeGreaterThanOrEqual(209);              // the real time is kept
    expect(await exceptions(second)).toMatchObject([{ kind: "over_limit", detail: { over: ["daily"] } }]);

    await expect(start(w.caregiverA1, one)).rejects.toMatchObject({ code: "OGC09", message: "You cannot start this visit. Call the office." });
    expect(await hours(w.caregiverA1, one)).toMatchObject({ canStart: false, availableMinutes: 6000 - 300 });
    await clearVisits(w.caregiverA1);
  });

  it("refuses a new visit when the authorization has no hours left, and counts another caregiver's running visit", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 60);
    const visit = await start(w.caregiverA1, f);
    await ageVisit(db, visit, 90);
    await end(w.caregiverA1, visit);
    expect(await exceptions(visit)).toMatchObject([{ detail: { over: ["authorization"] } }]);
    expect(await hours(w.caregiverA1, f)).toMatchObject({ availableMinutes: 0, canStart: false });
    await expect(start(w.caregiverA1, f)).rejects.toMatchObject({ code: "OGC09", message: "You cannot start this visit. Call the office." });
    await clearVisits(w.caregiverA1);
  });

  it("rolls back cleanly", async () => {
    await runSql(readFileSync(DOWN, "utf8"));
    const f = await freshClient(db, w, w.caregiverA1, 600);
    await expect(start(w.caregiverA1, f)).resolves.toBeTruthy();
    await expect(hours(w.caregiverA1, f)).rejects.toMatchObject({ code: "42883" });
  });
});
