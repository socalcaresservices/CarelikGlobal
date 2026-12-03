// 0135 (PENDING): monthly repeat patterns (specific days of the month, the last weekday of the month) on top of the 0053 pattern.
// Exact dates, the "31st skips short months" rule, malformed patterns, the stored pattern and audit row, tenant isolation of the existing
// series functions, and a rollback that refuses to run while a series still uses a monthly key. SYNTHETIC data only.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const UP = new URL("../pending/migrations/0135_monthly_patterns.sql", import.meta.url);
const DOWN = new URL("../pending/rollback/0135_monthly_patterns.down.sql", import.meta.url);
let db: TestDb;
let w: World;
let today: string;
beforeAll(async () => {
  db = await createTestDb();
  w = await seedWorld(db, 1350);
  today = process.env.OGEVIA_TEST_TODAY ?? await orgToday(db);
  await run(readFileSync(UP, "utf8"));
});
afterAll(async () => db?.drop());

const run = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const q = async (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const monthStart = (n: number) => { const d = new Date(`${today.slice(0, 7)}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return iso(d); };
const monthEnd = (start: string) => { const d = new Date(`${start}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return iso(d); };
const datesOf = (from: string, to: string, pick: (d: Date) => boolean) => {
  const out: string[] = [];
  for (let d = new Date(`${from}T12:00:00Z`); iso(d) <= to; d.setUTCDate(d.getUTCDate() + 1)) if (pick(d)) out.push(iso(d));
  return out;
};
const ALL = [0, 1, 2, 3, 4, 5, 6];
const preview = (a: Actor, client: string, service: string, days: number[], from: string, to: string, pattern: unknown) =>
  q(a, "select *, local_date::text as local_date from ogevia_api.preview_shift_series($1, $2, $3, null, $4::smallint[], '09:00'::time, '10:00'::time, $5::date, $6::date, $7::jsonb)",
    [w.orgA, client, service, days, from, to, JSON.stringify(pattern)]);
const ok = (rows: any[]) => rows.filter((r) => r.outcome === "ok").map((r) => r.local_date as string);

describe("0135 monthly patterns", () => {
  it("specific days of the month: the 1st and the 15th, every weekday allowed", async () => {
    const from = monthStart(2); const to = monthEnd(monthStart(4));   // three months
    const fresh = await freshClient(db, w, w.caregiverA1, 6000, w.orgA, { before: 40, after: 420 });
    const rows = await preview(w.managerA, fresh.client, fresh.service, ALL, from, to, { day_of_month: [1, 15] });
    expect(ok(rows)).toEqual(datesOf(from, to, (d) => [1, 15].includes(d.getUTCDate())));
    expect(ok(rows)).toHaveLength(6);
  });

  it("the 31st has no occurrence in a month without a 31st (the preview lists only dates that exist)", async () => {
    // the first later month with 31 days that is followed by a shorter one, so the window holds one 31st and one month without it
    const days = (n: number) => Number(monthEnd(monthStart(n)).slice(8));
    let n = 2; while (!(days(n) === 31 && days(n + 1) < 31)) n += 1;
    const from = monthStart(n); const to = monthEnd(monthStart(n + 1));
    const fresh = await freshClient(db, w, w.caregiverA1, 6000, w.orgA, { before: 40, after: 520 });
    const rows = await preview(w.managerA, fresh.client, fresh.service, ALL, from, to, { day_of_month: [31] });
    expect(rows.map((r) => r.local_date as string)).toEqual([monthEnd(from)]);   // only the 31st that exists; the shorter month has none
  });

  it("the last Friday of the month, and a day-of-month that is also a chosen weekday", async () => {
    const from = monthStart(2); const to = monthEnd(monthStart(4));
    const fresh = await freshClient(db, w, w.caregiverA1, 6000, w.orgA, { before: 40, after: 420 });
    const last = await preview(w.managerA, fresh.client, fresh.service, [5], from, to, { last_weekday: true });
    const fridays = datesOf(from, to, (d) => d.getUTCDay() === 5);
    expect(ok(last)).toEqual(fridays.filter((d) => { const n = new Date(`${d}T12:00:00Z`); n.setUTCDate(n.getUTCDate() + 7); return n.getUTCMonth() !== new Date(`${d}T12:00:00Z`).getUTCMonth(); }));
    expect(ok(last)).toHaveLength(3);
    // the 15th only when it is a Monday or Wednesday (AND of the weekday and the day of the month)
    const both = await preview(w.managerA, fresh.client, fresh.service, [1, 3], from, to, { day_of_month: [13, 14, 15, 16, 17] });
    expect(ok(both)).toEqual(datesOf(from, to, (d) => [1, 3].includes(d.getUTCDay()) && d.getUTCDate() >= 13 && d.getUTCDate() <= 17));
  });

  it("monthly keys combine with the 0053 keys: every Saturday except the first, but never the last Saturday, minus a holiday", async () => {
    const from = monthStart(2); const to = monthEnd(from);
    const fresh = await freshClient(db, w, w.caregiverA1, 6000, w.orgA, { before: 40, after: 420 });
    const sats = datesOf(from, to, (d) => d.getUTCDay() === 6);
    const holiday = sats[1]!;
    const rows = await preview(w.managerA, fresh.client, fresh.service, [6], from, to, { except_nth: [1], exclude_dates: [holiday], day_of_month: Array.from({ length: 24 }, (_, i) => i + 1) });
    expect(ok(rows)).toEqual(sats.filter((d, i) => i !== 0 && d !== holiday && Number(d.slice(8)) <= 24));
  });

  it("malformed monthly patterns are refused", async () => {
    const from = monthStart(2);
    const fresh = await freshClient(db, w, w.caregiverA1, 6000, w.orgA, { before: 40, after: 420 });
    for (const bad of [{ day_of_month: [0] }, { day_of_month: [32] }, { day_of_month: [] }, { day_of_month: ["1"] }, { day_of_month: 15 }, { last_weekday: false }, { last_weekday: "yes" }]) {
      await expectPgError(preview(w.managerA, fresh.client, fresh.service, ALL, from, monthEnd(from), bad), "OGV22", /pattern/i);
    }
  });

  it("a created series stores the pattern, reserves each date once, is audited, and another agency cannot read it", async () => {
    const from = monthStart(2); const to = monthEnd(monthStart(3));
    const fresh = await freshClient(db, w, w.caregiverA1, 6000, w.orgA, { before: 40, after: 420 });
    const pattern = { day_of_month: [10, 20] };
    const made = (await q(w.managerA, "select * from ogevia_api.create_shift_series($1,$2,$3,null,$4::smallint[],'09:00'::time,'10:00'::time,$5::date,$6::date,'refuse',null,$7::jsonb)", [w.orgA, fresh.client, fresh.service, ALL, from, to, JSON.stringify(pattern)]))[0];
    expect(made.created).toBe(4);
    const reserved = Number((await db.admin.query(`select coalesce(sum(r.reserved_minutes),0) n from ogevia.authorization_reservations r join ogevia.shifts s on s.id = r.shift_id where s.client_id = $1 and r.released_at is null`, [fresh.client])).rows[0].n);
    expect(reserved).toBe(4 * 60);
    expect((await q(w.managerA, "select * from ogevia_api.list_shift_series($1)", [w.orgA])).find((s) => s.series_id === made.series_id).pattern).toEqual(pattern);
    expect((await db.admin.query("select after_state from ogevia.audit_events where entity_id = $1 and action = 'shift_series.created'", [made.series_id])).rows[0].after_state.pattern).toEqual(pattern);
    expect(await q(w.managerB, "select * from ogevia_api.list_shift_series($1)", [w.orgA])).toEqual([]);   // another agency's manager sees nothing of it
    expect((await q(w.managerB, "select * from ogevia_api.list_shift_series($1)", [w.orgB])).some((s) => s.series_id === made.series_id)).toBe(false);
  });

  it("rollback refuses while a series uses a monthly key, then restores the 0053 behaviour", async () => {
    const from = monthStart(2);
    const fresh = await freshClient(db, w, w.caregiverA1, 6000, w.orgA, { before: 40, after: 420 });
    const made = (await q(w.managerA, "select * from ogevia_api.create_shift_series($1,$2,$3,null,$4::smallint[],'09:00'::time,'10:00'::time,$5::date,$6::date,'refuse',null,$7::jsonb)", [w.orgA, fresh.client, fresh.service, [5], from, monthEnd(from), JSON.stringify({ last_weekday: true })]))[0];
    await expect(run(readFileSync(DOWN, "utf8"))).rejects.toThrow(/rollback refused/);
    await db.admin.query("update ogevia.shift_series set pattern = null where pattern ? 'day_of_month' or pattern ? 'last_weekday'");
    await run(readFileSync(DOWN, "utf8"));
    await expectPgError(preview(w.managerA, fresh.client, fresh.service, [5], from, monthEnd(from), { last_weekday: true }), "OGV22", /pattern/i);
    expect(made.created).toBe(1);
    await run(readFileSync(UP, "utf8"));   // and it can be applied again
  });
});
