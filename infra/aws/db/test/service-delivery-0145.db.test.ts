// 0145 (PENDING): service delivery classification. SYNTHETIC data only. Applies every pending migration (as the 0125 test does), then checks the classification rules:
// same-day different-time service is "completed_time_changed" (not missed), partial service is not completed, missed shifts need review, ambiguity is never guessed,
// flexible (EOR) caregivers raise no schedule alert, one visit never matches two shifts, and the missed-visit list reads the same classification.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0145_service_delivery_classification.down.sql", import.meta.url);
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
const rows = (a: Actor = w.managerA, from: string | null = null, to: string | null = null, org = w.orgA) => call(a, "select * from ogevia_api.list_service_delivery($1,$2,$3)", [org, from, to]);
const byShift = (all: any[], id: string) => all.find((r) => r.shift_id === id);
const missing = async (from: string, to: string) => (await call(w.managerA, "select shift_id from ogevia_api.list_missing_scheduled_visits($1,$2,$3)", [w.orgA, from, to])).map((r: any) => r.shift_id as string);

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1450);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await run(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
  tz = (await db.admin.query("select coalesce((select timezone from ogevia.organizations where id = $1), 'America/Los_Angeles') as tz", [w.orgA])).rows[0].tz;
}, 300_000);
afterAll(async () => db?.drop());

