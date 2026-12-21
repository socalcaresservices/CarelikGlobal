// 0147 (PENDING): monthly utilisation projection and checkpoints. SYNTHETIC data only. Applies every pending migration, then checks the projection, pace and checkpoint rules,
// that EOR/flexible caregivers are projected from month-to-date pace (no schedule expected), that the minute figures are the canonical 0079 summary, tenant isolation and rollback.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0147_utilisation_projection.down.sql", import.meta.url);
let db: TestDb; let w: World; let today: string; let tz: string;
const run = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const fixtures = async (sql: string, params: unknown[] = []) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local session_replication_role = replica"); const r = await c.query(sql, params); await c.query("commit"); return r; } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
/** The agency-local date `back` days before today, as YYYY-MM-DD. */
const day = (back: number) => (async () => (await db.admin.query("select ($1::date - $2::int)::text as d", [today, back])).rows[0].d as string)();
const ts = (d: string, hhmm: string) => `(('${d}'::date + '${hhmm}'::time) at time zone '${tz}')`;

type Ctx = { client: string; service: string; auth: string; cg: Actor };
async function ctx(cg: Actor): Promise<Ctx> { const f = await freshClient(db, w, cg, 6000, w.orgA, { before: 30, after: 100 }); return { client: f.client, service: f.service, auth: f.auth, cg }; }
async function shift(c: Ctx, d: string, s: string, e: string, status = "scheduled"): Promise<string> {
  return (await fixtures(`insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_user_id, starts_at, ends_at, status) values ($1,$2,$3,$4,${ts(d, s)},${ts(d, e)},$5) returning id`, [w.orgA, c.client, c.service, c.cg.userId, status])).rows[0].id;
}
async function visit(c: Ctx, d: string, s: string, e: string | null, o: { shiftId?: string | null; status?: string; client?: string } = {}): Promise<string> {
  const status = o.status ?? "signed"; const ended = e !== null; const locked = ["signed", "administrator_review"].includes(status);
  return (await fixtures(
    `insert into ogevia.service_visits (organization_id, client_id, client_code_snapshot, caregiver_user_id, caregiver_name_snapshot, scheduled_shift_id, service_authorization_id, service_id, service_date,
        time_in, time_out, worked_minutes, verified_minutes, billable_minutes, status, authorization_status, signed_at, locked_at, visit_number_snapshot, created_by)
     values ($1,$2,'SYN-C','${c.cg.userId}','Synthetic',$3,$4,$5,$6::date,${ts(d, s)},${ended ? ts(d, e!) : "null"},
        ${ended ? `floor(extract(epoch from ${ts(d, e!)} - ${ts(d, s)})/60)::int` : "null"},
        ${locked ? `floor(extract(epoch from ${ts(d, e ?? s)} - ${ts(d, s)})/60)::int` : "null"}, ${locked ? `floor(extract(epoch from ${ts(d, e ?? s)} - ${ts(d, s)})/60)::int` : "null"},
        $7::ogevia.service_visit_status, ${locked ? "'within_authorization'" : "null"}, ${locked ? "now()" : "null"}, ${locked ? "now()" : "null"}, $8, '${c.cg.userId}') returning id`,
    [w.orgA, o.client ?? c.client, o.shiftId ?? null, c.auth, c.service, d, status, `V-${randomUUID().slice(0, 8)}`])).rows[0].id;
}

let m0: string; let m1: string; let prev0: string;
const at = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const dayOf = async (base: string, plus: number) => (await at("select ($1::date + $2::int)::text d", [base, plus]))[0].d as string;
const util = (c: Ctx | { client: string; service: string }, month = m0, asOf: string | null = null, a: Actor = w.managerA, org = w.orgA) =>
  call(a, "select * from ogevia_api.get_monthly_utilisation($1,$2,$3,$4,$5)", [org, month, asOf, c.client, c.service]).then((r: any[]) => r[0]);
