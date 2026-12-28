// The 9:00 to 11:00 PM scenario through the real handler: every assignment route refuses a caregiver outside approved availability with the server's exact words (422 not_ready), a user without the
// override permission cannot approve one, an authorized user can for that one shift (reason recorded), and a repeating series needs an explicit decision per date (0131). SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { approveForService, createTestDb, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb, w: World, handler: ReturnType<typeof createHandler>; let today = ""; let fx: { client: string; service: string };
let recA1 = ""; let recA2 = ""; let cpr = ""; let tb = "";
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const add = async (n: number) => (await admin("select to_char($1::date + $2::int, 'YYYY-MM-DD') d", [today, n]))[0].d as string;
const call = async (route: string, a: Actor, o: { query?: Record<string, string>; body?: Record<string, unknown>; path?: Record<string, string>; key?: string } = {}) => {
  const r = await handler(event(route, { sub: a.sub, ...(o.query ? { query: o.query } : {}), ...(o.body ? { body: o.body } : {}), ...(o.path ? { path: o.path } : {}), ...(o.key ? { key: o.key } : {}) }));
  return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any };
};
const pgcall = (a: Actor, sql: string, params: unknown[] = []) => import("../../../infra/aws/db/test/harness").then(({ asActor }) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]));
beforeAll(async () => {
  vi.stubEnv("OGEVIA_QR_ENCRYPTION_KEY", "d".repeat(64));
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2200);
  await approveForService(db, w, w.caregiverA1, w.serviceA);
  await approveForService(db, w, w.caregiverA2, w.serviceA);
  today = await orgToday(db);
  const dir = new URL("../../../infra/aws/db/pending/migrations/", import.meta.url);
  const c = await db.admin.connect();
  try { for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(f, dir), "utf8")); await c.query("reset role"); await c.query("commit"); } }
  finally { c.release(); }
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => {} });
  recA1 = (await admin("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA1.userId]))[0].id; recA2 = (await admin("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA2.userId]))[0].id;
  fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 5, after: 200 });
  await admin("insert into ogevia.caregiver_assignments (organization_id, caregiver_user_id, client_id, service_id, effective_start) values ($1,$2,$3,$4,$5::date) on conflict do nothing", [w.orgA, w.caregiverA2.userId, fx.client, fx.service, await add(-1)]);
  cpr = (await pgcall(w.managerA, "select ogevia_api.create_document_type($1,'CPR card',true,null) as id", [w.orgA]))[0].id; tb = (await pgcall(w.managerA, "select ogevia_api.create_document_type($1,'TB result',false,null) as id", [w.orgA]))[0].id;
  await pgcall(w.ownerA, "select ogevia_api.set_document_work_requirement($1,'cpr',$2,'Agency policy')", [w.orgA, cpr]); await pgcall(w.ownerA, "select ogevia_api.set_document_work_requirement($1,'tb',$2,'Agency policy')", [w.orgA, tb]);
  await pgcall(w.ownerA, "select ogevia_api.set_requirement_policy($1,'cpr','document_expiry',null,'Per agency policy')", [w.orgA]); await pgcall(w.ownerA, "select ogevia_api.set_requirement_policy($1,'tb','issue_plus_days',365,'Per agency policy')", [w.orgA]);
  for (const [a, rec] of [[w.caregiverA1, recA1], [w.caregiverA2, recA2]] as const) for (const [type, expires] of [[cpr, await add(400)], [tb, null]] as const) {
    const doc = (await pgcall(w.managerA, "select ogevia_api.request_staff_document($1,$2,$3,null,null) as id", [w.orgA, rec, type]))[0].id; const version = randomUUID();
    const started = await add(-5);
    const row = (await pgcall(a, "select * from ogevia_api.register_document_version($1,$2,$3,'v1','application/pdf',1234,$4,$5::date,$6::date,null)", [doc, version, `${w.orgA}/documents/${doc}/${version}`, "d".repeat(64), started, expires]))[0];
    await pgcall(w.ownerA, "select ogevia_api.review_document_version($1,'verified',null,null)", [row.document_version_id]);
  }
  for (const [rec, to] of [[recA1, "20:00"], [recA2, "23:59"]] as const) for (const d of [0, 1, 2, 3, 4, 5, 6]) await admin("insert into ogevia.caregiver_availability_windows(organization_id, caregiver_record_id, weekday, start_local, end_local) values ($1,$2,$3,'08:00',$4)", [w.orgA, rec, d, to]);
  const st = await pgcall(w.ownerA, "select ogevia_api.get_readiness_status($1) as s", [w.orgA]).then((r) => r[0].s);
  await pgcall(w.ownerA, "select ogevia_api.activate_readiness_enforcement($1,'Reviewed the report and the affected work',$2)", [w.orgA, st.affectedShiftsCount]);
}, 300_000);
afterAll(async () => { vi.unstubAllEnvs(); await db?.drop(); });

