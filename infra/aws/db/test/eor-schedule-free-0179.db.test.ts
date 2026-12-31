// 0179: EOR caregivers on Flexible scheduling visit without a shift, a reason or routine review. Everyone else is unchanged. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ageVisit, api, asActor, createTestDb, freshClient, pinOrgLocalClock, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0179_eor_schedule_free.down.sql", import.meta.url);
let db: TestDb; let w: World;
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const q = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const hire = (a: Actor, type: string, mode: string) => db.admin.query("update ogevia.caregiver_records set hire_type = $2, scheduling_mode = $3 where linked_user_id = $1", [a.userId, type, mode]);
const start = async (a: Actor, f: { client: string; service: string }) => (await call(a, "select ogevia_api.start_ad_hoc_service_visit($1,$2,$3,'{}',null,null,null) id", [w.orgA, f.client, f.service]))[0].id as string;
const end = (a: Actor, visit: string) => call(a, "select ogevia_api.end_service_visit($1,null,null)", [visit]);
const sign = async (a: Actor, visit: string) => api.confirm(db, a, visit, { evidence: await api.registerEvidence(db, a, w.orgA, visit) });
const visit = async (id: string) => (await q("select status, unscheduled_reason, billable_minutes from ogevia.service_visits where id = $1", [id]))[0];

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1810);
  // These cases age visits back by up to 500 minutes and expect them on today's local date. Soon after the agency's midnight that is yesterday, so the
  // agency clock is put in the afternoon or evening (the fixture's own zone control; no application code or assertion changes).
  await pinOrgLocalClock(db, w.orgA, { hourWindow: [12, 22], monthSafe: false, targetHour: 17 });
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  await db.admin.query("insert into ogevia.organization_work_hour_policies (organization_id, version, mode, max_daily_minutes, max_weekly_minutes, effective_from, basis) values ($1, 99, 'block', 480, 2400, now() - interval '30 days', 'Synthetic 8 and 40 hour policy')", [w.orgA]);
}, 240_000);
afterAll(async () => db?.drop());

describe("EOR schedule-free visits", () => {
  it("a Direct Hire or fixed caregiver still needs a reason", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 3000);
    for (const [type, mode] of [["direct_hire", "flexible"], ["eor", "fixed"]] as const) {
      await hire(w.caregiverA1, type, mode);
      await expect(start(w.caregiverA1, f)).rejects.toMatchObject({ code: "OGV22" });
    }
  });

  it("an EOR Flexible visit needs no reason and, signed and within limits, is not held for review", async () => {
    await hire(w.caregiverA1, "eor", "flexible");
    const f = await freshClient(db, w, w.caregiverA1, 3000);
    const id = await start(w.caregiverA1, f);
    await ageVisit(db, id, 120);
    await end(w.caregiverA1, id);
    await sign(w.caregiverA1, id);
    expect(await visit(id)).toMatchObject({ status: "signed", unscheduled_reason: null });
    expect((await visit(id)).billable_minutes).toBeGreaterThanOrEqual(119);
  });

  it("one that runs past 8 hours keeps the real time and goes to the office", async () => {
    await hire(w.caregiverA2, "eor", "flexible");
    const f = await freshClient(db, w, w.caregiverA2, 6000);
    const id = await start(w.caregiverA2, f);
    await ageVisit(db, id, 500);
    await end(w.caregiverA2, id);
    await sign(w.caregiverA2, id);
    expect(await visit(id)).toMatchObject({ status: "administrator_review" });
    expect(await q("select 1 from ogevia.visit_exceptions where visit_id = $1 and kind = 'over_limit'", [id])).toHaveLength(1);
  });

  it("rolls back to the earlier rule", async () => {
    await runSql(readFileSync(DOWN, "utf8"));
    const f = await freshClient(db, w, w.caregiverA1, 3000);
    await expect(start(w.caregiverA1, f)).rejects.toMatchObject({ code: "OGV22" });
  });
});