const plan = (c: { client: string; service: string }, minutes: number | null, pattern = "even", a: Actor = w.managerA) => call(a, "select ogevia_api.save_utilisation_plan($1,$2,$3,$4,$5)", [w.orgA, c.client, c.service, minutes, pattern]);
const settings = (days: number[], risk: number, behind: number, a: Actor = w.ownerA) => call(a, "select ogevia_api.save_utilisation_settings($1,$2::int[],$3,$4)", [w.orgA, days, risk, behind]);

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1470);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await run(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
  tz = (await db.admin.query("select coalesce((select timezone from ogevia.organizations where id = $1), 'America/Los_Angeles') as tz", [w.orgA])).rows[0].tz;
  m0 = (await at("select date_trunc('month', $1::date)::date::text d", [today]))[0].d;
  m1 = (await at("select (date_trunc('month', $1::date) + interval '1 month')::date::text d", [today]))[0].d;
  prev0 = (await at("select (date_trunc('month', $1::date) - interval '1 month')::date::text d", [today]))[0].d;
}, 300_000);
afterAll(async () => db?.drop());
async function mk(cg: Actor, minutes: number): Promise<Ctx> { const f = await freshClient(db, w, cg, minutes, w.orgA, { before: 90, after: 100 }); return { client: f.client, service: f.service, auth: f.auth, cg }; }