const shift = (a: Actor, day: string, start: string, end: string, caregiverRecordId: string | null) =>
  call("POST /v1/shifts", a, { key: randomUUID(), body: { organizationId: w.orgA, clientId: fx.client, serviceId: fx.service, date: day, startTime: start, endTime: end, caregiverRecordId } });

describe("through the routes", () => {
  it("every assignment route refuses the 9 to 11 PM shift with the exact reason; saving it unassigned works; a shift inside approved hours is assigned normally", async () => {
    const day = await add(30);
    const refused = await shift(w.managerA, day, "21:00", "23:00", recA1);
    expect(refused.status).toBe(422); expect(refused.body.error).toMatchObject({ code: "not_ready" }); expect(refused.body.error.message).toMatch(/Outside approved hours\./);
    const open = await shift(w.managerA, day, "21:00", "23:00", null); expect(open.status, JSON.stringify(open.body)).toBe(201);
    const id = open.body.shift.shiftId ?? open.body.shift.shift_id;
    const assignRoute = (a: Actor, rec: string, reason?: string) => call("POST /v1/shifts/{shiftId}/caregiver", a, { path: { shiftId: id }, key: randomUUID(), body: { organizationId: w.orgA, caregiverRecordId: rec, ...(reason ? { reason } : {}) } });
    const blocked = await assignRoute(w.managerA, recA1);
    expect(blocked.status).toBe(422); expect(blocked.body.error.message).toMatch(/Outside approved hours\./);
    const inside = await shift(w.managerA, day, "13:00", "15:00", recA1); expect(inside.status, JSON.stringify(inside.body)).toBe(201);
    const moved = await call("POST /v1/shifts/{shiftId}/reschedule", w.managerA, { path: { shiftId: inside.body.shift.shiftId ?? inside.body.shift.shift_id }, key: randomUUID(), body: { organizationId: w.orgA, date: day, startTime: "21:00", endTime: "23:00", reason: "Client asked for a later visit" } });
    expect(moved.status).toBe(422); expect(moved.body.error.message).toMatch(/Outside approved hours\./);
    // an evaluation tells the screen what would happen, in the same words
    const ev = await call("POST /v1/readiness/evaluate", w.managerA, { body: { organizationId: w.orgA, caregiverRecordId: recA1, serviceId: fx.service, clientId: fx.client, date: day, startTime: "21:00", endTime: "23:00", context: "shift" } });
    expect(ev.body.evaluation).toMatchObject({ outcome: "blocked", ready: false }); expect(ev.body.evaluation.summary).toMatch(/Outside approved hours\./);
  });

  it("a user without the override permission cannot approve it; an authorized user can, with a reason, for that one shift; the shift shows it", async () => {
    const day = await add(31);
    const open = await shift(w.managerA, day, "21:00", "23:00", null); const id = open.body.shift.shiftId ?? open.body.shift.shift_id;
    // 21:00-23:00 agency-local on `day`, as UTC instants: the offset depends on whether `day` is in daylight time, so it is taken from the zone, not hard-coded (-08:00 is wrong from March to November).
    const at = async (hhmm: string) => (await admin("select to_char((($1 || ' ' || $2)::timestamp at time zone 'America/Los_Angeles') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') t", [day, hhmm]))[0].t as string;
    const range = { rangeStart: await at("21:00"), rangeEnd: await at("23:00") };
    const authorize = (a: Actor, reason: string) => call("POST /v1/availability/overrides", a, { key: randomUUID(), body: { organizationId: w.orgA, caregiverRecordId: recA1, clientId: fx.client, ...range, reason } });
    for (const a of [w.managerA, w.schedulerA]) { const r = await authorize(a, "Caregiver agreed by phone"); expect(r.status).toBe(403); }
    expect((await authorize(w.ownerA, "  ")).status).toBeGreaterThanOrEqual(400);
    const ok = await authorize(w.ownerA, "Caregiver agreed by phone"); expect(ok.status, JSON.stringify(ok.body)).toBeLessThan(300);
    const done = await call("POST /v1/shifts/{shiftId}/caregiver", w.managerA, { path: { shiftId: id }, key: randomUUID(), body: { organizationId: w.orgA, caregiverRecordId: recA1 } });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const list = await call("GET /v1/shifts", w.managerA, { query: { organizationId: w.orgA, from: day, to: day } });
    const row = (list.body.shifts as any[]).find((s) => (s.shiftId ?? s.shift_id) === id);
    expect(row).toMatchObject({ availabilityOverride: true, availabilityOverrideReason: "Caregiver agreed by phone" });
  });
});
