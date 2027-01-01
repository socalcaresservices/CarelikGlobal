// 0176: the Owner override inside the shift save (create, assign, time change), atomic. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, asActor, createTestDb, expectPgError, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
let db: TestDb; let w: World; let today: string; let rec: string; let rec2: string;
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const q = async (a: Actor, sql: string, p: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, p)).rows as any[]);
const sql = async (s: string, p: unknown[] = []) => (await db.admin.query(s, p)).rows as any[];
const day = (n: number) => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
type Fx = { client: string; service: string };

/** A client with an approved caregiver, a one-hour daily limit (block) and, optionally, a mandatory requirement the caregiver does not meet. */
const client = async (minutes = 100000) => freshClient(db, w, w.caregiverA1, minutes, w.orgA, { before: 5, after: 300 });
const requirement = async (fx: Fx) => {
  const tag = (await q(w.ownerA, "select ogevia_api.create_experience_tag($1,$2) id", [w.orgA, `Synthetic ${randomUUID().slice(0, 8)}`]))[0].id;
  await q(w.managerA, "select ogevia_api.set_client_experience_requirements($1,$2,$3::jsonb,'Synthetic need')", [w.orgA, fx.client, JSON.stringify([{ tagId: tag, mandatory: true }])]);
};
interface Save { action: "create" | "assign" | "reschedule"; shift?: string | null; fx?: Fx; date?: string; start?: string; end?: string; caregiver?: string | null; reason?: string; change?: string | null; expected?: string[]; key?: string; actor?: Actor; org?: string }
const save = (o: Save) => q(o.actor ?? w.ownerA, "select ogevia_api.save_shift_with_override($1,$2,$3,$4,$5,$6::date,$7::time,$8::time,$9,$10,$11,$12,$13) r",
  [o.org ?? w.orgA, o.action, o.shift ?? null, o.fx?.client ?? null, o.fx?.service ?? null, o.date ?? null, o.start ?? null, o.end ?? null, o.caregiver ?? null, o.reason ?? "Synthetic: care must go ahead", o.change ?? null, o.expected ?? [], o.key ?? randomUUID()]).then((r) => r[0].r);
const preview = async (o: Save) => (await q(o.actor ?? w.ownerA, "select ogevia_api.preview_shift_override($1,$2,$3,$4,$5,$6::date,$7::time,$8::time,$9) r",
  [o.org ?? w.orgA, o.action, o.shift ?? null, o.fx?.client ?? null, o.fx?.service ?? null, o.date ?? null, o.start ?? null, o.end ?? null, o.caregiver ?? null]))[0].r;
const keys = (p: any) => (p.blocks as any[]).filter((b) => b.allowed && !b.inForce).map((b) => `${b.check}:${b.code}`);
const refusedKeys = (p: any) => (p.blocks as any[]).filter((b) => !b.allowed).map((b) => b.check);
const open = async (fx: Fx, n: number, start = "09:00", end = "11:00") => (await q(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,$5::time,$6::time,null,null)", [w.orgA, fx.client, fx.service, day(n), start, end]))[0].shift_id as string;
const state = async () => (await sql(`select (select count(*) from ogevia.shifts)::int shifts, (select count(*) from ogevia.authorization_reservations)::int res,
  (select count(*) from ogevia.operational_override_decisions)::int decisions, (select count(*) from ogevia.availability_overrides)::int av, (select count(*) from ogevia.audit_events)::int audit`))[0];
const decisions = (shift: string) => sql("select issue_key, revoke_reason, revoked_at is null as open, reason, original_warning from ogevia.operational_override_decisions where subject_id = $1 order by decided_at, issue_key", [shift]);
const cg = async (shift: string) => (await sql("select caregiver_record_id c from ogevia.shifts where id = $1", [shift]))[0].c as string | null;
/** An approved caregiver for a new client. */
const approved = async () => { const fx = await client(); await approveForService(db, w, w.caregiverA1, fx.service); await approveForService(db, w, w.caregiverA2, fx.service); return fx; };

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2100);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
  const r = async (a: Actor) => (await sql("select id from ogevia.caregiver_records where linked_user_id = $1", [a.userId]))[0].id as string;
  rec = await r(w.caregiverA1); rec2 = await r(w.caregiverA2);
  await q(w.ownerA, "select ogevia_api.set_work_hour_policy($1,'block',60,6000,'Synthetic: one hour a day')", [w.orgA]);
}, 240_000);
afterAll(async () => db?.drop());