describe("0147 projection", () => {
  it("fixed-schedule caregiver: used = confirmed work; projection = used + scheduled ahead (none here); unused is reported, nothing carries over; the figures are the canonical monthly summary", async () => {
    await settings([10, 15, 20, 25], 85, 15);
    const c = await mk(w.caregiverA1, 6000); const asOf = await dayOf(m0, 14); await plan(c, 6000);
    await visit(c, await dayOf(m0, 1), "09:00", "19:00"); await visit(c, await dayOf(m0, 2), "09:00", "19:00");
    const r = await util(c, m0, asOf);
    const dim = r.days_in_month;
    expect(r).toMatchObject({ service_model: "direct_fixed", days_elapsed: 15, month_closed: false, authorized_minutes: 6000, worked_minutes: 1200, scheduled_ahead_minutes: 0,
      projected_minutes: 1200, projection_basis: "schedule", projected_unused_minutes: 4800, projected_utilisation_percent: 20,
      last_checkpoint_day: 15, next_checkpoint_day: 20, checkpoint_reached: true, status: "at_risk", needs_attention: true });
    expect(r.expected_by_now_minutes).toBe(Math.round(6000 * 15 / dim));
    expect(r.pace_gap_minutes).toBe(1200 - r.expected_by_now_minutes);
    const canon = (await call(w.managerA, "select * from ogevia_api.list_monthly_service_summary($1,$2,$3)", [w.orgA, m0, c.client]))[0];
    expect(r.authorized_minutes).toBe(canon.authorized_minutes);
    expect(r.worked_minutes).toBe(canon.hours_billable_minutes + canon.hours_rounding_minutes + canon.hours_pending_minutes);
    expect(r.hours_left_minutes).toBe(canon.hours_left_minutes);
  });
  it("on track when the projection is at or above the agency's threshold and use keeps pace", async () => {
    const c = await mk(w.caregiverA1, 600); await plan(c, 600); await visit(c, await dayOf(m0, 1), "09:00", "18:00");   // 540 of 600
    expect(await util(c, m0, await dayOf(m0, 14))).toMatchObject({ worked_minutes: 540, status: "on_track", needs_attention: false, projected_utilisation_percent: 90 });
  });
  it("behind pace is judged against the agency's own threshold (settings are per agency, validated and audited)", async () => {
    const c = await mk(w.caregiverA1, 600); await plan(c, 600); await visit(c, await dayOf(m0, 1), "09:00", "10:40");   // 100 min
    await settings([10, 15, 20, 25], 1, 15);
    expect(await util(c, m0, await dayOf(m0, 14))).toMatchObject({ status: "behind_pace", needs_attention: true });
    await settings([10, 15, 20, 25], 1, 90);                                                          // looser: 100 >= 10% of expected
    expect((await util(c, m0, await dayOf(m0, 14))).status).toBe("on_track");
    await settings([10, 15, 20, 25], 85, 15);
    const saved = await call(w.ownerA, "select * from ogevia_api.get_utilisation_settings($1)", [w.orgA]);
    expect(saved[0]).toMatchObject({ checkpoint_days: [10, 15, 20, 25], at_risk_percent: 85, behind_pace_percent: 15, is_default: false });
    expect((await at("select count(*)::int n from ogevia.audit_events where organization_id = $1 and action = 'utilisation_settings.saved'", [w.orgA]))[0].n).toBeGreaterThanOrEqual(3);
  });
  it("before the first checkpoint the status is monitoring; a custom checkpoint list moves the checkpoint", async () => {
    const c = await mk(w.caregiverA1, 6000); await plan(c, 6000);
    expect(await util(c, m0, await dayOf(m0, 3))).toMatchObject({ status: "monitoring", last_checkpoint_day: null, next_checkpoint_day: 10, checkpoint_reached: false });
    await settings([5, 12], 85, 15);
    expect(await util(c, m0, await dayOf(m0, 5))).toMatchObject({ last_checkpoint_day: 5, next_checkpoint_day: 12, checkpoint_reached: true });
    await settings([10, 15, 20, 25], 85, 15);
  });
  it("used beyond the authorization is over_authorization, flagged for attention", async () => {
    const c = await mk(w.caregiverA1, 300); await visit(c, await dayOf(m0, 1), "09:00", "16:00");
    expect(await util(c, m0, await dayOf(m0, 14))).toMatchObject({ worked_minutes: 420, status: "over_authorization", needs_attention: true, projected_unused_minutes: 0 });
  });
  it("an EOR / flexible caregiver is projected from month-to-date pace; no schedule is expected and no missed-shift attention is raised", async () => {
    const rec = (await at("select id from ogevia.caregiver_records where organization_id = $1 and linked_user_id = $2", [w.orgA, w.caregiverA2.userId]))[0].id;
    await call(w.managerA, "select * from ogevia_api.set_caregiver_employment($1,$2,'eor','flexible','Synthetic',null)", [w.orgA, rec]);
    const c = await mk(w.caregiverA2, 6000); const asOf = await dayOf(m0, 14);
    await visit(c, await dayOf(m0, 1), "09:00", "14:00");                                             // 300 min in 15 days
    const r = await util(c, m0, asOf);
    expect(r).toMatchObject({ service_model: "eor_flexible", projection_basis: "month_to_date_pace", worked_minutes: 300 });
    expect(r.projected_minutes).toBe(Math.round(300 / 15 * r.days_in_month));
    expect(r.attention_reasons).not.toContain("missed_shift");
  });
  it("scheduled time ahead is counted in the projection and nothing unreconciled is treated as delivered", async () => {
    const c = await mk(w.caregiverA1, 6000); await plan(c, 6000); const d = await dayOf(m1, 9);
    const sh = await shift(c, d, "09:00", "13:00");
    await fixtures("insert into ogevia.authorization_reservations (organization_id, authorization_lineage_id, care_request_id, shift_id, service_date, reserved_minutes) values ($1,$2,$3,$4,$5::date,240)", [w.orgA, c.auth, randomUUID(), sh, d]);
    const r = await util(c, m1, await dayOf(m1, 4));
    expect(r).toMatchObject({ service_model: "direct_fixed", worked_minutes: 0, scheduled_ahead_minutes: 240, projected_minutes: 240, projected_unused_minutes: 5760, status: "monitoring" });
  });
  it("a closed month projects what happened: used is final, unused is unused, nothing is carried forward", async () => {
    const c = await mk(w.caregiverA1, 3000); await visit(c, await dayOf(prev0, 2), "09:00", "10:40");
    const r = await util(c, prev0);
    expect(r).toMatchObject({ month_closed: true, projection_basis: "month_closed", worked_minutes: 100, projected_minutes: 100, projected_unused_minutes: 2900, status: "month_closed", next_checkpoint_day: null, checkpoint_reached: true });
  });
  it("unsigned visits and visits in review are surfaced as attention reasons", async () => {
    const c = await mk(w.caregiverA3, 6000); await visit(c, await dayOf(m0, 1), "09:00", "11:00", { status: "awaiting_signature" });
    const r = await util(c, m0, await dayOf(m0, 14));
    expect(r.unsigned_visit_count).toBe(1); expect(r.attention_reasons).toContain("unsigned_visits"); expect(r.needs_attention).toBe(true);
  });
});

