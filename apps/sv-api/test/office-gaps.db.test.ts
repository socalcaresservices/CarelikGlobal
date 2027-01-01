// 0175 over HTTP through the real Lambda handler: what an office-limited person may do again, inside their offices only, and the 0172 routes. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { MemoryEvidenceStore } from "../src/evidence";
import { createHandler } from "../src/handler";
import { MemoryIdentityAdmin } from "../src/identity";
import { OFFICE_ACTION_ROUTES, officeRule } from "../src/office-access";
import { ROUTES } from "../src/routes";
import { CONFIG, event } from "./fixtures";

const PENDING = new URL("../../../infra/aws/db/pending/migrations/", import.meta.url);
const DOWN = new URL("../../../infra/aws/db/pending/rollback/0175_office_gaps.down.sql", import.meta.url);
let db: TestDb; let w: World; let handler: ReturnType<typeof createHandler>;
let north: string; let south: string; let cgN: string; let cgS: string; let cS: string; let docType: string;

const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const q = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];

let seq = 0;
async function call(routeKey: string, actor: Actor, opts: { path?: Record<string, string>; query?: Record<string, string>; body?: unknown } = {}) {
  const base = event(routeKey, { sub: actor.sub, ...opts });
  const e = routeKey.startsWith("POST") ? { ...base, headers: { ...base.headers, "idempotency-key": `00000000-0000-4000-9000-${String(++seq).padStart(12, "0")}` } } : base;
  const r = await handler(e);
  return { status: r.statusCode, body: JSON.parse(r.body) as Record<string, any> };
}
const org = () => ({ organizationId: w.orgA });
const OUTSIDE = /limited to certain offices/;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true }); w = await seedWorld(db, 1420);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => {} });
  const office = async (name: string) => (await call("POST /v1/offices", w.ownerA, { body: { ...org(), name } })).body.officeId as string;
  north = await office("North"); south = await office("South");
  cS = w.clientA2;
  const caregiver = async (code: string, primary: string) => {
    const id = (await q("insert into ogevia.caregiver_records (organization_id, caregiver_code, first_name, last_name, status) values ($1,$2,'Synthetic',$2,'onboarding') returning id", [w.orgA, code]))[0].id as string;
    await call("POST /v1/caregivers/{caregiverRecordId}/offices", w.ownerA, { path: { caregiverRecordId: id }, body: { ...org(), primaryOfficeId: primary } });
    return id;
  };
  cgN = await caregiver("CG-N", north); cgS = await caregiver("CG-S", south);
  await call("POST /v1/clients/{clientId}/offices", w.ownerA, { path: { clientId: w.clientA1 }, body: { ...org(), primaryOfficeId: north } });
  await call("POST /v1/clients/{clientId}/offices", w.ownerA, { path: { clientId: cS }, body: { ...org(), primaryOfficeId: south } });
  docType = (await db.admin.query("insert into ogevia.document_types (organization_id, name, requires_expiry, created_by) values ($1,'Synthetic document',false,$2) returning id", [w.orgA, w.ownerA.userId])).rows[0].id as string;
  await call("POST /v1/office-access/grants", w.ownerA, { body: { ...org(), userId: w.managerA.userId, officeId: north, level: "edit" } });
  expect((await call("POST /v1/office-access/enforcement", w.ownerA, { body: { ...org(), enforced: true } })).body.status).toBe("set");
}, 180_000);
afterAll(async () => db?.drop());

describe("classification", () => {
  it("every opened action is a real write route", () => {
    for (const route of Object.keys(OFFICE_ACTION_ROUTES)) {
      expect(ROUTES[route], route).toBeTruthy();
      expect(route.startsWith("POST ")).toBe(true);
      expect(officeRule(route).rule).toBe("action");
    }
  });
});

