// R63: assigning a caregiver to a shift is enough to sign in and start the visit. No usual-caregiver (assignment) row exists. SYNTHETIC data only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, freshClient, seedWorld, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb, w: World, handler: ReturnType<typeof createHandler>;
beforeAll(async () => {
  db = await createTestDb();
  w = await seedWorld(db, 1500);
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => {} });
}, 180_000);
afterAll(async () => { await db?.drop(); });
const call = async (route: string, sub: string, options: Parameters<typeof event>[1]) => { const r = await handler(event(route, { sub, ...options })); return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any }; };

async function shiftOnly(offsetMinutes: number) {
  const f = await freshClient(db, w, w.caregiverA1, 600);
  await db.admin.query("update ogevia.shifts set status = 'cancelled' where caregiver_user_id = $1 and status = 'scheduled'", [w.caregiverA1.userId]);
  // The usual-caregiver link is removed: the only thing tying the caregiver to this client is the shift.
  const fx = await db.admin.connect();
  try { await fx.query("set session_replication_role = replica"); await fx.query("delete from ogevia.caregiver_assignments where client_id = $1", [f.client]); } finally { await fx.query("set session_replication_role = origin"); fx.release(); }
  await db.admin.query(
    `insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_user_id, caregiver_record_id, starts_at, ends_at)
     select $1,$2,$3,$4,cr.id, now() + ($5 || ' minutes')::interval, now() + ($5 || ' minutes')::interval + interval '2 hours'
       from ogevia.caregiver_records cr where cr.organization_id=$1 and cr.linked_user_id=$4 limit 1`,
    [w.orgA, f.client, f.service, w.caregiverA1.userId, String(offsetMinutes)]);
  const n = await db.admin.query("select count(*)::int n from ogevia.caregiver_assignments where client_id = $1", [f.client]);
  expect(n.rows[0].n).toBe(0);
  return f;
}

describe("R63 a shift alone lets the caregiver start the visit", () => {
  it("a current shift with zero usual-caregiver rows: Start succeeds and the visit links to the shift", async () => {
    const f = await shiftOnly(-1);
    const r = await call("POST /v1/visits", w.caregiverA1.sub, { key: crypto.randomUUID(), body: { organizationId: w.orgA, clientId: f.client, serviceId: f.service } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const v = await db.admin.query("select scheduled_shift_id from ogevia.service_visits where id = $1", [r.body.visitId]);
    expect(v.rows[0].scheduled_shift_id).not.toBeNull();
    // Fixture cleanup (not a product path) so the second case is not blocked by the first open visit.
    const fx = await db.admin.connect();
    try { await fx.query("set session_replication_role = replica"); await fx.query("delete from ogevia.service_visits where id = $1", [r.body.visitId]); } finally { await fx.query("set session_replication_role = origin"); fx.release(); }
  });
  it("a shift that starts later than the early-arrival window is refused (the reason is the time, not a missing usual caregiver)", async () => {
    const f = await shiftOnly(240);
    const r = await call("POST /v1/visits", w.caregiverA1.sub, { key: crypto.randomUUID(), body: { organizationId: w.orgA, clientId: f.client, serviceId: f.service } });
    expect(r.status).toBe(403);
  });
});