describe("0147 planned usage: an authorization is a maximum, not a requirement", () => {
  it("with NO planned target nothing is at risk or behind: remaining hours and potential unused capacity are shown", async () => {
    const c = await mk(w.caregiverA1, 6000); await visit(c, await dayOf(m0, 1), "09:00", "10:00");
    const r = await util(c, m0, await dayOf(m0, 14));
    expect(r).toMatchObject({ has_planned_target: false, planned_minutes: null, status: "no_planned_target", expected_by_now_minutes: null, pace_gap_minutes: null,
      worked_minutes: 60, hours_left_minutes: 5940, authorized_minutes: 6000 });
    expect(r.projected_unused_minutes).toBeGreaterThan(0);
    expect(r.attention_reasons).not.toContain("at_risk"); expect(r.attention_reasons).not.toContain("behind_pace");
  });
  it("keeps the seven measures apart: authorized, planned, scheduled, worked, verified-delivered, billable, remaining", async () => {
    const c = await mk(w.caregiverA1, 6000); await plan(c, 1200);
    await visit(c, await dayOf(m0, 1), "09:00", "10:00");                                          // confirmed
    await visit(c, await dayOf(m0, 2), "09:00", "10:00", { status: "awaiting_signature" });         // worked, not yet confirmed
    const r = await util(c, m0, await dayOf(m0, 14));
    expect(r).toMatchObject({ authorized_minutes: 6000, planned_minutes: 1200, worked_minutes: 120, pending_minutes: 60, verified_delivered_minutes: 60, billable_minutes: 60,
      hours_left_minutes: 6000 - 120, scheduled_ahead_minutes: 0, has_planned_target: true });
  });
  it("at risk is judged against the PLANNED target: the same delivery is on track against a small plan and at risk against a large one", async () => {
    const c = await mk(w.caregiverA1, 6000); await visit(c, await dayOf(m0, 1), "09:00", "19:00");   // 600 minutes
    await plan(c, 600); expect((await util(c, m0, await dayOf(m0, 14))).status).toBe("on_track");
    await plan(c, 3000); const r = await util(c, m0, await dayOf(m0, 14));
    expect(r.status).toBe("at_risk"); expect(r.projected_utilisation_percent).toBe(20);
  });
  it("a plan above the authorization is capped at the authorization; clearing the plan returns to no target", async () => {
    const c = await mk(w.caregiverA1, 600); await plan(c, 5000); await visit(c, await dayOf(m0, 1), "09:00", "18:00");
    expect(await util(c, m0, await dayOf(m0, 14))).toMatchObject({ planned_minutes: 5000, status: "on_track", projected_utilisation_percent: 90 });
    await plan(c, null); expect((await util(c, m0, await dayOf(m0, 14))).status).toBe("no_planned_target");
  });
  it("a 'scheduled' plan expects progress to follow the shift schedule, not the calendar", async () => {
    const c = await mk(w.caregiverA1, 6000); await plan(c, 600, "scheduled");
    await shift(c, await dayOf(m0, 20), "09:00", "19:00", "scheduled");                 // the whole schedule is late in the month
    const early = await util(c, m0, await dayOf(m0, 14));
    expect(early.expected_by_now_minutes).toBe(0); expect(early.status).not.toBe("behind_pace");
    await plan(c, 600, "even");
    expect((await util(c, m0, await dayOf(m0, 14))).expected_by_now_minutes).toBeGreaterThan(0);
  });
  it("plans are permissioned, agency-isolated, validated and audited; and advice never changes anything", async () => {
    const c = await mk(w.caregiverA1, 600);
    await expectPgError(call(w.caregiverA1, "select ogevia_api.save_utilisation_plan($1,$2,$3,100,'even')", [w.orgA, c.client, c.service]), "OGA03");
    await expectPgError(call(w.managerB, "select ogevia_api.save_utilisation_plan($1,$2,$3,100,'even')", [w.orgA, c.client, c.service]), "OGN04");
    await expectPgError(call(w.managerA, "select ogevia_api.save_utilisation_plan($1,$2,$3,100,'weekly')", [w.orgA, c.client, c.service]), "OGV22");
    await expectPgError(call(w.managerA, "select ogevia_api.save_utilisation_plan($1,$2,$3,100000000,'even')", [w.orgA, c.client, c.service]), "OGV22");
    await expectPgError(call(w.managerA, "select ogevia_api.save_utilisation_plan($1,$2,$3,100,'even')", [w.orgA, randomUUID(), c.service]), "OGN04");
    await plan(c, 100);
    expect((await at("select count(*)::int n from ogevia.audit_events where organization_id = $1 and action = 'utilisation_plan.saved'", [w.orgA]))[0].n).toBeGreaterThanOrEqual(1);
    const before = (await at("select (select count(*) from ogevia.shifts)::int s, (select count(*) from ogevia.client_authorizations)::int a, (select count(*) from ogevia.shift_reconciliations)::int r"))[0];
    await call(w.managerA, "select * from ogevia_api.get_monthly_utilisation($1,$2)", [w.orgA, m0]);
    expect((await at("select (select count(*) from ogevia.shifts)::int s, (select count(*) from ogevia.client_authorizations)::int a, (select count(*) from ogevia.shift_reconciliations)::int r"))[0]).toEqual(before);
  });
});

