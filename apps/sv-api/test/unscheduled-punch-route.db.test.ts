// POST /v1/visit-punch/unscheduled (0150) through the real handler: reason required, retry key required, permissions, agency isolation, replay. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, freshClient, seedWorld, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb, w: World, handler: ReturnType<typeof createHandler>;
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1600);
  const c = await db.admin.connect();
  try { for (const f of readdirSync(new URL("../../../infra/aws/db/pending/migrations/", import.meta.url)).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(`../../../infra/aws/db/pending/migrations/${f}`, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); } } finally { c.release(); }
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => undefined });
}, 180_000);
afterAll(async () => { await db?.drop(); });
const call = async (options: Parameters<typeof event>[1]) => { const r = await handler(event("POST /v1/visit-punch/unscheduled", options)); return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any }; };

describe("POST /v1/visit-punch/unscheduled", () => {
  it("validates input, starts one provisional visit, replays a retry, and refuses other callers", async () => {
    await db.admin.query("update ogevia.shifts set status = 'cancelled' where caregiver_user_id = $1 and status = 'scheduled'", [w.caregiverA1.userId]);
    const f = await freshClient(db, w, w.caregiverA1, 600);
    const body = { organizationId: w.orgA, clientId: f.client, serviceId: f.service, intent: "arrival", unscheduledReason: "Client asked for extra help", latitude: 34.05, longitude: -118.24, accuracyM: 12 };
    expect((await call({ sub: w.caregiverA1.sub, body: { ...body, unscheduledReason: undefined }, key: randomUUID() })).status).toBe(400);
    expect((await call({ sub: w.caregiverA1.sub, body: { ...body, latitude: 200 }, key: randomUUID() })).status).toBe(400);
    expect((await call({ sub: w.caregiverA1.sub, body, key: null })).status).toBeGreaterThanOrEqual(400);
    const key = randomUUID();
    const a = await call({ sub: w.caregiverA1.sub, body, key });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body).toMatchObject({ outcome: "saved", provisional: true, locationBasis: "location_not_configured" });
    const b = await call({ sub: w.caregiverA1.sub, body, key });
    expect(b.body).toMatchObject({ replayed: true, visitId: a.body.visitId });
    expect((await db.admin.query("select count(*)::int n from ogevia.service_visits where client_id = $1 and status <> 'voided'", [f.client])).rows[0].n).toBe(1);
    expect((await call({ sub: w.managerB.sub, body, key: randomUUID() })).status).toBeGreaterThanOrEqual(403);
    expect((await call({ sub: w.ownerA.sub, body, key: randomUUID() })).status).toBeGreaterThanOrEqual(403);   // office roles are not caregivers: nothing starts
  });
});
