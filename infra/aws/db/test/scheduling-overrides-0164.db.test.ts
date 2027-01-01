// 0164 scheduling overrides as limited by 0174: authorization limits and overlapping care are never lifted (not even by an earlier decision); an operational block is lifted only
// for the one shift the Owner names; legal items never are; a decision never creates an authorization, a reservation or billing eligibility.
// SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, asActor, createTestDb, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
let db: TestDb; let w: World; let today: string; let recA1: string; let recA2: string;
const q = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const outcome = (p: Promise<unknown>) => p.then(() => "allowed", (e: any) => `refused:${e.code ?? e.message}`);
const day = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const mk = (fx: { client: string; service: string }, date: string, s: string, e: string, cg: string | null) =>
  q(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,$5::time,$6::time,$7,$8)", [w.orgA, fx.client, fx.service, date, s, e, cg, randomUUID()]).then((r) => r[0]);
const decide = (family: string, issue: string, type: string, subject: string, warning: object = { code: issue, message: "Synthetic warning" }) =>
  q(w.ownerA, "select ogevia_api.record_operational_override($1,$2,$3,$4,$5,$6::jsonb,'Synthetic: care must go ahead',null,$7) as id", [w.orgA, family, issue, type, subject, JSON.stringify(warning), randomUUID()]).then((r) => r[0].id as string);
/** A decision recorded before 0174 (per client or caregiver), written as it was stored. */
const earlier = (family: string, issue: string, type: string, subject: string) => db.admin.query(
  "insert into ogevia.operational_override_decisions (organization_id, family, issue_key, subject_type, subject_id, original_warning, reason, decided_by, idempotency_key) values ($1,$2,$3,$4,$5,'{\"message\":\"Synthetic\"}','Synthetic: earlier decision',$6,$7)",
  [w.orgA, family, issue, type, subject, w.ownerA.userId, randomUUID()]);
const assign = (shift: string, cg: string) => q(w.managerA, "select ogevia_api.assign_shift_caregiver($1,$2,$3,'Synthetic',$4)", [w.orgA, shift, cg, randomUUID()]);
const snap = async () => (await db.admin.query("select (select count(*) from ogevia.client_authorizations)::int a, (select count(*) from ogevia.service_visits)::int v, (select count(*) from ogevia.billing_approvals)::int b")).rows[0];
const reservations = async (shift: string) => (await db.admin.query("select count(*)::int n from ogevia.authorization_reservations where shift_id = $1 and released_at is null", [shift])).rows[0].n as number;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2000);
  await approveForService(db, w, w.caregiverA1, w.serviceA);
  await approveForService(db, w, w.caregiverA2, w.serviceA);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
  recA1 = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA1.userId])).rows[0].id;
  recA2 = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA2.userId])).rows[0].id;
}, 240_000);
afterAll(async () => db?.drop());

describe("authorization: no authorization, or not enough, is refused and nothing overrides it (E7)", () => {
  it("no current authorization: no decision can be recorded, and an earlier one releases nothing", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 1000, w.orgA, { before: 100, after: -50 });   // ended 50 days ago
    expect(await outcome(mk(fx, day(5), "09:00", "11:00", null))).toBe("refused:OGV22");
    const before = await snap();
    expect(await outcome(decide("authorization_shortfall", "no_authorization", "client_service", fx.client))).toBe("refused:OGR30");
    await earlier("authorization_shortfall", "no_authorization", "client_service", fx.client);
    expect(await outcome(mk(fx, day(5), "09:00", "11:00", null))).toBe("refused:OGV22");
    expect(await snap()).toEqual(before);
  });
  it("not enough authorized time: refused; an earlier decision releases nothing and stays readable", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 60, w.orgA, { before: 40, after: 60 });   // 60 minutes a month
    expect(await outcome(mk(fx, day(3), "09:00", "11:00", null))).toBe("refused:OGC09");
    expect(await outcome(decide("authorization_shortfall", "shortfall", "client_service", fx.client))).toBe("refused:OGR30");
    await earlier("authorization_shortfall", "shortfall", "client_service", fx.client);
    expect(await outcome(mk(fx, day(3), "09:00", "11:00", null))).toBe("refused:OGC09");
    expect((await q(w.managerA, "select * from ogevia_api.list_operational_overrides($1,'client_service',$2)", [w.orgA, fx.client])).length).toBe(1);
  });
  it("rescheduling past the authorized time is refused and the reservation is kept", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 60, w.orgA, { before: 40, after: 60 });
    const s = await mk(fx, day(2), "09:00", "10:00", null);
    await earlier("authorization_shortfall", "shortfall", "client_service", fx.client);
    expect(await outcome(q(w.managerA, "select * from ogevia_api.reschedule_shift($1,$2,$3::date,'11:00'::time,'13:00'::time,'Synthetic move',$4)", [w.orgA, s.shift_id, day(2), randomUUID()]))).toBe("refused:OGC09");
    expect(await reservations(s.shift_id)).toBe(1);
  });
});

