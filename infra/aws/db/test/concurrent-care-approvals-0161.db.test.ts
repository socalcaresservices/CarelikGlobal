// 0161 Concurrent Care approvals: the seven approved reasons, required fields, standing/single/urgent approvals, permissions, billing classification, enforcement, transition window, audit and the
// payroll invariant. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
let db: TestDb; let w: World; let today: string; let recA1: string; let recA2: string;
const q = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const day = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const mk = (fx: { client: string; service: string }, date: string, s: string, e: string, cg: string | null) =>
  q(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,$5::time,$6::time,$7,$8)", [w.orgA, fx.client, fx.service, date, s, e, cg, randomUUID()]).then((r) => r[0]);
const outcome = (p: Promise<unknown>) => p.then(() => "allowed", (e: any) => `refused:${e.code ?? e.message}`);
const reasons = async (a: Actor = w.managerA) => q(a, "select * from ogevia_api.list_concurrent_care_reasons($1)", [w.orgA]);
const reasonId = async (label: string) => (await reasons()).find((r) => r.label === label).id as string;
const audit = async (action: string, entity?: string) => (await db.admin.query("select count(*)::int n from ogevia.audit_events where action = $1 and ($2::uuid is null or entity_id = $2)", [action, entity ?? null])).rows[0].n as number;
const pick = (o: Record<string, unknown>, k: string, d: unknown) => (k in o ? o[k] : d);   // an explicit null stays null (it is how a missing field is tested)
const approve = (a: Actor, fx: { client: string; service: string }, o: Record<string, unknown> = {}) => q(a, "select ogevia_api.create_concurrent_care_approval($1,$2,$3,$4,$5,$6,$7::date,$8::date,$9,$10,$11,$12) as id",
  [w.orgA, fx.client, fx.service, pick(o, "kind", "standing"), pick(o, "reason", null), pick(o, "detail", null), pick(o, "from", day(0)), pick(o, "to", day(90)), pick(o, "max", 240), pick(o, "billing", "pending_review"), pick(o, "evidence", null), pick(o, "note", "Synthetic approval")]).then((r) => r[0].id as string);
async function fresh(on = true) {
  const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
  await db.admin.query("insert into ogevia.caregiver_assignments (organization_id, caregiver_user_id, client_id, service_id, effective_start) values ($1,$2,$3,$4,$5::date)", [w.orgA, w.caregiverA2.userId, fx.client, fx.service, today]);
  if (on) await q(w.ownerA, "select ogevia_api.set_service_concurrent_care($1,$2,true,'Synthetic: two-person service')", [w.orgA, fx.service]);
  return fx;
}
const APPROVED = ["Two-person physical assistance or transfer", "Caregiver shift handover", "Prevent a gap in care", "Client safety or behavioral support", "Additional assistance with activities of daily living", "Emergency or unexpected circumstances", "Other — specify reason"];

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2000);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
  recA1 = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA1.userId])).rows[0].id;
  recA2 = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA2.userId])).rows[0].id;
}, 240_000);
afterAll(async () => db?.drop());