describe("a manager with North only", () => {
  it("documents: requests and cancels for a North caregiver; a South caregiver's answers 404", async () => {
    const request = (actor: Actor, caregiverRecordId: string) => call("POST /v1/documents/requests", actor, { body: { ...org(), caregiverRecordId, documentTypeId: docType } });
    const own = await request(w.managerA, cgN);
    expect(own.status).toBe(201);
    expect((await request(w.managerA, cgS)).status).toBe(404);
    const theirs = await request(w.ownerA, cgS);
    expect(theirs.status).toBe(201);
    const cancel = (documentId: string) => call("POST /v1/documents/{documentId}/cancel", w.managerA, { path: { documentId }, body: { ...org(), reason: "Synthetic reason" } });
    expect((await cancel(theirs.body.documentId)).status).toBe(404);
    expect((await cancel(own.body.documentId)).status).toBe(200);
  });
  it("assignments: client and caregiver must both be theirs", async () => {
    const assign = (clientId: string, caregiverRecordId: string) => call("POST /v1/assignments", w.managerA, { body: { ...org(), clientId, caregiverRecordId, serviceId: w.serviceA, effectiveStart: "2027-02-01" } });
    expect((await assign(cS, cgN)).status).toBe(404);
    expect((await assign(w.clientA1, cgS)).status).toBe(404);
    const own = await assign(w.clientA1, cgN);
    expect(own.body.error?.message ?? "").not.toMatch(OUTSIDE);   // the usual rules answer (here: the caregiver is not approved for the service yet)
    expect([201, 422]).toContain(own.status);
  });
  it("service approval: allowed for their caregiver only, one by one and in bulk; the manager's permissions are unchanged", async () => {
    const approve = (caregiverRecordId: string) => call("POST /v1/caregiver-services", w.managerA, { body: { ...org(), caregiverRecordId, serviceId: w.serviceA, effectiveFrom: "2027-02-01", reason: "Synthetic reason" } });
    expect((await approve(cgS)).status).toBe(404);
    const own = await approve(cgN);
    expect(own.body.error?.message ?? "").not.toMatch(OUTSIDE);
    const unlimited = await call("POST /v1/caregiver-services", w.ownerA, { body: { ...org(), caregiverRecordId: cgS, serviceId: w.serviceA, effectiveFrom: "2027-02-01", reason: "Synthetic reason" } });
    expect(unlimited.status).toBe(201);
    expect((await call("POST /v1/caregiver-services/{approvalId}/revoke", w.managerA, { path: { approvalId: unlimited.body.approvalId }, body: { ...org(), reason: "Synthetic reason" } })).status).toBe(404);
    const bulk = (pairs: unknown[]) => call("POST /v1/caregiver-services/bulk-approve", w.managerA, { body: { ...org(), pairs, expectedCount: pairs.length, effectiveFrom: "2027-02-01", reason: "Synthetic reason" } });
    expect((await bulk([{ caregiverRecordId: cgN, serviceId: w.serviceA }, { caregiverRecordId: cgS, serviceId: w.serviceA }])).status).toBe(404);
    const nothing = await bulk([]);
    expect(nothing.status).toBe(403);
    expect(nothing.body.error.message).toMatch(OUTSIDE);
  });
  it("an unknown or missing id, and another agency's record, are refused", async () => {
    const uuid = randomUUID();
    for (const route of Object.keys(OFFICE_ACTION_ROUTES)) {
      const path = Object.fromEntries([...route.matchAll(/\{([a-zA-Z]+)\}/g)].map((m) => [m[1]!, uuid]));
      const r = await call(route, w.managerA, { path, body: { ...org(), reason: "Synthetic", note: "Synthetic" } });
      expect([200, 201].includes(r.status), `${route} ${r.status}`).toBe(false);
      expect(r.status, route).toBeLessThan(500);
    }
    const other = (await q("select id from ogevia.caregiver_records where organization_id = $1", [w.orgB]))[0].id;
    const r = await call("POST /v1/documents/requests", w.managerA, { body: { ...org(), caregiverRecordId: other, documentTypeId: docType } });
    expect([403, 404]).toContain(r.status);
    expect((await q("select count(*)::int n from ogevia.staff_documents where caregiver_record_id = $1", [other]))[0].n).toBe(0);
  });
});

describe("continuity backup follows the office (H5)", () => {
  it("a limited manager's backup holds their office only; the Owner's holds both; who saved it is recorded", async () => {
    // Fixture rows written with triggers off: these caregivers are not cleared for new work, and this test is about who sees which row.
    const fx = await db.admin.connect();
    await fx.query("set session_replication_role = replica");
    for (const [client, cg, from] of [[w.clientA1, cgN, 26], [cS, cgS, 28]] as const) {
      await fx.query(`insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_record_id, starts_at, ends_at, status, created_by)
               values ($1,$2,$3,$4, now() + make_interval(hours => $5), now() + make_interval(hours => $5 + 1), 'scheduled', $6)`, [w.orgA, client, w.serviceA, cg, from, w.ownerA.userId]);
    }
    await fx.query("set session_replication_role = origin");
    fx.release();
    const code = async (id: string) => (await q("select client_code from ogevia.clients where id = $1", [id]))[0].client_code as string;
    const [north1, south1] = [await code(w.clientA1), await code(cS)];
    const pack = async (actor: Actor) => { const r = await call("POST /v1/continuity/pack", actor, { body: org() }); expect(r.status, JSON.stringify(r.body)).toBe(200); return JSON.stringify(r.body.pack); };
    const all = await pack(w.ownerA);
    for (const text of [north1, south1, "CG-N", "CG-S"]) expect(all).toContain(text);
    const mine = await pack(w.managerA);
    for (const text of [north1, "CG-N"]) expect(mine).toContain(text);
    for (const text of [south1, "CG-S"]) expect(mine).not.toContain(text);
    expect((await q("select count(*)::int n from ogevia.continuity_exports where organization_id = $1 and exported_by = $2", [w.orgA, w.managerA.userId]))[0].n).toBe(1);
  });
});

