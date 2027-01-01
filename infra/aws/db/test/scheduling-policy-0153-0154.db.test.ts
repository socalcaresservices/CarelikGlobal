// 0153 (Service checks need reviewed approvals) and 0154 (concurrent care per service) with their rollbacks. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, asActor, createTestDb, expectPgError, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const ROLL = (n: string) => new URL(`../pending/rollback/${n}.down.sql`, import.meta.url);
let db: TestDb; let w: World; let today: string; let recA1: string; let recA2: string;
const q = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const day = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const mk = (fx: { client: string; service: string }, date: string, s: string, e: string, cg: string | null) =>
  q(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,$5::time,$6::time,$7,$8)", [w.orgA, fx.client, fx.service, date, s, e, cg, randomUUID()]).then((r) => r[0]);
// 0161: after the setting is On, an overlap also needs a management approval (standing, 90 days, up to 4 hours). Synthetic.
const approveOverlap = async (fx: { client: string; service: string }) => {
  const rid = (await q(w.managerA, "select * from ogevia_api.list_concurrent_care_reasons($1)", [w.orgA])).find((r) => r.label === "Caregiver shift handover").id;
  await q(w.managerA, "select ogevia_api.create_concurrent_care_approval($1,$2,$3,'standing',$4,null,$5::date,$6::date,240,'pending_review',null,'Synthetic approval')", [w.orgA, fx.client, fx.service, rid, day(0), day(90)]);
};
const outcome = (p: Promise<unknown>) => p.then(() => "allowed", (e: any) => `refused:${e.code ?? e.message}`);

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

describe("0154 concurrent care is a per-service setting", () => {
  it("default OFF: a second shift for the same client and service at an overlapping time is refused, whoever the caregiver; adjacent and other-service shifts are fine", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await db.admin.query("insert into ogevia.caregiver_assignments (organization_id, caregiver_user_id, client_id, service_id, effective_start) values ($1,$2,$3,$4,$5::date)", [w.orgA, w.caregiverA2.userId, fx.client, fx.service, today]);
    await mk(fx, day(30), "09:00", "11:00", recA1);
    expect(await outcome(mk(fx, day(30), "10:00", "12:00", recA2))).toBe("refused:OGC09");
    expect(await outcome(mk(fx, day(30), "10:00", "12:00", null))).toBe("refused:OGC09");
    expect(await outcome(mk(fx, day(30), "11:00", "12:00", recA2))).toBe("allowed");   // back to back
  });
  it("ON for the service (administrator only, with a reason, audited): separately assigned overlapping care is allowed, each shift reserves its own minutes, and identical pairs are still refused", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await db.admin.query("insert into ogevia.caregiver_assignments (organization_id, caregiver_user_id, client_id, service_id, effective_start) values ($1,$2,$3,$4,$5::date)", [w.orgA, w.caregiverA2.userId, fx.client, fx.service, today]);
    await expectPgError(q(w.managerA, "select ogevia_api.set_service_concurrent_care($1,$2,true,'Synthetic: two-person')", [w.orgA, fx.service]), "OGA03");
    await expectPgError(q(w.ownerA, "select ogevia_api.set_service_concurrent_care($1,$2,true,' ')", [w.orgA, fx.service]), "OGV22");
    await expectPgError(q(w.managerB, "select ogevia_api.set_service_concurrent_care($1,$2,true,'Synthetic: cross agency')", [w.orgA, fx.service]), "OGN04");
    await q(w.ownerA, "select ogevia_api.set_service_concurrent_care($1,$2,true,'Synthetic: two-person service')", [w.orgA, fx.service]);
    await approveOverlap(fx);
    expect((await q(w.managerA, "select * from ogevia_api.list_service_concurrent_care($1)", [w.orgA])).find((r) => r.service_id === fx.service).allows_concurrent_care).toBe(true);
    expect((await db.admin.query("select count(*)::int n from ogevia.audit_events where entity_id = $1 and action = 'service.concurrent_care_changed'", [fx.service])).rows[0].n).toBe(1);
    const a = await mk(fx, day(31), "09:00", "11:00", recA1);
    const b = await mk(fx, day(31), "09:00", "11:00", recA2);
    expect(a.shift_id).not.toBe(b.shift_id);
    expect(await outcome(mk(fx, day(31), "09:00", "11:00", recA2))).toBe("refused:OGC09");   // identical to the second one
    const reserved = (await db.admin.query("select coalesce(sum(reserved_minutes),0)::int n from ogevia.authorization_reservations where shift_id = any($1)", [[a.shift_id, b.shift_id]])).rows[0].n;
    expect(reserved).toBe(240);   // both shifts consume the authorisation: no unauthorised double billing
    await q(w.ownerA, "select ogevia_api.set_service_concurrent_care($1,$2,true,'Synthetic: repeat')", [w.orgA, fx.service]);
    await approveOverlap(fx);   // no-op, no second audit row
    expect((await db.admin.query("select count(*)::int n from ogevia.audit_events where entity_id = $1 and action = 'service.concurrent_care_changed'", [fx.service])).rows[0].n).toBe(1);
  });
  it("the authorisation limit is the second rule: concurrent shifts cannot exceed the authorised minutes", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 300, w.orgA, { before: 40, after: 60 });
    await db.admin.query("insert into ogevia.caregiver_assignments (organization_id, caregiver_user_id, client_id, service_id, effective_start) values ($1,$2,$3,$4,$5::date)", [w.orgA, w.caregiverA2.userId, fx.client, fx.service, today]);
    await q(w.ownerA, "select ogevia_api.set_service_concurrent_care($1,$2,true,'Synthetic: two-person service')", [w.orgA, fx.service]);
    await approveOverlap(fx);
    await mk(fx, day(32), "09:00", "11:00", recA1);                       // 120 of 300
    expect(await outcome(mk(fx, day(32), "09:00", "13:00", recA2))).toMatch(/^refused/);   // 120 + 240 = 360 > 300
  });
  it("assigning a caregiver to an open shift cannot create an identical pair", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await q(w.ownerA, "select ogevia_api.set_service_concurrent_care($1,$2,true,'Synthetic: two-person service')", [w.orgA, fx.service]);
    await approveOverlap(fx);
    await mk(fx, day(33), "09:00", "11:00", recA1);
    const open = await mk(fx, day(33), "09:00", "11:00", null);
    expect(await outcome(q(w.managerA, "select * from ogevia_api.assign_shift_caregiver($1,$2,$3,null)", [w.orgA, open.shift_id, recA1]))).toMatch(/^refused/);
  });
});

