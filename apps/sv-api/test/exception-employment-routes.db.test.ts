// 0165 / 0166 through the real handler and a real database: exception bulk close and caregiver employment status. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, freshClient, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb, w: World, h: ReturnType<typeof createHandler>;
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1800);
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


describe("exception management and employment over HTTP", () => {
  it("bulk-resolve and resolve (not applicable) work for the Owner, are refused for a caregiver, never cross agencies, and validate the request", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    const rec = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA1.userId])).rows[0].id;
    const ids: string[] = [];
    for (const h of [5, 8]) {
      await db.admin.query(`insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_record_id, caregiver_user_id, starts_at, ends_at, status)
        values ($1,$2,$3,$4,$5, now() - make_interval(hours => $6), now() - make_interval(hours => $6 - 2), 'scheduled')`, [w.orgA, fx.client, fx.service, rec, w.caregiverA1.userId, h]);
    }
    const open = await call("GET /v1/visit-exceptions", w.ownerA, { query: { organizationId: w.orgA, status: "open", kind: "missing_punch" } });
    expect(open.status).toBe(200);
    for (const e of open.body.exceptions) ids.push(e.exceptionId);
    expect(ids.length).toBeGreaterThanOrEqual(2);
    const [one = "", ...rest] = ids;
    expect((await call("POST /v1/visit-exceptions/{exceptionId}/resolve", w.ownerA, { path: { exceptionId: one }, body: { organizationId: w.orgA, action: "not_applicable", note: "Synthetic: never worked" } })).status).toBe(200);
    expect((await call("POST /v1/visit-exceptions/bulk-resolve", w.caregiverA1, { body: { organizationId: w.orgA, exceptionIds: rest, action: "resolved", note: "Synthetic" } })).status).toBeGreaterThanOrEqual(403);
    expect((await call("POST /v1/visit-exceptions/bulk-resolve", w.ownerA, { body: { organizationId: w.orgA, exceptionIds: [], action: "resolved", note: "Synthetic" } })).status).toBe(400);
    expect((await call("POST /v1/visit-exceptions/bulk-resolve", w.ownerA, { body: { organizationId: w.orgA, exceptionIds: ["not-a-uuid"], action: "resolved", note: "Synthetic" } })).status).toBe(400);
    expect((await call("POST /v1/visit-exceptions/bulk-resolve", w.ownerA, { body: { organizationId: w.orgA, exceptionIds: rest, action: "resolved", note: "" } })).status).toBe(400);
    const done = await call("POST /v1/visit-exceptions/bulk-resolve", w.ownerA, { body: { organizationId: w.orgA, exceptionIds: rest, action: "resolved", note: "Synthetic: obsolete" } });
    expect(done.status).toBe(200); expect(done.body.result).toEqual({ closed: rest.length, skipped: 0 });
    const again = await call("POST /v1/visit-exceptions/bulk-resolve", w.ownerA, { body: { organizationId: w.orgA, exceptionIds: rest, action: "resolved", note: "Synthetic: obsolete" } });
    expect(again.body.result).toEqual({ closed: 0, skipped: rest.length });
    const other = await call("POST /v1/visit-exceptions/bulk-resolve", w.managerB, { body: { organizationId: w.orgB, exceptionIds: rest, action: "resolved", note: "Synthetic: cross tenant" } });
    expect(other.body.result).toEqual({ closed: 0, skipped: rest.length });   // another agency's manager reaches nothing of agency A
  });

  it("employment status: the Owner records a termination, the list and detail show it, a caregiver cannot, another agency cannot, and the shape is validated", async () => {
    const rec = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA2.userId])).rows[0].id;
    const path = { caregiverRecordId: rec };
    expect((await call("POST /v1/caregivers/{caregiverRecordId}/employment-status", w.caregiverA1, { path, body: { organizationId: w.orgA, employmentStatus: "terminated", reason: "Synthetic", lastDayWorked: "2027-01-05", effectiveDate: "2027-01-05" } })).status).toBeGreaterThanOrEqual(403);
    expect((await call("POST /v1/caregivers/{caregiverRecordId}/employment-status", w.ownerA, { path, body: { organizationId: w.orgA, employmentStatus: "fired", reason: "Synthetic" } })).status).toBe(400);
    expect((await call("POST /v1/caregivers/{caregiverRecordId}/employment-status", w.ownerA, { path, body: { organizationId: w.orgA, employmentStatus: "terminated", reason: "Synthetic" } })).status).toBeGreaterThanOrEqual(400);   // last day required
    expect((await call("POST /v1/caregivers/{caregiverRecordId}/employment-status", w.managerB, { path, body: { organizationId: w.orgB, employmentStatus: "terminated", reason: "Synthetic: cross tenant", lastDayWorked: "2026-12-01", effectiveDate: "2026-12-01" } })).status).toBe(404);
    const ok = await call("POST /v1/caregivers/{caregiverRecordId}/employment-status", w.ownerA, { path, body: { organizationId: w.orgA, employmentStatus: "terminated", reason: "Synthetic: end of contract", lastDayWorked: "2026-12-20", effectiveDate: "2026-12-20" } });
    expect(ok.status).toBe(200); expect(ok.body.result).toMatchObject({ applied: true, employmentStatus: "terminated" });
    const detail = await call("GET /v1/caregivers/{caregiverRecordId}/employment-status", w.ownerA, { path, query: { organizationId: w.orgA } });
    expect(detail.body.employment).toMatchObject({ employmentStatus: "terminated", separated: true, lastDayWorked: "2026-12-20" });
    const list = await call("GET /v1/caregiver-employment", w.ownerA, { query: { organizationId: w.orgA } });
    expect(list.body.employment.some((e: any) => e.caregiverRecordId === rec && e.employmentStatus === "terminated")).toBe(true);
    expect((await call("GET /v1/caregiver-employment", w.caregiverA1, { query: { organizationId: w.orgA } })).status).toBeGreaterThanOrEqual(403);
    expect((await call("GET /v1/caregiver-employment", w.managerB, { query: { organizationId: w.orgB } })).body.employment.some((e: any) => e.caregiverRecordId === rec)).toBe(false);
  });
});
