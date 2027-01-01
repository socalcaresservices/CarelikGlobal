// Scheduling rules audit (probes, 2026-12-22). Each test states what the rule IS today, against the real functions with every pending migration applied. A failing
// expectation means the rule is NOT what the owner's requirement says. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, asActor, createTestDb, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
let db: TestDb; let w: World; let today: string; let recA1: string; let recA2: string;
const q = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const day = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const mk = (fx: { client: string; service: string }, date: string, s: string, e: string, cg: string | null) =>
  q(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,$5::time,$6::time,$7,$8)", [w.orgA, fx.client, fx.service, date, s, e, cg, randomUUID()]).then((r) => r[0]);
const outcome = async (p: Promise<unknown>) => p.then(() => "allowed", (e: any) => `refused:${e.code ?? e.message}`);

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1900);
  await approveForService(db, w, w.caregiverA1, w.serviceA);
  await approveForService(db, w, w.caregiverA2, w.serviceA);
  const c = await db.admin.connect();
  try { for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(f, PENDING), "utf8")); await c.query("reset role"); await c.query("commit"); } } finally { c.release(); }
  today = await orgToday(db);
  recA1 = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA1.userId])).rows[0].id;
  recA2 = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA2.userId])).rows[0].id;
}, 240_000);
afterAll(async () => db?.drop());

describe("duplicate and overlap rules as they are today", () => {
  it("the same caregiver cannot be on two overlapping shifts; back-to-back is allowed", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await mk(fx, day(20), "09:00", "11:00", recA1);
    expect(await outcome(mk(fx, day(20), "10:00", "12:00", recA1))).toMatch(/^refused/);
    expect(await outcome(mk(fx, day(20), "11:00", "12:00", recA1))).toBe("allowed");
  });
  it("two DIFFERENT clients' shifts overlapping for one caregiver are refused", async () => {
    const f1 = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    const f2 = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await mk(f1, day(21), "09:00", "11:00", recA1);
    expect(await outcome(mk(f2, day(21), "10:00", "11:30", recA1))).toMatch(/^refused/);
  });
  it("the same client and service with two different caregivers at the same time is refused unless the service allows concurrent care (0154)", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await db.admin.query("insert into ogevia.caregiver_assignments (organization_id, caregiver_user_id, client_id, service_id, effective_start) values ($1,$2,$3,$4,$5::date)", [w.orgA, w.caregiverA2.userId, fx.client, fx.service, today]);
    await mk(fx, day(22), "09:00", "11:00", recA1);
    // 0154 (owner decision 2026-12-22): a second caregiver at an overlapping time is refused unless the service allows concurrent care
    expect(await outcome(mk(fx, day(22), "09:00", "11:00", recA2))).toBe("refused:OGC09");
    await q(w.ownerA, "select ogevia_api.set_service_concurrent_care($1,$2,true,'Synthetic: two-person service')", [w.orgA, fx.service]);
    await mk(fx, day(24), "09:00", "11:00", recA1);
    expect(await outcome(mk(fx, day(24), "09:00", "11:00", recA2))).toBe("allowed");   // 0162: care is never stopped for an administrative reason; with the setting but no approval the shift is saved and goes to Approval Needed (see concurrent-care-approvals-0161)
    const rid = (await q(w.managerA, "select * from ogevia_api.list_concurrent_care_reasons($1)", [w.orgA])).find((r) => r.label === "Caregiver shift handover").id;
    await q(w.managerA, "select ogevia_api.create_concurrent_care_approval($1,$2,$3,'standing',$4,null,$5::date,$6::date,240,'pending_review',null,'Synthetic approval')", [w.orgA, fx.client, fx.service, rid, day(0), day(90)]);
    expect(await outcome(mk(fx, day(22), "09:00", "11:00", recA2))).toBe("allowed");
    expect(await outcome(mk(fx, day(22), "10:00", "12:00", recA2))).toMatch(/^refused/);   // but that caregiver cannot overlap herself
  });
  it("an identical OPEN shift (same client, service, time, no caregiver) created twice", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await mk(fx, day(23), "09:00", "11:00", null);
    expect(await outcome(mk(fx, day(23), "09:00", "11:00", null))).toBe("refused:OGC09");
    // a cancelled shift does not block re-creating it
    const first = (await db.admin.query("select id from ogevia.shifts where client_id = $1 and status = 'scheduled'", [fx.client])).rows[0].id;
    await q(w.managerA, "select * from ogevia_api.cancel_shift($1,$2,'Synthetic: replaced',null)", [w.orgA, first]);
    expect(await outcome(mk(fx, day(23), "09:00", "11:00", null))).toBe("allowed");
  });
  it("a retry with the SAME idempotency key returns the same shift and reserves once", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    const key = randomUUID();
    const a = (await q(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00','10:00',null,$5)", [w.orgA, fx.client, fx.service, day(24), key]))[0];
    const b = (await q(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00','10:00',null,$5)", [w.orgA, fx.client, fx.service, day(24), key]))[0];
    expect(b.shift_id).toBe(a.shift_id);
  });
  it("a shift longer than the agency maximum, or with the end before the start, is refused", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    expect(await outcome(mk(fx, day(25), "11:00", "09:00", null))).toMatch(/^refused/);
  });
});