describe("0154 does not disrupt existing schedules", () => {
  it("replacing the caregiver on one of two overlapping shifts is not re-judged; and a migration run grandfathers a service that already overlaps", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await q(w.ownerA, "select ogevia_api.set_service_concurrent_care($1,$2,true,'Synthetic: two-person service')", [w.orgA, fx.service]);
    await approveOverlap(fx);
    const a = await mk(fx, day(45), "09:00", "11:00", recA1);
    const b = await mk(fx, day(45), "09:00", "11:00", recA2);
    await q(w.ownerA, "select ogevia_api.set_service_concurrent_care($1,$2,false,'Synthetic: turn off')", [w.orgA, fx.service]);
    // the pair stays; changing only the caregiver of b (a replacement) is allowed even though the service now says Off
    await db.admin.query("update ogevia.shifts set caregiver_record_id = null where id = $1", [b.shift_id]);
    await db.admin.query("update ogevia.shifts set caregiver_record_id = $2 where id = $1", [b.shift_id, recA2]);
    expect(a.shift_id).not.toBe(b.shift_id);
    // re-running the grandfathering block on a service with Off but an existing overlap turns it On with an audit row
    const mig = readFileSync(new URL("0154_concurrent_care_rule.sql", PENDING), "utf8");
    const block = mig.slice(mig.indexOf("do $$"), mig.indexOf("$$;", mig.indexOf("do $$")) + 3);
    await db.admin.query(block);
    expect((await db.admin.query("select allows_concurrent_care a from ogevia.services where id = $1", [fx.service])).rows[0].a).toBe(true);
    expect((await db.admin.query("select count(*)::int n from ogevia.audit_events where entity_id = $1 and action = 'service.concurrent_care_changed' and reason like 'Migration 0154%'", [fx.service])).rows[0].n).toBe(1);
    // an overlap that has already ended does not turn a service On (the setting is per service for the whole agency): a service of its own, shifts written directly
    const pc = await db.admin.connect();
    try {
      await pc.query("set session_replication_role = replica");
      const svc = (await pc.query("insert into ogevia.services (organization_id, code, name) values ($1, 'OLD', 'Synthetic Old Overlap') returning id", [w.orgA])).rows[0].id;
      const cl = (await pc.query("insert into ogevia.clients (organization_id, client_code) values ($1, $2) returning id", [w.orgA, "CL-OLDOVERLAP"])).rows[0].id;
      for (const [s0, e0] of [["-40 days 09:00", "-40 days 12:00"], ["-40 days 09:00", "-40 days 11:00"]]) await pc.query("insert into ogevia.shifts (organization_id, client_id, service_id, starts_at, ends_at, status) values ($1, $2, $3, now() + $4::interval, now() + $5::interval, 'scheduled')", [w.orgA, cl, svc, s0, e0]);
      await pc.query("reset session_replication_role");
      await db.admin.query(block);
      expect((await db.admin.query("select allows_concurrent_care a from ogevia.services where id = $1", [svc])).rows[0].a).toBe(false);
      await pc.query("set session_replication_role = replica");
      await pc.query("insert into ogevia.shifts (organization_id, client_id, service_id, starts_at, ends_at, status) values ($1, $2, $3, now() + interval '30 days 09:00', now() + interval '30 days 12:00', 'scheduled'), ($1, $2, $3, now() + interval '30 days 09:00', now() + interval '30 days 11:00', 'scheduled')", [w.orgA, cl, svc]);
      await pc.query("reset session_replication_role");
      await db.admin.query(block);   // the same service with a FUTURE overlap is grandfathered On
      expect((await db.admin.query("select allows_concurrent_care a from ogevia.services where id = $1", [svc])).rows[0].a).toBe(true);
    } finally { pc.release(); }
    // a service in another agency with no overlapping shifts is left alone
    const svcB = (await db.admin.query("select id, allows_concurrent_care a from ogevia.services where organization_id = $1 limit 1", [w.orgB])).rows[0];
    await db.admin.query(block);
    expect((await db.admin.query("select allows_concurrent_care a from ogevia.services where id = $1", [svcB.id])).rows[0].a).toBe(svcB.a);
  });
});

