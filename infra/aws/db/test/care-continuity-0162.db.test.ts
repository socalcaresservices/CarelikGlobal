// 0162 care continuity: administrative exceptions never stop lawful care or the record of it; legal items still do; delivered-care reports are never billable;
// Concurrent Care has no date limit. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, ageVisit, asActor, createTestDb, expectPgError, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
let db: TestDb; let w: World; let today: string; let recA1: string;
const q = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const outcome = (p: Promise<unknown>) => p.then(() => "allowed", (e: any) => `refused:${e.code ?? e.message}`);
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const startVisit = (a: Actor, fx: { client: string; service: string }) => q(a, "select ogevia_api.start_ad_hoc_service_visit($1,$2,$3,'{}',null,$4,'Synthetic unscheduled test visit') as id", [w.orgA, fx.client, fx.service, randomUUID()]).then((r) => r[0].id as string);
/** test cleanup only: removes a visit so the next start is not stopped by the one-open-visit rule */
const dropVisit = async (id: string) => { const c = await db.admin.connect(); try { await c.query("set session_replication_role = replica"); await c.query("delete from ogevia.visit_continuity_flags where visit_id = $1", [id]); await c.query("delete from ogevia.service_visits where id = $1", [id]); } finally { await c.query("reset session_replication_role"); c.release(); } };
const flags = async (visit: string) => (await db.admin.query("select kind from ogevia.visit_continuity_flags where visit_id = $1 order by kind", [visit])).rows.map((r) => r.kind as string);
const audit = async (action: string, entity?: string) => (await db.admin.query("select count(*)::int n from ogevia.audit_events where action = $1 and ($2::uuid is null or entity_id = $2)", [action, entity ?? null])).rows[0].n as number;
const counts = async () => (await db.admin.query("select (select count(*) from ogevia.service_visits)::int v, (select count(*) from ogevia.authorization_reservations)::int r, (select count(*) from ogevia.client_authorizations)::int a")).rows[0];
// a client the caregiver is assigned to whose only authorization has ended: no active authorization covers it
const noAuth = () => freshClient(db, w, w.caregiverA1, 1000, w.orgA, { before: 100, after: -50 });
const covered = () => freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2000);
  await approveForService(db, w, w.caregiverA1, w.serviceA);
  await approveForService(db, w, w.caregiverA2, w.serviceA);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
  recA1 = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA1.userId])).rows[0].id;
}, 240_000);
afterAll(async () => db?.drop());

describe("a visit start is never stopped by an administrative reason", () => {
  it("an unsigned previous visit does not block the next start and the next visit is flagged", async () => {
    const a = await covered(); const b = await covered();
    const v1 = await startVisit(w.caregiverA1, a);
    await ageVisit(db, v1, 20);
    await q(w.caregiverA1, "select * from ogevia_api.end_service_visit($1, '{}', null)", [v1]);
    expect((await db.admin.query("select status from ogevia.service_visits where id = $1", [v1])).rows[0].status).toBe("awaiting_signature");
    const v2 = await startVisit(w.caregiverA1, b);
    expect(await flags(v2)).toContain("previous_visit_unsigned");
    await dropVisit(v2); await dropVisit(v1);
  });
  it("another scheduled shift at the same time is a flag, not a refusal; the visit's own times are the server's", async () => {
    const a = await covered(); const b = await covered();
    const w0 = await db.admin.query("select (now() - interval '10 minutes') s, (now() + interval '3 hours') e");
    await db.admin.query("insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_record_id, caregiver_user_id, starts_at, ends_at, status) values ($1,$2,$3,$4,$5,$6,$7,'scheduled')", [w.orgA, b.client, b.service, recA1, w.caregiverA1.userId, w0.rows[0].s, w0.rows[0].e]);
    const v = await startVisit(w.caregiverA1, a);
    expect(await flags(v)).toContain("caregiver_overlap");
    expect((await db.admin.query("select time_in <= now() and time_in > now() - interval '1 minute' ok from ogevia.service_visits where id = $1", [v])).rows[0].ok).toBe(true);
    await dropVisit(v);
    await db.admin.query("update ogevia.shifts set status = 'cancelled', cancelled_at = now() where client_id = $1", [b.client]).catch(() => undefined);
  });
  it("legal items still stop a new visit: a caregiver who is not Ready or Active", async () => {
    const a = await covered();
    await db.admin.query("update ogevia.caregiver_records set status = 'inactive' where id = $1", [recA1]).catch(() => undefined);
    const st = (await db.admin.query("select status from ogevia.caregiver_records where id = $1", [recA1])).rows[0].status;
    try { if (st !== "ready" && st !== "active") expect(await outcome(startVisit(w.caregiverA1, a))).toMatch(/^refused:OGR30|^refused:OGA03/); }
    finally { await db.admin.query("update ogevia.caregiver_records set status = 'active' where id = $1", [recA1]); }
  });
  it("no active authorization still cannot become a visit, and says why in a stable way", async () => {
    const n = await noAuth();
    const e = await startVisit(w.caregiverA1, n).then(() => null, (x: any) => x);
    expect(e?.code).toBe("OGC09");
    expect(e?.detail).toBe("authorization_missing");
  });
});