describe("create a shift with the override", () => {
  it("lists every block, then saves the shift, the caregiver and both approvals together; a retry adds nothing", async () => {
    const fx = await approved(); await requirement(fx);
    const at: Save = { action: "create", fx, date: day(10), start: "09:00", end: "11:00", caregiver: rec };
    const p = await preview(at);
    expect(keys(p).map((k) => k.split(":")[0]).sort()).toEqual(["client", "hours"]);
    expect(refusedKeys(p)).toEqual([]);
    const key = randomUUID();
    const out = await save({ ...at, expected: keys(p), key });
    expect(out.approvals).toBe(2);
    expect(await cg(out.shiftId)).toBe(rec);
    const d = await decisions(out.shiftId);
    expect(d.map((x) => [x.issue_key, x.open, x.original_warning.caregiverRecordId === rec])).toEqual([["client_requirement", true, true], ["hours_limit", true, true]]);
    const before = await state();
    expect((await save({ ...at, expected: keys(p), key })).shiftId).toBe(out.shiftId);
    expect(await state()).toEqual(before);
    expect((await sql("select count(*)::int n from ogevia.shift_coverage_events where shift_id = $1", [out.shiftId]))[0].n).toBe(0);
  });
  it("saves nothing when the reason is missing, a block was not shown, the block is not overridable, or the caller is not the Owner", async () => {
    const fx = await approved();
    const at: Save = { action: "create", fx, date: day(11), start: "09:00", end: "11:00", caregiver: rec };
    const shown = keys(await preview(at));
    const before = await state();
    await expectPgError(save({ ...at, expected: shown, reason: "  " }), "OGV22");
    await requirement(fx);                                   // appears after the Owner looked
    await expectPgError(save({ ...at, expected: shown }), "OGC09", /changed/);
    await expectPgError(save({ ...at, expected: shown, actor: w.managerA }), "OGA03");
    await expectPgError(preview({ ...at, actor: w.managerA }), "OGA03");
    await expectPgError(save({ ...at, expected: shown, actor: w.managerB }), "OGN04");
    await expectPgError(preview({ ...at, actor: w.managerB }), "OGN04");
    await expectPgError(save({ ...at, expected: shown, org: w.orgB }), "OGN04");
    await expectPgError(save({ action: "assign", shift: randomUUID(), caregiver: rec }), "OGN04");
    // past the authorization: never overridable
    const small = await client(60);
    const over: Save = { ...at, fx: small };
    expect(refusedKeys(await preview(over))).toContain("authorization");
    await expectPgError(save({ ...over, expected: keys(await preview(over)) }), "OGC09", /authoriz/i);
    const after = await state();
    expect([after.shifts, after.res, after.decisions, after.av]).toEqual([before.shifts, before.res, before.decisions, before.av]);
  });
  it("a revoked service approval cannot be overridden", async () => {
    const service = (await sql("insert into ogevia.services (organization_id, code, name) values ($1,'SYN-R','Synthetic revoked') returning id", [w.orgA]))[0].id as string;
    const fx = await freshClient(db, { ...w, serviceA: service }, w.caregiverA2, 100000, w.orgA, { before: 5, after: 300 });
    await approveForService(db, w, w.caregiverA2, service);
    await sql("update ogevia.caregiver_service_approvals set revoked_at = now(), revoked_by = $2, revoked_effective_on = current_date - 1, revocation_reason = 'Synthetic' where service_id = $1", [service, w.ownerA.userId]);
    const at: Save = { action: "create", fx, date: day(13), start: "09:00", end: "10:00", caregiver: rec2 };
    expect(refusedKeys(await preview(at))).toContain("service");
    await expectPgError(save({ ...at, expected: ["service:service_revoked"] }), "OGR30", /cannot be overridden/);
  });
  it("a non-overridable block (overlapping care) refuses the whole save even with every overridable block acknowledged", async () => {
    const a = await approved(); const b = await approved();
    const first = await save({ action: "create", fx: a, date: day(12), start: "09:00", end: "11:00", caregiver: rec, expected: keys(await preview({ action: "create", fx: a, date: day(12), start: "09:00", end: "11:00", caregiver: rec })) });
    expect(first.approvals).toBe(1);
    const at: Save = { action: "create", fx: b, date: day(12), start: "10:00", end: "12:00", caregiver: rec };
    const p = await preview(at);
    expect(refusedKeys(p)).toContain("conflict");
    const before = await state();
    await expectPgError(save({ ...at, expected: keys(p) }), "OGR30", /cannot be overridden/);
    expect(await state()).toEqual(before);
  });
});