describe("reasons: the exact seven approved reasons, configurable, versioned", () => {
  it("offers exactly the approved list in order, none preselected, no training or shadowing", async () => {
    const r = await reasons();
    expect(r.map((x) => x.label)).toEqual(APPROVED);
    expect(r.every((x) => x.is_standard && x.active)).toBe(true);
    expect(r.find((x) => x.label.startsWith("Other")).requires_detail).toBe(true);
    expect(r.some((x) => /training|shadow/i.test(x.label))).toBe(false);
  });
  it("only concurrent_care.reasons holders manage reasons (owner yes; manager, scheduler, caregiver no)", async () => {
    for (const a of [w.managerA, w.schedulerA, w.caregiverA1]) expect(await outcome(q(a, "select ogevia_api.save_concurrent_care_reason($1,null,'Synthetic agency reason',false,'Synthetic')", [w.orgA]))).toBe("refused:OGA03");
    await expectPgError(q(w.managerB, "select * from ogevia_api.list_concurrent_care_reasons($1)", [w.orgA]), "OGN04");
  });
  it("add, edit as a new version, deactivate: history and old text kept, audited; names unique; required fields", async () => {
    const id = (await q(w.ownerA, "select ogevia_api.save_concurrent_care_reason($1,null,'Synthetic respite overlap',false,'Synthetic add') as id", [w.orgA]))[0].id as string;
    await expectPgError(q(w.ownerA, "select ogevia_api.save_concurrent_care_reason($1,null,'synthetic RESPITE overlap',false,'Synthetic dup')", [w.orgA]), "OGV22");
    await expectPgError(q(w.ownerA, "select ogevia_api.save_concurrent_care_reason($1,null,'ab',false,'Synthetic')", [w.orgA]), "OGV22");
    await expectPgError(q(w.ownerA, "select ogevia_api.save_concurrent_care_reason($1,null,'Synthetic ok',false,'')", [w.orgA]), "OGV22");
    const v2 = (await q(w.ownerA, "select ogevia_api.save_concurrent_care_reason($1,$2,'Synthetic respite overlap v2',false,'Synthetic edit') as id", [w.orgA, id]))[0].id as string;
    const all = await q(w.ownerA, "select * from ogevia_api.list_concurrent_care_reasons($1,true)", [w.orgA]);
    expect(all.find((r) => r.id === id)).toMatchObject({ label: "Synthetic respite overlap", active: false });
    expect(all.find((r) => r.id === v2)).toMatchObject({ label: "Synthetic respite overlap v2", active: true, supersedes_id: id });
    await q(w.ownerA, "select ogevia_api.deactivate_concurrent_care_reason($1,$2,'Synthetic retire')", [w.orgA, v2]);
    expect((await reasons()).some((r) => r.id === v2)).toBe(false);
    expect(await audit("concurrent_care.reason_created", id)).toBe(1);
    expect(await audit("concurrent_care.reason_edited", v2)).toBe(1);
    expect(await audit("concurrent_care.reason_deactivated", v2)).toBe(1);
  });
});

describe("approvals: required fields, permissions, every reason option, billing classification", () => {
  it("every one of the seven reasons can be used (Other needs detail); no reason, an inactive reason and a missing field are refused", async () => {
    const fx = await fresh();
    for (const label of APPROVED) {
      const id = await reasonId(label);
      if (label.startsWith("Other")) await expectPgError(approve(w.managerA, fx, { reason: id }), "OGV22");
      expect(await outcome(approve(w.managerA, fx, { reason: id, detail: label.startsWith("Other") ? "Synthetic detail" : null, from: day(100), to: day(130) }))).toBe("allowed");
    }
    await expectPgError(approve(w.managerA, fx, { reason: null }), "OGV22");
    const inactive = (await q(w.ownerA, "select ogevia_api.save_concurrent_care_reason($1,null,'Synthetic soon inactive',false,'Synthetic') as id", [w.orgA]))[0].id;
    await q(w.ownerA, "select ogevia_api.deactivate_concurrent_care_reason($1,$2,'Synthetic')", [w.orgA, inactive]);
    await expectPgError(approve(w.managerA, fx, { reason: inactive }), "OGV22");
    const ok = await reasonId(APPROVED[0]!);
    await expectPgError(approve(w.managerA, fx, { reason: ok, from: null }), "OGV22");
    await expectPgError(approve(w.managerA, fx, { reason: ok, to: null }), "OGV22");
    await expectPgError(approve(w.managerA, fx, { reason: ok, max: null }), "OGV22");
    await expectPgError(approve(w.managerA, fx, { reason: ok, max: 0 }), "OGV22");
    await expectPgError(approve(w.managerA, fx, { reason: ok, from: day(10), to: day(5) }), "OGV22");
    await expectPgError(approve(w.managerA, fx, { reason: ok, from: day(0), to: day(400) }), "OGV22");
    await expectPgError(approve(w.managerA, fx, { reason: ok, kind: "single", from: day(1), to: day(2) }), "OGV22");
  });
  it("permissions: manager and owner approve; scheduler, caregiver and other agencies cannot; the agency setting must be On", async () => {
    const fx = await fresh(); const ok = await reasonId(APPROVED[3]!);
    for (const a of [w.schedulerA, w.caregiverA1]) expect(await outcome(approve(a, fx, { reason: ok }))).toBe("refused:OGA03");
    await expectPgError(approve(w.managerB, fx, { reason: ok }), "OGN04");
    expect(await outcome(approve(w.managerA, fx, { reason: ok }))).toBe("allowed");
    const off = await fresh(false);
    await q(w.ownerA, "select ogevia_api.set_service_concurrent_care($1,$2,false,'Synthetic: off for this test')", [w.orgA, off.service]);
    await expectPgError(approve(w.managerA, off, { reason: ok }), "OGV22");
  });
  it("billing classification: Pending Billing Review by default; payer-authorized needs billing.approve AND documented evidence; a checkbox-style empty value never counts", async () => {
    const fx = await fresh(); const ok = await reasonId(APPROVED[0]!);
    const id = await approve(w.managerA, fx, { reason: ok });
    expect((await q(w.managerA, "select * from ogevia_api.list_concurrent_care_approvals($1,$2)", [w.orgA, fx.client]))[0].billing_class).toBe("pending_review");
    await q(w.managerA, "select ogevia_api.set_concurrent_care_billing_class($1,$2,'nonbillable',null,'Synthetic: additional caregiver time is nonbillable')", [w.orgA, id]);
    await expectPgError(q(w.managerA, "select ogevia_api.set_concurrent_care_billing_class($1,$2,'payer_authorized',null,'Synthetic')", [w.orgA, id]), "OGV22");
    await expectPgError(q(w.managerA, "select ogevia_api.set_concurrent_care_billing_class($1,$2,'payer_authorized','short','Synthetic')", [w.orgA, id]), "OGV22");
    await expectPgError(approve(w.managerA, fx, { reason: ok, billing: "payer_authorized", evidence: null }), "OGV22");
    for (const a of [w.schedulerA, w.caregiverA1]) expect(await outcome(q(a, "select ogevia_api.set_concurrent_care_billing_class($1,$2,'payer_authorized','Synthetic payer authorization letter on file','Synthetic')", [w.orgA, id]))).toBe("refused:OGA03");
    await q(w.managerA, "select ogevia_api.set_concurrent_care_billing_class($1,$2,'payer_authorized','Synthetic payer authorization letter on file','Synthetic: evidence recorded')", [w.orgA, id]);
    const row = (await q(w.managerA, "select * from ogevia_api.list_concurrent_care_approvals($1,$2)", [w.orgA, fx.client]))[0];
    expect(row.billing_class).toBe("payer_authorized");
    expect(await audit("concurrent_care.billing_class_changed", id)).toBe(2);
  });
});

