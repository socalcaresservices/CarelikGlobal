// The serviceDelivery owner pilot through the real handler and a real database: the ten routes, every role, and agency isolation. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, freshClient, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { SERVICE_DELIVERY_ROUTES } from "../src/service-delivery-pilot";
import { CONFIG, event } from "./fixtures";

let db: TestDb, w: World, owner: ReturnType<typeof createHandler>, full: ReturnType<typeof createHandler>, mgmt: ReturnType<typeof createHandler>;
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1800);
  const dir = "../../../infra/aws/db/pending/migrations/";
  const c = await db.admin.connect();
  try { for (const f of readdirSync(new URL(dir, import.meta.url)).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(`${dir}${f}`, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); } } finally { c.release(); }
  const mk = (serviceDeliveryAccess?: "owner" | "management" | "all") => createHandler({ config: { ...CONFIG, ...(serviceDeliveryAccess ? { serviceDeliveryAccess } : { serviceDeliveryAccess: undefined as never }) }, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => undefined });
  owner = mk("owner"); full = mk("all"); mgmt = mk("management");
  void freshClient;
}, 240_000);
afterAll(async () => { await db?.drop(); });

const month = new Date().toISOString().slice(0, 7);
const ZERO = "00000000-0000-4000-8000-000000000000";
/** One request per route, naming the agency the way the real web does. */
const requests = (org: string): Record<string, { path?: Record<string, string>; query?: Record<string, string>; body?: unknown }> => ({
  "GET /v1/utilisation": { query: { organizationId: org, monthStart: `${month}-01` } },
  "GET /v1/service-delivery": { query: { organizationId: org, from: `${month}-01`, to: `${month}-28` } },
  "GET /v1/service-concurrent-care": { query: { organizationId: org } },
  "POST /v1/services/{serviceId}/concurrent-care": { path: { serviceId: w.serviceA }, body: { organizationId: org, allowsConcurrentCare: false } },
  "POST /v1/utilisation/settings": { body: { organizationId: org, checkpointDays: [10, 20], atRiskPercent: 80, behindPacePercent: 10 } },
  "POST /v1/utilisation/plans": { body: { organizationId: org, clientId: w.clientA1, serviceId: w.serviceA, plannedMinutes: null } },
  "GET /v1/visits/{visitId}/time-changes": { path: { visitId: ZERO }, query: { organizationId: org } },
  "POST /v1/visits/{visitId}/time-change": { path: { visitId: ZERO }, body: { organizationId: org, reason: "synthetic" } },
  "POST /v1/visit-punch/unscheduled": { body: { organizationId: org, clientId: w.clientA1, serviceId: w.serviceA, unscheduledReason: "synthetic" } },
  "GET /v1/my-pickup-decisions": { query: { organizationId: org } },
  "GET /v1/concurrent-care": { query: { organizationId: org } },
  "GET /v1/concurrent-care/hours": { query: { organizationId: org, monthStart: `${month}-01` } },
  "POST /v1/concurrent-care/commands": { body: { organizationId: org, action: "set_review_hours", hours: 24, note: "synthetic" } },
  "GET /v1/operational-overrides": { query: { organizationId: org } },
  "POST /v1/operational-overrides/commands": { body: { organizationId: org, action: "set_delegation", family: "schedule", role: "manager", enabled: true, reason: "synthetic" } },
  "GET /v1/care-reports": { query: { organizationId: org } },
  "POST /v1/care-reports/commands": { body: { organizationId: org, action: "start", clientId: w.clientA1, serviceId: w.serviceA, reasonCode: "other", reason: "synthetic", idempotencyKey: "00000000-0000-4000-8000-000000000001" } },
});
const call = async (h: typeof owner, route: string, a: Actor, org: string) => {
  const r = requests(org)[route]!; const res = await h(event(route, { sub: a.sub, ...r, key: route.startsWith("POST") ? `k-${Math.random().toString(16).slice(2)}` : null }));
  return { status: res.statusCode, body: JSON.parse(res.body || "{}") as any };
};
const ROUTES = Object.keys(SERVICE_DELIVERY_ROUTES);
const ADMIN = ROUTES.filter((r) => SERVICE_DELIVERY_ROUTES[r] === "admin");
const CAREGIVER = ROUTES.filter((r) => SERVICE_DELIVERY_ROUTES[r] === "caregiver");
const pilotRefusal = (r: { status: number; body: any }) => r.status === 403 && r.body.error?.code === "forbidden" && /not turned on/.test(r.body.error.message);

