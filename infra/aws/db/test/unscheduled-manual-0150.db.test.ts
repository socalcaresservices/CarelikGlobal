// 0150 (PENDING): an unscheduled MANUAL start goes through the verified punch path: provisional visit (reason required), location evidence, exceptions, replay and duplicate protection, then it can be
// ended by any of the three ways. SYNTHETIC data only. Applies every pending migration in order.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ageVisit, asActor, createTestDb, expectPgError, freshClient, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0150_unscheduled_manual_punch.down.sql", import.meta.url);
let db: TestDb; let w: World;
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const HOME = { lat: 34.0522, lng: -118.2437 };
const FAR = { lat: 34.0622, lng: -118.2437 };

async function home(client: string, o: { lat?: number | null; lng?: number | null } = {}) {
  const lat = o.lat === undefined ? HOME.lat : o.lat; const lng = o.lng === undefined ? HOME.lng : o.lng;
  return (await call(w.ownerA, "select ogevia_api.save_service_location($1,$2,null,'home','Client home','100 Synthetic Way','Synthetictown','CA','90001',$3,$4) as id", [w.orgA, client, lat, lng]))[0].id as string;
}
async function fresh() {
  await db.admin.query("update ogevia.shifts set status = 'cancelled' where caregiver_user_id = $1 and status = 'scheduled'", [w.caregiverA1.userId]);
  const c = await db.admin.connect();
  try {   // the same reset the other punch tests use: an earlier open visit would block the next start
    await c.query("set session_replication_role = replica");
    const ids = `select id from ogevia.service_visits where caregiver_user_id = '${w.caregiverA1.userId}' and status in ('draft','awaiting_signature')`;
    await c.query(`delete from ogevia.visit_punches where visit_id in (${ids})`);
    await c.query(`delete from ogevia.service_visits where id in (${ids})`);
    await c.query("reset session_replication_role");
  } finally { c.release(); }
  return freshClient(db, w, w.caregiverA1, 600);
}
const start = (a: Actor, f: { client: string; service: string }, o: { reason?: string | null; at?: { lat: number; lng: number } | null; acc?: number | null; key?: string; org?: string } = {}) =>
  call(a, "select ogevia_api.record_unscheduled_manual_start($1,$2,$3,$4,$5,$6,$7,$8) as r", [o.org ?? w.orgA, f.client, f.service, o.reason === undefined ? "Client asked for extra help" : o.reason, o.at === null ? null : (o.at ?? HOME).lat, o.at === null ? null : (o.at ?? HOME).lng, o.at === null ? null : (o.acc ?? 10), o.key ?? randomUUID()]).then((r) => r[0].r as any);
const visits = async (client: string) => (await db.admin.query("select id, status, scheduled_shift_id from ogevia.service_visits where client_id = $1 and status <> 'voided'", [client])).rows;
const punches = async (client: string) => (await db.admin.query("select intent, outcome, channel, source, location_result, expected_kind, shift_id from ogevia.visit_punches where client_id = $1 order by recorded_at", [client])).rows;
const exceptions = async (client: string, kind: string) => (await db.admin.query("select count(*)::int n from ogevia.visit_exceptions where organization_id = $1 and client_id = $2 and kind = $3", [w.orgA, client, kind])).rows[0].n as number;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1500);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
}, 180_000);
afterAll(async () => db?.drop());