describe("on-call numbers follow the office (G5)", () => {
  it("a limited manager sees their office's and the agency-wide numbers, not another office's", async () => {
    const add = (label: string, officeId: string | null, phone: string) => call("POST /v1/sms-oncall", w.ownerA, { body: { ...org(), action: "add", officeId, label, phone } });
    for (const [label, office, phone] of [["North line", north, "+12025550101"], ["South line", south, "+12025550102"], ["Agency line", null, "+12025550103"]] as const) expect((await add(label, office, phone)).status).toBe(200);
    const seen = async (actor: Actor) => ((await call("GET /v1/sms-oncall", actor, { query: org() })).body.contacts as { label: string }[]).map((c) => c.label).sort();
    expect(await seen(w.ownerA)).toEqual(["Agency line", "North line", "South line"]);
    expect(await seen(w.managerA)).toEqual(["Agency line", "North line"]);
  });
});

describe("0172 routes", () => {
  it("travel preference and receipt details follow the caregiver's office", async () => {
    for (const route of ["GET /v1/caregivers/{caregiverRecordId}/travel-preference", "GET /v1/caregivers/{caregiverRecordId}/cpr-tb/receipts"]) {
      expect((await call(route, w.managerA, { path: { caregiverRecordId: cgN }, query: org() })).status, route).toBe(200);
      expect((await call(route, w.managerA, { path: { caregiverRecordId: cgS }, query: org() })).status, route).toBe(404);
    }
    const set = (id: string) => call("POST /v1/caregivers/{caregiverRecordId}/travel-preference", w.managerA, { path: { caregiverRecordId: id }, body: { ...org(), radiusMiles: 25, coverage: "approved_areas" } });
    expect((await set(cgN)).status).toBe(200);
    expect((await set(cgS)).status).toBe(404);
  });
  it("agency-wide office settings are read by limited staff and changed only by the Owner, as before", async () => {
    expect((await call("GET /v1/office-profile", w.managerA, { query: org() })).status).toBe(200);
    const settings = (actor: Actor) => call("POST /v1/office-profile", actor, { body: { ...org(), defaultTravelRadiusMiles: 40 } });
    const services = (actor: Actor) => call("POST /v1/services/{serviceId}/offices", actor, { path: { serviceId: w.serviceA }, body: { ...org(), officeIds: [north] } });
    for (const write of [settings, services]) {
      const limited = await write(w.managerA);
      expect(limited.status).toBe(403);
      expect(limited.body.error.message).not.toMatch(OUTSIDE);
      expect((await write(w.ownerA)).status).toBe(200);
    }
  });
});

describe("a caregiver who also holds an office role", () => {
  it("is limited like that role for office work, but not for their own caregiver actions", async () => {
    const dual = w.caregiverA1;
    await q("update ogevia.organization_memberships set caregiver_office_role = 'manager' where organization_id = $1 and user_id = $2", [w.orgA, dual.userId]);
    const request = await call("POST /v1/documents/requests", dual, { body: { ...org(), caregiverRecordId: cgS, documentTypeId: docType } });
    expect(request.status).toBe(404);   // office work: no office granted
    const pickup = (actor: Actor) => call("POST /v1/shifts/{shiftId}/pickup", actor, { path: { shiftId: randomUUID() }, body: { ...org() } });
    expect((await pickup(dual)).body.error?.message ?? "").not.toMatch(OUTSIDE);   // own work reaches the usual rules (here: no such shift)
    expect((await pickup(w.managerA)).body.error?.message ?? "").toMatch(OUTSIDE);   // limited staff who are not caregivers stay closed
  });
});

describe("limits off, and a database without 0175", () => {
  it("limits off: the South caregiver is open to the manager again, as before", async () => {
    await call("POST /v1/office-access/enforcement", w.ownerA, { body: { ...org(), enforced: false } });
    expect((await call("POST /v1/documents/requests", w.managerA, { body: { ...org(), caregiverRecordId: cgS, documentTypeId: (await q("insert into ogevia.document_types (organization_id, name, requires_expiry, created_by) values ($1,'Synthetic second',false,$2) returning id", [w.orgA, w.ownerA.userId]))[0].id } })).status).toBe(201);
    await call("POST /v1/office-access/enforcement", w.ownerA, { body: { ...org(), enforced: true } });
  });
  it("without 0175 the actions stay closed to limited staff", async () => {
    await runSql(readFileSync(DOWN, "utf8"));
    const r = await call("POST /v1/documents/requests", w.managerA, { body: { ...org(), caregiverRecordId: cgN, documentTypeId: docType } });
    expect(r.status).toBe(403);
    expect(r.body.error.message).toMatch(OUTSIDE);
  });
});
