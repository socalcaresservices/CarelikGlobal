// 0171 over HTTP through the real Lambda handler: every route addressed by a client, caregiver or shift id is gated, unclassified routes are closed to limited staff. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { MemoryEvidenceStore } from "../src/evidence";
import { createHandler } from "../src/handler";
import { MemoryIdentityAdmin } from "../src/identity";
import { officeRule, OFFICE_CLOSED_READS, OFFICE_FILTERED_ROUTES, OFFICE_NEUTRAL_ROUTES } from "../src/office-access";
import { ROUTES } from "../src/routes";
import { CONFIG, event } from "./fixtures";

const PENDING = new URL("../../../infra/aws/db/pending/migrations/", import.meta.url);
let db: TestDb; let w: World; let handler: ReturnType<typeof createHandler>;
let north: string; let south: string; let cgN: string; let shiftN: string; let cS: string; let cgS: string; let shiftS: string;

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
  cgN = await one("insert into ogevia.caregiver_records (organization_id, caregiver_code, first_name, last_name, status) values ($1,'CG-N','Synthetic','North','active') returning id", [w.orgA]);
  await call("POST /v1/caregivers/{caregiverRecordId}/offices", w.ownerA, { path: { caregiverRecordId: cgN }, body: { organizationId: w.orgA, primaryOfficeId: north } });
  shiftN = await one("insert into ogevia.shifts (organization_id, client_id, service_id, starts_at, ends_at, status, created_by) values ($1,$2,$3, now() + interval '4 days', now() + interval '4 days 1 hour', 'scheduled', $4) returning id", [w.orgA, w.clientA1, w.serviceA, w.ownerA.userId]);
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
      const path = Object.fromEntries([...route.matchAll(/\{([a-zA-Z]+)\}/g)].map((m) => [m[1]!, m[1] === rule.param ? (ids as Record<string, string>)[rule.kind]! : uuid]));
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
    expect((await call("GET /v1/caregivers", w.managerA, { query: org() })).body.caregivers.map((c: any) => c.caregiverRecordId)).toEqual([cgN]);
    expect((await call("GET /v1/clients/{clientId}", w.managerA, { path: { clientId: cS }, query: org() })).status).toBe(404);
    expect((await call("GET /v1/clients/{clientId}", w.managerA, { path: { clientId: w.clientA1 }, query: org() })).status).toBe(200);
    expect((await call("GET /v1/clients", w.managerA, { query: { ...org(), officeScope: south } })).status).toBe(404);
    expect((await call("GET /v1/clients", w.managerA, { query: { ...org(), officeScope: "not-an-id" } })).status).toBe(400);
    expect((await call("GET /v1/shifts", w.managerA, { query: { ...org(), from: "2020-01-01", to: "2020-01-31" } })).status).toBe(200);
    const owner = await call("GET /v1/clients", w.ownerA, { query: { ...org(), officeScope: south } });
    expect(owner.body.clients.map((c: any) => c.clientId)).toEqual([cS]);
    expect((await call("GET /v1/office-access", w.managerA, { query: org() })).body.access.offices.map((o: any) => o.officeId)).toEqual([north]);
  });
  it("account and import lists and unmapped writes stay closed to them and open to the Owner", async () => {
    for (const route of OFFICE_CLOSED_READS) {
      expect((await call(route, w.managerA, { query: org() })).status, route).toBe(403);
      expect((await call(route, w.ownerA, { query: org() })).status, route).not.toBe(403);
    }
    expect((await call("POST /v1/services", w.managerA, { body: { ...org(), name: "Synthetic", code: "SYN" } })).status).toBe(403);
    expect((await call("GET /v1/services", w.managerA, { query: org() })).status).toBe(200);
    expect((await call("GET /v1/me", w.managerA)).status).toBe(200);
  });
});

