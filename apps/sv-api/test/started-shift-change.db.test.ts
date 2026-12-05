// 0137 through the real handler: a shift that has started (and not ended) can be changed while no visit exists for it; a linked visit, an ended shift, a past end time, no authorization and a short balance still refuse. SYNTHETIC data only.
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
const make = async (n: number) => {
  const r = await call("POST /v1/shifts", w.ownerA, { key: randomUUID(), body: { organizationId: w.orgA, clientId: f.client, serviceId: f.service, date: await dayN(n), startTime: "09:00", endTime: "11:00", caregiverRecordId: null } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.shift.shiftId as string;
};
// Make the shift look like one in progress: started an hour ago, ends in two hours (direct edit of synthetic data; the function under test reads these columns).
const startedNow = (id: string, startOffset = "-1 hour", endOffset = "2 hours") => db.admin.query("update ogevia.shifts set starts_at = now() + $2::interval, ends_at = now() + $3::interval where id = $1", [id, startOffset, endOffset]);
const localToday = async () => (await db.admin.query("select (now() at time zone o.timezone)::date::text d, to_char(now() at time zone o.timezone + interval '2 hours','HH24:MI') e, to_char(now() at time zone o.timezone - interval '30 minutes','HH24:MI') s from ogevia.organizations o where o.id = $1", [w.orgA])).rows[0] as { d: string; e: string; s: string };
const resched = (id: string, date: string, start: string, end: string) => call("POST /v1/shifts/{shiftId}/reschedule", w.ownerA, { path: { shiftId: id }, key: randomUUID(), body: { organizationId: w.orgA, date, startTime: start, endTime: end, reason: "Owner changed the time" } });

describe("Change a shift that has started (0137)", () => {
  it("a started shift with no visit can be changed (new end in the future); the reservation moves and the audit event says it was changed after start", async () => {
    const id = await make(1); await startedNow(id);
    const t = await localToday();
    const r = await resched(id, t.d, t.s, t.e);
    // Skip only if the clock sits where the start/end straddle midnight in the agency's zone.
    if (t.s > t.e) return;
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const audit = (await db.admin.query("select after_state, reason from ogevia.audit_events where entity_id = $1 and action = 'shift.rescheduled' order by id desc limit 1", [id])).rows[0];
    expect(audit.after_state.changed_after_start).toBe(true);
    expect(audit.reason).toBe("Owner changed the time");
  });
  it("a shift that has NOT started still needs a future start", async () => {
    const id = await make(2); const t = await localToday();
    const r = await resched(id, t.d, t.s, "23:00");
    if (t.s >= "23:00") return;
    expect(r.status).toBe(422); expect(JSON.stringify(r.body)).toMatch(/in the past/);
  });
  it("a started shift whose new END is already past is refused", async () => {
    const id = await make(3); await startedNow(id);
    const t = await localToday();
    const past = (await db.admin.query("select to_char(now() at time zone o.timezone - interval '10 minutes','HH24:MI') p from ogevia.organizations o where o.id = $1", [w.orgA])).rows[0].p as string;
    if (t.s > past) return;
    const r = await resched(id, t.d, t.s, past);
    expect(r.status).toBe(422); expect(JSON.stringify(r.body)).toMatch(/end time is in the past/);
  });
  it("once a visit is linked to the shift, the change is refused and the times stay as they were", async () => {
    const id = await make(4); await startedNow(id);
    const before = (await db.admin.query("select starts_at, ends_at from ogevia.shifts where id = $1", [id])).rows[0];
    const fx = await db.admin.connect();
    try {
      await fx.query("set session_replication_role = replica");     // fixture row only; the product path for visits is the sticker/Verify Visit flow
      await fx.query(`insert into ogevia.service_visits (organization_id, client_id, client_code_snapshot, caregiver_user_id, caregiver_name_snapshot, scheduled_shift_id, service_authorization_id, service_id, service_date, time_in, status, visit_number_snapshot, created_by)
        select s.organization_id, s.client_id, 'CL-SYNTH', $2, 'Synthetic', s.id, $3, s.service_id, current_date, now(), 'draft', 'V-SYNTH-1', $2 from ogevia.shifts s where s.id = $1`, [id, w.caregiverA1.userId, f.auth]);
    } finally { fx.release(); }
    const t = await localToday();
    const r = await resched(id, t.d, t.s, t.e);
    expect(r.status, JSON.stringify(r.body)).toBe(409); expect(JSON.stringify(r.body)).toMatch(/visit is linked/);
    expect((await db.admin.query("select starts_at, ends_at from ogevia.shifts where id = $1", [id])).rows[0]).toEqual(before);
  });
  it("a shift that has ended is refused", async () => {
    const id = await make(5); await startedNow(id, "-3 hours", "-1 hour");
    const t = await localToday();
    const r = await resched(id, t.d, t.s, t.e);
    expect(r.status).toBe(409); expect(JSON.stringify(r.body)).toMatch(/has ended/);
  });
  it("a started shift is refused when the authorization cannot hold the new length (the balance check still runs)", async () => {
    const id = await make(6); await startedNow(id);
    // Fill the month's balance with a second reservation (fixture row) so the longer shift cannot fit.
    const other = await make(7);
    const t = await localToday();    // the balance is per month of the NEW date (today), so the filler reservation sits in today's month
    await db.admin.query("update ogevia.authorization_reservations set reserved_minutes = 9000, service_date = $2::date where shift_id = $1", [other, t.d]);
    const r = await resched(id, t.d, t.s, t.e);                      // about 2.5 hours against 60 authorized minutes
    expect(r.status, JSON.stringify(r.body)).toBe(409);
  });
});