describe("assign and time change", () => {
  it("assigning records the approval with the assignment; changing the time ends it, keeps it on record and needs a new one", async () => {
    const fx = await approved();
    const shift = await open(fx, 20);
    const p = await preview({ action: "assign", shift, caregiver: rec });
    expect(keys(p)).toEqual(["hours:daily_hour_limit"]);
    await save({ action: "assign", shift, caregiver: rec, expected: keys(p) });
    expect(await cg(shift)).toBe(rec);
    // an ordinary time change is refused: the approval covered the old time only
    await expectPgError(q(w.ownerA, "select * from ogevia_api.reschedule_shift($1,$2,$3::date,'10:00','12:00','Synthetic',null)", [w.orgA, shift, day(20)]), "OGR30", /limit/i);
    expect((await decisions(shift))[0].open).toBe(true);
    const at: Save = { action: "reschedule", shift, date: day(20), start: "10:00", end: "12:00" };
    const again = await preview(at);
    expect(again.endsEarlierApproval).toBe(true);
    expect(keys(again)).toEqual(["hours:daily_hour_limit"]);
    await save({ ...at, expected: keys(again), reason: "Synthetic: moved, still needed", change: "Client asked" });
    const d = await decisions(shift);
    expect(d.map((x) => [x.open, x.revoke_reason, x.reason])).toEqual([[false, "The shift was changed", "Synthetic: care must go ahead"], [true, null, "Synthetic: moved, still needed"]]);
    expect((await sql("select count(*)::int n from ogevia.audit_events where entity_id = any (select id from ogevia.operational_override_decisions where subject_id = $1)", [shift]))[0].n).toBe(3);
    // moving back does not revive the first approval
    expect(keys(await preview({ ...at, start: "09:00", end: "11:00" }))).toEqual(["hours:daily_hour_limit"]);
  });
  it("changing the caregiver ends the approval; the next caregiver is not covered by it", async () => {
    const fx = await approved();
    const shift = await open(fx, 21);
    await save({ action: "assign", shift, caregiver: rec, expected: keys(await preview({ action: "assign", shift, caregiver: rec })) });
    expect(keys(await preview({ action: "assign", shift, caregiver: rec2 }))).toEqual(["hours:daily_hour_limit"]);
    await expectPgError(q(w.managerA, "select ogevia_api.assign_shift_caregiver($1,$2,$3,'Synthetic',null)", [w.orgA, shift, rec2]), "OGR30", /limit/i);
    await save({ action: "assign", shift, caregiver: rec2, expected: ["hours:daily_hour_limit"] });
    expect((await decisions(shift)).map((x) => [x.open, x.revoke_reason])).toEqual([[false, "The caregiver on the shift was changed"], [true, null]]);
    await q(w.managerA, "select ogevia_api.cancel_shift($1,$2,'Synthetic: cancelled',null)", [w.orgA, shift]);
    expect((await decisions(shift)).every((x) => !x.open)).toBe(true);
  });
  it("service approval and outside availability are approved in the same save", async () => {
    const service = (await sql("insert into ogevia.services (organization_id, code, name) values ($1,'SYN-N','Synthetic unapproved') returning id", [w.orgA]))[0].id as string;
    const fx = await freshClient(db, { ...w, serviceA: service }, w.caregiverA1, 100000, w.orgA, { before: 5, after: 300 });
    await q(w.ownerA, "select ogevia_api.set_work_hour_policy($1,'off',480,2400,'Synthetic: off for this case')", [w.orgA]);
    await sql("delete from ogevia.caregiver_availability_windows where caregiver_record_id = $1", [rec]);
    const at: Save = { action: "create", fx, date: day(30), start: "09:00", end: "10:00", caregiver: rec };
    const p = await preview(at);
    expect(keys(p).map((k) => k.split(":")[0])).toContain("service");
    const out = await save({ ...at, expected: keys(p) });
    expect(await cg(out.shiftId)).toBe(rec);
    expect((await decisions(out.shiftId)).map((x) => x.issue_key)).toContain("one_shift_exception");
    if (keys(p).some((k) => k.startsWith("availability"))) expect((await sql("select count(*)::int n from ogevia.availability_overrides where shift_id = $1", [out.shiftId]))[0].n).toBe(1);
    const moved: Save = { action: "reschedule", shift: out.shiftId, date: day(30), start: "11:00", end: "12:00" };
    await save({ ...moved, expected: keys(await preview(moved)), change: "Synthetic move" });
    const ex = (await decisions(out.shiftId)).filter((x) => x.issue_key === "one_shift_exception");
    expect(ex.map((x) => x.open)).toEqual([false, true]);
    await q(w.ownerA, "select ogevia_api.set_work_hour_policy($1,'block',60,6000,'Synthetic: one hour a day')", [w.orgA]);
  });
  it("two saves at once: one wins, the other changes nothing", async () => {
    const fx = await approved();
    const shift = await open(fx, 40);
    const expected = keys(await preview({ action: "assign", shift, caregiver: rec }));
    const r = await Promise.allSettled([save({ action: "assign", shift, caregiver: rec, expected }), save({ action: "assign", shift, caregiver: rec, expected })]);
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await decisions(shift)).filter((x) => x.open)).toHaveLength(1);
  });
});

describe("availability signal and rollback", () => {
  it("says yes to the Owner only; rolls back and re-applies", async () => {
    const can = async (a: Actor) => (await q(a, "select ogevia_api.shift_override_available($1) a", [w.orgA]))[0].a as boolean;
    expect([await can(w.ownerA), await can(w.managerA), await can(w.managerB)]).toEqual([true, false, false]);
    await runSql(readFileSync(new URL("../pending/rollback/0176_shift_override_save.down.sql", import.meta.url), "utf8"));
    expect((await sql("select count(*)::int n from pg_proc where proname in ('save_shift_with_override','preview_shift_override','shift_override_available','shift_override_blocks','shift_override_active_for')"))[0].n).toBe(0);
    await runSql(readFileSync(new URL("0176_shift_override_save.sql", PENDING), "utf8"));
    expect(await can(w.ownerA)).toBe(true);
  });
});
