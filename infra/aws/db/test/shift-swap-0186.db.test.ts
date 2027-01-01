// 0186 (PENDING): the office swaps caregivers between scheduled shifts in one action: two shifts, a triangle, or a move onto an open shift. SYNTHETIC data only.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, endedVisit, expectPgError, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const UP = new URL("0186_shift_swap.sql", PENDING);
const DOWN = new URL("../pending/rollback/0186_shift_swap.down.sql", import.meta.url);
const VIOLATIONS = new URL("../../../../docs/releases/2027-01-cleanup/step1/E2-office-eligibility.sql", import.meta.url);
let db: TestDb; let w: World; let today: string;
let admin: Actor; let ownerB: Actor; let north: string; let south: string; let officeB: string;
let cN: string; let cS: string; let cNone: string; let service: string; let legacyShift: string;
let cg: { n: string; s: string; none: string };

const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const q = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const asPublic = async <T>(fn: (c: pg.PoolClient) => Promise<T>) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_app"); const r = await fn(c); await c.query("commit"); return r; } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const day = async (n: number) => (await q("select to_char($1::date + $2::int, 'YYYY-MM-DD') d", [today, n]))[0].d as string;
let dayN = 3;
const shift = async (client: string, caregiver: string | null, offset?: number, a: Actor = w.ownerA) =>
  (await call(a, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00','10:00',$5,null)", [w.orgA, client, service, await day(offset ?? dayN++), caregiver]))[0].shift_id as string;
const standing = (caregiver: string, client: string) => call(w.ownerA, "select * from ogevia_api.create_assignment($1,$2,$3,$4,$5::date,null,null)", [w.orgA, caregiver, client, service, today]);
const offer = (ids: string[]) => call(w.ownerA, "select ogevia_api.set_service_offices($1,$2,$3::uuid[])", [w.orgA, service, ids]);
const enforce = (on: boolean) => call(w.ownerA, "select ogevia_api.set_office_access_enforcement($1,$2)", [w.orgA, on]);
const grant = (user: Actor, office: string, level: string) => call(w.ownerA, "select ogevia_api.set_office_access($1,$2,$3,$4)", [w.orgA, user.userId, office, level]);
const offices = (type: string, id: string, primary: string | null, more: string[] = []) => call(w.ownerA, "select ogevia_api.set_person_offices($1,$2,$3,$4,$5::uuid[])", [w.orgA, type, id, primary, more]);
const gate = (a: Actor, kind: string, id: string) => call(a, "select ogevia_api.office_target_gate($1,$2)", [kind, id]);
const sorted = (...x: string[]) => [...x].sort();
const refused = (p: Promise<unknown>, detail: string) => p.then(() => { throw new Error("expected refusal"); }, (e: any) => { expect(e.code).toBe("OGR30"); expect(e.detail).toBe(detail); });
const NOT_ASSIGNED = "office_caregiver_not_assigned"; const NOT_OFFERED = "office_service_not_offered";

/** A caregiver who passes every existing rule, so only the office rule can refuse them. */
async function eligible(name: string, types: { cpr: string; tb: string }) {
  const rec = (await call(w.managerA, "select * from ogevia_api.create_caregiver($1,'Synthetic',$2,null,'onboarding',null)", [w.orgA, name]))[0].caregiver_record_id as string;
  const sub = randomUUID(); const email = `synthetic.${randomUUID().slice(0, 8)}@example.test`;
  await call(w.managerA, "select ogevia_api.begin_caregiver_invitation($1,$2,$3)", [w.orgA, rec, email]);
  await call(w.managerA, "select * from ogevia_api.complete_caregiver_invitation($1,$2,$3,$4,false)", [w.orgA, rec, email, sub]);
  await asActor(db, sub, (c) => c.query("select ogevia_api.note_my_sign_in()"));
  await call(w.ownerA, "select ogevia_api.verify_background_check($1,$2,'approved','Synthetic clearance on file',null)", [w.orgA, rec]);
  await call(w.managerA, "select ogevia_api.record_onboarding_item($1,$2,'training','complete',$3::date,null,null,null)", [w.orgA, rec, today]);
  for (const d of [0, 1, 2, 3, 4, 5, 6]) await q("insert into ogevia.caregiver_availability_windows(organization_id, caregiver_record_id, weekday, start_local, end_local) values ($1,$2,$3,'00:00','23:59')", [w.orgA, rec, d]);
  for (const type of [types.cpr, types.tb]) {
    const doc = (await call(w.managerA, "select ogevia_api.request_staff_document($1,$2,$3,null,null) as id", [w.orgA, rec, type]))[0].id;
    const version = randomUUID();
    const row = (await call(w.ownerA, "select * from ogevia_api.register_document_version($1,$2,$3,'v1','application/pdf',1234,$4,$5::date,$6::date,null)", [doc, version, `${w.orgA}/documents/${doc}/${version}`, "c".repeat(64), await day(-1), await day(300)]))[0];
    await call(w.ownerA, "select ogevia_api.review_document_version($1,'verified',null,null)", [row.document_version_id]);
  }
  await call(w.ownerA, "select ogevia_api.approve_caregiver_for_work($1,$2,$3)", [w.orgA, rec, randomUUID()]);
  await call(w.ownerA, "select ogevia_api.approve_caregiver_service($1,$2,$3,$4::date,null,'Synthetic approval')", [w.orgA, rec, service, today]);
  return rec;
}

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 7860);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
  const person = async (org: string, name: string, role: string) => {
    const sub = randomUUID();
    const userId = (await q("insert into ogevia.app_users (cognito_sub, display_name) values ($1,$2) returning id", [sub, name]))[0].id;
    await q("insert into ogevia.organization_memberships (organization_id, user_id, role, status) values ($1,$2,$3,'active')", [org, userId, role]);
    return { sub, userId };
  };
  admin = await person(w.orgA, "ADMIN_A", "organization_admin");
  ownerB = await person(w.orgB, "OWNER_B", "organization_owner");
  const office = async (a: Actor, org: string, name: string) => (await call(a, "select ogevia_api.create_office($1,$2,null) as id", [org, name]))[0].id as string;
  north = await office(w.ownerA, w.orgA, "North"); south = await office(w.ownerA, w.orgA, "South"); officeB = await office(ownerB, w.orgB, "Other agency office");
  const fx = await freshClient(db, w, w.caregiverA1, 600000, w.orgA, { before: 5, after: 300 });
  service = fx.service; cN = fx.client;
  const another = async () => {
    const c = (await q("insert into ogevia.clients (organization_id) values ($1) returning id", [w.orgA]))[0].id as string;
    await q(`insert into ogevia.client_authorizations (organization_id, client_id, service_id, payer, monthly_authorized_minutes, period_start, period_end)
             values ($1,$2,$3,'SYNTHETIC-PAYER',600000, $4::date - 40, $4::date + 300)`, [w.orgA, c, service, today]);
    return c;
  };
  cS = await another(); cNone = await another();
  const cpr = (await call(w.managerA, "select ogevia_api.create_document_type($1,'CPR card',true,null) as id", [w.orgA]))[0].id as string;
  const tb = (await call(w.managerA, "select ogevia_api.create_document_type($1,'TB result',true,null) as id", [w.orgA]))[0].id as string;
  for (const [type, key] of [[cpr, "cpr"], [tb, "tb"]]) {
    await call(w.ownerA, "select ogevia_api.set_document_work_requirement($1,$2,$3,'Agency policy')", [w.orgA, key, type]);
    await call(w.ownerA, "select ogevia_api.set_requirement_policy($1,$2,'document_expiry',null,'Per agency policy')", [w.orgA, key]);
  }
  cg = { n: await eligible("North", { cpr, tb }), s: await eligible("South", { cpr, tb }), none: await eligible("Nowhere", { cpr, tb }) };
  await offices("client", cN, north); await offices("client", cS, south);
  await offices("caregiver", cg.n, north); await offices("caregiver", cg.s, south);
  legacyShift = await shift(cN, cg.s);   // made while limits are off: allowed, and must stay
  await grant(w.managerA, north, "edit");
}, 240_000);
afterAll(async () => db?.drop());