describe("0145 service delivery classification", () => {
  it("Example A: scheduled 3-7 PM, served 1-5 PM the same day, no link = Completed — Time changed (not missed), original and actual times both kept", async () => {
    const c = await ctx(w.caregiverA1); const d = await day(3);
    const s = await shift(c, d, "15:00", "19:00"); const v = await visit(c, d, "13:00", "17:00");
    const all = await rows(); const r = byShift(all, s);
    expect(r).toMatchObject({ status: "completed_time_changed", match_basis: "same_day_match", visit_id: v, scheduled_minutes: 240, delivered_minutes: 240, time_changed: true, needs_attention: false, shortfall_minutes: 0 });
    expect(new Date(r.actual_start).getTime()).toBeLessThan(new Date(r.starts_at).getTime());   // actual 1 PM kept beside scheduled 3 PM
    expect(await missing(d, d)).not.toContain(s);
  });
  it("Example B: scheduled 9 AM-1 PM, served 2-6 PM the same day = Completed — Time changed, no missed alert", async () => {
    const c = await ctx(w.caregiverA1); const d = await day(4);
    const s = await shift(c, d, "09:00", "13:00"); await visit(c, d, "14:00", "18:00");
    expect(byShift(await rows(), s)).toMatchObject({ status: "completed_time_changed", needs_attention: false });
    expect(await missing(d, d)).not.toContain(s);
  });
  it("Example C: no visit, no decision, shift over = possible missed, needs review, listed", async () => {
    const c = await ctx(w.caregiverA1); const d = await day(5);
    const s = await shift(c, d, "09:00", "13:00");
    expect(byShift(await rows(), s)).toMatchObject({ status: "possible_missed", needs_attention: true, alert_eligible: true, match_basis: "none" });
    expect(await missing(d, d)).toContain(s);
  });
  it("one hour delivered on a four-hour shift is partial service, never completed", async () => {
    const c = await ctx(w.caregiverA1); const d = await day(6);
    const s = await shift(c, d, "09:00", "13:00"); await visit(c, d, "09:00", "10:00", { shiftId: s });
    expect(byShift(await rows(), s)).toMatchObject({ status: "partial_service", delivered_minutes: 60, shortfall_minutes: 180, needs_attention: true });
  });
  it("on time = completed; a few minutes off (inside the agency's time-change setting) is still completed", async () => {
    const c = await ctx(w.caregiverA1); const d = await day(7);
    const s1 = await shift(c, d, "09:00", "13:00"); await visit(c, d, "09:00", "13:00", { shiftId: s1 });
    const c2 = await ctx(w.caregiverA1); const s2 = await shift(c2, d, "09:00", "13:00"); await visit(c2, d, "09:03", "13:02", { shiftId: s2 });
    const all = await rows();
    expect(byShift(all, s1)).toMatchObject({ status: "completed", time_changed: false, match_basis: "linked" });
    expect(byShift(all, s2)).toMatchObject({ status: "completed", time_changed: false });
  });
  it("service shifted by a different time AND linked is also Completed — Time changed", async () => {
    const c = await ctx(w.caregiverA1); const d = await day(8);
    const s = await shift(c, d, "15:00", "19:00"); await visit(c, d, "13:00", "17:00", { shiftId: s });
    expect(byShift(await rows(), s)).toMatchObject({ status: "completed_time_changed", match_basis: "linked" });
  });
  it("a visit that is not yet signed is unverified (never completed): awaiting signature, administrator review", async () => {
    const c = await ctx(w.caregiverA2); const d = await day(9);
    const s1 = await shift(c, d, "09:00", "11:00"); await visit(c, d, "09:00", "11:00", { shiftId: s1, status: "awaiting_signature" });
    const c2 = await ctx(w.caregiverA3); const s2 = await shift(c2, d, "09:00", "11:00"); await visit(c2, d, "09:00", "11:00", { shiftId: s2, status: "administrator_review" });
    const all = await rows();
    expect(byShift(all, s1).status).toBe("unverified"); expect(byShift(all, s2).status).toBe("unverified");
  });
  it("a cancelled shift is cancelled: not delivered, not missed", async () => {
    const c = await ctx(w.caregiverA1); const d = await day(10);
    const s = await shift(c, d, "09:00", "13:00", "cancelled");
    expect(byShift(await rows(), s)).toMatchObject({ status: "cancelled", needs_attention: false });
    expect(await missing(d, d)).not.toContain(s);
  });
  it("ambiguity is never guessed: one visit that could match two shifts matches neither; two visits for one shift match neither", async () => {
    const c = await ctx(w.caregiverA1); const d = await day(11);
    const a = await shift(c, d, "09:00", "11:00"); const b = await shift(c, d, "12:00", "14:00"); const v = await visit(c, d, "09:00", "14:00");
    const all = await rows();
    expect(byShift(all, a)).toMatchObject({ status: "needs_review_multiple_matches", visit_id: null, match_basis: "ambiguous" });
    expect(byShift(all, b)).toMatchObject({ status: "needs_review_multiple_matches", visit_id: null });
    expect(all.filter((r: any) => r.visit_id === v)).toHaveLength(0);                         // the visit is matched to no shift
    const c2 = await ctx(w.caregiverA1); const d2 = await day(12);
    const s = await shift(c2, d2, "09:00", "13:00"); await visit(c2, d2, "09:00", "10:00"); await visit(c2, d2, "11:00", "12:00");
    expect(byShift(await rows(), s).status).toBe("needs_review_multiple_matches");
    const listed = await missing(d, d); expect(listed).toContain(a); expect(listed).toContain(b);   // still on the review list, as before
  });
  it("different client, different service, or a different local day does not match", async () => {
    const c = await ctx(w.caregiverA1); const other = await ctx(w.caregiverA1); const c2 = await ctx(w.caregiverA1); const d = await day(13); const next = await day(12);
    const s1 = await shift(c, d, "09:00", "13:00"); await visit(other, d, "09:00", "13:00");               // another client
    const s2 = await shift(c2, next, "09:00", "13:00"); await visit(c2, d, "09:00", "13:00");                // same client, the day before
    const all = await rows();
    expect(byShift(all, s1).status).toBe("possible_missed");
    expect(byShift(all, s2).status).toBe("possible_missed");
  });
  it("a flexible-scheduling (EOR) caregiver raises no schedule alert: possible_missed is shown but not alert-eligible, not needing attention, not on the missed list", async () => {
    const c = await ctx(w.caregiverA2); const d = await day(14);
    await db.admin.query("update ogevia.caregiver_records set hire_type = 'eor', scheduling_mode = 'flexible' where organization_id = $1 and linked_user_id = $2", [w.orgA, w.caregiverA2.userId]);
    try {
      const s = await shift(c, d, "09:00", "13:00");
      expect(byShift(await rows(), s)).toMatchObject({ hire_type: "eor", scheduling_mode: "flexible", alert_eligible: false, needs_attention: false });
      expect(await missing(d, d)).not.toContain(s);
    } finally { await db.admin.query("update ogevia.caregiver_records set hire_type = null, scheduling_mode = 'fixed' where organization_id = $1 and linked_user_id = $2", [w.orgA, w.caregiverA2.userId]); }
  });
  it("direct hire is classified by the same rules and returns its hire type", async () => {
    const c = await ctx(w.caregiverA3); const d = await day(15);
    await db.admin.query("update ogevia.caregiver_records set hire_type = 'direct_hire' where organization_id = $1 and linked_user_id = $2", [w.orgA, w.caregiverA3.userId]);
    const s = await shift(c, d, "09:00", "13:00");
    expect(byShift(await rows(), s)).toMatchObject({ hire_type: "direct_hire", scheduling_mode: "fixed", status: "possible_missed", needs_attention: true });
  });
  it("timing: before the start = upcoming; just after = start_not_verified (inside grace); later, before the end = overdue_start", async () => {
    const c = await ctx(w.caregiverA1);
    const mk = async (startMin: number, endMin: number) => (await fixtures("insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_user_id, starts_at, ends_at) values ($1,$2,$3,$4, now() + make_interval(mins => $5), now() + make_interval(mins => $6)) returning id", [w.orgA, c.client, c.service, c.cg.userId, startMin, endMin])).rows[0].id as string;
    const up = await mk(120, 240); const grace = await mk(-10, 110); const late = await mk(-120, 60);
    const all = await rows();
    expect(byShift(all, up).status).toBe("upcoming"); expect(byShift(all, grace).status).toBe("start_not_verified"); expect(byShift(all, late)).toMatchObject({ status: "overdue_start", needs_attention: true });
  });
  it("office decisions are honoured: not delivered leaves the list; held and delivered-unverified stay on it", async () => {
    const c = await ctx(w.caregiverA1); const d = await day(16);
    const nd = await shift(c, d, "06:00", "08:00"); const hold = await shift(c, d, "09:00", "11:00"); const du = await shift(c, d, "12:00", "14:00");
    const dec = (shiftId: string, outcome: string) => fixtures("insert into ogevia.shift_reconciliations (organization_id, shift_id, reservation_id, outcome, note, reserved_minutes, decided_by) values ($1,$2,$3,$4,'Synthetic review note',120,$5)", [w.orgA, shiftId, randomUUID(), outcome, w.managerA.userId]);
    await dec(nd, "no_service_delivered"); await dec(hold, "hold_service_may_have_occurred"); await dec(du, "delivered_unverified");
    const all = await rows(); const listed = await missing(d, d);
    expect(byShift(all, nd).status).toBe("reviewed_not_delivered"); expect(listed).not.toContain(nd);
    expect(byShift(all, hold).status).toBe("held_review"); expect(listed).toContain(hold);
    expect(byShift(all, du).status).toBe("delivered_unverified"); expect(listed).toContain(du);
  });
  it("is read-only: schedules and visits are unchanged after listing", async () => {
    const before = (await db.admin.query("select md5(string_agg(s::text, '|' order by id)) as a, (select md5(string_agg(v::text, '|' order by id)) from ogevia.service_visits v) as b from ogevia.shifts s")).rows[0];
    await rows(); await missing(await day(40), await day(0));
    const after = (await db.admin.query("select md5(string_agg(s::text, '|' order by id)) as a, (select md5(string_agg(v::text, '|' order by id)) from ogevia.service_visits v) as b from ogevia.shifts s")).rows[0];
    expect(after).toEqual(before);
  });
  it("agency isolation and permission: another agency, an outsider and a caregiver see nothing / are refused", async () => {
    const c = await ctx(w.caregiverA1); const d = await day(17); const s = await shift(c, d, "09:00", "13:00");
    expect(byShift(await rows(w.managerB, null, null, w.orgB), s)).toBeUndefined();
    await expectPgError(rows(w.managerB, null, null, w.orgA), "OGN04");
    await expectPgError(rows(w.outsider, null, null, w.orgA), "OGN04");
    await expectPgError(rows(w.caregiverA1, null, null, w.orgA), "OGA03");
    await expectPgError(rows(w.managerA, d, await day(30)), "OGV22");
  });
  it("the missed list is the same classification: every row it lists is possible_missed (fixed), confirmed_missed, held, delivered-unverified or ambiguous", async () => {
    const all = await rows(); const ok = new Set(["possible_missed", "confirmed_missed", "held_review", "delivered_unverified", "needs_review_multiple_matches"]);
    const listed = await missing(await day(60), await day(0));
    for (const id of listed) expect(ok.has(byShift(all, id).status), id).toBe(true);
    for (const r of all.filter((x: any) => x.status === "completed_time_changed")) expect(listed).not.toContain(r.shift_id);
  });
  it("rollback restores the old missed list (a same-day different-time shift is listed again), then 0145 re-applies", async () => {
    const c = await ctx(w.caregiverA1); const d = await day(18); const s = await shift(c, d, "15:00", "19:00"); await visit(c, d, "13:00", "17:00");
    expect(await missing(d, d)).not.toContain(s);
    await run(readFileSync(DOWN, "utf8"));
    expect(await missing(d, d)).toContain(s);
    await expectPgError(rows(), "42883");
    await run(readFileSync(new URL("0145_service_delivery_classification.sql", PENDING), "utf8"));
    expect(await missing(d, d)).not.toContain(s);
  });
});