describe("serviceDelivery management mode (office routes follow their own permissions; caregiver routes stay closed)", () => {
  it("the Owner, a Manager and a Scheduler pass the gate on the office routes (the database still decides what each may do); a caregiver and an outsider do not use the office routes", async () => {
    for (const a of [w.ownerA, w.managerA, w.schedulerA]) for (const r of ADMIN) expect(pilotRefusal(await call(mgmt, r, a, w.orgA)), `${r}`).toBe(false);
    expect((await call(mgmt, "GET /v1/concurrent-care", w.managerA, w.orgA)).status).toBe(200);
    expect((await call(mgmt, "GET /v1/concurrent-care", w.caregiverA1, w.orgA)).status).toBe(403);    // the database refuses a caregiver: no permission
    expect((await call(mgmt, "GET /v1/concurrent-care", w.outsider, w.orgA)).status).toBe(404);          // not a member: the agency is not found
    expect((await call(mgmt, "GET /v1/concurrent-care", w.managerB, w.orgA)).status).toBe(404);       // another agency's manager sees nothing of agency A
  });
  it("the caregiver-operational routes remain closed to everyone in management mode", async () => {
    for (const r of CAREGIVER) for (const a of [w.ownerA, w.managerA, w.caregiverA1]) expect(pilotRefusal(await call(mgmt, r, a, w.orgA)), r).toBe(true);
  });
  it("a Manager cannot change the agency review threshold (services.manage), but can read Concurrent Care; the Owner can", async () => {
    expect((await call(mgmt, "POST /v1/concurrent-care/commands", w.managerA, w.orgA)).status).toBe(403);
    expect((await call(mgmt, "POST /v1/concurrent-care/commands", w.ownerA, w.orgA)).status).toBe(200);
  });
});

describe("serviceDelivery owner pilot", () => {
  it("classifies exactly the seventeen routes: thirteen administrative, four caregiver-operational", () => {
    expect(ROUTES).toHaveLength(17); expect(ADMIN).toHaveLength(13); expect(CAREGIVER.sort()).toEqual(["GET /v1/care-reports", "GET /v1/my-pickup-decisions", "POST /v1/care-reports/commands", "POST /v1/visit-punch/unscheduled"]);
  });
  it("the Owner is allowed on every administrative route (the pilot gate passes; the database still applies its own checks)", async () => {
    for (const r of ADMIN) { const x = await call(owner, r, w.ownerA, w.orgA); expect(pilotRefusal(x), `${r} ${JSON.stringify(x.body)}`).toBe(false); }
    expect((await call(owner, "GET /v1/utilisation", w.ownerA, w.orgA)).status).toBe(200);
    expect((await call(owner, "GET /v1/service-delivery", w.ownerA, w.orgA)).status).toBe(200);
    expect((await call(owner, "GET /v1/service-concurrent-care", w.ownerA, w.orgA)).status).toBe(200);
  });
  it("a Manager, a Scheduler and a Caregiver are refused on every route, with the same answer a probe reads as OFF", async () => {
    for (const a of [w.managerA, w.schedulerA, w.caregiverA1]) for (const r of ROUTES) { const x = await call(owner, r, a, w.orgA); expect(pilotRefusal(x), `${r} ${JSON.stringify(x.body)}`).toBe(true); }
  });
  it("no staff membership at all (a Parent or any outsider) is refused on every route", async () => {
    for (const r of ROUTES) { const x = await call(owner, r, w.outsider, w.orgA); expect(pilotRefusal(x), r).toBe(true); }
  });
  it("the caregiver-operational routes are closed to everyone in the pilot, the Owner included (no new punch behaviour)", async () => {
    for (const r of CAREGIVER) for (const a of [w.ownerA, w.managerA, w.caregiverA1]) expect(pilotRefusal(await call(owner, r, a, w.orgA)), `${r}`).toBe(true);
  });
  it("agency isolation: Owner A naming agency B is refused, and Owner A's request without a valid agency is refused", async () => {
    for (const r of ADMIN) expect(pilotRefusal(await call(owner, r, w.ownerA, w.orgB)), r).toBe(true);
    const none = await owner(event("GET /v1/utilisation", { sub: w.ownerA.sub, query: { monthStart: `${month}-01` } }));
    expect(none.statusCode).toBe(403);
    const bad = await owner(event("GET /v1/utilisation", { sub: w.ownerA.sub, query: { organizationId: "not-a-uuid", monthStart: `${month}-01` } }));
    expect(bad.statusCode).toBe(403);
  });
  it("agency B's own Manager is refused in the pilot too (only an Owner passes, and only for the agency named)", async () => {
    expect(pilotRefusal(await call(owner, "GET /v1/utilisation", w.managerB, w.orgB))).toBe(true);
  });
  it("the access mode is fail-closed: an unset mode behaves as owner", async () => {
    const unset = createHandler({ config: { issuer: CONFIG.issuer, appClientIds: CONFIG.appClientIds, dbSetRole: CONFIG.dbSetRole }, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => undefined });
    expect(pilotRefusal(await call(unset, "GET /v1/utilisation", w.managerA, w.orgA))).toBe(true);
    expect((await call(unset, "GET /v1/utilisation", w.ownerA, w.orgA)).status).toBe(200);
  });
  it("the full release mode keeps the built behaviour: a Manager reads, a Caregiver is not refused by the gate", async () => {
    expect((await call(full, "GET /v1/utilisation", w.managerA, w.orgA)).status).toBe(200);
    expect(pilotRefusal(await call(full, "GET /v1/my-pickup-decisions", w.caregiverA1, w.orgA))).toBe(false);
  });
  it("routes outside the ten are untouched by the pilot", async () => {
    const r = await owner(event("GET /v1/me", { sub: w.caregiverA1.sub })); expect(r.statusCode).toBe(200);
    });
});