describe("0153 Service checks need reviewed approvals", () => {
  it("is refused while a caregiver/service pair in use has no approval, names the count, and works once every pair is approved; Off is never blocked", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await mk(fx, day(34), "09:00", "10:00", recA1);                      // a pair now in use (created before enforcement is active, as for an existing agency)
    // 0170 cannot create work without an approval, so the unapproved pair in use is one whose approval was revoked after the work was scheduled.
    for (const x of await q(w.ownerA, "select * from ogevia_api.list_caregiver_service_approvals($1,$2)", [w.orgA, recA1])) await q(w.ownerA, "select ogevia_api.revoke_caregiver_service($1,$2,'Synthetic: revoked',$3::date,null)", [w.orgA, x.approval_id ?? x.id, today]);
    await db.admin.query("insert into ogevia.organization_readiness_settings (organization_id, enforcement_active_from) values ($1, now() - interval '1 day') on conflict (organization_id) do update set enforcement_active_from = excluded.enforcement_active_from", [w.orgA]);
    const pairs = await q(w.ownerA, "select * from ogevia_api.list_service_review_pairs($1)", [w.orgA]);
    expect(pairs.length).toBeGreaterThan(0);
    const refused = await q(w.ownerA, "select ogevia_api.set_service_checks($1,true,'Synthetic: switch on')", [w.orgA]).then(() => null, (e: any) => e);
    expect(refused?.code).toBe("OGC09");
    expect(refused.message).toMatch(/have no current approval/);
    // approve exactly what is listed, then it works
    const list = pairs.map((p) => ({ caregiverRecordId: p.caregiver_record_id, serviceId: p.service_id }));
    await q(w.ownerA, "select ogevia_api.bulk_approve_reviewed_services($1,$2::jsonb,$3,$4::date,'Synthetic: reviewed records')", [w.orgA, JSON.stringify(list), list.length, today]);
    expect((await q(w.ownerA, "select * from ogevia_api.list_service_review_pairs($1)", [w.orgA])).length).toBe(0);
    await q(w.ownerA, "select ogevia_api.set_service_checks($1,true,'Synthetic: switch on')", [w.orgA]);
    await q(w.ownerA, "select ogevia_api.set_service_checks($1,false,'Synthetic: switch off')", [w.orgA]);
  });
});

describe("rollbacks, newest first", () => {
  it("0154 then 0153 roll back; the 0152 duplicate guard survives 0154's rollback", async () => {
    await runSql(readFileSync(ROLL("0154_concurrent_care_rule"), "utf8"));
    expect((await db.admin.query("select count(*)::int n from information_schema.columns where table_name = 'services' and column_name = 'allows_concurrent_care'")).rows[0].n).toBe(0);
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await mk(fx, day(40), "09:00", "11:00", null);
    expect(await outcome(mk(fx, day(40), "09:00", "11:00", null))).toMatch(/^refused/);
    expect(await outcome(mk(fx, day(40), "10:00", "12:00", null))).toBe("allowed");   // overlap rule gone with 0154
    await runSql(readFileSync(ROLL("0153_service_checks_need_reviewed_approvals"), "utf8"));
    await q(w.ownerA, "select ogevia_api.set_service_checks($1,true,'Synthetic: restored 0042 behaviour')", [w.orgA]);   // enabling no longer needs reviewed approvals
  });
});