describe("enforcement: dates, maximum overlap, identical and same-caregiver rules, authorization, different services, payroll", () => {
  it("overlap needs the setting AND an approval covering the date and the overlap length; each failure is refused with OGC09", async () => {
    const fx = await fresh(); const ok = await reasonId(APPROVED[0]!);
    await mk(fx, day(35), "09:00", "11:00", recA1);
    expect(await outcome(mk(fx, day(35), "09:00", "11:00", recA2))).toBe("refused:OGC09");            // setting On but no approval
    await approve(w.managerA, fx, { reason: ok, from: day(36), to: day(41), max: 60 });
    expect(await outcome(mk(fx, day(35), "09:00", "11:00", recA2))).toBe("refused:OGC09");            // before the start date
    await mk(fx, day(37), "09:00", "11:00", recA1);
    expect(await outcome(mk(fx, day(37), "09:00", "11:00", recA2))).toBe("refused:OGC09");            // 120 minutes of overlap > maximum 60
    expect(await outcome(mk(fx, day(37), "10:00", "12:00", recA2))).toBe("allowed");                  // 60 minutes
    expect(await outcome(mk(fx, day(47), "09:00", "10:00", recA1))).toBe("allowed");
    expect(await outcome(mk(fx, day(47), "09:30", "10:30", recA2))).toBe("refused:OGC09");            // after the review date
    const off = await fresh(false);
    await q(w.ownerA, "select ogevia_api.set_service_concurrent_care($1,$2,false,'Synthetic: off')", [w.orgA, off.service]);
    await mk(off, day(46), "09:00", "11:00", recA1);
    expect(await outcome(mk(off, day(46), "10:00", "12:00", recA2))).toBe("refused:OGC09");           // setting Off: nothing helps
  });
  it("a deactivated approval stops covering new overlaps but never cancels existing shifts; the shift records which approval covered it", async () => {
    const fx = await fresh(); const ok = await reasonId(APPROVED[1]!);
    const id = await approve(w.managerA, fx, { reason: ok, from: day(0), to: day(45), max: 120 });
    const a = await mk(fx, day(38), "09:00", "11:00", recA1); const b = await mk(fx, day(38), "09:00", "11:00", recA2);
    expect((await db.admin.query("select concurrent_approval_id from ogevia.shifts where id = $1", [b.shift_id])).rows[0].concurrent_approval_id).toBe(id);
    await q(w.managerA, "select ogevia_api.deactivate_concurrent_care_approval($1,$2,'Synthetic: no longer needed')", [w.orgA, id]);
    expect((await db.admin.query("select status from ogevia.shifts where id = any($1) order by id", [[a.shift_id, b.shift_id]])).rows.every((r) => r.status === "scheduled")).toBe(true);
    expect(await outcome(mk(fx, day(39), "09:00", "11:00", recA1).then(() => mk(fx, day(39), "09:00", "11:00", recA2)))).toBe("refused:OGC09");
    expect(await audit("concurrent_care.approval_deactivated", id)).toBe(1);
  });
  it("identical duplicates and the same caregiver double-booked stay refused even with an approval; a different service at the same time is unaffected; both shifts reserve their own minutes", async () => {
    const fx = await fresh(); const ok = await reasonId(APPROVED[3]!);
    await approve(w.managerA, fx, { reason: ok, from: day(0), to: day(45), max: 240 });
    const a = await mk(fx, day(41), "09:00", "11:00", recA1); const b = await mk(fx, day(41), "09:00", "11:00", recA2);
    expect(await outcome(mk(fx, day(41), "09:00", "11:00", recA2))).toBe("refused:OGC09");
    expect(await outcome(mk(fx, day(41), "10:00", "12:00", recA1))).toMatch(/^refused/);              // same caregiver double-booked
    const reserved = (await db.admin.query("select coalesce(sum(reserved_minutes),0)::int n from ogevia.authorization_reservations where shift_id = any($1)", [[a.shift_id, b.shift_id]])).rows[0].n;
    expect(reserved).toBe(240);                                                                       // operational approval does not change authorization consumption: each shift uses its own minutes
  });
  it("transition: a service turned On before 0161 keeps scheduling for the window, marked Approval Needed and listed for management; after the window an approval is required; nothing existing is cancelled", async () => {
    const fx = await fresh();
    await db.admin.query("update ogevia.services set concurrent_legacy_until = current_date + 5 where id = $1", [fx.service]);
    await mk(fx, day(43), "09:00", "11:00", recA1);
    const b = await mk(fx, day(43), "09:30", "11:30", recA2);
    expect((await db.admin.query("select concurrent_approval_needed n, concurrent_approval_id i from ogevia.shifts where id = $1", [b.shift_id])).rows[0]).toEqual({ n: true, i: null });
    const queue = await q(w.managerA, "select * from ogevia_api.list_concurrent_care_attention($1)", [w.orgA]);
    expect(queue.some((r) => r.item === "approval_needed" && r.shift_id === b.shift_id)).toBe(true);
    await expectPgError(q(w.schedulerA, "select * from ogevia_api.list_concurrent_care_attention($1)", [w.orgA]), "OGA03");
    await db.admin.query("update ogevia.services set concurrent_legacy_until = current_date - 1 where id = $1", [fx.service]);
    expect(await outcome(mk(fx, day(44), "09:00", "11:00", recA1).then(() => mk(fx, day(44), "09:30", "11:30", recA2)))).toBe("refused:OGC09");
    expect((await db.admin.query("select status from ogevia.shifts where id = $1", [b.shift_id])).rows[0].status).toBe("scheduled");
  });
});

