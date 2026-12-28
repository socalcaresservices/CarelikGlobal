// 0168 through the real handler and a real database: the existing billing-approval route takes a reviewed billing time, and the review list carries the scheduled time and flags. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, createTestDb, freshClient, seedWorld, signedVisit, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb, w: World, h: ReturnType<typeof createHandler>;
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2200);
  await approveForService(db, w, w.caregiverA3, w.serviceA);
  const dir = "../../../infra/aws/db/pending/migrations/";
  const c = await db.admin.connect();
  try { for (const f of readdirSync(new URL(dir, import.meta.url)).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(`${dir}${f}`, import.meta.url), "utf8")); await c.query("commit"); } } finally { c.release(); }
  h = createHandler({ config: { ...CONFIG, serviceDeliveryAccess: "all" }, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => undefined });
}, 240_000);
afterAll(async () => { await db?.drop(); });

const call = async (route: string, a: Actor, o: { query?: Record<string, string>; body?: unknown; path?: Record<string, string> } = {}) => {
  const res = await h(event(route, { sub: a.sub, ...o, key: route.startsWith("POST") ? randomUUID() : null }));
  return { status: res.statusCode, body: JSON.parse(res.body || "{}") as any };
};

describe("billing review over HTTP", () => {
  it("save, approve with the scheduled duration, and read it back; a caregiver is refused; bad input is a 400", async () => {
    const own = await freshClient(db, w, w.caregiverA3, 6000);
    const visit = (await signedVisit(db, w.caregiverA3, w, 29, w.orgA, own.client, own.service)).visit;
    const v = (await db.admin.query("select organization_id, client_id, service_id, time_in, service_date from ogevia.service_visits where id = $1", [visit])).rows[0];
    const shift = (await db.admin.query("insert into ogevia.shifts (organization_id, client_id, service_id, starts_at, ends_at) values ($1,$2,$3,$4::timestamptz, $4::timestamptz + interval '30 minutes') returning id", [v.organization_id, v.client_id, v.service_id, v.time_in])).rows[0].id;
    await db.admin.query("alter table ogevia.service_visits disable trigger service_visits_guard_update");
    await db.admin.query("update ogevia.service_visits set scheduled_shift_id = $2 where id = $1", [visit, shift]);
    await db.admin.query("alter table ogevia.service_visits enable trigger service_visits_guard_update");
    const day = new Date(v.service_date).toISOString().slice(0, 10);
    const path = { visitId: visit };

    expect((await call("POST /v1/visits/{visitId}/billing-approval", w.caregiverA3, { path, body: { basis: "scheduled_duration", reason: "Synthetic" } })).status).toBeGreaterThanOrEqual(400);
    expect((await call("POST /v1/visits/{visitId}/billing-approval", w.managerA, { path, body: { basis: "nonsense", reason: "Synthetic" } })).status).toBe(400);
    expect((await call("POST /v1/visits/{visitId}/billing-approval", w.managerA, { path, body: { basis: "manual", proposedMinutes: 0, reason: "Synthetic" } })).status).toBe(400);
    expect((await call("POST /v1/visits/{visitId}/billing-approval", w.managerA, { path, body: { basis: "manual", proposedStart: new Date().toISOString(), reason: "Synthetic" } })).status).toBe(400);
    const noReason = await call("POST /v1/visits/{visitId}/billing-approval", w.managerA, { path, body: { basis: "scheduled_duration" } });
    expect(noReason.status).toBeGreaterThanOrEqual(400);

    const saved = await call("POST /v1/visits/{visitId}/billing-approval", w.managerA, { path, body: { basis: "scheduled_duration", reason: "Synthetic: 2:46 start for a 2:45 shift", saveOnly: true } });
    expect(saved.status).toBe(201); expect(saved.body.proposalId).toBeTruthy();
    const list = await call("GET /v1/billing-review", w.managerA, { query: { organizationId: w.orgA, dateFrom: day, dateTo: day } });
    expect(list.status).toBe(200);
    expect(list.body.adjustments.find((a: any) => a.visitId === visit)).toMatchObject({ scheduledMinutes: 30, proposalMinutes: 30, proposalBasis: "scheduled_duration", shortVisit: false });

    const done = await call("POST /v1/visits/{visitId}/billing-approval", w.managerA, { path, body: { basis: "scheduled_duration", reason: "Synthetic: 2:46 start for a 2:45 shift" } });
    expect(done.status).toBe(201); expect(done.body.billingApprovalId).toBeTruthy();
    const after = await call("GET /v1/billing-review", w.managerA, { query: { organizationId: w.orgA, dateFrom: day, dateTo: day } });
    expect(after.body.adjustments.find((a: any) => a.visitId === visit)).toMatchObject({ adjustmentMinutes: 1, proposalMinutes: null, approvalInvalid: false });
    // the plain whole-minutes request still works as before
    const own2 = await freshClient(db, w, w.caregiverA3, 6000);
    const visit2 = (await signedVisit(db, w.caregiverA3, w, 30, w.orgA, own2.client, own2.service)).visit;
    const plain = await call("POST /v1/visits/{visitId}/billing-approval", w.managerA, { path: { visitId: visit2 }, body: { approvedMinutes: 30, notes: null } });
    expect(plain.status).toBe(201);
  });
});