describe("a scheduler with North only", () => {
  const uuid = "99999999-9999-4999-8999-999999999999";
  const params = () => ({ ...org(), from: "2020-01-01", to: "2030-12-31", month: "2026-12-01", monthStart: "2026-12-01", dateFrom: "2026-12-01", dateTo: "2026-12-31", subjectType: "client", kind: "shifts" });
  async function sweep(actor: Actor) {
    const out: { route: string; status: number; text: string }[] = [];
    for (const [route, def] of Object.entries(ROUTES)) {
      if (!route.startsWith("GET ") || def.public || route.includes("/v1/family/")) continue;
      const path = Object.fromEntries([...route.matchAll(/\{([a-zA-Z]+)\}/g)].map((m) => [m[1]!, m[1] === "clientId" ? w.clientA1 : m[1] === "caregiverRecordId" ? cgN : m[1] === "shiftId" ? shiftN : uuid]));
      const r = await call(route, actor, { path, query: params() });
      out.push({ route, status: r.status, text: JSON.stringify(r.body) });
    }
    return out;
  }
  it("loses no page the role had, and no response of any read names the other office's client, caregiver or shift", async () => {
    await db.admin.query("update ogevia.office_access_settings set enforced = false");
    const before = await sweep(w.schedulerA);
    await db.admin.query("update ogevia.office_access_settings set enforced = true");
    expect((await call("POST /v1/office-access/grants", w.ownerA, { body: { organizationId: w.orgA, userId: w.schedulerA.userId, officeId: north, level: "edit" } })).body.status).toBe("set");
    const after = await sweep(w.schedulerA);
    const lost = after.filter((r) => !OFFICE_CLOSED_READS.has(r.route) && before.find((b) => b.route === r.route)!.status === 200 && r.status !== 200);
    expect(lost.map((r) => `${r.status} ${r.route} ${r.text.slice(0, 160)}`)).toEqual([]);
    expect(after.filter((r) => r.status >= 500).map((r) => `${r.route} ${r.text}`)).toEqual([]);
    const marks = [cS, cgS, shiftS, "CG-S", south];
    const leaks = after.filter((r) => r.route !== "GET /v1/office-access").flatMap((r) => marks.filter((m) => r.text.includes(m)).map((m) => `${r.route} ${m}`));
    expect(leaks).toEqual([]);
    // the same sweep as the Owner does name them, so the marks are real
    expect((await sweep(w.ownerA)).filter((r) => marks.some((m) => r.text.includes(m))).length).toBeGreaterThan(5);
  }, 60_000);
  it("reads client and caregiver records of the office, and cannot edit them or reach the other office", async () => {
    const me = await call("GET /v1/me", w.schedulerA);
    const perms = JSON.stringify(me.body);
    expect(perms).toContain("clients.names.read");
    expect(perms).toContain("caregivers.read");
    expect(perms).not.toContain("caregivers.manage");
    expect(perms).not.toContain("clients.manage");
    expect((await call("GET /v1/clients", w.schedulerA, { query: org() })).body.clients.map((c: any) => c.clientId)).toEqual([w.clientA1]);
    expect((await call("GET /v1/clients/{clientId}", w.schedulerA, { path: { clientId: w.clientA1 }, query: org() })).status).toBe(200);
    expect((await call("GET /v1/clients/{clientId}", w.schedulerA, { path: { clientId: cS }, query: org() })).status).toBe(404);
    for (const [route, key, id] of [["POST /v1/clients/{clientId}/status", "clientId", w.clientA1], ["POST /v1/clients/{clientId}/offices", "clientId", w.clientA1], ["POST /v1/caregivers/{caregiverRecordId}/status", "caregiverRecordId", cgS]] as const) {
      if (!ROUTES[route]) continue;
      const r = await call(route, w.schedulerA, { path: { [key]: id }, body: { ...org(), status: "inactive", reason: "Synthetic", primaryOfficeId: north } });
      expect([400, 403, 404], route).toContain(r.status);
    }
    expect((await call("POST /v1/clients", w.schedulerA, { body: { ...org(), legalFirstName: "Synthetic", legalLastName: "New" } })).status).not.toBe(200);
    expect((await call("POST /v1/shifts", w.schedulerA, { body: { ...org(), clientId: cS, serviceId: w.serviceA, date: "2027-02-01", startTime: "10:00", endTime: "11:00" } })).status).toBe(404);
  });
});

describe("one-shift exception routes (0173)", () => {
  const route = "/v1/caregivers/{caregiverRecordId}/shift-exceptions";
  it("another office's caregiver or shift is not found for a limited person, their own is Owner only, and the Owner reaches both", async () => {
    const body = (shiftId: string) => ({ ...org(), shiftId, reason: "Synthetic reason", covers: ["cpr:missing"] });
    expect((await call(`GET ${route}`, w.managerA, { path: { caregiverRecordId: cgS }, query: org() })).status).toBe(404);
    expect((await call(`POST ${route}`, w.managerA, { path: { caregiverRecordId: cgS }, body: body(shiftN) })).status).toBe(404);
    expect((await call(`POST ${route}`, w.managerA, { path: { caregiverRecordId: cgN }, body: body(shiftS) })).status).toBe(404);
    expect((await call(`GET ${route}`, w.managerA, { path: { caregiverRecordId: cgN }, query: org() })).status).toBe(403);
    expect((await call(`POST ${route}`, w.managerA, { path: { caregiverRecordId: cgN }, body: body(shiftN) })).status).toBe(403);
    const own = await call(`GET ${route}`, w.ownerA, { path: { caregiverRecordId: cgS }, query: org() });
    expect(own.status).toBe(200);
    expect(own.body.shiftExceptions).toMatchObject({ eligible: expect.any(Array), history: [] });
  });
});

describe("a new client with several offices (0177)", () => {
  const create = (actor: Actor, officeId?: string) => call("POST /v1/clients", actor, { body: { ...org(), firstName: "Synthetic", lastName: "Office", city: "Riverside", ...(officeId ? { officeId } : {}) } });
  const offices = async (id: string) => (await db.admin.query("select office_id from ogevia.office_assignments where client_id = $1", [id])).rows.map((r: any) => r.office_id);
  it("is refused without an office, saved with one, and never in an office the person cannot change", async () => {
    expect((await create(w.ownerA)).status).toBe(422);
    const made = await create(w.ownerA, south);
    expect(made.status).toBe(201);
    expect(await offices(made.body.client.clientId)).toEqual([south]);
    expect((await create(w.managerA, south)).status).toBeGreaterThanOrEqual(400);
    const own = await create(w.managerA, north);
    expect(own.status).toBe(201);
    expect(await offices(own.body.client.clientId)).toEqual([north]);
  });
});
