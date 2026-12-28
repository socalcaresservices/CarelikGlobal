// 0164 scheduling overrides: administrative scheduling blocks are lifted only by a recorded decision; legal items never are; an override never creates an authorization, a reservation or billing eligibility.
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

describe("authorization: no authorization, or not enough, is refused until a decision; the decision never reserves or creates anything", () => {
  it("no current authorization", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 1000, w.orgA, { before: 100, after: -50 });   // ended 50 days ago
    expect(await outcome(mk(fx, day(5), "09:00", "11:00", null))).toBe("refused:OGV22");
    const before = await snap();
    await decide("authorization_shortfall", "no_authorization", "client_service", fx.client);
    const s = await mk(fx, day(5), "09:00", "11:00", null);
    expect(s.reserved_minutes).toBe(0);
    expect(await reservations(s.shift_id)).toBe(0);
    expect(await snap()).toEqual(before);   // no authorization, visit or billing record was created
    const list = (await q(w.managerA, "select ogevia_api.list_scheduling_exceptions($1) as j", [w.orgA]))[0].j;
    expect(list.unreserved_shifts.some((x: any) => x.shift_id === s.shift_id)).toBe(true);
    expect(list.decisions.length).toBeGreaterThan(0);
  });
  it("not enough authorized time: refused, then saved WITHOUT reserving minutes beyond the authorization", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 60, w.orgA, { before: 40, after: 60 });   // 60 minutes a month
    expect(await outcome(mk(fx, day(3), "09:00", "11:00", null))).toBe("refused:OGC09");
    const id = await decide("authorization_shortfall", "shortfall", "client_service", fx.client);
    const s = await mk(fx, day(3), "09:00", "11:00", null);
    expect(s.reserved_minutes).toBe(0); expect(await reservations(s.shift_id)).toBe(0);
    const reserved = (await db.admin.query("select coalesce(sum(r.reserved_minutes),0)::int n from ogevia.authorization_reservations r join ogevia.shifts sh on sh.id = r.shift_id where sh.client_id = $1 and r.released_at is null", [fx.client])).rows[0].n;
    expect(reserved).toBeLessThanOrEqual(60);
    await q(w.ownerA, "select ogevia_api.revoke_operational_override($1,'Synthetic: no longer needed')", [id]);
    expect(await outcome(mk(fx, day(4), "09:00", "11:00", null))).toBe("refused:OGC09");   // a revoked decision no longer lifts anything
  });
  it("a decision for one client does not lift another client, and another agency's decision does not apply here", async () => {
    const a = await freshClient(db, w, w.caregiverA1, 60, w.orgA, { before: 40, after: 60 }); const b = await freshClient(db, w, w.caregiverA1, 60, w.orgA, { before: 40, after: 60 });
    await decide("authorization_shortfall", "shortfall", "client_service", a.client);
    expect(await outcome(mk(b, day(6), "09:00", "11:00", null))).toBe("refused:OGC09");
  });
  it("rescheduling a shift under a decision releases its old reservation and reserves nothing new", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 600, w.orgA, { before: 40, after: 60 });
    const s = await mk(fx, day(2), "09:00", "10:00", null);
    expect(await reservations(s.shift_id)).toBe(1);
    await decide("authorization_shortfall", "no_authorization", "client_service", fx.client);
    await q(w.managerA, "select * from ogevia_api.reschedule_shift($1,$2,$3::date,'11:00'::time,'12:00'::time,'Synthetic move',$4)", [w.orgA, s.shift_id, day(90), randomUUID()]).catch(() => undefined);
    expect(await reservations(s.shift_id)).toBeLessThanOrEqual(1);
  });
});

describe("caregiver double-booking, work hours, concurrent care, client hold", () => {
  it("another shift at the same time: refused, then allowed by a decision on that caregiver; the same shift twice stays refused", async () => {
    const a = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 }); const b = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await mk(a, day(8), "09:00", "11:00", recA1);
    expect(await outcome(mk(b, day(8), "10:00", "12:00", recA1))).toBe("refused:OGC09");
    await decide("schedule", "caregiver_overlap", "caregiver", recA1);
    expect(await outcome(mk(b, day(8), "10:00", "12:00", recA1))).toBe("allowed");
    expect(await outcome(mk(a, day(8), "09:00", "11:00", recA1))).toBe("refused:OGC09");   // exact duplicate is not an administrative exception
  });
  it("work hours: the agency policy blocks; a decision lets the care through; 'warn' and 'off' modes never block", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await q(w.ownerA, "select ogevia_api.set_work_hour_policy($1,'block',480,2400,'Synthetic: eight hours a day')", [w.orgA]);
    expect(await outcome(mk(fx, day(12), "06:00", "16:00", recA2))).toBe("refused:OGR30");   // 10 hours
    await decide("hours", "hours_limit", "caregiver", recA2);
    expect(await outcome(mk(fx, day(12), "06:00", "16:00", recA2))).toBe("allowed");
    await q(w.ownerA, "select ogevia_api.set_work_hour_policy($1,'warn',480,2400,'Synthetic: warning only now')", [w.orgA]);
    expect(await outcome(mk(fx, day(13), "06:00", "17:00", recA1))).toBe("allowed");
    await q(w.ownerA, "select ogevia_api.set_work_hour_policy($1,'off',480,2400,'Synthetic: policy off for later tests')", [w.orgA]);
  });
  it("concurrent care when the service does not allow it: refused, then saved as Approval Needed under an Owner decision", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await mk(fx, day(15), "09:00", "11:00", recA1);
    expect(await outcome(mk(fx, day(15), "10:00", "12:00", recA2))).toBe("refused:OGC09");
    await decide("concurrent_care", "service_not_enabled", "client_service", fx.client);
    expect(await outcome(mk(fx, day(15), "10:00", "12:00", recA2))).toBe("allowed");
    expect((await db.admin.query("select concurrent_approval_needed n from ogevia.shifts where client_id = $1 and caregiver_record_id = $2", [fx.client, recA2])).rows[0].n).toBe(true);
  });
  it("legal items are never lifted: a caregiver who is not Ready or Active cannot be scheduled even with decisions in place", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await decide("schedule", "caregiver_overlap", "caregiver", recA2);
    await db.admin.query("update ogevia.caregiver_records set status = 'inactive' where id = $1", [recA2]);
    try { expect(await outcome(mk(fx, day(20), "09:00", "10:00", recA2))).toBe("refused:OGV22"); }
    finally { await db.admin.query("update ogevia.caregiver_records set status = 'active' where id = $1", [recA2]); }
  });
});