const swap = (a: Actor, moves: Array<[string, string]>, reason: string | null = "Synthetic: better use of hours") =>
  call(a, "select ogevia_api.swap_shift_caregivers($1,$2::jsonb,$3) as r", [w.orgA, JSON.stringify(moves.map(([shiftId, caregiverRecordId]) => ({ shiftId, caregiverRecordId }))), reason]).then((r) => r[0].r);
const on = async (id: string) => (await q("select caregiver_record_id from ogevia.shifts where id = $1", [id]))[0].caregiver_record_id as string | null;
const code = (p: Promise<unknown>, c: string) => p.then(() => { throw new Error("expected refusal"); }, (e: any) => expect(e.code).toBe(c));
const sameDay = async () => dayN++;

describe("0186: swapping caregivers between shifts", () => {
  it("two shifts at the same time trade caregivers in one action; the one-at-a-time change is refused as already booked", async () => {
    const d = await sameDay(); const s1 = await shift(cN, cg.n, d); const s2 = await shift(cS, cg.s, d);
    await code(call(w.ownerA, "select ogevia_api.assign_shift_caregiver($1,$2,$3,'Synthetic',null)", [w.orgA, s1, cg.s]), "OGC09");
    expect(await swap(w.ownerA, [[s1, cg.s], [s2, cg.n]])).toEqual({ state: "swapped", shifts: 2 });
    expect([await on(s1), await on(s2)]).toEqual([cg.s, cg.n]);
    const ev = await q("select shift_id, original_caregiver_record_id o, replacement_caregiver_record_id r, reason from ogevia.shift_coverage_events where shift_id = any($1::uuid[]) and event_type = 'reassigned' order by created_at desc", [[s1, s2]]);
    expect(ev.find((e) => e.shift_id === s1)).toMatchObject({ o: cg.n, r: cg.s, reason: "Synthetic: better use of hours" });
    expect(ev.find((e) => e.shift_id === s2)).toMatchObject({ o: cg.s, r: cg.n });
    const told = await q("select count(*)::int n from ogevia.user_notifications where title like 'Schedule change%' and dedupe_key like 'swapout:%' and dedupe_key like any($1::text[])", [[`%${s1}`, `%${s2}`]]);
    expect(told[0].n).toBe(2);   // each caregiver is told about the shift they were taken off
    expect((await q("select count(*)::int n from ogevia.audit_events where action = 'shift.caregiver_released_for_swap' and entity_id = any($1::uuid[])", [[s1, s2]]))[0].n).toBe(2);
  });
  it("three shifts rotate (a triangle)", async () => {
    const d = await sameDay(); const s1 = await shift(cN, cg.n, d); const s2 = await shift(cS, cg.s, d); const s3 = await shift(cNone, cg.none, d);
    expect(await swap(w.ownerA, [[s1, cg.s], [s2, cg.none], [s3, cg.n]])).toMatchObject({ state: "swapped", shifts: 3 });
    expect([await on(s1), await on(s2), await on(s3)]).toEqual([cg.s, cg.none, cg.n]);
  });
  it("the caregiver moves to an open shift at the same time and another caregiver takes their shift", async () => {
    const d = await sameDay(); const s1 = await shift(cN, cg.n, d); const open = await shift(cS, null, d);
    expect(await swap(w.ownerA, [[s1, cg.s], [open, cg.n]])).toMatchObject({ state: "swapped" });
    expect([await on(s1), await on(open)]).toEqual([cg.s, cg.n]);
  });
  it("all or nothing: a caregiver busy on a shift outside the swap stops the whole swap and nothing changes", async () => {
    const d = await sameDay(); const s1 = await shift(cN, cg.n, d); const s2 = await shift(cS, cg.s, d); await shift(cNone, cg.none, d);
    await code(swap(w.ownerA, [[s1, cg.none], [s2, cg.n]]), "OGC09");
    expect([await on(s1), await on(s2)]).toEqual([cg.n, cg.s]);
  });
  it("nobody ends up on two shifts at once: the same caregiver cannot be given two overlapping shifts in one swap", async () => {
    const d = await sameDay(); const s1 = await shift(cN, cg.n, d); const s2 = await shift(cS, cg.s, d);
    await code(swap(w.ownerA, [[s1, cg.none], [s2, cg.none]]), "OGC09");
    expect([await on(s1), await on(s2)]).toEqual([cg.n, cg.s]);
  });
  it("a caregiver without the service approval is refused inside a swap too, and nothing changes", async () => {
    const d = await sameDay(); const s1 = await shift(cN, cg.n, d); const s2 = await shift(cS, cg.s, d);
    for (const a of await q("select id from ogevia.caregiver_service_approvals where caregiver_record_id = $1 and revoked_at is null", [cg.none])) await call(w.ownerA, "select ogevia_api.revoke_caregiver_service($1,$2,'Synthetic revocation',$3::date)", [w.orgA, a.id, today]);
    try { await code(swap(w.ownerA, [[s1, cg.none], [s2, cg.n]]), "OGR30"); }
    finally { await call(w.ownerA, "select ogevia_api.approve_caregiver_service($1,$2,$3,$4::date,null,'Synthetic approval')", [w.orgA, cg.none, service, today]); }
    expect([await on(s1), await on(s2)]).toEqual([cg.n, cg.s]);
  });
  it("needs two to eight shifts, a reason, and each shift once; a caregiver and another agency are refused", async () => {
    const d = await sameDay(); const s1 = await shift(cN, cg.n, d); const s2 = await shift(cS, cg.s, d);
    await code(swap(w.ownerA, [[s1, cg.s]]), "OGV22");
    await code(swap(w.ownerA, [[s1, cg.s], [s2, cg.n]], " "), "OGV22");
    await code(swap(w.ownerA, [[s1, cg.s], [s1, cg.none]]), "OGV22");
    await code(swap(w.ownerA, [[s1, cg.n], [s2, cg.n]]), "OGC09");   // already on that shift
    await expect(swap(w.caregiverA1, [[s1, cg.s], [s2, cg.n]])).rejects.toBeTruthy();
    await expect(call(ownerB, "select ogevia_api.swap_shift_caregivers($1,$2::jsonb,'Synthetic')", [w.orgB, JSON.stringify([{ shiftId: s1, caregiverRecordId: cg.s }, { shiftId: s2, caregiverRecordId: cg.n }])])).rejects.toBeTruthy();
    expect([await on(s1), await on(s2)]).toEqual([cg.n, cg.s]);
  });
  it("office limits on: a swap that would put a caregiver with a client of another office is refused whole", async () => {
    const d = await sameDay(); const s1 = await shift(cN, cg.n, d); const s2 = await shift(cNone, cg.none, d);
    await enforce(true);
    try { await code(swap(w.ownerA, [[s1, cg.s], [s2, cg.n]]), "OGR30"); } finally { await enforce(false); }
    expect([await on(s1), await on(s2)]).toEqual([cg.n, cg.none]);
  });
  it("rolls back and applies again", async () => {
    await runSql(readFileSync(DOWN, "utf8"));
    expect((await q("select to_regproc('ogevia_api.swap_shift_caregivers') is null as gone"))[0].gone).toBe(true);
    await runSql(readFileSync(UP, "utf8"));
    expect((await q("select has_function_privilege('ogevia_app', 'ogevia_api.swap_shift_caregivers(uuid,jsonb,text)', 'execute') as ok"))[0].ok).toBe(true);
  });
});
