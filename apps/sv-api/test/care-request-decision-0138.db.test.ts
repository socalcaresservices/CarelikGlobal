// 0138 through the real handler: POST /v1/care-requests/{requestId}/decision (approve / reject) and the answer before 0138 is applied. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, freshClient, seedWorld, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

const mk = (db: TestDb) => createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => {} });
async function run(handler: ReturnType<typeof mk>, route: string, sub: string | null, o: { body?: Record<string, unknown>; path?: Record<string, string>; query?: Record<string, string> } = {}) {
  const r = await handler(event(route, { sub, ...(o.body ? { body: o.body } : {}), ...(o.path ? { path: o.path } : {}), ...(o.query ? { query: o.query } : {}) }));
  return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any };
}
const DECISION = "POST /v1/care-requests/{requestId}/decision";
async function setup(applyPending: string[]) {
  const db = await createTestDb(); const w = await seedWorld(db, 2000);
  const fx = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 40 });
  for (const f of applyPending) { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(`../../../infra/aws/db/pending/migrations/${f}`, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); } finally { c.release(); } }
  const handler = mk(db);
  const link = await run(handler, "POST /v1/care-portals", w.managerA.sub, { body: { organizationId: w.orgA, clientId: fx.client } });
  const token = link.body.portal.token as string;
  let n = 0;
  const request = async () => { n += 1; const at = (h: number) => new Date(Date.now() + (5 + n) * 86_400_000 + h * 3_600_000).toISOString();
    const r = await run(handler, "POST /v1/public/care-portals/{token}/requests", null, { path: { token }, body: { serviceId: fx.service, startsAt: at(0), endsAt: at(4), note: "Synthetic", requestKey: randomUUID() } });
    expect(r.status).toBe(201); return (r.body.request?.requestId ?? r.body.requestId) as string; };
  return { db, w, handler, token, request };
}

describe("0138 applied", () => {
  let s: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { s = await setup(["0135_family_portal.sql", "0136_care_alerts_by_role.sql", "0138_care_request_decision.sql"]); }, 240_000);
  afterAll(async () => s?.db.drop());
  const go = (sub: string | null, id: string, body: Record<string, unknown>) => run(s.handler, DECISION, sub, { path: { requestId: id }, body: { organizationId: s.w.orgA, ...body } });

  it("a manager approves; the staff list and the family list show it", async () => {
    const id = await s.request();
    const r = await go(s.w.managerA.sub, id, { decision: "approve" });
    expect(r.status).toBe(200); expect(r.body.request).toMatchObject({ decision: "approved", status: "requested" });
    const list = await run(s.handler, "GET /v1/care-requests", s.w.managerA.sub, { query: { organizationId: s.w.orgA } });
    expect(list.status).toBe(200);
    const mine = (list.body.requests as any[]).find((x) => x.requestId === id);
    expect(mine).toMatchObject({ decision: "approved", status: "requested" });
    const fam = await run(s.handler, "GET /v1/public/care-portals/{token}/requests", null, { path: { token: s.token } });
    expect((fam.body.requests as any[]).find((x) => x.requestId === id)).toMatchObject({ decision: "approved", decisionReason: null });
  });
  it("reject needs a reason (400 without), then closes the request and the family sees the reason as written", async () => {
    const id = await s.request();
    expect((await go(s.w.managerA.sub, id, { decision: "reject" })).status).toBe(400);
    expect((await go(s.w.managerA.sub, id, { decision: "reject", reason: "   " })).status).toBe(400);
    const r = await go(s.w.schedulerA.sub, id, { decision: "reject", reason: "We cannot cover that time. Please call us." });
    expect(r.status).toBe(200); expect(r.body.request).toMatchObject({ decision: "rejected", status: "closed", decisionReason: "We cannot cover that time. Please call us." });
    const fam = await run(s.handler, "GET /v1/public/care-portals/{token}/requests", null, { path: { token: s.token } });
    expect((fam.body.requests as any[]).find((x) => x.requestId === id)).toMatchObject({ status: "closed", decision: "rejected", decisionReason: "We cannot cover that time. Please call us." });
  });
  it("bad input and wrong people: unknown decision 400, caregiver 403, another agency's manager 403, a stranger's request id 404, a signed-out caller 401", async () => {
    const id = await s.request();
    expect((await go(s.w.managerA.sub, id, { decision: "maybe" })).status).toBe(400);
    expect((await go(s.w.caregiverA1.sub, id, { decision: "approve" })).status).toBe(403);
    expect((await go(s.w.managerB.sub, id, { decision: "approve" })).status).toBe(403);
    expect((await go(s.w.managerA.sub, randomUUID(), { decision: "approve" })).status).toBe(404);
    expect((await go(null, id, { decision: "approve" })).status).toBe(401);
  });
  it("a request that has moved on (rejected) cannot be approved: 409", async () => {
    const id = await s.request(); await go(s.w.managerA.sub, id, { decision: "reject", reason: "Outside our hours" });
    expect((await go(s.w.managerA.sub, id, { decision: "approve" })).status).toBe(409);
  });
});

describe("0138 NOT applied (deploy order must not break anything)", () => {
  let s: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { s = await setup(["0135_family_portal.sql"]); }, 240_000);
  afterAll(async () => s?.db.drop());
  it("the route answers 409 not_available and the lists still work without the decision fields", async () => {
    const id = await s.request();
    const r = await run(s.handler, DECISION, s.w.managerA.sub, { path: { requestId: id }, body: { organizationId: s.w.orgA, decision: "approve" } });
    expect(r.status).toBe(409); expect(r.body.error.code).toBe("not_available");
    expect((await run(s.handler, "GET /v1/care-requests", s.w.managerA.sub, { query: { organizationId: s.w.orgA } })).status).toBe(200);
    expect((await run(s.handler, "GET /v1/public/care-portals/{token}/requests", null, { path: { token: s.token } })).status).toBe(200);
  });
});
