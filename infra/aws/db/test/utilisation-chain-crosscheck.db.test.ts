// Cross-check (SD10): the planned-usage read (0147 get_monthly_utilisation) and the monthly-chain report (0070) must give the SAME numbers for the same client, service and month. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, ageVisit, api, asActor, createTestDb, expectPgError, freshClient, orgToday, seedWorld, signedVisit, type Actor, type TestDb, type World } from "./harness.js";

let db: TestDb;
let w: World;
let today: string;
let monthStart: string;
type Fx = { client: string; service: string; auth: string };
const q = (sql: string, params: unknown[] = []) => db.admin.query(sql, params);
const as = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const chain = (a: Actor = w.managerA, client: string | null = null, org = w.orgA, month = monthStart) =>
  as(a, "select * from ogevia_api.get_monthly_chain_report($1,$2::date,$3)", [org, month, client]);
const approve = (a: Actor, visit: string, minutes: number) => as(a, "select ogevia_api.approve_visit_for_billing($1,$2,null,null) as id", [visit, minutes]).then((r) => r[0].id as string);
async function reserved(f: Fx, startMin: number, minutes: number) {
  const shift = (await q(
    `insert into ogevia.shifts (organization_id, client_id, service_id, starts_at, ends_at, status, authorization_lineage_id)
     select $1,$2,$3, now() + make_interval(mins => $4), now() + make_interval(mins => $4 + $5), 'scheduled', a.lineage_id from ogevia.client_authorizations a where a.id = $6 returning id`,
    [w.orgA, f.client, f.service, startMin, minutes, f.auth])).rows[0].id as string;
  await q(`insert into ogevia.authorization_reservations (organization_id, authorization_lineage_id, care_request_id, shift_id, service_date, reserved_minutes)
           select $1, a.lineage_id, null, $2, $3::date, $4 from ogevia.client_authorizations a where a.id = $5`, [w.orgA, shift, today, minutes, f.auth]);
  return shift;
}
async function noSignerVisit(f: Fx, minutes: number) {
  const v = await api.start(db, w.caregiverA1, w.orgA, f.client, f.service, null, "Synthetic: extra help");
  await ageVisit(db, v, minutes);
  await api.end(db, w.caregiverA1, v);
  await api.confirm(db, w.caregiverA1, v, { method: "unable_to_confirm", reason: "Client asleep (synthetic)" });
  return v;
}

const PENDING = new URL("../pending/migrations/", import.meta.url);
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 600);
  await approveForService(db, w, w.caregiverA1, w.serviceA);
  const c = await db.admin.connect();
  try { for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(f, PENDING), "utf8")); await c.query("reset role"); await c.query("commit"); } } finally { c.release(); }
  today = await orgToday(db);
  monthStart = `${today.slice(0, 7)}-01`;
}, 240_000);
afterAll(async () => db?.drop());

describe("planned usage and the monthly chain report agree", () => {
  it("authorised, worked, billable, scheduled/reserved and needs-reconciliation are identical; the two 'left' measures differ by exactly the pending minutes, and verified-delivered never exceeds worked", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 5000, w.orgA, { before: 40, after: 200 });
    await signedVisit(db, w.caregiverA1, w, 30, w.orgA, f.client, f.service);
    const approved = (await signedVisit(db, w.caregiverA1, w, 40, w.orgA, f.client, f.service)).visit;
    await approve(w.managerA, approved, 40);
    await noSignerVisit(f, 20);
    await reserved(f, 24 * 60, 60);
    await reserved(f, -30, 45);
    await reserved(f, -300, 35);
    const c = (await chain(w.managerA, f.client))[0];
    const u = (await as(w.managerA, "select * from ogevia_api.get_monthly_utilisation($1,$2::date,null,$3,$4)", [w.orgA, monthStart, f.client, f.service]))[0];
    expect(u, "utilisation row").toBeTruthy();
    expect({ authorized: u.authorized_minutes, worked: u.worked_minutes, billable: u.billable_minutes, needsRecon: u.needs_reconciliation_minutes })
      .toEqual({ authorized: c.authorized_minutes, worked: c.worked_minutes, billable: c.billable_minutes, needsRecon: c.needs_reconciliation_minutes });
    // TWO named "left" measures (0079, by design): the chain's remaining = authorised - billable - adjustments - reserved (work awaiting confirmation is NOT yet consumed);
    // planned usage's hours left = authorised - (billable + rounding + pending) - reserved (work awaiting confirmation IS held). They differ by exactly the pending minutes.
    const sum = (await as(w.managerA, "select * from ogevia_api.list_monthly_service_summary($1,$2::date,$3)", [w.orgA, monthStart, f.client]))[0];
    expect(u.hours_left_minutes).toBe(sum.hours_left_minutes);
    expect(c.remaining_minutes - u.hours_left_minutes).toBe(u.pending_minutes);
    expect(u.pending_minutes).toBe(20);
    console.log("CROSSCHECK", JSON.stringify({ chain: { sched: c.scheduled_minutes, reserved: c.reserved_minutes, confirmed: c.confirmed_minutes }, util: { ahead: u.scheduled_ahead_minutes, verified: u.verified_delivered_minutes, rounding: u.rounding_minutes, pending: u.pending_minutes } }));
    expect(u.verified_delivered_minutes).toBeLessThanOrEqual(u.worked_minutes);
    expect(u.scheduled_ahead_minutes).toBe(c.scheduled_minutes);
  });
});