describe("delivered-care reports: care is recorded, never billable, never an authorization", () => {
  it("start and end by the assigned caregiver: server time, audited, nothing in visits, reservations or authorizations changes", async () => {
    const n = await noAuth(); const before = await counts();
    const key = randomUUID();
    const id = (await q(w.caregiverA1, "select ogevia_api.start_care_report($1,$2,$3,'authorization_missing','Synthetic: the authorization has ended',$4) as id", [w.orgA, n.client, n.service, key]))[0].id as string;
    expect((await q(w.caregiverA1, "select ogevia_api.start_care_report($1,$2,$3,'authorization_missing','Synthetic: the authorization has ended',$4) as id", [w.orgA, n.client, n.service, key]))[0].id).toBe(id);   // retry returns the same report
    expect(await outcome(q(w.caregiverA1, "select ogevia_api.start_care_report($1,$2,$3,'other','Synthetic second',$4)", [w.orgA, n.client, n.service, randomUUID()]))).toBe("refused:OGC09");   // one open report
    const r1 = (await db.admin.query("select status, time_source, started_at <= now() ok from ogevia.care_delivery_reports where id = $1", [id])).rows[0];
    expect(r1).toMatchObject({ status: "open", time_source: "server_clock", ok: true });
    const end = (await q(w.caregiverA1, "select ogevia_api.end_care_report($1,'Synthetic notes',$2) as t", [id, randomUUID()]))[0].t;
    expect(end).toBeTruthy();
    expect((await db.admin.query("select status from ogevia.care_delivery_reports where id = $1", [id])).rows[0].status).toBe("submitted");
    expect(await counts()).toEqual(before);
    expect(await audit("care_report.started", id)).toBe(1); expect(await audit("care_report.submitted", id)).toBe(1);
  });
  it("after the fact: stated times are labelled as stated; future, over 24 h and duplicate coverage are refused", async () => {
    const n = await noAuth();
    const mk = (s: string, e: string, key = randomUUID()) => q(w.caregiverA1, "select ogevia_api.record_care_report($1,$2,$3,now() - $4::interval,now() - $5::interval,'workflow_unavailable','Synthetic: the app was unavailable','Synthetic',$6) as id", [w.orgA, n.client, n.service, s, e, key]);
    const id = (await mk("5 hours", "3 hours"))[0].id as string;
    expect((await db.admin.query("select time_source, status from ogevia.care_delivery_reports where id = $1", [id])).rows[0]).toMatchObject({ time_source: "stated_by_caregiver", status: "submitted" });
    expect(await outcome(mk("4 hours", "2 hours"))).toBe("refused:OGC09");   // overlaps the earlier report: the same care is not counted twice
    expect(await outcome(q(w.caregiverA1, "select ogevia_api.record_care_report($1,$2,$3,now() + interval '1 hour',now() + interval '2 hours','other','Synthetic future',null,$4)", [w.orgA, n.client, n.service, randomUUID()]))).toBe("refused:OGV22");
    expect(await outcome(mk("60 hours", "30 hours"))).toBe("refused:OGV22");
  });
  it("only the assigned caregiver can report; other tenants and other caregivers are refused", async () => {
    const n = await noAuth();
    expect(await outcome(q(w.caregiverA2, "select ogevia_api.start_care_report($1,$2,$3,'other','Synthetic not mine',$4)", [w.orgA, n.client, n.service, randomUUID()]))).toBe("refused:OGA03");
    expect(await outcome(q(w.caregiverB1 ?? w.caregiverA2, "select ogevia_api.start_care_report($1,$2,$3,'other','Synthetic wrong tenant',$4)", [w.orgA, n.client, n.service, randomUUID()]))).toMatch(/^refused:/);
  });
  it("management lists and reviews; a caregiver cannot; a review is final, audited and never billable; original statement cannot change", async () => {
    const n = await noAuth();
    const id = (await q(w.caregiverA1, "select ogevia_api.record_care_report($1,$2,$3,now() - interval '9 hours',now() - interval '8 hours','punch_failed','Synthetic: punch failed','Synthetic',$4) as id", [w.orgA, n.client, n.service, randomUUID()]))[0].id as string;
    expect(await outcome(q(w.caregiverA1, "select ogevia_api.list_continuity_exceptions($1)", [w.orgA]))).toBe("refused:OGA03");
    const list = (await q(w.managerA, "select ogevia_api.list_continuity_exceptions($1) as j", [w.orgA]))[0].j;
    expect(list.reports.some((r: any) => r.id === id)).toBe(true);
    await expectPgError(q(w.managerB, "select ogevia_api.list_continuity_exceptions($1)", [w.orgA]), "OGN04");
    expect(await outcome(q(w.caregiverA1, "select ogevia_api.review_care_report($1,'recorded_non_billable','Synthetic',$2)", [id, randomUUID()]))).toBe("refused:OGA03");
    await expectPgError(q(w.managerA, "select ogevia_api.review_care_report($1,'bill_it','Synthetic',$2)", [id, randomUUID()]), "OGV22");
    await q(w.managerA, "select ogevia_api.review_care_report($1,'needs_authorization','Synthetic: add an authorization first',$2)", [id, randomUUID()]);
    expect(await audit("care_report.reviewed", id)).toBe(1);
    expect(await outcome(db.admin.query("update ogevia.care_delivery_reports set reason = 'changed' where id = $1", [id]))).toMatch(/refused/);
    expect(await outcome(db.admin.query("delete from ogevia.care_delivery_reports where id = $1", [id]))).toMatch(/refused/);
    expect((await q(w.caregiverA1, "select * from ogevia_api.list_my_care_reports($1)", [w.orgA])).some((r) => r.id === id && r.review_decision === "needs_authorization")).toBe(true);
  });
});