describe("0147 access and settings", () => {
  it("agency isolation and permissions", async () => {
    const c = await mk(w.caregiverA1, 600);
    await expectPgError(call(w.managerB, "select * from ogevia_api.get_monthly_utilisation($1,$2)", [w.orgA, m0]), "OGN04");
    await expectPgError(call(w.managerB, "select * from ogevia_api.get_utilisation_settings($1)", [w.orgA]), "OGN04");
    await expectPgError(call(w.managerB, "select ogevia_api.save_utilisation_settings($1,'{10}'::int[],85,15)", [w.orgA]), "OGN04");
    await expectPgError(call(w.caregiverA1, "select * from ogevia_api.get_monthly_utilisation($1,$2)", [w.orgA, m0]), "OGA03");
    await expectPgError(call(w.caregiverA1, "select ogevia_api.save_utilisation_settings($1,'{10}'::int[],85,15)", [w.orgA]), "OGA03");
    expect(c.client).toBeTruthy();
  });
  it("settings are validated", async () => {
    for (const [d, r, b] of [[[], 85, 15], [[10, 10], 85, 15], [[15, 10], 85, 15], [[0], 85, 15], [[29], 85, 15], [[1, 2, 3, 4, 5, 6, 7], 85, 15], [[10], 0, 15], [[10], 85, 101]] as [number[], number, number][]) {
      await expectPgError(settings(d, r, b), "OGV22");
    }
  });
  it("is read-only: calling it changes nothing", async () => {
    const before = (await at("select (select count(*) from ogevia.audit_events)::int a, (select count(*) from ogevia.service_visits)::int v, (select count(*) from ogevia.shifts)::int s"))[0];
    await call(w.managerA, "select * from ogevia_api.get_monthly_utilisation($1,$2)", [w.orgA, m0]);
    expect((await at("select (select count(*) from ogevia.audit_events)::int a, (select count(*) from ogevia.service_visits)::int v, (select count(*) from ogevia.shifts)::int s"))[0]).toEqual(before);
  });
  it("rollback refuses while settings exist, then drops everything and re-applies cleanly", async () => {
    await expectPgError(run(readFileSync(DOWN, "utf8")), "OGC09");
    await db.admin.query("delete from ogevia.utilisation_settings"); await db.admin.query("delete from ogevia.utilisation_plans");
    await run(readFileSync(DOWN, "utf8"));
    expect((await at("select to_regclass('ogevia.utilisation_settings') a, to_regprocedure('ogevia_api.get_monthly_utilisation(uuid,date,date,uuid,uuid)') b"))[0]).toEqual({ a: null, b: null });
    await run(readFileSync(new URL("0147_utilisation_projection.sql", PENDING), "utf8"));
    expect((await call(w.managerA, "select * from ogevia_api.get_utilisation_settings($1)", [w.orgA]))[0]).toMatchObject({ is_default: true, checkpoint_days: [10, 15, 20, 25] });
  });
});
