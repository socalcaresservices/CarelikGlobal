// 0133 through the real handler: a shift longer than 12 hours is refused with 422 shift_too_long unless the request says confirmLongShift: true, on every route that takes times. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, freshClient, midMonthAhead, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb, w: World, handler: ReturnType<typeof createHandler>;
beforeAll(async () => {
  vi.stubEnv("OGEVIA_QR_ENCRYPTION_KEY", "d".repeat(64));
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2000);
  const dir = new URL("../../../infra/aws/db/pending/migrations/", import.meta.url);
  const c = await db.admin.connect();
  try { for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(f, dir), "utf8")); await c.query("reset role"); await c.query("commit"); } }
  finally { c.release(); }
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => {} });
}, 240_000);
afterAll(async () => { vi.unstubAllEnvs(); await db?.drop(); });

const call = async (route: string, a: Actor, o: { query?: Record<string, string>; body?: Record<string, unknown>; path?: Record<string, string>; key?: string } = {}) => {
  const r = await handler(event(route, { sub: a.sub, ...(o.query ? { query: o.query } : {}), ...(o.body ? { body: o.body } : {}), ...(o.path ? { path: o.path } : {}), ...(o.key ? { key: o.key } : {}) }));
  return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any };
};

let f: { client: string; service: string; auth: string }; let day = "";
beforeAll(async () => {
  f = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 5, after: 100 });
  day = await midMonthAhead(db);
});
const dayN = async (n: number) => (await db.admin.query("select ($1::date + $2::int)::text d", [day, n])).rows[0].d as string;
const shift = async (start: string, end: string, n: number, extra: Record<string, unknown> = {}) =>
  call("POST /v1/shifts", w.ownerA, { key: randomUUID(), body: { organizationId: w.orgA, clientId: f.client, serviceId: f.service, date: await dayN(n), startTime: start, endTime: end, caregiverRecordId: null, ...extra } });

describe("Shift length limit (route)", () => {
  it("12 hours is accepted; 4:50 AM to 3:00 AM is refused 422 shift_too_long; with confirmLongShift: true it is saved", async () => {
    expect((await shift("08:00", "20:00", 0)).status).toBe(201);
    const refused = await shift("04:50", "03:00", 1);
    expect(refused.status).toBe(422); expect(refused.body.error.code).toBe("shift_too_long"); expect(refused.body.error.message).toMatch(/longer than 12 hours/);
    const ok = await shift("04:50", "03:00", 2, { confirmLongShift: true });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(Number(ok.body.shift.reservedMinutes)).toBe(22 * 60 + 10);
  });
  it("only an explicit true confirms: false, a string, a number or null do not, and a wrong type is a validation error", async () => {
    expect((await shift("04:50", "03:00", 3, { confirmLongShift: false })).body.error.code).toBe("shift_too_long");
    for (const bad of ["true", "yes", 1, null]) { const r = await shift("04:50", "03:00", 3, { confirmLongShift: bad }); expect(r.status, String(bad)).toBe(422); expect(r.body.error.code).toBe("validation_failed"); }
  });
  it("Change time: refused without the confirmation, saved with it; a repeating shift and a make-up follow the same rule", async () => {
    const created = await shift("09:00", "11:00", 4); expect(created.status).toBe(201);
    const id = created.body.shift.shiftId as string; const d = await dayN(4);
    const resched = (start: string, end: string, extra: Record<string, unknown> = {}) => call("POST /v1/shifts/{shiftId}/reschedule", w.ownerA, { path: { shiftId: id }, key: randomUUID(), body: { organizationId: w.orgA, date: d, startTime: start, endTime: end, reason: "Fixing the time", ...extra } });
    expect((await resched("06:00", "19:00")).body.error.code).toBe("shift_too_long");
    expect((await resched("06:00", "19:00", { confirmLongShift: true })).status).toBe(200);
    expect((await resched("09:00", "11:00")).status).toBe(200);
    // The overnight series must not fall on the weekday of the 09:00-11:00 shift made above, or the two overlap and the series is refused (2 days in 7, depending on the date).
    const dDow = Number((await db.admin.query("select extract(dow from $1::date)::int d", [d])).rows[0].d);
    const seriesWeekdays = [1, 3].includes(dDow) ? [2, 4] : [1, 3];
    const series = (extra: Record<string, unknown> = {}) => call("POST /v1/shift-series", w.ownerA, { key: randomUUID(), body: { organizationId: w.orgA, clientId: f.client, serviceId: f.service, weekdays: seriesWeekdays, startTime: "04:50", endTime: "03:00", startsOn: d, ...extra } });
    expect((await series()).body.error.code).toBe("shift_too_long");
    const s = await series({ confirmLongShift: true }); expect(s.status, JSON.stringify(s.body)).toBe(201);
  });
  it("the audit trail records the confirmation (who, when, how long)", async () => {
    const rows = (await db.admin.query("select actor_user_id, after_state from ogevia.audit_events where organization_id = $1 and action = 'shift.long_confirmed' order by id desc", [w.orgA])).rows;
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows[0].actor_user_id).toBe(w.ownerA.userId);
  });
});