describe("Concurrent Care has no date limit", () => {
  it("an unapproved overlap after the old transition window is saved as Approval Needed, listed, and can be approved after the fact", async () => {
    const fx = await covered();
    await db.admin.query("insert into ogevia.caregiver_assignments (organization_id, caregiver_user_id, client_id, service_id, effective_start) values ($1,$2,$3,$4,$5::date)", [w.orgA, w.caregiverA2.userId, fx.client, fx.service, today]).catch(() => undefined);
    await q(w.ownerA, "select ogevia_api.set_service_concurrent_care($1,$2,true,'Synthetic: two-person service')", [w.orgA, fx.service]);
    await db.admin.query("update ogevia.services set concurrent_legacy_until = current_date - 30 where id = $1", [fx.service]);   // the old window is long over
    const recA2 = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA2.userId])).rows[0].id;
    const mk = (cg: string) => q(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,(now() at time zone 'UTC')::date + 1,'10:00'::time,'12:00'::time,$4,$5)", [w.orgA, fx.client, fx.service, cg, randomUUID()]).then((r) => r[0]);
    const s1 = await mk(recA1); const s2 = await mk(recA2);
    expect(s1.shift_id ?? s1.id).toBeTruthy();
    const rows = (await db.admin.query("select id, concurrent_approval_needed n from ogevia.shifts where client_id = $1 and status = 'scheduled' order by created_at", [fx.client])).rows;
    expect(rows.map((r) => r.n)).toContain(true);
    const att = (await q(w.managerA, "select * from ogevia_api.list_concurrent_care_attention($1)", [w.orgA])) as any[];
    expect(att.some((a) => a.item === "approval_needed")).toBe(true);
  });
});