describe("0150 unscheduled manual start", () => {
  it("at the client's home: a provisional visit with no schedule, a manual punch with location evidence and no exception", async () => {
    const f = await fresh(); await home(f.client);
    const r = await start(w.caregiverA1, f);
    expect(r).toMatchObject({ outcome: "saved", intent: "arrival", locationResult: "within_range", locationBasis: "checked", provisional: true });
    const v = await visits(f.client); expect(v).toHaveLength(1); expect(v[0].status).toBe("draft"); expect(v[0].scheduled_shift_id).toBeNull();
    expect(await punches(f.client)).toEqual([expect.objectContaining({ intent: "arrival", outcome: "saved", channel: "manual", source: "app", location_result: "within_range", expected_kind: "home", shift_id: null })]);
    expect(await exceptions(f.client, "location_issue")).toBe(0);
  });

  it("a reason is required: nothing is started, the refusal is recorded and an exception opens", async () => {
    const f = await fresh(); await home(f.client);
    const r = await start(w.caregiverA1, f, { reason: null });
    expect(r).toMatchObject({ outcome: "not_saved", reason: "start_refused" });
    expect(await visits(f.client)).toHaveLength(0);
    expect((await punches(f.client))[0]).toMatchObject({ outcome: "not_saved", channel: "manual" });
    expect(await exceptions(f.client, "failed_punch")).toBe(1);
  });

  it("away from the client's place, or with no usable GPS, or with no coordinates on file: the visit is saved but flagged for review with the exact basis", async () => {
    const far = await fresh(); await home(far.client);
    expect(await start(w.caregiverA1, far, { at: FAR })).toMatchObject({ outcome: "saved", locationResult: "outside_range", locationBasis: "outside_range" });
    expect(await exceptions(far.client, "location_issue")).toBe(1);
    const nogps = await fresh(); await home(nogps.client);
    expect(await start(w.caregiverA1, nogps, { at: null })).toMatchObject({ outcome: "saved", locationResult: "unavailable", locationBasis: "gps_unavailable" });
    expect(await exceptions(nogps.client, "location_issue")).toBe(1);
    const none = await fresh();
    expect(await start(w.caregiverA1, none)).toMatchObject({ outcome: "saved", locationBasis: "location_not_configured" });
    expect(await exceptions(none.client, "location_issue")).toBe(1);
  });

  it("a retry with the same key replays the first answer (one visit, one punch); a second start while one is open starts nothing", async () => {
    const f = await fresh(); await home(f.client);
    const key = randomUUID();
    const a = await start(w.caregiverA1, f, { key }); const b = await start(w.caregiverA1, f, { key });
    expect(b).toMatchObject({ visitId: a.visitId, replayed: true });
    const c = await start(w.caregiverA1, f);
    expect(c).toMatchObject({ outcome: "not_saved", reason: "already_clocked_in", visitId: a.visitId });
    expect(await visits(f.client)).toHaveLength(1);
    expect((await punches(f.client)).filter((p) => p.outcome === "saved")).toHaveLength(1);
  });

  it("a caregiver who is not assigned to the client cannot start; another agency's caregiver is refused outright", async () => {
    const f = await fresh(); await home(f.client);
    expect(await start(w.caregiverA2, f)).toMatchObject({ outcome: "not_saved", reason: "start_refused" });
    expect(await visits(f.client)).toHaveLength(0);
    await expectPgError(start(w.caregiverB1, f), "OGN04");
    expect(await visits(f.client)).toHaveLength(0);
  });

  it("the visit can then be ended the other ways (the manual record_punch departure)", async () => {
    const f = await fresh(); await home(f.client);
    const r = await start(w.caregiverA1, f);
    await ageVisit(db, r.visitId, 30);
    const end = (await call(w.caregiverA1, "select ogevia_api.record_punch(null,$1,'departure',null,$2,$3,$4,10,$5,false,'manual') as r", [w.orgA, r.visitId, HOME.lat, HOME.lng, randomUUID()]))[0].r;
    expect(end).toMatchObject({ outcome: "saved", intent: "departure" });
    expect((await visits(f.client))[0].status).not.toBe("draft");
  });

  it("rollback removes only the function; evidence rows stay", async () => {
    await runSql(readFileSync(DOWN, "utf8"));
    expect((await db.admin.query("select to_regprocedure('ogevia_api.record_unscheduled_manual_start(uuid,uuid,uuid,text,numeric,numeric,integer,uuid)') p")).rows[0].p).toBeNull();
    expect((await db.admin.query("select count(*)::int n from ogevia.visit_punches where channel = 'manual'")).rows[0].n).toBeGreaterThan(0);
  });
});
