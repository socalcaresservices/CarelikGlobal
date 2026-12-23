// 0159 through the real handler: POST /v1/care-requests/{requestId}/decision with decision "close", and the answer before 0159 is applied. SYNTHETIC data only.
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

describe("0159 applied", () => {
  let s: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { s = await setup(["0135_family_portal.sql", "0136_care_alerts_by_role.sql", "0138_care_request_decision.sql", "0159_close_care_request.sql"]); }, 240_000);
  afterAll(async () => s?.db.drop());
  const go = (sub: string | null, id: string, body: Record<string, unknown>) => run(s.handler, DECISION, sub, { path: { requestId: id }, body: { organizationId: s.w.orgA, ...body } });

  it("Close needs a reason (400 without), then closes the request; the staff list shows it and the family sees Closed with no reason", async () => {
    const id = await s.request(); await go(s.w.managerA.sub, id, { decision: "approve" });
    expect((await go(s.w.managerA.sub, id, { decision: "close" })).status).toBe(400);
    expect((await go(s.w.managerA.sub, id, { decision: "close", reason: "   " })).status).toBe(400);
    const r = await go(s.w.schedulerA.sub, id, { decision: "close", reason: "No caregiver can cover this time." });
    expect(r.status).toBe(200); expect(r.body.request).toMatchObject({ status: "closed", decision: "closed", decisionReason: "No caregiver can cover this time." });
    const list = await run(s.handler, "GET /v1/care-requests", s.w.managerA.sub, { query: { organizationId: s.w.orgA } });
    expect((list.body.requests as any[]).find((x) => x.requestId === id)).toMatchObject({ status: "closed", decision: "closed", decisionReason: "No caregiver can cover this time." });
    const fam = await run(s.handler, "GET /v1/public/care-portals/{token}/requests", null, { path: { token: s.token } });
    expect((fam.body.requests as any[]).find((x) => x.requestId === id)).toMatchObject({ status: "closed", decisionReason: null });
  });
  it("wrong people and wrong states: caregiver 403, another agency's manager 403, signed out 401, an assigned request 409, repeating a Close is 200", async () => {
    const id = await s.request();
    expect((await go(s.w.caregiverA1.sub, id, { decision: "close", reason: "Not allowed" })).status).toBe(403);
    expect((await go(s.w.managerB.sub, id, { decision: "close", reason: "Not allowed" })).status).toBe(403);
    expect((await go(null, id, { decision: "close", reason: "Not allowed" })).status).toBe(401);
    const assigned = await s.request(); { const c = await s.db.admin.connect(); try { await c.query("update ogevia.care_requests set status='assigned' where id=$1", [assigned]); } finally { c.release(); } }
    expect((await go(s.w.managerA.sub, assigned, { decision: "close", reason: "Trying to close an assigned request" })).status).toBe(409);
    expect((await go(s.w.managerA.sub, id, { decision: "close", reason: "Closing this one" })).status).toBe(200);
    expect((await go(s.w.managerA.sub, id, { decision: "close", reason: "Closing this one" })).status).toBe(200);
  });
});

describe("0159 NOT applied (deploy order must not break anything)", () => {
  let s: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { s = await setup(["0135_family_portal.sql", "0136_care_alerts_by_role.sql", "0138_care_request_decision.sql"]); }, 240_000);
  afterAll(async () => s?.db.drop());
  it("Close is refused with a plain 422 and nothing changes; Approve still works", async () => {
    const id = await s.request();
    const r = await run(s.handler, DECISION, s.w.managerA.sub, { path: { requestId: id }, body: { organizationId: s.w.orgA, decision: "close", reason: "Closing before 0159" } });
    expect(r.status).toBe(422);
    const list = await run(s.handler, "GET /v1/care-requests", s.w.managerA.sub, { query: { organizationId: s.w.orgA } });
    expect((list.body.requests as any[]).find((x) => x.requestId === id)).toMatchObject({ status: "requested", decision: null });
    expect((await run(s.handler, DECISION, s.w.managerA.sub, { path: { requestId: id }, body: { organizationId: s.w.orgA, decision: "approve" } })).status).toBe(200);
  });
});