describe("caregiver double-booking, work hours, concurrent care", () => {
  it("another shift at the same time: never overridable; an earlier decision releases nothing", async () => {
    const a = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 }); const b = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await mk(a, day(8), "09:00", "11:00", recA1);
    expect(await outcome(mk(b, day(8), "10:00", "12:00", recA1))).toBe("refused:OGC09");
    expect(await outcome(decide("schedule", "caregiver_overlap", "caregiver", recA1))).toBe("refused:OGR30");
    await earlier("schedule", "caregiver_overlap", "caregiver", recA1);
    expect(await outcome(mk(b, day(8), "10:00", "12:00", recA1))).toBe("refused:OGC09");
    expect(await outcome(mk(a, day(8), "09:00", "11:00", recA1))).toBe("refused:OGC09");
  });
  it("work hours: the agency policy blocks; a decision lets through the one named shift only; 'warn' and 'off' modes never block", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await q(w.ownerA, "select ogevia_api.set_work_hour_policy($1,'block',480,2400,'Synthetic: eight hours a day')", [w.orgA]);
    expect(await outcome(mk(fx, day(12), "06:00", "16:00", recA2))).toBe("refused:OGR30");   // 10 hours
    expect(await outcome(decide("hours", "hours_limit", "caregiver", recA2))).toBe("refused:OGV22");
    const open = await mk(fx, day(12), "06:00", "16:00", null); const other = await mk(fx, day(14), "06:00", "16:00", null);
    await decide("hours", "hours_limit", "shift", open.shift_id);
    expect(await outcome(assign(other.shift_id, recA2))).toBe("refused:OGR30");
    expect(await outcome(mk(fx, day(16), "06:00", "16:00", recA2))).toBe("refused:OGR30");
    expect(await outcome(assign(open.shift_id, recA2))).toBe("allowed");
    expect(await outcome(q(w.managerA, "select * from ogevia_api.reschedule_shift($1,$2,$3::date,'06:00'::time,'17:00'::time,'Synthetic longer',$4)", [w.orgA, open.shift_id, day(12), randomUUID()]))).toBe("refused:OGR30");
    await q(w.ownerA, "select ogevia_api.set_work_hour_policy($1,'warn',480,2400,'Synthetic: warning only now')", [w.orgA]);
    expect(await outcome(mk(fx, day(13), "06:00", "17:00", recA1))).toBe("allowed");
    await q(w.ownerA, "select ogevia_api.set_work_hour_policy($1,'off',480,2400,'Synthetic: policy off for later tests')", [w.orgA]);
  });
  it("concurrent care when the service does not allow it: never overridable, and an earlier decision releases nothing", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await mk(fx, day(15), "09:00", "11:00", recA1);
    expect(await outcome(mk(fx, day(15), "10:00", "12:00", recA2))).toBe("refused:OGC09");
    expect(await outcome(decide("concurrent_care", "service_not_enabled", "client_service", fx.client))).toBe("refused:OGR30");
    await earlier("concurrent_care", "service_not_enabled", "client_service", fx.client);
    expect(await outcome(mk(fx, day(15), "10:00", "12:00", recA2))).toBe("refused:OGC09");
  });
  it("legal items are never lifted: a caregiver who is not Ready or Active cannot be scheduled even with decisions in place", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await earlier("schedule", "caregiver_overlap", "caregiver", recA2);
    await db.admin.query("update ogevia.caregiver_records set status = 'inactive' where id = $1", [recA2]);
    try { expect(await outcome(mk(fx, day(20), "09:00", "10:00", recA2))).toBe("refused:OGV22"); }
    finally { await db.admin.query("update ogevia.caregiver_records set status = 'active' where id = $1", [recA2]); }
  });
});