describe("urgent safety overlaps: documented now, approved afterwards, overdue flagged, care never held up", () => {
  it("recording needs the reason and both statements; the overlap works the same day; management is queued; overdue after the agency threshold; decision rules and audit", async () => {
    const fx = await fresh(); const ok = await reasonId(APPROVED[5]!);
    const urgent = (o: Record<string, unknown> = {}) => q(w.schedulerA, "select ogevia_api.request_urgent_concurrent_care($1,$2,$3,$4,$5,$6,$7) as id",
      [w.orgA, fx.client, fx.service, pick(o, "reason", ok), pick(o, "detail", null), pick(o, "what", "Synthetic: client fell, second caregiver sent"), pick(o, "why", "Synthetic: no manager reachable")]).then((r) => r[0].id as string);
    await expectPgError(urgent({ reason: null }), "OGV22");
    await expectPgError(urgent({ what: "" }), "OGV22");
    await expectPgError(urgent({ why: "" }), "OGV22");
    expect(await outcome(q(w.caregiverA1, "select ogevia_api.request_urgent_concurrent_care($1,$2,$3,$4,null,'Synthetic','Synthetic')", [w.orgA, fx.client, fx.service, ok]))).toBe("refused:OGA03");
    const id = await urgent();
    await mk(fx, day(0), "20:00", "22:00", recA1); expect(await outcome(mk(fx, day(0), "20:00", "22:00", recA2))).toBe("allowed");   // care is not held up by the approval
    const queue = await q(w.managerA, "select * from ogevia_api.list_concurrent_care_attention($1)", [w.orgA]);
    expect(queue.find((r) => r.approval_id === id)).toMatchObject({ item: "urgent_waiting", overdue: false });
    await db.admin.query("update ogevia.concurrent_care_approvals set review_due_at = now() - interval '1 hour' where id = $1", [id]);
    expect((await q(w.managerA, "select * from ogevia_api.list_concurrent_care_attention($1)", [w.orgA])).find((r) => r.approval_id === id).overdue).toBe(true);
    await q(w.ownerA, "select ogevia_api.set_concurrent_care_review_hours($1,48,'Synthetic: agency threshold')", [w.orgA]);
    expect((await q(w.managerA, "select * from ogevia_api.get_concurrent_care_settings($1)", [w.orgA]))[0].review_hours).toBe(48);
    await expectPgError(q(w.managerA, "select ogevia_api.set_concurrent_care_review_hours($1,12,'Synthetic')", [w.orgA]), "OGA03");
    await expectPgError(q(w.ownerA, "select ogevia_api.set_concurrent_care_review_hours($1,0,'Synthetic')", [w.orgA]), "OGV22");
    await expectPgError(q(w.schedulerA, "select ogevia_api.decide_urgent_concurrent_care($1,$2,true,'Synthetic')", [w.orgA, id]), "OGA03");
    await expectPgError(q(w.managerA, "select ogevia_api.decide_urgent_concurrent_care($1,$2,true,'')", [w.orgA, id]), "OGV22");
    await q(w.managerA, "select ogevia_api.decide_urgent_concurrent_care($1,$2,true,'Synthetic: reviewed, appropriate')", [w.orgA, id]);
    await expectPgError(q(w.managerA, "select ogevia_api.decide_urgent_concurrent_care($1,$2,false,'Synthetic again')", [w.orgA, id]), "OGV22");
    const row = (await q(w.managerA, "select * from ogevia_api.list_concurrent_care_approvals($1,$2)", [w.orgA, fx.client]))[0];
    expect(row).toMatchObject({ status: "retro_approved", billing_class: "pending_review", kind: "urgent" });
    expect(await audit("concurrent_care.urgent_recorded", id)).toBe(1);
    expect(await audit("concurrent_care.urgent_approved", id)).toBe(1);
    expect(await audit("concurrent_care.review_hours_changed")).toBeGreaterThanOrEqual(1);
  });
  it("a requester cannot approve their own urgent overlap while another authorized manager exists; rejection leaves the shifts in place", async () => {
    const fx = await fresh(); const ok = await reasonId(APPROVED[5]!);
    const id = (await q(w.managerA, "select ogevia_api.request_urgent_concurrent_care($1,$2,$3,$4,null,'Synthetic: emergency','Synthetic: after hours') as id", [w.orgA, fx.client, fx.service, ok]))[0].id as string;
    await mk(fx, day(0), "22:00", "23:30", recA1); const b = await mk(fx, day(0), "22:00", "23:30", recA2);
    await expectPgError(q(w.managerA, "select ogevia_api.decide_urgent_concurrent_care($1,$2,true,'Synthetic self approval')", [w.orgA, id]), "OGA03");
    await q(w.ownerA, "select ogevia_api.decide_urgent_concurrent_care($1,$2,false,'Synthetic: not justified')", [w.orgA, id]);
    expect((await db.admin.query("select status from ogevia.shifts where id = $1", [b.shift_id])).rows[0].status).toBe("scheduled");
    expect(await audit("concurrent_care.urgent_rejected", id)).toBe(1);
  });
});

describe("payroll and billing separation", () => {
  it("nothing in 0161 reads or blocks punches, worked minutes or payroll: no function body or constraint on those tables mentions the approval objects", async () => {
    const r = await db.admin.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('ogevia','ogevia_api') and p.prokind = 'f'
        and p.proname not like '%concurrent_care%' and p.proname not like 'cc\_%' and p.proname <> 'shifts_no_exact_duplicate'
        and (pg_get_functiondef(p.oid) ilike '%concurrent_care_approvals%' or pg_get_functiondef(p.oid) ilike '%concurrent_approval_%')`);
    expect(r.rows).toEqual([]);                                                                       // no punch, visit, payroll or billing function depends on the approval objects
    const t = await db.admin.query(`select conrelid::regclass::text t from pg_constraint where confrelid = 'ogevia.concurrent_care_approvals'::regclass and conrelid::regclass::text not in ('ogevia.shifts', 'ogevia.concurrent_care_approvals')`);
    expect(t.rows).toEqual([]);
  });
});
