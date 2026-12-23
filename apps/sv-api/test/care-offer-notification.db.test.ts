// 0158 through the real handler: "Send offer" (POST /v1/care-requests/{id}/offers) notifies the caregiver, who finds it in the notification centre (category care_offer),
// sees the offer in /v1/care-opportunities and accepts it; another caregiver sees nothing. SYNTHETIC data only.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { asActor, createTestDb, freshClient, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb, w: World, handler: ReturnType<typeof createHandler>, fx: { client: string; service: string }, token: string;
const sha = (v: string) => createHash("sha256").update(v, "hex").digest("hex");
beforeAll(async () => {
  vi.stubEnv("OGEVIA_QR_ENCRYPTION_KEY", "d".repeat(64));
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2100);
  fx = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 60 });
  const dir = new URL("../../../infra/aws/db/pending/migrations/", import.meta.url);
  const c = await db.admin.connect();
  try { for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(f, dir), "utf8")); await c.query("reset role"); await c.query("commit"); } }
  finally { c.release(); }
  await db.admin.query("update ogevia.caregiver_records set status='active' where organization_id=$1", [w.orgA]);
  token = randomBytes(32).toString("hex");
  await asActor(db, w.managerA.sub, (c) => c.query("select ogevia_api.create_client_care_portal($1,$2,$3,null)", [w.orgA, fx.client, sha(token)]));
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => {} });
}, 300_000);
afterAll(async () => { vi.unstubAllEnvs(); await db?.drop(); });

const call = async (route: string, a: Actor, o: { query?: Record<string, string>; body?: Record<string, unknown>; path?: Record<string, string>; key?: string } = {}) => {
  const r = await handler(event(route, { sub: a.sub, ...(o.query ? { query: o.query } : {}), ...(o.body ? { body: o.body } : {}), ...(o.path ? { path: o.path } : {}), ...(o.key ? { key: o.key } : {}) }));
  return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any };
};
const recordOf = async (a: Actor) => (await db.admin.query("select id from ogevia.caregiver_records where organization_id=$1 and linked_user_id=$2", [w.orgA, a.userId])).rows[0].id as string;

describe("Send offer tells the caregiver (0158)", () => {
  it("the notification centre lists a care_offer notification, the caregiver sees the notification and the offer, and accepting works", async () => {
    // a care request from the family link, then the office offers it to two caregivers at once
    const reqId = await createRequest();
    const o1 = await call("POST /v1/care-requests/{requestId}/offers", w.managerA, { path: { requestId: reqId }, key: randomUUID(), body: { organizationId: w.orgA, caregiverRecordId: await recordOf(w.caregiverA1) } });
    expect(o1.status, JSON.stringify(o1.body)).toBe(201);
    const o2 = await call("POST /v1/care-requests/{requestId}/offers", w.managerA, { path: { requestId: reqId }, key: randomUUID(), body: { organizationId: w.orgA, caregiverRecordId: await recordOf(w.caregiverA2) } });
    expect(o2.status).toBe(201);
    for (const a of [w.caregiverA1, w.caregiverA2]) {
      const c = await call("GET /v1/notification-center", a, { query: { organizationId: w.orgA } });
      expect(c.status, JSON.stringify(c.body)).toBe(200);
      const mine = c.body.notifications.items.filter((i: any) => i.category === "care_offer");
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ link: "/availability", state: "unread" });
    }
    expect((await call("GET /v1/notification-center", w.caregiverA3, { query: { organizationId: w.orgA } })).body.notifications.items.filter((i: any) => i.category === "care_offer")).toHaveLength(0);
    const opps = await call("GET /v1/care-opportunities", w.caregiverA1, { query: { organizationId: w.orgA } });
    expect(opps.body.opportunities.map((x: any) => x.offerId ?? x.offer_id)).toContain(o1.body.offer.offerId);
    const ok = await call("POST /v1/care-opportunities/{offerId}/respond", w.caregiverA1, { path: { offerId: o1.body.offer.offerId }, key: randomUUID(), body: { organizationId: w.orgA, available: true } });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  });
});

async function createRequest(): Promise<string> {
  const s = (await db.admin.query("select (date_trunc('day', now()) + interval '7 days 18 hours')::text a, (date_trunc('day', now()) + interval '7 days 22 hours')::text b")).rows[0];
  const pc = await db.admin.connect();
  try { await pc.query("begin"); await pc.query("set local role ogevia_app"); const r = await pc.query("select * from ogevia_api.public_create_care_request($1,$2,$3,$4,'n',$5)", [sha(token), fx.service, s.a, s.b, randomUUID()]); await pc.query("commit"); return r.rows[0].request_id as string; }
  catch (e) { await pc.query("rollback"); throw e; } finally { pc.release(); }
}
