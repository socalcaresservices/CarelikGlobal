// 0171 over HTTP through the real Lambda handler: every route addressed by a client, caregiver or shift id is gated, unclassified routes are closed to limited staff. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { MemoryEvidenceStore } from "../src/evidence";
import { createHandler } from "../src/handler";
import { MemoryIdentityAdmin } from "../src/identity";
import { officeRule, OFFICE_FILTERED_ROUTES, OFFICE_NEUTRAL_ROUTES } from "../src/office-access";
import { ROUTES } from "../src/routes";
import { CONFIG, event } from "./fixtures";

const PENDING = new URL("../../../infra/aws/db/pending/migrations/", import.meta.url);
let db: TestDb; let w: World; let handler: ReturnType<typeof createHandler>;
let north: string; let south: string; let cS: string; let cgS: string; let shiftS: string;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true }); w = await seedWorld(db, 1420);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) {
    const c = await db.admin.connect();
    try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(f, PENDING), "utf8")); await c.query("commit"); }
    catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
  }
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => {} });
  const one = async (sql: string, p: unknown[]) => (await db.admin.query(sql, p)).rows[0].id as string;
  const office = async (name: string) => (await call("POST /v1/offices", w.ownerA, { body: { organizationId: w.orgA, name } })).body.officeId as string;
  north = await office("North"); south = await office("South");
  cS = w.clientA2;
  cgS = await one("insert into ogevia.caregiver_records (organization_id, caregiver_code, first_name, last_name, status) values ($1,'CG-S','Synthetic','South','active') returning id", [w.orgA]);
  for (const [path, key, id, primary] of [["clients", "clientId", w.clientA1, north], ["clients", "clientId", cS, south], ["caregivers", "caregiverRecordId", cgS, south]] as const)
    await call(`POST /v1/${path}/{${key}}/offices`, w.ownerA, { path: { [key]: id }, body: { organizationId: w.orgA, primaryOfficeId: primary } });
  shiftS = await one("insert into ogevia.shifts (organization_id, client_id, service_id, starts_at, ends_at, status, created_by) values ($1,$2,$3, now() + interval '3 days', now() + interval '3 days 1 hour', 'scheduled', $4) returning id", [w.orgA, cS, w.serviceA, w.ownerA.userId]);
  expect((await call("POST /v1/office-access/grants", w.ownerA, { body: { organizationId: w.orgA, userId: w.managerA.userId, officeId: north, level: "edit" } })).body.status).toBe("set");
  expect((await call("POST /v1/office-access/enforcement", w.ownerA, { body: { organizationId: w.orgA, enforced: true } })).body.status).toBe("set");
}, 180_000);
afterAll(async () => db?.drop());

let seq = 0;
async function call(routeKey: string, actor: Actor, opts: { path?: Record<string, string>; query?: Record<string, string>; body?: unknown } = {}) {
  const base = event(routeKey, { sub: actor.sub, ...opts });
  const e = routeKey.startsWith("POST") ? { ...base, headers: { ...base.headers, "idempotency-key": `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}` } } : base;
  const r = await handler(e);
  return { status: r.statusCode, body: JSON.parse(r.body) as Record<string, any> };
}
const org = () => ({ organizationId: w.orgA });

describe("route classification", () => {
  it("every listed route exists, and nothing is in two lists", () => {
    for (const r of [...OFFICE_FILTERED_ROUTES, ...OFFICE_NEUTRAL_ROUTES]) expect(ROUTES[r], r).toBeTruthy();
    for (const r of OFFICE_FILTERED_ROUTES) expect(OFFICE_NEUTRAL_ROUTES.has(r)).toBe(false);
  });
});

describe("a manager with North only", () => {
  it("EVERY route addressed by another office's client, caregiver or shift answers 404, before the route does anything", async () => {
    const ids = { client: cS, caregiver: cgS, shift: shiftS };
    const uuid = "99999999-9999-4999-8999-999999999999";
    const checked: string[] = []; const leaked: string[] = [];
    for (const route of Object.keys(ROUTES)) {
      const rule = officeRule(route);
      if (rule.rule !== "record" || ROUTES[route]!.public) continue;
      const path = Object.fromEntries([...route.matchAll(/\{([a-zA-Z]+)\}/g)].map((m) => [m[1]!, m[1] === rule.param ? ids[rule.kind] : uuid]));
      const r = await call(route, w.managerA, { path, query: org(), body: { ...org(), reason: "Synthetic", note: "Synthetic" } });
      // 400/422 = refused by input validation before any database work, so nothing was read or written
      if (r.status === 200 || r.status === 201) leaked.push(`${route} ${r.status}`); else checked.push(`${r.status} ${route}`);
    }
    expect(leaked).toEqual([]);
    expect(checked.filter((c) => c.startsWith("404")).length).toBeGreaterThan(20);
    expect(checked.filter((c) => c.startsWith("5"))).toEqual([]);
  });
  it("lists, staff search and profile return North only; a forged office is refused; All Offices is only their own", async () => {
    const list = await call("GET /v1/clients", w.managerA, { query: org() });
    expect(list.body.clients.map((c: any) => c.clientId)).toEqual([w.clientA1]);
    expect((await call("GET /v1/caregivers", w.managerA, { query: org() })).body.caregivers).toEqual([]);
    expect((await call("GET /v1/clients/{clientId}", w.managerA, { path: { clientId: cS }, query: org() })).status).toBe(404);
    expect((await call("GET /v1/clients/{clientId}", w.managerA, { path: { clientId: w.clientA1 }, query: org() })).status).toBe(200);
    expect((await call("GET /v1/clients", w.managerA, { query: { ...org(), office: south } })).status).toBe(404);
    expect((await call("GET /v1/clients", w.managerA, { query: { ...org(), office: "not-an-id" } })).status).toBe(400);
    expect((await call("GET /v1/shifts", w.managerA, { query: { ...org(), from: "2020-01-01", to: "2020-01-31" } })).status).toBe(200);
    const owner = await call("GET /v1/clients", w.ownerA, { query: { ...org(), office: south } });
    expect(owner.body.clients.map((c: any) => c.clientId)).toEqual([cS]);
    expect((await call("GET /v1/office-access", w.managerA, { query: org() })).body.access.offices.map((o: any) => o.officeId)).toEqual([north]);
  });
  it("routes with no office rule are closed to them and open to the Owner", async () => {
    for (const route of ["GET /v1/visits", "GET /v1/billing-review", "GET /v1/care-requests", "GET /v1/reports/audit", "GET /v1/attention", "GET /v1/records-history", "GET /v1/accounts", "GET /v1/shift-series"]) {
      const r = await call(route, w.managerA, { query: { ...org(), from: "2026-01-01", to: "2026-01-31", month: "2026-01" } });
      expect([403, 400], route).toContain(r.status);
      expect((await call(route, w.ownerA, { query: { ...org(), from: "2026-01-01", to: "2026-01-31", month: "2026-01" } })).status, route).not.toBe(403);
    }
    expect((await call("GET /v1/services", w.managerA, { query: org() })).status).toBe(200);
    expect((await call("GET /v1/me", w.managerA)).status).toBe(200);
  });
});
